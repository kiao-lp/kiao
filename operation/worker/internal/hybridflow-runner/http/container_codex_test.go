package runnerhttp

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
	"kiao/worker/internal/core/access"
	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/conversations"
	"kiao/worker/internal/hybridflow-runner/playback"
	"kiao/worker/internal/hybridflow-runner/turns"
	"kiao/worker/internal/hybridflow-runner/turns/events"
)

// Only the provider is scripted. The installed Codex CLI interprets the tool
// call, spawns native Git and writes/reads its real session rollout.
//
//go:embed testdata/container-codex/probe.mjs
var scopedMCP []byte

type fixtureResponses struct {
	command   string
	shellOnly bool
	calls     atomic.Int32
}

func (*fixtureResponses) Check(containerexec.Grant) error { return nil }
func (f *fixtureResponses) Execute(ctx context.Context, _ containerexec.Grant, req io.Reader, out io.Writer) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	var body map[string]any
	if err := json.NewDecoder(req).Decode(&body); err != nil {
		return err
	}
	n := f.calls.Add(1)

	event := func(kind string, fields map[string]any) {
		fields["type"] = kind
		b, _ := json.Marshal(fields)
		fmt.Fprintf(out, "data: %s\n\n", b)
	}
	id := fmt.Sprintf("resp_%d", n)
	event("response.created", map[string]any{"response": map[string]any{"id": id, "status": "in_progress"}})
	var item map[string]any
	if n == 1 {
		args, _ := json.Marshal(map[string]string{"cmd": f.command})
		item = map[string]any{"id": "fc_1", "type": "function_call", "call_id": "call_1", "name": "exec_command", "arguments": string(args), "status": "completed"}
	} else if n == 2 && !f.shellOnly {
		item = map[string]any{"id": "fc_2", "type": "function_call", "call_id": "call_2", "namespace": "mcp__proof", "name": "check", "arguments": "{}", "status": "completed"}
	} else {
		item = map[string]any{"id": "msg_1", "type": "message", "role": "assistant", "content": []map[string]string{{"type": "output_text", "text": "verified"}}, "status": "completed"}
	}
	event("response.output_item.done", map[string]any{"output_index": 0, "item": item})
	event("response.completed", map[string]any{"response": map[string]any{"id": id, "status": "completed", "output": []any{item}}})
	return nil
}

