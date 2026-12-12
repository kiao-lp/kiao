package runnerhttp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"

	"kiao/worker/internal/core/containerexec"
	httpkit "kiao/worker/internal/core/http"
	"kiao/worker/internal/hybridflow-runner/terminals"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
)

func (s *Service) terminalStore() *terminals.Store {
	if s.chainRunner == nil {
		return nil
	}
	return s.chainRunner.Terminals
}

func (s *Service) handleTerminals(w http.ResponseWriter, r *http.Request) {
	store := s.terminalStore()
	if store == nil {
		http.Error(w, "Terminal history is unavailable", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodPost {
		session, err := store.CreateRootShell()
		if err != nil {
			httpkit.WriteError(w, r, err)
			return
		}
		s.terminalCreated(w, session)
		return
	}
	if r.Method == http.MethodGet {
		list, err := store.List()
		if err != nil {
			httpkit.WriteError(w, r, err)
			return
		}
		httpkit.WriteJSON(w, http.StatusOK, list)
		return
	}
	if r.Method == http.MethodDelete {
		id := r.PathValue("id")
		if err := store.Delete(id); err != nil {
			if errors.Is(err, terminals.ErrBusy) {
				http.Error(w, err.Error(), http.StatusConflict)
			} else {
				httpkit.WriteError(w, r, err)
			}
			return
		}
		if s.hub != nil {
			s.hub.NotifyRegistry(map[string]any{"type": "terminal_deleted", "terminalId": id})
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	var patch struct {
		Title    *string `json:"title"`
		Archived *bool   `json:"archived"`
	}
	if err := json.NewDecoder(r.Body).Decode(&patch); err != nil || (patch.Title != nil && strings.TrimSpace(*patch.Title) == "") {
		http.Error(w, "Invalid terminal update", http.StatusBadRequest)
		return
	}
	session, err := store.Get(r.PathValue("id"))
	if errors.Is(err, os.ErrNotExist) {
		http.NotFound(w, r)
		return
	}
	if err == nil {
		err = session.Edit(patch.Title, patch.Archived)
	}
	if err != nil {
		httpkit.WriteError(w, r, err)
		return
	}
	info := session.Info()
	if s.hub != nil {
		s.hub.NotifyRegistry(map[string]any{"type": "terminal_session", "session": info})
	}
	httpkit.WriteJSON(w, http.StatusOK, info)
}

func (s *Service) createProfileTerminal(w http.ResponseWriter, r *http.Request) {
	store := s.terminalStore()
	if store == nil {
		http.Error(w, "Terminal history is unavailable", http.StatusServiceUnavailable)
		return
	}
	revision, ok := requireProfileRevision(w, r)
	if !ok {
		return
	}
	var input struct {
		Folder string `json:"folder"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != io.EOF && (err != nil || decoder.Decode(&struct{}{}) != io.EOF) {
		httpkit.WriteText(w, http.StatusBadRequest, "Provide a JSON object with an optional task folder.")
		return
	}
	folder, err := s.cfg.ResolveFolder(input.Folder)
	if err != nil {
		httpkit.WriteText(w, http.StatusBadRequest, fmt.Sprintf("Task folder %q is unavailable. Enter an existing DCMS folder or leave the field empty for the DCMS root.", input.Folder))
		return
	}
	session, err := store.CreateProfileShell(r.PathValue("containerProfile"), revision, folder.AbsolutePath)
	if err != nil {
		var start *terminals.ShellStartError
		switch {
		case errors.Is(err, containerexec.ErrProfileNotFound), errors.Is(err, containerexec.ErrProfileChanged),
			errors.Is(err, containerexec.ErrProfilesUnavailable), errors.Is(err, containerexec.ErrProfileDocument):
			writeContainerProfileError(w, r, err)
		case errors.As(err, &start):
			httpkit.WriteText(w, http.StatusUnprocessableEntity, start.Error())
		default:
			httpkit.WriteError(w, r, err)
		}
		return
	}
	s.terminalCreated(w, session)
}

func (s *Service) terminalCreated(w http.ResponseWriter, session *terminals.Session) {
	info := session.Info()
	if s.hub != nil {
		s.hub.NotifyRegistry(map[string]any{"type": "terminal_session", "session": info, "created": true})
	}
	httpkit.WriteJSON(w, http.StatusCreated, info)
}

type terminalCommand struct {
	TerminalID string `json:"terminalId"`
	Cols       uint16 `json:"cols"`
	Rows       uint16 `json:"rows"`
	Data       string `json:"data"`
}

// Each panel watches one terminal. Unsubscribing detaches the viewer while the
// script or shell continues under the worker's process supervisor.
type terminalConnection struct {
	store   *terminals.Store
	client  *turnevents.Client
	id      string
	session *terminals.Session
	cancel  context.CancelFunc
	done    chan struct{}
}

func (c *terminalConnection) detach() {
	if c.cancel != nil {
		c.cancel()
		<-c.done
		c.cancel, c.session, c.id = nil, nil, ""
	}
}

func (c *terminalConnection) command(kind string, msg terminalCommand) error {
	if c.store == nil {
		return errors.New("terminal history is unavailable")
	}
	if kind == "terminal_subscribe" {
		session, err := c.store.Get(msg.TerminalID)
		if err != nil {
			return err
		}
		c.detach()
		ctx, cancel := context.WithCancel(context.Background())
		c.session, c.id, c.cancel, c.done = session, msg.TerminalID, cancel, make(chan struct{})
		go func() {
			defer close(c.done)
			if err := c.stream(ctx, session, msg.TerminalID); err != nil {
				c.report(msg.TerminalID, err)
			}
		}()
		return nil
	}
	if kind == "terminal_unsubscribe" {
		if c.id == msg.TerminalID {
			c.detach()
		}
		return nil
	}
	if c.session == nil || msg.TerminalID != c.id {
		return errors.New("select the terminal before sending input")
	}
	switch kind {
	case "terminal_shell":
		return c.session.OpenShell(msg.Cols, msg.Rows)
	case "terminal_input":
		return c.session.Input(msg.Data)
	case "terminal_resize":
		return c.session.Resize(msg.Cols, msg.Rows)
	default:
		return errors.New("unknown terminal command")
	}
}

func (c *terminalConnection) report(id string, err error) {
	if err := c.client.SendJSON(map[string]any{"type": "terminal_error", "terminalId": id, "message": err.Error()}); err != nil {
		c.client.Close()
	}
}

func (c *terminalConnection) stream(ctx context.Context, session *terminals.Session, id string) error {
	var cursor int64
	reset := true
	for ctx.Err() == nil {
		output, err := session.Read(cursor)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		frame := struct {
			Type       string `json:"type"`
			TerminalID string `json:"terminalId"`
			Reset      bool   `json:"reset"`
			terminals.Output
		}{"terminal_output", id, reset, output}
		if err := c.client.SendJSON(frame); err != nil {
			c.client.Close()
			return nil
		}
		cursor, reset = output.Next, false
		if !output.More {
			select {
			case <-ctx.Done():
			case <-output.Changed:
			}
		}
	}
	return nil
}
