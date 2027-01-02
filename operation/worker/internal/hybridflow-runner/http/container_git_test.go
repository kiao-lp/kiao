package runnerhttp

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/terminals"
)

func gitFixtureKey(t *testing.T) (ssh.Signer, string) {
	t.Helper()
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	key, err := ssh.MarshalPrivateKey(private, "")
	if err != nil {
		t.Fatal(err)
	}
	return signer, string(pem.EncodeToMemory(key))
}

type gitTestServer struct {
	listener net.Listener
	config   *ssh.ServerConfig
	repo     string
	mu       sync.Mutex
	calls    []string
	auth     int
	hold     *gitSessionProbe
}

type gitSessionProbe struct{ opened, closed chan struct{} }

func gitFixtureCommand(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v: %s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

// Each test identity is restricted independently by the remote. Only the two
// native pack services can run, against the fixture repository.
func startGitTestServer(t *testing.T, host ssh.Signer, keys map[string]string) *gitTestServer {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	s := &gitTestServer{listener: listener, repo: filepath.Join(t.TempDir(), "project.git")}
	gitFixtureCommand(t, t.TempDir(), "init", "--bare", "-b", "main", s.repo)
	dir := t.TempDir()
	gitFixtureCommand(t, dir, "init", "-b", "main")
	payload := make([]byte, 192<<10)
	if _, err := rand.Read(payload); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "payload"), payload, 0600); err != nil {
		t.Fatal(err)
	}
	gitFixtureCommand(t, dir, "add", "payload")
	gitFixtureCommand(t, dir, "-c", "user.name=Fixture", "-c", "user.email=git@example.com", "commit", "-m", "initial")
	gitFixtureCommand(t, dir, "push", s.repo, "main")
	gitFixtureCommand(t, dir, "switch", "-c", "updates")
	gitFixtureCommand(t, dir, "-c", "user.name=Fixture", "-c", "user.email=git@example.com", "commit", "--allow-empty", "-m", "fetched")
	gitFixtureCommand(t, dir, "push", s.repo, "updates")
	gitFixtureCommand(t, dir, "clone", "--bare", s.repo, filepath.Join(filepath.Dir(s.repo), "other.git"))
	s.config = &ssh.ServerConfig{PublicKeyCallback: func(c ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
		s.mu.Lock()
		s.auth++
		s.mu.Unlock()
		role, ok := keys[ssh.FingerprintSHA256(key)]
		if c.User() != "git" || !ok {
			return nil, errors.New("unknown identity")
		}
		return &ssh.Permissions{Extensions: map[string]string{"role": role}}, nil
	}}
	s.config.AddHostKey(host)
	var serving sync.WaitGroup
	serving.Go(func() {
		for {
			socket, err := listener.Accept()
			if err != nil {
				return
			}
			serving.Go(func() { s.serve(socket) })
		}
	})
	t.Cleanup(func() { listener.Close(); serving.Wait() })
	return s
}

func (s *gitTestServer) serve(socket net.Conn) {
	defer socket.Close()
	socket.SetDeadline(time.Now().Add(30 * time.Second))
	conn, channels, requests, err := ssh.NewServerConn(socket, s.config)
	if err != nil {
		return
	}
	defer conn.Close()
	go ssh.DiscardRequests(requests)
	role := conn.Permissions.Extensions["role"]
	for ch := range channels {
		if ch.ChannelType() != "session" {
			ch.Reject(ssh.Prohibited, "session required")
			continue
		}
		session, requests, err := ch.Accept()
		if err != nil {
			return
		}
		for req := range requests {
			var call struct{ Command string }
			if req.Type != "exec" || ssh.Unmarshal(req.Payload, &call) != nil {
				req.Reply(false, nil)
				continue
			}
			s.mu.Lock()
			s.calls = append(s.calls, role+" "+call.Command)
			hold := s.hold
			s.mu.Unlock()
			program := ""
			switch call.Command {
			case "git-upload-pack '/team/project.git'":
				program = "git-upload-pack"
			case "git-receive-pack '/team/project.git'":
				if role == "writer" {
					program = "git-receive-pack"
				}
			}
			req.Reply(program != "", nil)
			if program != "" {
				if hold != nil {
					close(hold.opened)
					conn.Wait()
					close(hold.closed)
					return
				}
				cmd := exec.Command(program, s.repo)
				cmd.Stdout, cmd.Stderr = session, session.Stderr()
				input, err := cmd.StdinPipe()
				if err != nil {
					session.Close()
					return
				}
				go func() {
					io.Copy(input, session)
					input.Close()
				}()
				var code uint32
				if cmd.Run() != nil {
					code = 1
				}
				session.SendRequest("exit-status", false, ssh.Marshal(struct{ Code uint32 }{code}))
			}
			break
		}
		session.Close()
	}
}

