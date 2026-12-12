// Package terminals keeps interactive shells and System Script terminals.
package terminals

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/filesystem"
	"kiao/worker/internal/core/ids"
	"kiao/worker/internal/core/logging"
)

var ErrBusy = errors.New("finish the script or exit the shell before deleting its terminal")

type ShellStartError struct{ Cause error }

func (e *ShellStartError) Error() string { return e.Cause.Error() }
func (e *ShellStartError) Unwrap() error { return e.Cause }

type Info struct {
	ContainerProfile string  `json:"containerProfile,omitempty"`
	ProfileRevision  string  `json:"profileRevision,omitempty"`
	WorkingDirectory *string `json:"workingDirectory,omitempty"`
	Revision         int64   `json:"revision"`
	ID               string  `json:"id"`
	BoardID          string  `json:"boardId"`
	BoardName        string  `json:"boardName"`
	FlowNodeID       string  `json:"flowNodeId"`
	RunID            string  `json:"runId"`
	RunName          string  `json:"runName"`
	Title            string  `json:"title"`
	StartedAt        int64   `json:"startedAt"`
	Archived         bool    `json:"archived,omitempty"`
	Result           string  `json:"result"`
	ExitCode         *int    `json:"exitCode,omitempty"`
	Error            string  `json:"error,omitempty"`
}

type Store struct {
	Containers *containerexec.Executor
	mu         sync.Mutex
	dir        string
	root       string
	ctx        context.Context
	cancel     context.CancelFunc
	creating   sync.WaitGroup
	sessions   map[string]*Session
}

type Session struct {
	mu      sync.Mutex
	store   *Store
	info    Info
	log     scrollback
	changed chan struct{}
	deleted bool
	shell   *shell
}

func NewStore(statePath, root string) *Store {
	ctx, cancel := context.WithCancel(context.Background())
	return &Store{dir: filepath.Join(statePath, "terminals"), root: root, ctx: ctx, cancel: cancel}
}

func (s *Store) Close() {
	s.mu.Lock()
	s.cancel()
	s.mu.Unlock()
	s.creating.Wait()
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, session := range s.sessions {
		session.mu.Lock()
		sh := session.shell
		session.mu.Unlock()
		if sh != nil {
			<-sh.done
		}
	}
}

func (s *Store) session(info Info) *Session {
	return &Session{store: s, info: info, log: scrollback{dir: filepath.Join(s.dir, info.ID)}, changed: make(chan struct{})}
}

// The worker holds the state directory lock. A stored running attempt on first
// access belonged to a previous process and its supervisor has stopped it.
func (s *Store) loadLocked() error {
	if s.sessions != nil {
		return nil
	}
	entries, err := os.ReadDir(s.dir)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	loaded := make(map[string]*Session)
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		if strings.HasPrefix(entry.Name(), ".deleted-term-") {
			s.cleanup(filepath.Join(s.dir, entry.Name()))
			continue
		}
		data, err := os.ReadFile(filepath.Join(s.dir, entry.Name(), "meta.json"))
		if errors.Is(err, os.ErrNotExist) {
			continue // worker stopped before publishing a new session
		}
		if err != nil {
			return err
		}
		var info Info
		if err := json.Unmarshal(data, &info); err != nil {
			return err
		}
		if info.ID != entry.Name() {
			return errors.New("terminal metadata does not match its directory")
		}
		session := s.session(info)
		if err := session.log.restore(); err != nil {
			return err
		}
		if info.Result == "running" {
			info.Result = "interrupted"
			if err := session.saveLocked(info); err != nil {
				return err
			}
		}
		loaded[info.ID] = session
	}
	s.sessions = loaded
	return nil
}

func (s *Store) Create(info Info) (*Session, error) {
	info.Result = "running"
	return s.create(info)
}

func (s *Store) CreateRootShell() (*Session, error) {
	return s.create(Info{Title: "Root terminal", Result: "shell"})
}

func (s *Store) CreateProfileShell(profile, revision, dir string) (*Session, error) {
	if profile == "" || revision == "" {
		return nil, errors.New("starting a profile terminal requires a profile ID and revision")
	}
	return s.create(Info{Title: "Profile " + profile, Result: "shell",
		ContainerProfile: profile, ProfileRevision: revision, WorkingDirectory: &dir})
}

