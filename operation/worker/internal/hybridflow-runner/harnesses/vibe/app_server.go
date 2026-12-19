package vibe

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"sync"

	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
)

// AppServerBinary serves sign-in, account and configuration reads over JSON-RPC.
const AppServerBinary = "vibe-app-server"

// appServer is one `vibe-app-server` process. Calls run in sequence: while waiting for each
// reply, server notifications and reverse requests carry independent IDs and are skipped.
type appServer struct {
	vibeProcess
	next int
	mu   sync.Mutex
}

func startAppServer(ctx context.Context, cfg *runnerconfig.Config) (*appServer, error) {
	if cfg == nil || cfg.Native == nil {
		return nil, errors.New("Mistral Vibe could not open the Credential Store.")
	}
	home, err := cfg.Native.VibeHome()
	if err != nil {
		return nil, errors.New("Mistral Vibe could not restore its session from the Credential Store.")
	}
	return launchAppServer(ctx, home)
}

func launchAppServer(ctx context.Context, home string) (*appServer, error) {
	cmd := exec.Command(AppServerBinary)
	cmd.Dir = home
	child, err := startVibe(ctx, cmd, home)
	if err != nil {
		return nil, fmt.Errorf("could not start %s: %w", AppServerBinary, err)
	}
	server := &appServer{vibeProcess: child}
	if err := server.handshake(); err != nil {
		server.close()
		return nil, err
	}
	return server, nil
}

func (s *appServer) handshake() error {
	var result struct {
		ServerInfo struct {
			Name    string
			Version string
		}
	}
	err := s.call("initialize", map[string]any{
		"clientInfo": map[string]any{"name": "kiao", "version": "1.0.0", "entrypoint": "cli"},
	}, &result)
	if err != nil {
		return err
	}
	if result.ServerInfo.Name == "" {
		return errors.New("the Mistral Vibe app server did not introduce itself.")
	}
	return s.notify("initialized", map[string]any{})
}

func (s *appServer) send(frame map[string]any) error {
	frame["jsonrpc"] = "2.0"
	return json.NewEncoder(s.stdin).Encode(frame)
}

func (s *appServer) notify(method string, params any) error {
	return s.send(map[string]any{"method": method, "params": params})
}

// call sends one request and waits for its reply, skipping interleaved notifications. Wire
// field names are camelCase on both directions.
func (s *appServer) call(method string, params any, result any) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.next++
	id := s.next
	if err := s.send(map[string]any{"id": id, "method": method, "params": params}); err != nil {
		return fmt.Errorf("could not send %s to Mistral Vibe: %w", method, err)
	}
	for s.stdout.Scan() {
		raw := s.stdout.Bytes()
		var frame struct {
			ID     json.RawMessage
			Method string
			Result json.RawMessage
			Error  *struct {
				Code any
			}
		}
		if json.Unmarshal(raw, &frame) != nil {
			continue
		}
		if frame.Method != "" || string(frame.ID) != fmt.Sprint(id) {
			continue
		}
		if frame.Error != nil {
			// Provider messages and stderr can contain credentials.
			if frame.Error.Code == "unauthorized" {
				return errAuth
			}
			return fmt.Errorf("Mistral Vibe refused %s. Try again or check the worker's Vibe installation.", method)
		}
		if result == nil || len(frame.Result) == 0 {
			return nil
		}
		if err := json.Unmarshal(frame.Result, result); err != nil {
			return fmt.Errorf("Mistral Vibe returned an unreadable %s result: %w", method, err)
		}
		return nil
	}
	if err := s.stdout.Err(); err != nil {
		return fmt.Errorf("could not read the Mistral Vibe response: %w", err)
	}
	return fmt.Errorf("%s ended without answering %s. Check the vibe-app-server installation.", AppServerBinary, method)
}