func TestDockerDelegatedGit(t *testing.T) {
	if os.Getenv("KIAO_TEST_CONTAINER_EXEC") != "1" {
		t.Skip("requires the probe and pinned Git image on a local Docker engine")
	}
	t.Setenv("GIT_CONFIG_GLOBAL", "/dev/null")
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	t.Setenv("GIT_CONFIG_PARAMETERS", "")
	reader, readKey := gitFixtureKey(t)
	writer, writeKey := gitFixtureKey(t)
	host, _ := gitFixtureKey(t)
	remote := startGitTestServer(t, host, map[string]string{
		ssh.FingerprintSHA256(reader.PublicKey()): "reader", ssh.FingerprintSHA256(writer.PublicKey()): "writer",
	})
	origin := "ssh://git@" + remote.listener.Addr().String()
	const repo = "/team/project.git"
	const readID, writeID = "GIT_SSH.read", "GIT_SSH.publish"
	read := containerexec.Grant{Operation: containerexec.Operation{Transport: containerexec.GitSSHTransport, Destination: origin, Resource: repo, Method: "read"}, Credential: readID}
	write := read
	write.Method, write.Credential = "write", writeID
	p := containerexec.Profile{ID: "reports", Image: "golang@sha256:47667934874913a449b96faa7ef4777fa285d9ec29126ee80ed61c45b7cccf0e",
		Mounts: []containerexec.Mount{{Folder: "out", Access: "rw"}}, Channels: []containerexec.Grant{read}}
	rt := dockerScript(t, p)
	catalog := credentials.Catalog{Store: rt.cfg.Credentials}
	save := func(id string, patch credentials.Patch) {
		t.Helper()
		req, err := catalog.Find(id)
		if err != nil {
			t.Fatal(err)
		}
		if err := catalog.Update(req, patch); err != nil {
			t.Fatal(err)
		}
	}
	hostKey := string(ssh.MarshalAuthorizedKey(host.PublicKey()))
	save(readID, credentials.Patch{URL: new(origin + repo), Secret: &readKey, HostKey: &hostKey})
	save(writeID, credentials.Patch{URL: new(origin + repo), Secret: &writeKey, HostKey: &hostKey, AllowGitPush: new(true)})
	catalog.Procedures = map[string]credentials.Procedure{"git-read": {Run: rt.cfg.Credentials.TestGit}}
	if err := catalog.Check(t.Context(), credentials.GitKey("read")); err != nil {
		t.Fatalf("Credential Store read test: %v", err)
	}
	play := func(script string, want string) {
		t.Helper()
		saveContainerProfile(t, rt, p)
		rt.editFlowNode("script", func(n *boards.FlowNode) { n.Script = "set -eu\nhostname > out/container\n" + script })
		rt.play("script")
		rt.waitIdle()
		logs := scriptRunLogs(t, rt)
		if len(logs) != 1 {
			t.Fatalf("expected one script log, got %d", len(logs))
		}
		session, err := rt.runner.Terminals.Get(logs[0].TerminalID)
		if err != nil {
			t.Fatal(err)
		}
		transcript, err := session.Read(0)
		if err != nil {
			t.Fatal(err)
		}
		for _, value := range []string{"PRIVATE KEY-----", strings.Split(readKey, "\n")[1], strings.Split(writeKey, "\n")[1]} {
			if strings.Contains(string(transcript.Data)+logs[0].Stderr+logs[0].Stdout, value) {
				t.Fatal("private key in terminal or run log")
			}
		}
		if logs[0].ExitCode == nil || *logs[0].ExitCode != 0 || strings.TrimSpace(logs[0].Stdout) != want {
			t.Fatalf("Git System Script: %+v", logs)
		}
		assertContainerGone(t, rt, "container")
	}
	calls := func(want ...string) {
		t.Helper()
		remote.mu.Lock()
		defer remote.mu.Unlock()
		if !slices.Equal(remote.calls, want) {
			t.Fatalf("remote commands %q, expected %q", remote.calls, want)
		}
		remote.calls = nil
	}
	play(fmt.Sprintf(`test "$(id -u)" = 65534
test ! -e "$HOME/.ssh"
test -z "${SSH_AUTH_SOCK+x}"
test ! -e .kiao-config
test -x /run/kiao/git-ssh
test -S "$KIAO_CHANNEL_SOCKET"
if env | grep -q 'PRIVATE KEY'; then exit 8; fi
git clone --quiet --single-branch '%s' /tmp/clone
cd /tmp/clone
test "$(wc -c < payload)" -eq 196608
git fetch --quiet origin updates
test "$(git show -s --format=%%s FETCH_HEAD)" = fetched
if git push origin FETCH_HEAD:refs/heads/delivered; then exit 9; fi
if git ls-remote '%s/team/other.git'; then exit 10; fi
echo read`, origin+repo, origin), "read")
	const upload = "reader git-upload-pack '/team/project.git'"
	const receive = " git-receive-pack '/team/project.git'"
	calls(upload, upload, upload)

	// An agent uses the same profile from its own project subfolder.
	engine := rt.cfg.Containers
	rev, err := engine.Revision(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	folder := filepath.Join(rt.root, "agent-project")
	if err := os.MkdirAll(filepath.Join(folder, "out"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(filepath.Join(folder, "out"), 0777); err != nil {
		t.Fatal(err)
	}
	var refs bytes.Buffer
	request := containerexec.Request{ProfileID: p.ID, Revision: rev, WorkingDir: folder,
		Command: []string{"/usr/bin/git", "ls-remote", origin + repo, "HEAD"}, Stdout: &refs}
	child, err := engine.Start(t.Context(), request)
	if err != nil {
		t.Fatal(err)
	}
	if code, err := child.Wait(); err != nil || code != 0 || refs.String() != gitFixtureCommand(t, remote.repo, "rev-parse", "HEAD")+"\tHEAD\n" {
		t.Fatalf("agent Git command exit %d, error %v, refs %q", code, err, refs.String())
	}
	calls(upload)

	hold := &gitSessionProbe{make(chan struct{}), make(chan struct{})}
	remote.mu.Lock()
	remote.hold = hold
	remote.mu.Unlock()
	child, err = engine.Start(t.Context(), request)
	if err != nil {
		t.Fatal(err)
	}
	defer child.Stop()
	select {
	case <-hold.opened:
	case <-time.After(5 * time.Second):
		t.Fatal("agent never opened the remote pack service")
	}
	child.Stop()
	if _, err := child.Wait(); err == nil {
		t.Fatal("agent reported success after Stop")
	}
	select {
	case <-hold.closed:
	case <-time.After(3 * time.Second):
		t.Fatal("remote SSH session survived the execution")
	}
	remote.mu.Lock()
	remote.hold = nil
	remote.mu.Unlock()
	calls(upload)

	p.Channels = []containerexec.Grant{read, write}
	clone := fmt.Sprintf("git clone --quiet --single-branch -b updates '%s' /tmp/clone\ncd /tmp/clone\n", origin+repo)
	play(clone+`head -c 196608 /dev/urandom > published
git add published
git -c user.name=Fixture -c user.email=git@example.com commit -qm published
git push origin HEAD:refs/heads/delivered
git rev-parse HEAD > /workspace/out/pushed
echo pushed`, "pushed")
	calls(upload, "writer"+receive)
	pushed, err := os.ReadFile(filepath.Join(rt.root, "out", "pushed"))
	if err != nil || gitFixtureCommand(t, remote.repo, "rev-parse", "delivered") != strings.TrimSpace(string(pushed)) ||
		gitFixtureCommand(t, remote.repo, "cat-file", "-s", "delivered:published") != "196608" {
		t.Fatal("the remote did not receive the new commit and blob")
	}

	rootProfile := containerexec.Profile{ID: "build-and-push", Image: p.Image, Channels: []containerexec.Grant{write},
		Mounts: []containerexec.Mount{{Source: "/", Target: "/workspace", Access: "rw"}}}
	if os.Geteuid() == 0 {
		// The fallback UID needs access even when the suite runs as root.
		if err := os.Chmod(rt.root, 0777); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := engine.SaveProfile(rootProfile, nil); err != nil {
		t.Fatal(err)
	}
	reply := postRootProfileTerminal(t, rt, rootProfile.ID)
	var info terminals.Info
	if reply.Code != http.StatusCreated || json.Unmarshal(reply.Body.Bytes(), &info) != nil {
		t.Fatalf("open build terminal: %d %s", reply.Code, reply.Body.String())
	}
	shell, err := rt.runner.Terminals.Get(info.ID)
	if err != nil {
		t.Fatal(err)
	}
	buildAndPush := fmt.Sprintf(`test "$PWD" = /workspace
hostname > out/build-terminal
git init -q
printf "package main\nfunc main() {}\n" > main.go
CGO_ENABLED=0 /usr/local/go/bin/go build -buildvcs=false -o built main.go
./built
git add main.go
git -c user.name=Fixture -c user.email=git@example.com commit -qm built
git push "%s" HEAD:refs/heads/built`, origin+repo)
	if err := shell.Input("sh -ec '" + buildAndPush + "'\nexit $?\n"); err != nil {
		t.Fatal(err)
	}
	rt.waitFor("build terminal exit", func() bool { out, _ := shell.Read(0); return !out.Shell })
	if gitFixtureCommand(t, remote.repo, "branch", "--list", "built") == "" {
		transcript, _ := shell.Read(0)
		t.Fatalf("build terminal did not push the commit: %s", transcript.Data)
	}
	if gitFixtureCommand(t, remote.repo, "show", "built:main.go") != "package main\nfunc main() {}" {
		t.Fatal("the remote did not receive the terminal's build source")
	}
	calls("writer" + receive)
	assertContainerGone(t, rt, "build-terminal")

	// The worker now permits this request, but the service still restricts the read key.
	save(readID, credentials.Patch{AllowGitPush: new(true)})
	p.Channels[1].Credential = readID
	play(clone+"if git push origin HEAD:refs/heads/refused; then exit 11; fi\necho refused", "refused")
	calls(upload, "reader"+receive)
	if gitFixtureCommand(t, remote.repo, "branch", "--list", "refused") != "" {
		t.Fatal("read identity wrote a remote ref")
	}

	p.Channels = []containerexec.Grant{read}
	p.Channels[0].Resource = "/team/other.git"
	save(readID, credentials.Patch{URL: new(origin + "/team/other.git")})
	play(fmt.Sprintf("if git ls-remote '%s/team/other.git'; then exit 12; fi\necho refused", origin), "refused")
	calls("reader git-upload-pack '/team/other.git'")

	p.Channels = []containerexec.Grant{read}
	save(readID, credentials.Patch{URL: new(origin + repo), HostKey: new(string(ssh.MarshalAuthorizedKey(writer.PublicKey())))})
	remote.mu.Lock()
	before := remote.auth
	remote.mu.Unlock()
	play(fmt.Sprintf("if git ls-remote '%s'; then exit 12; fi\necho refused", origin+repo), "refused")
	calls()
	remote.mu.Lock()
	defer remote.mu.Unlock()
	if remote.auth != before {
		t.Fatal("client attempted user authentication against an unexpected host key")
	}
}