func (s *Store) create(info Info) (*Session, error) {
	s.mu.Lock()
	if err := s.ctx.Err(); err != nil {
		s.mu.Unlock()
		return nil, err
	}
	if err := s.loadLocked(); err != nil {
		s.mu.Unlock()
		return nil, err
	}
	s.creating.Add(1)
	s.mu.Unlock()
	defer s.creating.Done()

	info.ID = "term-" + ids.RandID()
	info.StartedAt = time.Now().UnixMilli()
	session := s.session(info)
	if err := os.MkdirAll(s.dir, 0700); err != nil {
		return nil, err
	}
	if err := os.Mkdir(session.log.dir, 0700); err != nil {
		return nil, err
	}
	if err := session.saveLocked(info); err != nil {
		_ = os.Remove(session.log.dir)
		return nil, err
	}
	if info.Result == "shell" {
		if err := session.OpenShell(80, 24); err != nil {
			return nil, errors.Join(&ShellStartError{Cause: err}, os.RemoveAll(session.log.dir))
		}
	}
	s.mu.Lock()
	s.sessions[info.ID] = session
	s.mu.Unlock()
	return session, nil
}

func (s *Store) Get(id string) (*Session, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.loadLocked(); err != nil {
		return nil, err
	}
	session, ok := s.sessions[id]
	if !ok {
		return nil, os.ErrNotExist
	}
	return session, nil
}

func (s *Store) List() ([]Info, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.loadLocked(); err != nil {
		return nil, err
	}
	list := make([]Info, 0, len(s.sessions))
	for _, session := range s.sessions {
		list = append(list, session.Info())
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].StartedAt == list[j].StartedAt {
			return list[i].ID > list[j].ID
		}
		return list[i].StartedAt > list[j].StartedAt
	})
	return list, nil
}

// Remove the directory from the registry atomically. Interrupted cleanup resumes
// when the worker next opens the store.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.loadLocked(); err != nil {
		return err
	}
	session := s.sessions[id]
	if session == nil {
		return os.ErrNotExist
	}
	session.mu.Lock()
	defer session.mu.Unlock()
	if session.info.Result == "running" || session.shell != nil {
		return ErrBusy
	}
	discarded := filepath.Join(s.dir, ".deleted-"+id)
	if err := os.Rename(session.log.dir, discarded); err != nil {
		return err
	}
	delete(s.sessions, id)
	session.deleted = true
	session.signalLocked()
	s.cleanup(discarded)
	return nil
}

func (s *Store) cleanup(dir string) {
	if err := os.RemoveAll(dir); err != nil {
		logging.LogMain.Warn("could not clean up deleted terminal", "error", err)
	}
}

func (s *Session) Info() Info {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.info
}

func (s *Session) signalLocked() {
	close(s.changed)
	s.changed = make(chan struct{})
}

func (s *Session) saveLocked(info Info) error {
	if s.deleted {
		return os.ErrNotExist
	}
	info.Revision = s.info.Revision + 1
	data, err := json.Marshal(info)
	if err != nil {
		return err
	}
	if err := filesystem.WriteFileAtomic(filepath.Join(s.log.dir, "meta.json"), data, 0600); err != nil {
		return err
	}
	s.info = info
	s.signalLocked()
	return nil
}

func (s *Session) Finish(result string, code *int, message string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	info := s.info
	info.Result, info.ExitCode, info.Error = result, code, message
	err := s.saveLocked(info)
	if err != nil && !s.deleted {
		// The process has ended even if the new metadata could not be persisted.
		info.Revision++
		s.info = info
		s.signalLocked()
	}
	return err
}

func (s *Session) Edit(title *string, archived *bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	info := s.info
	if title != nil {
		info.Title = *title
	}
	if archived != nil {
		info.Archived = *archived
	}
	return s.saveLocked(info)
}

func (s *Session) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	n, err := s.log.append(p)
	if n > 0 {
		s.signalLocked()
	}
	return n, err
}

type Output struct {
	LogOnly string          `json:"logOnly,omitempty"`
	Data    []byte          `json:"data"`
	Skipped bool            `json:"skipped"`
	More    bool            `json:"more"`
	Shell   bool            `json:"shell"`
	Next    int64           `json:"-"`
	Changed <-chan struct{} `json:"-"`
}

// Read returns a consistent backlog and wake signal. A disconnected or slow
// viewer never holds up the process producing output.
func (s *Session) Read(cursor int64) (Output, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.deleted {
		return Output{}, os.ErrNotExist
	}
	data, next, skipped, err := s.log.read(cursor)
	o := Output{Data: data, Next: next, Skipped: skipped, More: next < s.log.end,
		Shell: s.shell != nil, Changed: s.changed}
	if s.info.Result != "running" && !o.More && !o.Shell {
		if _, dirErr := s.workingDirectory(); dirErr != nil {
			o.LogOnly = dirErr.Error()
		} else if s.info.ContainerProfile != "" {
			o.LogOnly = s.profileUnavailable()
		}
	}
	return o, err
}