func TestDockerCodexConversation(t *testing.T) {
	image := os.Getenv("KIAO_TEST_CODEX_IMAGE")
	if image == "" {
		t.Skip("set KIAO_TEST_CODEX_IMAGE to a pinned Git and Codex image")
	}
	reader, key := gitFixtureKey(t)
	host, _ := gitFixtureKey(t)
	remote := startGitTestServer(t, host, map[string]string{ssh.FingerprintSHA256(reader.PublicKey()): "reader"})
	origin := "ssh://git@" + remote.listener.Addr().String()
	git := containerexec.Grant{Operation: containerexec.Operation{Transport: "git-ssh", Destination: origin, Resource: "/team/project.git", Method: "read"}, Credential: "GIT_SSH.codex-test"}
	infer := containerexec.Grant{Operation: containerexec.Operation{Transport: containerexec.ResponsesTransport, Destination: "https://api.openai.com", Resource: "/v1/responses", Method: "POST"}, Credential: containerexec.ResponsesCredential}
	profile := containerexec.Profile{ID: "coding", Image: image, Mounts: []containerexec.Mount{
		{Source: "/out", Target: "/workspace/review", Access: "rw"},
		{Source: "/docs", Target: "/workspace/docs", Access: "ro"},
	}, Channels: []containerexec.Grant{git, infer}}
	rt := dockerScript(t, profile)
	if err := rt.cfg.Credentials.Import(git.Credential, credentials.Values{URL: origin + git.Resource, Secret: key, HostKey: strings.TrimSpace(string(ssh.MarshalAuthorizedKey(host.PublicKey())))}, false); err != nil {
		t.Fatal(err)
	}
	uploads, err := conversations.NewAttachmentStore(filepath.Join(rt.cfg.StatePath, "uploads"))
	if err != nil {
		t.Fatal(err)
	}
	rt.hub.Attachments = uploads
	attached, err := uploads.Save("scope.txt", strings.NewReader("attached input"))
	if err != nil {
		t.Fatal(err)
	}
	// The native command is interpreted by the real harness. An unexpected
	// grant or missing resource prevents it from writing the success witness.
	command := fmt.Sprintf(`set -eu
test "$(id -u)" = 65534
test "$PWD" = /workspace/review
test "$(cat ./source)" = granted
test ! -e /workspace/.kiao-config
test ! -e "$CODEX_HOME/auth.json"
test "$(cat %s/%s)" = "attached input"
test ! -w %s/%s
if (echo denied > /workspace/docs/source) 2>/dev/null; then exit 1; fi
if git ls-remote %s/ungranted.git >/dev/null 2>&1; then exit 1; fi
git ls-remote %s%s refs/heads/main > ./proof`, containerexec.AttachmentDir, attached.ID, containerexec.AttachmentDir, attached.ID, origin, origin, git.Resource)
	fixture := &fixtureResponses{command: command}
	rt.cfg.Containers.Transports[containerexec.ResponsesTransport] = fixture
	revision, err := rt.cfg.ContainerRevision("codex", profile.ID)
	if err != nil {
		t.Fatal(err)
	}
	lock := []byte("lockfile_version: 1\n")
	draftID := strings.Repeat("A", 26)
	version := boards.ManagedAgentVersion{AgentID: "coding-agent", Name: "Coder", DraftID: draftID, LockDigest: fmt.Sprintf("%x", sha256.Sum256(lock)), Harness: "codex", Model: "gpt-5.1-codex"}
	draft := &boards.DraftAgentPackage{Agent: version, Package: boards.AgentPackage{Format: "apm-deployment-v1", Project: "deployment", DraftID: draftID, Files: map[string][]byte{
		"deployment/apm.lock.yaml":                                  lock,
		"deployment/.mcp.json":                                      []byte(`{"mcpServers":{"proof":{"command":"kiao-mcp-proof"}}}`),
		"deployment/apm_modules/local/mcp-proof/apm.yml":            []byte("name: mcp-proof\n"),
		"deployment/apm_modules/local/mcp-proof/runtime/server.mjs": scopedMCP,
		"deployment/.agents/skills/proof/SKILL.md":                  []byte("---\ndescription: Profile skill\n---\n"),
	}}}
	t.Cleanup(func() {
		filepath.WalkDir(filepath.Join(rt.cfg.StatePath, "agentic-packages"), func(path string, e os.DirEntry, err error) error {
			if err == nil && e.IsDir() {
				return os.Chmod(path, 0700)
			}
			return err
		})
	})
	if err := boards.InstallDraftAgentPackage(rt.cfg.StatePath, rt.cfg.NodeBinary, "http://127.0.0.1:"+rt.cfg.Port, draft); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{"docs", "out"} {
		if err := os.WriteFile(filepath.Join(rt.root, dir, "source"), []byte("granted"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink("../docs/source", filepath.Join(rt.root, "out", "escape")); err != nil {
		t.Fatal(err)
	}
	card := boards.FlowNode{ID: "review", Type: "ai", ContainerProfile: profile.ID, Settings: boards.FlowNodeSettings{Folder: "/out", Permission: "bypassPermissions", Effort: "low"}}
	selection := playback.PlayAgent{Harness: "codex", Model: version.Model, Snapshot: &version}
	chain := &playback.ChainRun{Id: "codex-fixture", Handle: "review", Owner: access.AnonymousIdentity}
	makeConversation := func() string {
		t.Helper()
		id, err := rt.runner.ConversationFor(chain, card, selection, "Codex review")
		if err != nil {
			t.Fatal(err)
		}
		cleanCodexVolume(t, id)
		return id
	}
	id := makeConversation()
	meta, err := rt.convs.Get(id)
	if err != nil || meta.ContainerProfile != card.ContainerProfile || meta.ContainerRevision != revision || meta.ContainerWorkspace != filepath.Join(rt.root, "out") {
		t.Fatal("the task did not pin the profile and working directory")
	}
	client := events.NewClient(codexTestConnection{}, "owner")
	t.Cleanup(func() { rt.hub.Subscriptions.UnsubscribeAll(client); client.Close() })
	run := func(prompt string, attachments ...string) {
		t.Helper()
		rt.hub.HandlePrompt(client, access.AnonymousIdentity, turns.Command{ConversationID: meta.ID, Prompt: prompt, Attachments: attachments})
		job := rt.hub.GetJob(meta.ID)
		if job == nil {
			t.Fatal("no container turn was started")
		}
		select {
		case <-job.Settled:
		case <-time.After(60 * time.Second):
			rt.hub.StopProcess(meta.ID, "test")
			t.Fatal("Codex timed out")
		}
		current, err := rt.convs.Get(meta.ID)
		if err != nil || current.LastExitCode == nil || *current.LastExitCode != 0 {
			records, _ := rt.convs.Messages(meta.ID)
			t.Fatalf("Codex failed (%v): %+v", err, records[len(records)-1])
		}
	}
	run("Check the repository in the profile.", attached.ID)
	proof, err := os.ReadFile(filepath.Join(rt.root, "out", "proof"))
	if err != nil || !strings.Contains(string(proof), "refs/heads/main") {
		t.Fatalf("native Git result %q: %v", proof, err)
	}
	uid, err := os.ReadFile(filepath.Join(rt.root, "out", "mcp-uid"))
	if err != nil || string(uid) != "65534" {
		messages, _ := rt.convs.Messages(meta.ID)
		t.Fatalf("packaged MCP failed: %v, blocks %+v", err, messages[len(messages)-1].Blocks)
	}
	first, _ := rt.convs.Get(meta.ID)
	run("Continue in the same session.")
	second, _ := rt.convs.Get(meta.ID)
	if first.SessionID == "" || second.SessionID != first.SessionID || fixture.calls.Load() < 3 {
		t.Fatal("Codex did not resume its native session")
	}
	compressCodexJournal(t, image, meta.ID, first.SessionID)
	run("Continue from the compressed history.")
	third, _ := rt.convs.Get(meta.ID)
	if third.SessionID != first.SessionID {
		t.Fatal("Codex did not resume the compressed session")
	}

	profile.Mounts[0].Access = "ro"
	saveContainerProfile(t, rt, profile)
	_, refusal := rt.hub.StartTurnFor(nil, access.AnonymousIdentity, turns.TurnRequest{ConversationID: meta.ID, Prompt: "Continue with changed rights"})
	if refusal == nil || refusal.Code != "profile_unavailable" {
		t.Fatalf("changed profile: %+v", refusal)
	}
	// A manual Stop cancels even a request blocked inside the provider. A fresh
	// conversation is needed for the shortened deadline, which changes the profile revision.
	for _, reason := range []string{"stop", "timeout", "error"} {
		t.Run(reason, func(t *testing.T) {
			profile.Mounts[0].Access = "rw"
			profile.TurnTimeoutSeconds = 0
			if reason == "timeout" {
				profile.TurnTimeoutSeconds = 12
			}
			saveContainerProfile(t, rt, profile)
			waiting := &waitingProvider{fail: reason == "error", started: make(chan struct{}), finished: make(chan struct{})}
			rt.cfg.Containers.Transports[containerexec.ResponsesTransport] = waiting
			id := makeConversation()
			job, no := rt.hub.StartTurnFor(nil, access.AnonymousIdentity, turns.TurnRequest{ConversationID: id, Prompt: "Wait for the provider."})
			if no != nil {
				t.Fatalf("start refused: %+v", no)
			}
			defer rt.hub.StopProcess(id, "test cleanup")
			select {
			case <-waiting.started:
			case <-time.After(20 * time.Second):
				t.Fatal("provider did not start")
			}
			if rt.hub.TurnTokens.Count() != 0 {
				t.Error("the isolated agent received a worker turn token")
			}
			if reason == "stop" {
				rt.hub.StopProcess(id, "test stop")
			}
			select {
			case <-job.Settled:
			case <-time.After(25 * time.Second):
				t.Fatal("execution did not settle")
			}
			select {
			case <-waiting.finished:
			default:
				t.Fatal("delegation outlived the turn")
			}
			if dirs, err := filepath.Glob(filepath.Join(rt.root, ".kiao-execution-*")); err != nil || len(dirs) != 0 {
				t.Fatalf("execution sockets remain: %v, %v", dirs, err)
			}
		})
	}

}

func compressCodexJournal(t *testing.T, image, conversation, session string) {
	t.Helper()
	volumes, err := exec.Command("docker", "volume", "ls", "-q", "--filter", "label=kiao.codex.conversation="+conversation).Output()
	if err != nil || len(strings.Fields(string(volumes))) != 1 {
		t.Fatalf("locate the conversation volume: %s (%v)", volumes, err)
	}
	const script = `
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const sessions = '/history/sessions';
const suffix = '-' + process.argv[1] + '.jsonl';
const files = fs.readdirSync(sessions, { recursive: true }).filter(name => name.endsWith(suffix));
if (files.length !== 1) throw new Error('expected one plain Codex journal');
const journal = path.join(sessions, files[0]);
fs.writeFileSync(journal + '.zst', zlib.zstdCompressSync(fs.readFileSync(journal)), { mode: 0o600 });
fs.unlinkSync(journal);
`
	cmd := exec.Command("docker", "run", "--rm", "--pull=never", "--network=none", "--user", containerexec.User,
		"--mount", "type=volume,source="+strings.TrimSpace(string(volumes))+",target=/history",
		"--entrypoint", "node", image, "-e", script, session)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("compress the Codex journal: %s (%v)", out, err)
	}
}

func cleanCodexVolume(t *testing.T, id string) { cleanAgentVolume(t, "codex", id) }

func cleanAgentVolume(t *testing.T, harness, id string) {
	t.Cleanup(func() {
		out, err := exec.Command("docker", "volume", "ls", "-q", "--filter", "label=kiao."+harness+".conversation="+id).Output()
		if err != nil {
			t.Error(err)
			return
		}
		for _, v := range strings.Fields(string(out)) {
			if err := exec.Command("docker", "volume", "rm", v).Run(); err != nil {
				t.Error(err)
			}
		}
	})
}

// Keep inference live so Stop and the profile deadline exercise the real socket and process guard.
type waitingProvider struct {
	fail       bool
	begin, end sync.Once
	started    chan struct{}
	finished   chan struct{}
}

func (*waitingProvider) Check(containerexec.Grant) error { return nil }
func (p *waitingProvider) Execute(ctx context.Context, _ containerexec.Grant, _ io.Reader, _ io.Writer) error {
	p.begin.Do(func() { close(p.started) })
	defer p.end.Do(func() { close(p.finished) })
	if p.fail {
		return errors.New("private provider diagnostic")
	}
	<-ctx.Done()
	return ctx.Err()
}

type codexTestConnection struct{}

func (codexTestConnection) WriteJSON(any) error { return nil }
func (codexTestConnection) Ping() error         { return nil }
func (codexTestConnection) Close() error        { return nil }
