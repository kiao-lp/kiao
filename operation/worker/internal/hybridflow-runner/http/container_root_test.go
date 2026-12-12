package runnerhttp

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/terminals"
)

func TestDockerDCMSRoot(t *testing.T) {
	for _, access := range []string{"ro", "rw"} {
		t.Run(access, func(t *testing.T) {
			p := containerexec.Profile{ID: "reports", Image: "golang@sha256:47667934874913a449b96faa7ef4777fa285d9ec29126ee80ed61c45b7cccf0e",
				Mounts: []containerexec.Mount{{Source: "/", Target: "/workspace", Access: access}}}
			rt := dockerScript(t, p)
			if access == "rw" && os.Geteuid() != 0 {
				if err := os.Chmod(rt.root, 0700); err != nil {
					t.Fatal(err)
				}
			}
			engine := rt.cfg.Containers
			git := disposableCheckout(t, rt.root)
			native := t.TempDir()
			mustWrite(t, filepath.Join(native, "auth.json"), "native fixture")
			engine.PrivatePaths = append(engine.PrivatePaths, native)
			mustWrite(t, filepath.Join(rt.cfg.StatePath, "private-state"), "state fixture")

			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/report" || r.Header.Get("Authorization") != "Bearer service-fixture" {
					w.WriteHeader(http.StatusUnauthorized)
					return
				}
				w.WriteHeader(http.StatusNoContent)
			}))
			defer upstream.Close()
			op := containerexec.Operation{Transport: "http-status", Destination: upstream.URL, Resource: "/report", Method: "GET"}
			if err := rt.cfg.Credentials.Put(credentials.Hybridflow, credentials.Values{URL: upstream.URL, Secret: "service-fixture"}); err != nil {
				t.Fatal(err)
			}
			shell := p
			shell.ID = "shell"
			shell.Channels = []containerexec.Grant{{Operation: op, Credential: credentials.Hybridflow}}
			if _, err := engine.SaveProfile(shell, nil); err != nil {
				t.Fatal(err)
			}
			reply := postRootProfileTerminal(t, rt, shell.ID)
			var info terminals.Info
			if reply.Code != http.StatusCreated || json.Unmarshal(reply.Body.Bytes(), &info) != nil {
				t.Fatalf("create root terminal: %d %s", reply.Code, reply.Body.String())
			}
			session, err := rt.runner.Terminals.Get(info.ID)
			if err != nil {
				t.Fatal(err)
			}
			wire, _ := json.Marshal(op)
			terminalMode := `if touch terminal-proof 2>/dev/null; then exit 9; fi`
			if access == "rw" {
				uid := os.Geteuid()
				if uid == 0 {
					uid = 65534
				}
				terminalMode = fmt.Sprintf(`test "$(id -u)" = %d && touch terminal-proof`, uid)
			}
			terminalChecks := strings.Join([]string{
				`test "$PWD" = /workspace`, `test -f tracked.md`, `test -d .git`, `test -S /run/kiao/channel.sock`,
				terminalMode,
				fmt.Sprintf(`response=$(curl -fsS --unix-socket "$KIAO_CHANNEL_SOCKET" -d %q http://localhost/delegate)`, string(wire)),
				`test "$response" = "{\"status\":204}"`, `printf "terminal-%s\n" verified`,
			}, "; ")
			if err := session.Input("sh -ec '" + terminalChecks + "'\n"); err != nil {
				t.Fatal(err)
			}
			rt.waitFor("terminal root and channel checks", func() bool {
				out, _ := session.Read(0)
				return strings.Contains(string(out.Data), "\nterminal-verified\r\n")
			})
			controls, err := os.ReadDir(engine.ControlPath)
			if err != nil || len(controls) != 1 {
				t.Fatalf("active terminal controls: %v (%v)", controls, err)
			}
			otherSocket := filepath.Join(engine.ControlPath, controls[0].Name(), "channel.sock")
			if info, err := os.Lstat(otherSocket); err != nil || info.Mode()&os.ModeSocket == 0 {
				t.Fatalf("terminal socket outside DCMS: %v (%v)", info, err)
			}
			for alias, private := range map[string]string{
				"state-link": rt.cfg.StatePath, "vault-link": rt.cfg.Credentials.Directory(), "native-link": native, "channel-link": otherSocket,
			} {
				if err := os.Symlink(private, filepath.Join(rt.root, alias)); err != nil {
					t.Fatal(err)
				}
			}

			rt.editFlowNode("script", func(n *boards.FlowNode) {
				n.Script = `set -eu
test "$PWD" = /workspace
test -f tracked.md
test -d .git
test ! -e .kiao-config
test -z "$(find . -name '.kiao-execution-*' -print)"
test ! -e /var/run/docker.sock
test ! -e /run/kiao/channel.sock
for link in state-link vault-link native-link channel-link; do test -L "$link" && test ! -e "$link" || exit 8; done
git config --global --add safe.directory /workspace
git log -1 --format=%s | grep -qx 'disposable checkout'
git --no-optional-locks status --short | grep -qx ' M tracked.md'
`
				if access == "rw" {
					n.Script += `touch script-proof
git add tracked.md
git update-ref refs/heads/profile-proof HEAD
`
				} else {
					n.Script += `if touch script-proof 2>/dev/null || git add tracked.md 2>/dev/null || git update-ref refs/heads/profile-proof HEAD 2>/dev/null; then exit 9; fi
`
				}
			})
			rt.play("script")
			rt.waitIdle()
			logs := scriptRunLogs(t, rt)
			if len(logs) != 1 || logs[0].ExitCode == nil || *logs[0].ExitCode != 0 {
				t.Fatalf("root profile script: %+v", logs)
			}
			for _, path := range []string{"terminal-proof", "script-proof", ".git/refs/heads/profile-proof"} {
				_, err := os.Stat(filepath.Join(rt.root, path))
				if (access == "rw" && err != nil) || (access == "ro" && !os.IsNotExist(err)) {
					t.Fatalf("%s with %s mount: %v", path, access, err)
				}
			}
			staged := git("diff", "--cached", "--name-only")
			if (access == "rw" && staged != "tracked.md") || (access == "ro" && staged != "") {
				t.Fatalf("staged with %s mount: %q", access, staged)
			}
			if err := session.Input("exit\n"); err != nil {
				t.Fatal(err)
			}
			rt.waitFor("private control cleanup", func() bool {
				entries, err := os.ReadDir(engine.ControlPath)
				return err == nil && len(entries) == 0
			})
		})
	}
}

