package main

import (
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestInstanceRejectsPartialRegistryAndHealthData(t *testing.T) {
	path := filepath.Join(t.TempDir(), "instance.json")
	for _, data := range []string{
		`{"root":"/docs","webPort":48400,`,
		`{"root":"/docs","webPort":48400,"pid":"bad","workerPid":true}`,
	} {
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		if _, ok := readInstance(path); ok {
			t.Fatal("accepted an invalid registry entry")
		}
	}
	if err := os.WriteFile(path, []byte(`{"root":"/docs","webPort":48400}`), 0600); err != nil {
		t.Fatal(err)
	}
	i, ok := readInstance(path)
	if !ok || i.Root != "/docs" || i.WebPort != 48400 {
		t.Fatal("could not read the valid registry entry")
	}
	for _, tc := range []struct {
		body string
		want bool
	}{
		{`{"service":"kiao","root":"/docs"}`, true},
		{`{"service":1,"root":false}`, false},
		{`{"service":"kiao","root":"/docs"`, false},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = w.Write([]byte(tc.body))
		}))
		i.WebPort = server.Listener.Addr().(*net.TCPAddr).Port
		got := i.serving()
		server.Close()
		if got != tc.want {
			t.Errorf("serving with %s = %v, want %v", tc.body, got, tc.want)
		}
	}
}

func TestWorkerStatePathFollowsCanonicalRoot(t *testing.T) {
	base := t.TempDir()
	stateBase := filepath.Join(base, "state")
	t.Setenv("XDG_STATE_HOME", stateBase)
	t.Setenv(workerStateEnv, "")

	first := filepath.Join(base, "first", "checkout")
	second := filepath.Join(base, "second", "checkout")
	for _, folder := range []string{first, second} {
		if err := os.MkdirAll(folder, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	alias := filepath.Join(base, "linked")
	if err := os.Symlink(first, alias); err != nil {
		t.Fatal(err)
	}

	pathFor := func(path string) string {
		t.Helper()
		root, err := resolveRoot(path)
		if err != nil {
			t.Fatal(err)
		}
		state, err := workerStatePath(root)
		if err != nil {
			t.Fatal(err)
		}
		return state
	}
	state := pathFor(first)
	if got := filepath.Dir(state); got != filepath.Join(stateBase, "kiao", "stores") {
		t.Fatalf("state parent = %q", got)
	}
	if got := pathFor(alias); got != state {
		t.Fatalf("alias selected %q, want %q", got, state)
	}
	if got := pathFor(second); got == state {
		t.Fatalf("homonymous checkout selected the same state %q", state)
	}
	explicit := filepath.Join(base, "previous-state")
	t.Setenv(workerStateEnv, explicit)
	if got := pathFor(second); got != explicit {
		t.Fatalf("override selected %q, want %q", got, explicit)
	}

	t.Setenv(workerStateEnv, "")
	t.Setenv("XDG_STATE_HOME", "")
	home := filepath.Join(base, "home")
	t.Setenv("HOME", home)
	if got := filepath.Dir(pathFor(first)); got != filepath.Join(home, ".local", "state", "kiao", "stores") {
		t.Fatalf("default state parent = %q", got)
	}
}
