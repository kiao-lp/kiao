package containerexec

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"time"

	"kiao/worker/internal/core/access"
)

const CodexCommand = "--kiao-container-codex"

func RunCodexHelper() bool {
	if len(os.Args) < 3 || os.Args[1] != CodexCommand {
		return false
	}
	if err := runContainerCodex(os.Args[2], os.Args[3:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		var exit *exec.ExitError
		if errors.As(err, &exit) && exit.ExitCode() > 0 {
			os.Exit(exit.ExitCode())
		}
		os.Exit(1)
	}
	os.Exit(0)
	return true
}

var sessionUUID = regexp.MustCompile(`^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$`)

func runContainerCodex(session string, args []string) error {
	home, err := os.MkdirTemp("/tmp", "codex-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(home)
	sessions := filepath.Join(codexVolumeDir, "sessions")
	if err := os.MkdirAll(sessions, 0700); err != nil {
		return err
	}
	if session != "" {
		if !sessionUUID.MatchString(session) {
			return errors.New("invalid Codex session ID")
		}
		files, err := filepath.Glob(filepath.Join(sessions, "*", "*", "*", "rollout-*-"+session+".jsonl"))
		if err != nil || len(files) != 1 {
			return errors.New("the saved Codex session is unavailable in this conversation")
		}
	}
	if err := os.Symlink(sessions, filepath.Join(home, "sessions")); err != nil {
		return err
	}

	var mounts []resolvedMount
	if err := json.Unmarshal([]byte(os.Getenv("KIAO_CODEX_MOUNTS")), &mounts); err != nil {
		return err
	}
	dir, err := os.Getwd()
	if err != nil {
		return err
	}
	token := access.ContainerTokenPrefix + rand.Text()
	files, err := newContainerFiles(dir, mounts, token)
	if err != nil {
		return err
	}
	defer files.close()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	url := "http://" + listener.Addr().String()
	tr := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", channelSocket)
	}}
	defer tr.CloseIdleConnections()
	// Only this exact inference endpoint crosses the socket. MCP calls are
	// served within the same mount and network namespaces as native commands.
	server := &http.Server{ReadHeaderTimeout: 5 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.RequestURI() != responsesPath {
			files.ServeHTTP(w, r)
			return
		}
		req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, "http://localhost"+responsesPath, r.Body)
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		resp, err := tr.RoundTrip(req)
		if err != nil {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		w.Header().Set("Content-Type", resp.Header.Get("Content-Type"))
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(responseStream{w}, resp.Body)
	})}
	go server.Serve(listener)
	defer server.Close()
	// Keep the shell and every stdio MCP child inside this container. Codex's
	// shell filter would otherwise drop Git's execution-specific SSH helper.
	flags := []string{"-c", `model_provider="kiao"`, "-c", `model_providers.kiao={name="KIAO",wire_api="responses",base_url="` + url + `/v1",supports_websockets=false,request_max_retries=0,stream_max_retries=0}`,
		"-c", `web_search="disabled"`, "-c", `shell_environment_policy.inherit="all"`}
	cmd := exec.Command("codex", append(flags, args...)...)
	cmd.Env = append(os.Environ(), "CODEX_HOME="+home, "WORKER_URL="+url, "KIAO_MCP_ACCESS_TOKEN="+token)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	return cmd.Run()
}
