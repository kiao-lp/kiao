package turns

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"kiao/worker/internal/core/access"
	idgen "kiao/worker/internal/core/ids"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
)

// A share belongs to one prompt's socket. Subscriptions and sync never grant control.
type browserShare struct {
	mu      sync.Mutex
	client  *turnevents.Client
	id      string
	done    chan struct{}
	pending string
	reply   chan Command
}

func newBrowserShare(client *turnevents.Client, id string) *browserShare {
	return &browserShare{client: client, id: id, done: make(chan struct{})}
}

func (s *browserShare) close() {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closeLocked()
}

func (s *browserShare) closeLocked() {
	if s.client != nil {
		s.client = nil
		close(s.done)
	}
}

type BrowserAction struct {
	Action  string `json:"action"`
	Target  string `json:"target,omitempty"`
	Message string `json:"message,omitempty"`
	Text    string `json:"text,omitempty"`
}

func (a BrowserAction) Valid() bool {
	if len(a.Target) > 64 || len([]rune(a.Message)) > 320 || len([]rune(a.Text)) > 500 ||
		(a.Action == "type") != (a.Text != "") {
		return false
	}
	switch a.Action {
	case "observe":
		return a.Target == "" && a.Message == ""
	case "point", "click", "type":
		return a.Target != ""
	case "explain", "waitForUser":
		return strings.TrimSpace(a.Message) != ""
	}
	return false
}

var errNotSharing = errors.New("Browser sharing ended or is unavailable for this turn. Stop guiding this tab.")

// BrowserStep obtains both identifiers from the authenticated callback, never the tool arguments.
func (h *Engine) BrowserStep(ctx context.Context, id access.Identity, action BrowserAction) (string, error) {
	conversation, turn, ok := strings.Cut(id.Turn, "/")
	if id.Source != "TURN_TOKEN" || !ok {
		return "", errNotSharing
	}
	job := h.GetJob(conversation)
	if job == nil {
		return "", errNotSharing
	}
	job.Mu.Lock()
	share := job.browser
	active := share != nil && job.Owner == id.User && job.TurnID == turn &&
		job.mcpToken != "" && !job.IsDone && !job.Superseded && !job.stopRequested
	job.Mu.Unlock()
	if !active {
		return "", errNotSharing
	}
	ctx, cancel := context.WithTimeout(ctx, 50*time.Second)
	defer cancel()
	return share.step(ctx, conversation, turn, action)
}

func (s *browserShare) step(ctx context.Context, conversation, turn string, action BrowserAction) (string, error) {
	request := idgen.RandID()
	result := make(chan Command, 1)
	s.mu.Lock()
	c := s.client
	if c == nil || ctx.Err() != nil {
		s.mu.Unlock()
		return "", errNotSharing
	}
	if s.pending != "" {
		s.mu.Unlock()
		return "", errors.New("Another browser step is pending. Wait for its result.")
	}
	s.pending, s.reply = request, result
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.pending, s.reply = "", nil
		s.mu.Unlock()
	}()

	frame := map[string]any{"type": "browser_request", "conversationId": conversation, "turnId": turn,
		"browserShareId": s.id, "requestId": request, "command": action}
	if err := c.SendJSON(frame); err != nil {
		c.Close()
		s.close()
		return "", errNotSharing
	}
	cancelStep := func() {
		// An interrupted action must not leave a usable approval button behind.
		delete(frame, "command")
		frame["type"] = "browser_cancel"
		if err := c.SendJSON(frame); err != nil {
			c.Close()
		}
	}
	select {
	case reply := <-result:
		if reply.Error != "" {
			return "", errors.New(reply.Error)
		}
		return reply.Result, nil
	case <-c.Done:
		s.close()
		return "", errNotSharing
	case <-s.done:
		cancelStep()
		return "", errNotSharing
	case <-ctx.Done():
		cancelStep()
		return "", errors.New("Browser step expired or was cancelled. Check with the user before continuing.")
	}
}

func (h *Engine) HandleBrowser(c *turnevents.Client, msg Command) {
	job := h.GetJob(msg.ConversationID)
	if job == nil {
		return
	}
	s := job.browser
	if s == nil || s.id != msg.BrowserShareID {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.client != c {
		return
	}
	if msg.Type == "browser_revoke" {
		s.closeLocked()
		return
	}
	if msg.TurnID != job.TurnID || s.pending == "" || msg.RequestID != s.pending ||
		len(msg.Result) > 64<<10 || len(msg.Error) > 1024 || (msg.Result == "") == (msg.Error == "") {
		return
	}
	select {
	case s.reply <- msg:
	default: // duplicate
	}
}