func disposableCheckout(t *testing.T, root string) func(...string) string {
	t.Helper()
	git := func(args ...string) string {
		t.Helper()
		out, err := exec.Command("git", append([]string{"-C", root}, args...)...).CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	git("init", "-q", "-b", "main")
	tracked := filepath.Join(root, "tracked.md")
	mustWrite(t, tracked, "original\n")
	git("add", "tracked.md")
	git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "commit", "-qm", "disposable checkout")
	mustWrite(t, tracked, "changed\n")
	git("hash-object", "-w", "tracked.md")
	if os.Geteuid() != 0 {
		return git
	}
	// A root-owned checkout uses the fallback UID. Give it writable fixture directories.
	if err := filepath.WalkDir(filepath.Join(root, ".git"), func(path string, entry fs.DirEntry, err error) error {
		if err == nil && entry.IsDir() {
			return os.Chmod(path, 0777)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return git
}

func postRootProfileTerminal(t *testing.T, rt *runnerTest, profile string) *httptest.ResponseRecorder {
	t.Helper()
	revision, err := rt.cfg.Containers.Revision(profile)
	if err != nil {
		t.Fatal(err)
	}
	req := jsonReq(http.MethodPost, containerProfilesURL+"/"+profile+"/terminals", `{}`)
	req.Header.Set("If-Match", strconv.Quote(revision))
	return do(&Service{cfg: rt.cfg, hub: rt.hub, chainRunner: rt.runner}, req)
}

func TestDockerRootProfileWritePermission(t *testing.T) {
	p := containerexec.Profile{ID: "reports", Image: testScriptImage,
		Mounts: []containerexec.Mount{{Source: "/", Target: "/workspace", Access: "rw"}}}
	rt := dockerScript(t, p)
	if err := os.Chmod(rt.root, 0555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Chmod(rt.root, 0755); err != nil {
			t.Error(err)
		}
	})

	reply := postRootProfileTerminal(t, rt, p.ID)
	uid := os.Geteuid()
	if uid == 0 {
		uid = 65534
	}
	if reply.Code != http.StatusUnprocessableEntity ||
		!strings.Contains(reply.Body.String(), fmt.Sprintf(`UID %d cannot create a file in Read-write mount "/workspace"`, uid)) ||
		!strings.Contains(reply.Body.String(), "select Read-only") {
		t.Fatalf("write permission error: %d %s", reply.Code, reply.Body.String())
	}
	engine := rt.cfg.Containers
	if entries, err := os.ReadDir(engine.ControlPath); err != nil || len(entries) != 0 {
		t.Fatalf("controls retained after write permission error: %v (%v)", entries, err)
	}
	if sessions, err := rt.runner.Terminals.List(); err != nil || len(sessions) != 0 {
		t.Fatalf("terminals retained after write permission error: %v (%v)", sessions, err)
	}

	revision, err := engine.Revision(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	p.Mounts[0].Access = "ro"
	if _, err := engine.SaveProfile(p, &revision); err != nil {
		t.Fatal(err)
	}
	if reply := postRootProfileTerminal(t, rt, p.ID); reply.Code != http.StatusCreated {
		t.Fatalf("retry in Read-only: %d %s", reply.Code, reply.Body.String())
	}
}

func TestDockerProfileRejectsUnmappedControls(t *testing.T) {
	rt := dockerScript(t, containerexec.Profile{ID: "reports", Image: testScriptImage,
		Mounts: []containerexec.Mount{{Source: "/", Target: "/workspace/project", Access: "ro"}}})
	e := rt.cfg.Containers
	e.HostControlPath = t.TempDir()
	reply := postRootProfileTerminal(t, rt, "reports")
	if reply.Code != http.StatusUnprocessableEntity || !strings.Contains(reply.Body.String(), containerexec.HostControlPathEnv) ||
		!strings.Contains(reply.Body.String(), e.HostControlPath) {
		t.Fatalf("unmapped execution controls: %d %s", reply.Code, reply.Body.String())
	}
	if entries, err := os.ReadDir(e.ControlPath); err != nil || len(entries) != 0 {
		t.Fatalf("controls retained after rejected mapping: %v (%v)", entries, err)
	}
}
