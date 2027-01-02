package runnerhttp

import (
	"context"
	"encoding/json"
	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/assembly"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	pkgConversations "kiao/worker/internal/hybridflow-runner/conversations"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	claudecli "kiao/worker/internal/hybridflow-runner/harnesses/claude"
	briefing "kiao/worker/internal/hybridflow-runner/harnesses/prompt"
	"kiao/worker/internal/hybridflow-runner/playback"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
	pkgTurns "kiao/worker/internal/hybridflow-runner/turns"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// runnerTest is one runner over a temp store, with a fake `claude` on the path.
type runnerTest struct {
	t       *testing.T
	runner  *playback.ChainRunner
	hub     *pkgTurns.Engine
	convs   *pkgConversations.ConversationStore
	cfg     *runnerconfig.Config
	root    string
	binDir  string
	handle  string
	boards  *memoryBoards
	replies chan string
}

// newRunnerTest builds the runner and the board it plays: `board` is the service-shaped JSON of
// one board, held in memory under the `major` handle, claims included.
func newRunnerTest(t *testing.T, board string) *runnerTest {
	t.Helper()
	convs, cfg := newTurnRegistry(t)
	hub := assembly.NewEngine(cfg, convs)
	var held pkgBoards.BoardContent
	if err := json.Unmarshal([]byte(board), &held); err != nil {
		t.Fatalf("decode the board: %v", err)
	}
	boards := newMemoryBoards(t, map[string]*pkgBoards.BoardContent{"major": &held})
	runner := playback.NewChainRunner(cfg, hub, convs, boards, nil, nil)
	hub.ChainRunner = runner
	// A whole chain in milliseconds. The waits themselves are pinned by the retry test, which reads
	// the moment the run says it will try again rather than sitting through it.
	runner.RetryWait = 10 * time.Millisecond
	runner.ResumeWindow = 300 * time.Millisecond
	// The minute a run leaves past the moment a limit says it lifts. The moment itself is the
	// notice's and is not a clock this end can wind on, so a test that wants a limit waited out in
	// milliseconds writes a notice naming a moment already gone — see the refresh tests.
	runner.RefreshLeeway = 10 * time.Millisecond
	// The grace before the machine goes off is a courtesy to the tabs about to lose their service,
	// and nothing waits on it here. The command itself is nil until a test asks for one — the
	// configuration a test builds names none, so this is belt and braces on the one field in this
	// service that could reach past it.
	runner.ShutdownGrace = time.Millisecond
	runner.Shutdown = nil

	rt := &runnerTest{
		t: t, runner: runner, hub: hub, convs: convs, cfg: cfg,
		root: cfg.DCMSRoot, binDir: t.TempDir(), handle: "major", boards: boards,
	}
	rt.fakeCLI()
	return rt
}

// fakeCLI writes the stand-in for the `claude` binary: it reads the prompt frame off its stdin,
// records it, and answers with whatever events the test has queued for that turn.
//
// A real process rather than a hand-built job, because what these tests are about is the run
// driving a turn to its end — the spawn, the stream, the settling and the transcript record the
// reply is read back from.
func (rt *runnerTest) fakeCLI() {
	rt.t.Helper()
	script := "#!/bin/sh\n" +
		// The trace probes the version during spawn. That probe is not a turn and
		// must not race the real process for the queued responses or turn counter.
		"if [ \"$1\" = \"--version\" ]; then echo 'claude-fixture'; exit 0; fi\n" +
		"dir=$(dirname \"$0\")\n" +
		// What the turn was spawned with, one argument per line: the flags carry the model, the
		// effort and the system prompt, which the prompt frame on stdin says nothing about.
		"printf '%s\\n' \"$@\" >> \"$dir/args.jsonl\"\n" +
		"read -r line\n" +
		"printf '%s\\n' \"$line\" >> \"$dir/prompts.jsonl\"\n" +
		"n=$(cat \"$dir/turn\" 2>/dev/null || echo 1)\n" +
		"echo $((n + 1)) > \"$dir/turn\"\n" +
		`printf '%s\n' '{"type":"system","subtype":"session_state_changed","state":"running"}'` + "\n" +
		"if [ -f \"$dir/events-$n.jsonl\" ]; then cat \"$dir/events-$n.jsonl\"; else cat \"$dir/events.jsonl\"; fi\n" +
		`printf '%s\n' '{"type":"system","subtype":"session_state_changed","state":"idle"}'` + "\n" +
		// Input ends after a result and idle. A fixture with no result waits for Stop.
		"cat > /dev/null\n"
	path := filepath.Join(rt.binDir, "claude-stub")
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		rt.t.Fatal(err)
	}
	rt.hub.Harnesses.Set(harnessapi.HarnessClaude, claudeHarnessAt(rt.cfg, path))
	rt.answers("Done.")
}

// answers queues what the CLI says, one turn per argument; the last one answers every turn after
// it.
func (rt *runnerTest) answers(replies ...string) {
	rt.t.Helper()
	_ = os.Remove(filepath.Join(rt.binDir, "turn"))
	for i, reply := range replies {
		events := reply
		if !strings.HasPrefix(reply, "{") {
			events = rt.textEvents(reply)
		}
		name := "events.jsonl"
		if i < len(replies)-1 {
			name = "events-" + string(rune('1'+i)) + ".jsonl"
		}
		if err := os.WriteFile(filepath.Join(rt.binDir, name), []byte(events), 0o644); err != nil {
			rt.t.Fatal(err)
		}
	}
}

// textEvents is a turn that says one thing and ends, in the CLI's own stream-json.
func (rt *runnerTest) textEvents(text string) string {
	block, _ := json.Marshal(map[string]any{
		"type":    "assistant",
		"message": map[string]any{"content": []any{map[string]any{"type": "text", "text": text}}},
	})
	return `{"type":"system","subtype":"init","session_id":"sess-1"}` + "\n" +
		string(block) + "\n" +
		`{"type":"result","subtype":"success"}` + "\n"
}

// blockEvents is a turn that says several things and ends — one assistant event per block, which is
// how the CLI writes a reply it composes as it goes, and how it puts an API error or a subscription
// limit *after* everything the turn had already said.
func (rt *runnerTest) blockEvents(texts ...string) string {
	out := `{"type":"system","subtype":"init","session_id":"sess-1"}` + "\n"
	for _, text := range texts {
		block, _ := json.Marshal(map[string]any{
			"type":    "assistant",
			"message": map[string]any{"content": []any{map[string]any{"type": "text", "text": text}}},
		})
		out += string(block) + "\n"
	}
	return out + `{"type":"result","subtype":"success"}` + "\n"
}

// invoked is what the CLI was spawned with, every turn's flags in one text: the model, the
// effort and the system prompt travel there rather than in the prompt frame.
func (rt *runnerTest) invoked() string {
	rt.t.Helper()
	data, err := os.ReadFile(filepath.Join(rt.binDir, "args.jsonl"))
	if err != nil {
		return ""
	}
	return string(data)
}

// prompts is what the CLI was actually asked, in order.
func (rt *runnerTest) prompts() []string {
	rt.t.Helper()
	data, err := os.ReadFile(filepath.Join(rt.binDir, "prompts.jsonl"))
	if err != nil {
		return nil
	}
	out := []string{}
	for _, line := range strings.Split(strings.TrimSpace(string(data)), "\n") {
		var frame struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		}
		if json.Unmarshal([]byte(line), &frame) == nil {
			out = append(out, frame.Message.Content)
		}
	}
	return out
}

// powersOff gives the runner a machine to turn off, and hands back the channel that is closed when
// it is asked to — no test turns a real one off, which is the whole reason the runner holds the
// command as a field.
func (rt *runnerTest) powersOff() chan struct{} {
	rt.t.Helper()
	asked := make(chan struct{})
	rt.runner.Shutdown = func() error {
		close(asked)
		return nil
	}
	return asked
}

// wentOff reports whether the machine was asked to go off, giving a run that is ending a moment to
// get round to it.
func (rt *runnerTest) wentOff(asked chan struct{}) bool {
	rt.t.Helper()
	select {
	case <-asked:
		return true
	case <-time.After(2 * time.Second):
		return false
	}
}

// board reads the board back as the store holds it.
func (rt *runnerTest) board() *pkgBoards.BoardContent {
	rt.t.Helper()
	board, err := rt.runner.Boards.Board(rt.handle)
	if err != nil {
		rt.t.Fatalf("read the board back: %v", err)
	}
	return board
}

// play starts a run and fails the test if it is refused.
func (rt *runnerTest) play(flowNodeID string) {
	rt.t.Helper()
	if _, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, flowNodeID, ""); err != nil {
		rt.t.Fatalf("play %s: %v", flowNodeID, err)
	}
}

// liveRuns is every run still playing. An ended run stays in the list, so this is what "is anything
// still going" means here.
func (rt *runnerTest) liveRuns() []*runstate.HarnessChainRunDto {
	rt.t.Helper()
	var out []*runstate.HarnessChainRunDto
	for _, run := range rt.runner.Snapshots() {
		if run.State != playback.ChainRunStateEnded {
			out = append(out, run)
		}
	}
	return out
}

// live is the one run still playing, or nil. Most tests here start one run and ask what it is
// doing; two would make the question meaningless, so it says so rather than picking one.
func (rt *runnerTest) live() *runstate.HarnessChainRunDto {
	rt.t.Helper()
	runs := rt.liveRuns()
	if len(runs) > 1 {
		rt.t.Fatalf("%d runs are live, and this asks about one", len(runs))
	}
	if len(runs) == 0 {
		return nil
	}
	return runs[0]
}

// last is the newest run the runner holds, live or ended — what a test asks after the run is over.
func (rt *runnerTest) last() *runstate.HarnessChainRunDto {
	rt.t.Helper()
	runs := rt.runner.Snapshots()
	if len(runs) == 0 {
		return nil
	}
	return runs[len(runs)-1]
}

// stop ends the live run, which is the one every test that calls this has.
func (rt *runnerTest) stop() {
	rt.t.Helper()
	run := rt.live()
	if run == nil {
		rt.t.Fatal("nothing is playing to stop")
	}
	if err := rt.runner.Stop(run.ID); err != nil {
		rt.t.Fatalf("stop %s: %v", run.ID, err)
	}
}

// waitIdle waits for every run to end. A run that never ends is a failed test, not a hung one.
func (rt *runnerTest) waitIdle() {
	rt.t.Helper()
	rt.waitFor("every run to end", func() bool { return len(rt.liveRuns()) == 0 })
}

// waitState waits for the run to be in one of the states named.
func (rt *runnerTest) waitState(states ...string) *runstate.HarnessChainRunDto {
	rt.t.Helper()
	var run *runstate.HarnessChainRunDto
	rt.waitFor("the run to be "+strings.Join(states, " or "), func() bool {
		run = rt.live()
		if run == nil {
			return false
		}
		for _, state := range states {
			if run.State == state {
				return true
			}
		}
		return false
	})
	return run
}

// waitTurn waits for the run to have a turn actually running, and reports it. The chat is part of
// what it waits for: a run is `playing` from the moment it starts working towards a flow node,
// which is before the conversation it will be played in exists.
func (rt *runnerTest) waitTurn() *runstate.HarnessChainRunDto {
	rt.t.Helper()
	var run *runstate.HarnessChainRunDto
	rt.waitFor("a turn to be running", func() bool {
		run = rt.live()
		return run != nil && run.Chat != "" && rt.hub.IsRunning(run.Chat)
	})
	return run
}

// waitSaid waits for the running turn to have said something, so a test that then stops it is
// stopping a turn with a reply to file rather than one killed before it spoke.
func (rt *runnerTest) waitSaid(chat string) {
	rt.t.Helper()
	rt.waitFor("the turn to have said something", func() bool {
		job := rt.hub.GetJob(chat)
		if job == nil {
			return false
		}
		job.Mu.Lock()
		defer job.Mu.Unlock()
		return len(job.Blocks) > 0
	})
}

func (rt *runnerTest) waitFor(what string, ready func() bool) {
	rt.t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !ready() {
		if time.Now().After(deadline) {
			run := rt.live()
			rt.t.Fatalf("timed out waiting for %s; the run is %+v", what, run)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// chainBoard is two chained flow nodes, the transition mode of the first saying what the second is
// given of its chat.
func chainBoard(mode string) string {
	return `{"flowNodes":[
		{"id":"flow-node-1","title":"First","body":"Do the first thing.",
		 "settings":{"agent":"claude","model":"opus","effort":"high","permission":"bypassPermissions","folder":"/"},
		 "onSuccess":{"flowNode":"flow-node-2","mode":"` + mode + `"}},
		{"id":"flow-node-2","title":"Second","body":"Do the second thing.",
		 "settings":{"agent":"claude","model":"sonnet","effort":"low","permission":"bypassPermissions","folder":"/"}}
	]}`
}

// chainBoardCompacting is the same board with the first flow node asking for its chat to be shortened
// when it ends. It is the box beside the mode, and a different question: who gets the conversation
// next is one thing, what this flow node leaves it as is another.
func chainBoardCompacting(mode string) string {
	return strings.Replace(chainBoard(mode),
		`"mode":"`+mode+`"`, `"mode":"`+mode+`","compact":true`, 1)
}

// twoChainBoard is two chains of two flow nodes on one board, sharing nothing: what two runs playing
// side by side look like.
func twoChainBoard() string {
	const settings = `"settings":{"agent":"claude","model":"opus","effort":"high",` +
		`"permission":"bypassPermissions","folder":"/"}`
	return `{"flowNodes":[
		{"id":"flow-node-1","title":"First","body":"Do the first thing.",` + settings + `,
		 "onSuccess":{"flowNode":"flow-node-2","mode":"end"}},
		{"id":"flow-node-2","title":"Second","body":"Do the second thing.",` + settings + `},
		{"id":"flow-node-3","title":"Third","body":"Do the third thing.",` + settings + `,
		 "onSuccess":{"flowNode":"flow-node-4","mode":"end"}},
		{"id":"flow-node-4","title":"Fourth","body":"Do the fourth thing.",` + settings + `}
	]}`
}

// editFlowNode rewrites one flow node of the board in the store, the way the panel would: what a person
// does between a run ending and starting it again.
func (rt *runnerTest) editFlowNode(id string, edit func(*pkgBoards.FlowNode)) {
	rt.t.Helper()
	boards, ok := rt.runner.Boards.(*memoryBoards)
	if !ok {
		rt.t.Fatal("editFlowNode needs the memory board store")
	}
	boards.mu.Lock()
	defer boards.mu.Unlock()
	board, ok := boards.boards[rt.handle]
	if !ok {
		rt.t.Fatalf("no board %s in the store", rt.handle)
	}
	flowNode := board.FlowNode(id)
	if flowNode == nil {
		rt.t.Fatalf("no flow node %s on the board", id)
	}
	edit(flowNode)
}

func TestChainRunPlaysTaskWithAutoPermissions(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[{"id":"flow-node-1","type":"ai","title":"Review","body":"Review the task.",
		"settings":{"agent":"claude","model":"sonnet","effort":"high","permission":"auto","folder":"/"}}]}`)
	entry, _ := rt.hub.Harnesses.Resolve(harnessapi.HarnessClaude)
	entry.Harness.(*claudecli.ClaudeHarness).OptionsService.Help = func() (string, error) { return wrappedHelpExcerpt, nil }

	rt.play("flow-node-1")
	rt.waitIdle()
	finished := rt.board().FlowNode("flow-node-1")
	if finished.Status != pkgBoards.FlowNodeStatusDone || finished.Chat == "" {
		t.Fatalf("task = %+v, want a completed turn", finished)
	}
	meta, err := rt.convs.Get(finished.Chat)
	if err != nil || meta.PermissionMode != runnerconfig.PermissionModeAuto {
		t.Fatalf("conversation = %+v (%v), want auto", meta, err)
	}
	args, err := os.ReadFile(filepath.Join(rt.binDir, "args.jsonl"))
	if err != nil || !strings.Contains(string(args), "--permission-mode\nauto\n") {
		t.Fatalf("CLI args = %q (%v), want --permission-mode auto", args, err)
	}
}

// TestChainRunPlaysTheChainWithNobodyWatching is the whole feature in one test: a run started
// through the REST surface plays its flow node, marks it, hands its chat to the flow node it names
// and plays that one too — with no socket open at any point.
func TestChainRunPlaysTheChainWithNobodyWatching(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionContinue))
	rt.boards.mu.Lock()
	stored := rt.boards.boards[rt.handle]
	stored.Board = &pkgBoards.Board{ContextGroup: pkgBoards.ContextGroup{Values: map[string]json.RawMessage{
		"subject": json.RawMessage(`"the draft"`),
	}}}
	stored.FlowNode("flow-node-1").Title = "First {{input.missing}} {{board.subject}}"
	stored.FlowNode("flow-node-2").Title = "Second {{context.subject}}"
	rt.boards.mu.Unlock()
	rt.answers("The first answer.", "The second answer.")

	rt.play("flow-node-1")
	rt.waitIdle()

	board := rt.board()
	first, second := board.FlowNode("flow-node-1"), board.FlowNode("flow-node-2")
	if first.Status != pkgBoards.FlowNodeStatusDone || second.Status != pkgBoards.FlowNodeStatusDone {
		t.Fatalf("statuses = %q / %q, want both flow nodes marked done", first.Status, second.Status)
	}
	// The descriptions stay where they are: a play sends them, and what the turns said is in the
	// conversations the flow nodes name.
	if first.Body != "Do the first thing." || second.Body != "Do the second thing." {
		t.Errorf("bodies = %q / %q, want the descriptions kept", first.Body, second.Body)
	}
	// The chain carries the conversation, and carries it as a **fork**: the second flow node was
	// played in a copy of the first one's chat rather than in the chat itself, so each flow node keeps a
	// conversation of its own while the second still remembers everything the first did. It is written
	// on the flow node rather than held in the run, so a chain resumed goes back into it.
	if first.Chat == "" || second.Chat == "" || first.Chat == second.Chat {
		t.Errorf("chats = %q / %q, want the second flow node played in a fork of the first one's chat",
			first.Chat, second.Chat)
	}
	initial, err := rt.convs.Get(first.Chat)
	if err != nil {
		t.Fatal(err)
	}
	if initial.Title != "First {{input.missing}} the draft" {
		t.Errorf("first conversation title = %q", initial.Title)
	}
	forked, err := rt.convs.Get(second.Chat)
	if err != nil {
		t.Fatalf("read the forked conversation: %v", err)
	}
	if forked.ForkedFrom != first.Chat {
		t.Errorf("forkedFrom = %q, want the copy branched from the chat the chain ran in (%q)",
			forked.ForkedFrom, first.Chat)
	}
	// Named after the flow node it was made for: a switcher of six copies called "First" would have lost
	// the one thing a title is for.
	if forked.Title != "Second the draft" {
		t.Errorf("title = %q, want the fork named after the flow node it is played in", forked.Title)
	}
	// The description alone: the title is the flow node's name on the board, not a line of the prompt.
	prompts := rt.prompts()
	if len(prompts) != 2 || !strings.HasPrefix(prompts[0], "Do the first thing.") {
		t.Fatalf("prompts = %q, want the description of each flow node", prompts)
	}
	if strings.Contains(prompts[0], "First") {
		t.Errorf("prompt = %q, want the title left out of it", prompts[0])
	}
	if !strings.HasPrefix(prompts[1], "Do the second thing.") {
		t.Errorf("second prompt = %q, want the second flow node's own text", prompts[1])
	}
}

// A chain that ends its conversation plays the next flow node in one of its own.
func TestChainRunChainCanEndTheConversation(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))

	rt.play("flow-node-1")
	rt.waitIdle()

	board := rt.board()
	if first, second := board.FlowNode("flow-node-1"), board.FlowNode("flow-node-2"); first.Chat == second.Chat {
		t.Errorf("chats = %q / %q, want a conversation of its own for a flow node handed nothing",
			first.Chat, second.Chat)
	}
}

func TestRestartReplaysACompletedChainWithNewConversations(t *testing.T) {
	for _, mode := range []string{pkgBoards.TransitionEnd, pkgBoards.TransitionContinue} {
		t.Run(mode, func(t *testing.T) {
			rt := newRunnerTest(t, chainBoard(mode))
			rt.answers("First run, first answer.", "First run, second answer.", "Replay, first answer.", "Replay, second answer.")
			rt.play("flow-node-1")
			rt.waitIdle()
			original := rt.board()
			if _, err := rt.runner.Restart(access.Identity{User: "tester"}, rt.last().ID); err != nil {
				t.Fatal(err)
			}
			rt.waitIdle()
			replayed := rt.board()
			for _, id := range []string{"flow-node-1", "flow-node-2"} {
				oldChat, node := original.FlowNode(id).Chat, replayed.FlowNode(id)
				if node.Status != pkgBoards.FlowNodeStatusDone || node.Chat == "" || node.Chat == oldChat {
					t.Fatalf("replayed %s = %+v, want done with a fresh chat", id, node)
				}
				messages, err := rt.convs.Messages(oldChat)
				if err != nil || len(messages) == 0 || !strings.Contains(messages[len(messages)-1].BlockText(), "First run") {
					t.Fatalf("previous chat %s: %v, %v", oldChat, messages, err)
				}
			}
			meta, err := rt.convs.Get(replayed.FlowNode("flow-node-2").Chat)
			wantSource := ""
			if mode == pkgBoards.TransitionContinue {
				wantSource = replayed.FlowNode("flow-node-1").Chat
			}
			if err != nil || meta.ForkedFrom != wantSource {
				t.Fatalf("replayed successor chat = %+v (%v), want source %q", meta, err, wantSource)
			}
		})
	}
}

// A chain that ends its conversation plays the next flow node in a chat of its own even when the
// next flow node already names the conversation just finished: a chain run before under `continue`
// writes it onto the next flow node, and flipping the mode to `end` since does not take it back off —
// but the ended conversation is still ended, so a fresh one is made for what follows.
func TestChainRunChainEndingTheConversationMakesOneForTheNextFlowNode(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))
	shared := mustCreateConversation(t, rt.convs, "")
	rt.editFlowNode("flow-node-1", func(flowNode *pkgBoards.FlowNode) { flowNode.Chat = shared.ID })
	rt.editFlowNode("flow-node-2", func(flowNode *pkgBoards.FlowNode) { flowNode.Chat = shared.ID })

	rt.play("flow-node-1")
	rt.waitIdle()

	board := rt.board()
	first, second := board.FlowNode("flow-node-1"), board.FlowNode("flow-node-2")
	if first.Status != pkgBoards.FlowNodeStatusDone || second.Status != pkgBoards.FlowNodeStatusDone {
		t.Fatalf("statuses = %q / %q, want both flow nodes marked done", first.Status, second.Status)
	}
	if first.Chat != shared.ID {
		t.Errorf("first chat = %q, want the finished flow node played in the conversation it named (%q)",
			first.Chat, shared.ID)
	}
	if second.Chat == first.Chat {
		t.Errorf("chats = %q / %q, want the next flow node played in a chat of its own rather than in the conversation the finished flow node ended",
			first.Chat, second.Chat)
	}
}

// A flow node that asks for it has its chat shortened once its own flow node is done, and `/compact`
// goes in as itself — into the chat that flow node ran in, before the fork the next flow node is played
// in is taken off it.
func TestChainRunCompactsTheChatOfTheFlowNodeThatAskedForIt(t *testing.T) {
	rt := newRunnerTest(t, chainBoardCompacting(pkgBoards.TransitionContinue))

	rt.play("flow-node-1")
	rt.waitIdle()

	prompts := rt.prompts()
	if len(prompts) != 3 || prompts[1] != briefing.ChainRunCompactCommand {
		t.Fatalf("prompts = %q, want the compaction between the two flow nodes", prompts)
	}
}

// The box says what a flow node leaves its own conversation as, so it is honoured on a flow node that hands
// that conversation to nobody — the last of a chain, or one played on its own.
func TestChainRunCompactsTheChatOfAFlowNodeThatEndsTheConversation(t *testing.T) {
	rt := newRunnerTest(t, chainBoardCompacting(pkgBoards.TransitionEnd))

	rt.play("flow-node-1")
	rt.waitIdle()

	prompts := rt.prompts()
	if len(prompts) != 3 || prompts[1] != briefing.ChainRunCompactCommand {
		t.Fatalf("prompts = %q, want the first flow node's chat shortened before the chain moved on", prompts)
	}
	board := rt.board()
	if first, second := board.FlowNode("flow-node-1"), board.FlowNode("flow-node-2"); first.Chat == second.Chat {
		t.Errorf("chats = %q / %q, want the conversation still ended with the flow node that shortened it",
			first.Chat, second.Chat)
	}
}

// A flow node whose turn blocked twice is forked and played again from the fork: the flow node
// points at the fork, the forked turn is sent the fork prompt rather than the description,
// and its answer marks the flow node done — so the run carries on instead of stopping on the
// blockage.
func TestChainRunForksAFlowNodeBlockedTwice(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))
	rt.answers("The answer from the fork.")
	flowNode := rt.board().FlowNode("flow-node-1")
	resolved, err := rt.runner.ResolveAgent(*flowNode)
	if err != nil {
		t.Fatalf("resolve the flow node's agent: %v", err)
	}
	run := &playback.ChainRun{Id: "run-1", Name: "Test", Handle: rt.handle,
		Owner: access.Identity{User: "tester"}, Done: make(chan struct{})}
	// The blocked turn held the flow node: a forked answer marks it, and a mark is refused from a run
	// that does not hold the flow node.
	if _, err := rt.runner.Boards.Start(rt.handle, "flow-node-1", run.Id); err != nil {
		t.Fatalf("claim the flow node for the run: %v", err)
	}
	chat, err := rt.runner.ConversationFor(run, *flowNode, resolved, flowNode.Title)
	if err != nil {
		t.Fatalf("make the flow node's chat: %v", err)
	}
	// No native session is available. A display-only copy would leave the model
	// without the task's request.
	for _, record := range []pkgConversations.ConversationRecord{
		{Role: pkgConversations.RoleUser, Text: "Original task request."},
		{Role: pkgConversations.RoleAssistant, Text: "Partial result."},
	} {
		if _, err := rt.convs.AppendAndUpdate(chat, record, nil); err != nil {
			t.Fatal(err)
		}
	}
	out, fault := rt.runner.PlayBlockedFork(context.Background(), run, *flowNode,
		playback.PlayOneOutcome{Chat: chat, Title: flowNode.Title, Harness: resolved.Harness}, resolved, chat, nil, nil, flowNode.Title)
	if fault != nil {
		t.Fatalf("playBlockedFork fault = %+v, want the forked answer to decide", fault)
	}
	if out.Round != playback.RoundOn {
		t.Errorf("round = %v, want the chain to carry on", out.Round)
	}
	if out.Chat == "" || out.Chat == chat {
		t.Fatalf("chat = %q, want the fork rather than the blocked conversation", out.Chat)
	}
	forked, err := rt.convs.Get(out.Chat)
	if err != nil {
		t.Fatalf("read the forked conversation: %v", err)
	}
	if forked.ForkedFrom != chat {
		t.Errorf("forkedFrom = %q, want the copy branched from the blocked chat (%q)",
			forked.ForkedFrom, chat)
	}
	prompts := rt.prompts()
	if len(prompts) != 1 || !strings.Contains(prompts[0], "Original task request.") ||
		!strings.Contains(prompts[0], "Partial result.") || !strings.HasSuffix(prompts[0], playback.ChainRunBlockedForkPrompt) {
		t.Errorf("prompts = %q, want the fork prompt", prompts)
	}
	got := rt.board().FlowNode("flow-node-1")
	if got.Status != pkgBoards.FlowNodeStatusDone {
		t.Errorf("status = %q, want the flow node done on the forked answer", got.Status)
	}
	if got.Chat != out.Chat {
		t.Errorf("chat = %q, want the flow node pointing at the fork (%q)", got.Chat, out.Chat)
	}
}

// A turn that came back one of the CLI's own error notices did not do the flow node: nothing is
// marked, and an error that passes is waited out and sent again.
func TestChainRunWaitsOutAPassingError(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))
	rt.answers(
		"API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment.",
		"The answer, second time round.")

	rt.play("flow-node-1")
	waiting := rt.waitState(playback.ChainRunStateWaiting, playback.ChainRunStatePlaying)
	if waiting.State == playback.ChainRunStateWaiting && waiting.RetryAt == 0 {
		t.Error("a run waiting must say when it will try again, or the board shows a spinner for twenty minutes")
	}
	rt.waitIdle()

	board := rt.board()
	first := board.FlowNode("flow-node-1")
	if first.Status != pkgBoards.FlowNodeStatusDone {
		t.Fatalf("status = %q, want the flow node done on the second try", first.Status)
	}
	if first.Body != "Do the first thing." {
		t.Errorf("body = %q, want the description kept", first.Body)
	}
	if len(rt.prompts()) < 2 {
		t.Errorf("prompts = %q, want the same flow node sent again", rt.prompts())
	}
}

func TestChainRunUsesLastClaudeResultAfterProgress(t *testing.T) {
	const failure = `{"type":"result","is_error":true,"errors":["Invalid API key"]}` + "\n"
	for _, tc := range []struct {
		name, continuation, status, next string
	}{
		{"terminal error", "", pkgBoards.FlowNodeStatusError, ""},
		{"successful continuation", `{"type":"assistant","message":{"content":[{"type":"text","text":"Finished."}]}}` + "\n" +
			`{"type":"result","is_error":false}` + "\n", pkgBoards.FlowNodeStatusDone, pkgBoards.FlowNodeStatusDone},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))
			progress := `{"type":"assistant","message":{"content":[{"type":"text","text":"Starting."}]}}` + "\n"
			rt.answers(progress+failure+tc.continuation, "Received.")
			rt.play("flow-node-1")
			rt.waitIdle()
			board := rt.board()
			first, next := board.FlowNode("flow-node-1"), board.FlowNode("flow-node-2")
			if first.Status != tc.status || next.Status != tc.next {
				t.Fatalf("task = %q, successor = %q, ending = %q", first.Status, next.Status, rt.last().Ending)
			}
		})
	}
}

// An error a wait will not fix marks the flow node and stops the run: nothing but the user clears
// it.
func TestChainRunMarksAFlowNodeItsTurnCouldNotDo(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionContinue))
	rt.answers("API Error: 401 Invalid API key · Please run /login")

	rt.play("flow-node-1")
	rt.waitIdle()

	board := rt.board()
	if board.FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusError {
		t.Errorf("status = %q, want the flow node marked as the error it came back", board.FlowNode("flow-node-1").Status)
	}
	if board.FlowNode("flow-node-2").Status != "" {
		t.Error("on success means on success: the chain must not be followed past an error")
	}
	if len(rt.prompts()) != 1 {
		t.Errorf("prompts = %q, want no second try for an error a wait does not fix", rt.prompts())
	}
	if !rt.last().CanResumeWithPrompt {
		t.Fatal("a failed turn should offer a retry in its conversation")
	}
}

// A turn that worked for an hour and then met the five-hour window is a flow node that was **not**
// done. The CLI writes the limit as one more block after everything already said, and a reply read
// only at its head is an answer — so the board must not mark it done by the very sentence saying it
// was not finished.
//
// What it does instead is **hold** the flow node: the notice says when the window reopens, and
// until then there is nothing to do with the flow node and nothing to say about it but that. The chain
// is not followed, and the board says `waiting-refresh` where a spinner would have claimed the turn
// was still working.
func TestChainRunHoldsAFlowNodeThatRanIntoTheSessionLimit(t *testing.T) {
	const limit = "You've hit your session limit · resets 7:10pm (Europe/Paris)"
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionContinue))
	rt.answers(rt.blockEvents("I'll start by exploring the hybridflow code.",
		"Let me refine two details.", limit))

	rt.play("flow-node-1")
	held := rt.waitState(playback.ChainRunStateRefreshing)

	if held.RetryAt == 0 || time.UnixMilli(held.RetryAt).Before(time.Now()) {
		t.Errorf("retryAt = %d, want the moment the notice named, which is still to come", held.RetryAt)
	}
	board := rt.board()
	first := board.FlowNode("flow-node-1")
	if first.Status != pkgBoards.FlowNodeStatusWaitingRefresh {
		t.Fatalf("status = %q, want the flow node saying it is waiting for the limit to refresh rather than"+
			" drawing a spinner over a turn that is not running", first.Status)
	}
	if first.Body == "" {
		t.Error("body = empty, want the description kept: the flow node has not been done")
	}
	if board.FlowNode("flow-node-2").Status != "" {
		t.Error("on success means on success: the chain must not be followed past a limit")
	}

	// The run is stopped while it holds — and the flow node, which was nobody's but this run's, says the
	// flowNode was left part-way rather than sitting `waiting-refresh` for a run that is gone.
	rt.stop()
	rt.waitIdle()
	if got := rt.board().FlowNode("flow-node-1").Status; got != pkgBoards.FlowNodeStatusInterrupted {
		t.Errorf("status = %q, want a held flow node marked interrupted when the run holding it ends", got)
	}
}

// The limit lifts, and what goes back into the chat is **not the flow node**: the turn that met the
// limit had been working, its conversation still holds every word of it, and asking for the
// description again would pay for that hour twice. The word sent instead picks the cut-off turn
// back up, and what it answers is the flow node's answer.
func TestChainRunResumesTheCutOffTurnWhenTheLimitLifts(t *testing.T) {
	// A moment already gone, said the way the CLI says it: the window this notice names reopened in
	// 2025, so the wait is the leeway alone.
	const limit = "Claude AI usage limit reached|1750000000"
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))
	rt.answers(
		rt.blockEvents("I'll start by reading the folder.", limit),
		"Picked it back up, and it is done.")

	rt.play("flow-node-1")
	rt.waitIdle()

	// The description once, and then the word that picks the turn back up — never the description a
	// second time, which is what would ask for the hour already worked all over again. Each carries
	// the note saying where the turn runs, as every message does.
	prompts := rt.prompts()
	if len(prompts) < 2 || !strings.HasPrefix(prompts[0], "Do the first thing.") ||
		!strings.HasPrefix(prompts[1], playback.ChainRunResumePrompt) {
		t.Fatalf("prompts = %q, want the flow node once and then the word that resumes its turn", prompts)
	}
	first := rt.board().FlowNode("flow-node-1")
	if first.Status != pkgBoards.FlowNodeStatusDone {
		t.Fatalf("status = %q, want the flow node done by the turn that picked itself back up", first.Status)
	}
	if first.Body != "Do the first thing." {
		t.Errorf("body = %q, want the description kept", first.Body)
	}
}

// A limit that will not lift — every try meets the same closed window — is given the same four
// tries as any other error that passes, and then marked. A board that waits for ever is a board
// that looks busy and is not.
func TestChainRunGivesUpOnALimitThatNeverLifts(t *testing.T) {
	const limit = "Claude AI usage limit reached|1750000000"
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionContinue))
	rt.answers(rt.blockEvents(limit))

	rt.play("flow-node-1")
	rt.waitIdle()

	board := rt.board()
	if got := board.FlowNode("flow-node-1").Status; got != pkgBoards.FlowNodeStatusError {
		t.Fatalf("status = %q, want the flow node marked as the limit it never got out of", got)
	}
	if board.FlowNode("flow-node-2").Status != "" {
		t.Error("on success means on success: the chain must not be followed past a limit")
	}
	if len(rt.prompts()) != rt.runner.RetryLimit+1 {
		t.Errorf("prompts = %d, want the flow node tried %d times before the run gives up",
			len(rt.prompts()), rt.runner.RetryLimit+1)
	}
}

// Stopping the turn from its chat stops the run — and keeps it, so the next message said in that
// chat can pick the whole chain back up.
func TestStoppingTheChatSuspendsTheRun(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionContinue))
	// A turn that says its piece and then waits: the run is playing while the test stops it.
	rt.answers(`{"type":"system","subtype":"init","session_id":"sess-1"}` + "\n" +
		`{"type":"assistant","message":{"content":[{"type":"text","text":"Half an answer."}]}}` + "\n" +
		`{"type":"other","note":"still working"}` + "\n")

	rt.play("flow-node-1")
	run := rt.waitTurn()
	rt.waitSaid(run.Chat)

	// The mark goes on before the prompt does: for as long as the turn runs, the board is the only
	// thing that says which flow node is being worked on to anybody not watching this run.
	if got := rt.board().FlowNode("flow-node-1").Status; got != pkgBoards.FlowNodeStatusRunning {
		t.Errorf("status = %q, want the flow node marked as being worked on while its turn runs", got)
	}

	rt.hub.StopProcess(run.Chat, "tester")

	suspended := rt.waitState(playback.ChainRunStateSuspended)
	if suspended.FlowNodeID != "flow-node-1" || suspended.Chat != run.Chat {
		t.Errorf("run = %+v, want the flow node and the chat kept so it can be resumed", suspended)
	}
	board := rt.board()
	if flowNode := board.FlowNode("flow-node-1"); flowNode.Status != pkgBoards.FlowNodeStatusInterrupted {
		t.Errorf("flow node = %+v, want the flow node marked interrupted"+
			" — it was worked on, and it was not finished", *flowNode)
	}
	if board.FlowNode("flow-node-2").Status != "" {
		t.Error("a stopped turn is the last one played: the chain must not carry on")
	}

	// Resuming with nothing said in the chat plays the flow node again itself, and the chain follows.
	rt.answers("The answer after the interruption.", "The second answer.")
	if _, err := rt.runner.Resume(access.Identity{User: "tester"}, rt.last().ID); err != nil {
		t.Fatalf("resume: %v", err)
	}
	rt.waitIdle()
	if got := rt.board().FlowNode("flow-node-2").Status; got != pkgBoards.FlowNodeStatusDone {
		t.Errorf("second flow node = %q, want the chain carried on after the resume", got)
	}
}

func (rt *runnerTest) interruptChainTurn() *runstate.HarnessChainRunDto {
	rt.t.Helper()
	rt.answers(`{"type":"system","subtype":"init","session_id":"sess-1"}` + "\n" +
		`{"type":"assistant","message":{"content":[{"type":"text","text":"Half an answer."}]}}` + "\n")
	rt.play("flow-node-1")
	run := rt.waitTurn()
	rt.waitSaid(run.Chat)
	rt.hub.StopProcess(run.Chat, "tester")
	return rt.waitState(playback.ChainRunStateSuspended)
}

func TestPlayInterruptedTaskContinuesItsConversation(t *testing.T) {
	for _, action := range []string{"play-suspended", "resume-suspended", "play-interrupted", "restart-ended"} {
		t.Run(action, func(t *testing.T) {
			rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))
			run := rt.interruptChainTurn()
			if action == "play-interrupted" || action == "restart-ended" {
				rt.stop()
			}
			rt.answers("The completed answer.", "The successor's answer.")
			srv := &Service{cfg: rt.cfg, hub: rt.hub, chainRunner: rt.runner}
			path, body := "/play", `{"path":"major","flowNodeId":"flow-node-1"}`
			switch action {
			case "resume-suspended":
				path, body = "/resume", `{"runId":"`+run.ID+`","startTurn":true}`
			case "restart-ended":
				path, body = "/restart", `{"runId":"`+run.ID+`"}`
			}
			rec := do(srv, httptest.NewRequest(http.MethodPost, "/hybridflow-runner/chain-runs"+path, strings.NewReader(body)))
			if rec.Code != http.StatusOK {
				t.Fatalf("%s = %d, %s", path, rec.Code, rec.Body)
			}
			var result runstate.ChainRunDto
			if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if resumed := result.Run; resumed == nil || resumed.Chat != run.Chat ||
				resumed.State != playback.ChainRunStatePlaying || (resumed.ID == run.ID) != (action != "play-interrupted") {
				t.Fatalf("resumed = %+v, interrupted run = %+v", resumed, run)
			}
			rt.waitIdle()
			board := rt.board()
			first := board.FlowNode("flow-node-1")
			if first.Status != pkgBoards.FlowNodeStatusDone || first.Chat != run.Chat ||
				board.FlowNode("flow-node-2").Status != pkgBoards.FlowNodeStatusDone {
				t.Fatalf("board after resuming = %+v", board.FlowNodes)
			}
			if prompts := rt.prompts(); len(prompts) != 3 || prompts[1] != playback.ChainRunResumePrompt {
				t.Fatalf("prompts = %q, want a continuation in between the flow node prompts", prompts)
			}
			if args := rt.invoked(); !strings.Contains(args, "--resume\nsess-1\n") {
				t.Fatalf("the harness did not resume the task's original session: %q", args)
			}
		})
	}
}

func TestChatPromptResumesTheInterruptedRun(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))
	run := rt.interruptChainTurn()
	rt.checkPromptResumesRun(run)
}

const failedReply = "Verification failed.\n\n```task-status\nerror\n```"

func TestChatPromptResumesTheFailedRun(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))
	rt.answers(failedReply)
	rt.play("flow-node-1")
	rt.waitIdle()
	run := rt.last()
	if run.State != playback.ChainRunStateEnded || run.EndedAt == 0 || !strings.Contains(run.Ending, "as error") {
		t.Fatalf("failed run = %+v", run)
	}
	if _, err := rt.runner.ResumeNow(access.Identity{User: "tester"}, run.ID); err == nil {
		t.Fatal("resumed an error without a chat prompt")
	}
	rt.checkPromptResumesRun(run)
}

func TestChatRetryKeepsProgressAndRequiresValidOutput(t *testing.T) {
	rt := outputRunner(t)
	rt.boards.mu.Lock()
	board := rt.boards.boards[rt.handle]
	board.FlowNodes = append(board.FlowNodes, pkgBoards.FlowNode{
		ID: "start", Title: "Start", Type: pkgBoards.FlowNodeTypeStart,
		OnSuccess: pkgBoards.FlowNodeSuccess{FlowNode: "flow-node-1"},
	})
	board.Workflows = []pkgBoards.Workflow{{ContextGroup: pkgBoards.ContextGroup{ID: "review"}}}
	task := board.FlowNode("flow-node-1")
	task.Workflow = "review"
	task.Body += "\n```currentWorkflow.note\noriginal\n```"
	rt.boards.mu.Unlock()
	rt.answers(failedReply, "Missing output.", "Done.\n```output\n{\"message\":\"fixed\"}\n```", "Received.")
	rt.play("start")
	rt.waitIdle()
	run := rt.last()
	rt.editFlowNode("flow-node-1", func(node *pkgBoards.FlowNode) {
		node.Body = "Changed task {{input.missing}}.\n```currentWorkflow.note\nchanged\n```"
	})
	for _, text := range []string{"Try again.", "Include the output."} {
		got := rt.last()
		if !got.CanResumeWithPrompt || got.FlowNodeID != "flow-node-1" || got.Chat != run.Chat ||
			got.RootFlowNodeID != "start" || !got.FlowNodes[0].Played || got.FlowNodes[1].Played {
			t.Fatalf("failed step = %+v", got)
		}
		board := rt.board()
		if board.FlowNode("flow-node-2").Status != "" || len(board.Workflow("review").Values) != 0 {
			t.Fatal("a failed attempt advanced the chain or committed workflow values")
		}
		err := rt.runner.ResumeWithPrompt(access.Identity{User: "tester"}, run.ID, pkgTurns.TurnRequest{
			ConversationID: run.Chat, Prompt: text,
		}, nil)
		if err != nil {
			t.Fatal(err)
		}
		rt.waitIdle()
	}
	board = rt.board()
	if got := rt.last(); got.ID != run.ID || got.CanResumeWithPrompt || board.FlowNode("flow-node-2").Status != pkgBoards.FlowNodeStatusDone ||
		string(board.Workflow("review").Values["note"]) != `"original"` {
		t.Fatalf("unexpected completion = %+v, values = %s", got, board.Workflow("review").Values)
	}
	if prompts := rt.prompts(); len(prompts) != 4 || prompts[1] != "Try again." || prompts[2] != "Include the output." || prompts[3] != "Received: fixed." {
		t.Fatalf("unexpected prompts: %q", prompts)
	}
}

func TestChatRetryRejectsStaleFailures(t *testing.T) {
	for _, change := range []string{"declined", "relinked", "deleted", "replaced", "reserved", "status", "replayed", "forgotten"} {
		t.Run(change, func(t *testing.T) {
			rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))
			rt.answers(failedReply)
			rt.play("flow-node-1")
			rt.waitIdle()
			run := rt.last()
			switch change {
			case "declined":
				if err := rt.runner.Stop(run.ID); err != nil {
					t.Fatal(err)
				}
				if rt.last().CanResumeWithPrompt || rt.last().Ending != run.Ending || rt.board().FlowNode(run.FlowNodeID).Status != pkgBoards.FlowNodeStatusError {
					t.Fatal("declining should dismiss the offer and keep the failure")
				}
			case "relinked":
				rt.editFlowNode(run.FlowNodeID, func(node *pkgBoards.FlowNode) { node.Chat = "replacement" })
			case "deleted":
				rt.runner.ConversationGone(run.Chat)
				if rt.last().CanResumeWithPrompt {
					t.Fatal("deleting the conversation should dismiss the retry")
				}
			case "replaced":
				rt.editFlowNode(run.FlowNodeID, func(node *pkgBoards.FlowNode) { node.ID = "another-task" })
			case "reserved":
				rt.runner.Mu.Lock()
				rt.runner.Runs = append(rt.runner.Runs, &playback.ChainRun{
					Id: "other", Name: "Other", Handle: rt.handle, FlowNodeID: run.FlowNodeID,
					State: playback.ChainRunStatePlaying,
				})
				rt.runner.Mu.Unlock()
			case "status":
				rt.editFlowNode(run.FlowNodeID, func(node *pkgBoards.FlowNode) { node.Status = pkgBoards.FlowNodeStatusInterrupted })
			case "replayed":
				rt.editFlowNode(run.FlowNodeID, func(node *pkgBoards.FlowNode) { node.Status = pkgBoards.FlowNodeStatusReady })
				rt.play(run.FlowNodeID)
				rt.waitIdle()
				if rt.runner.Snapshots()[0].CanResumeWithPrompt || !rt.last().CanResumeWithPrompt || rt.last().Chat != run.Chat {
					t.Fatal("only the last attempt should offer a retry")
				}
			case "forgotten":
				if err := rt.runner.Forget(run.ID); err != nil {
					t.Fatal(err)
				}
			}
			before := len(rt.prompts())
			err := rt.runner.ResumeWithPrompt(access.Identity{User: "tester"}, run.ID, pkgTurns.TurnRequest{
				ConversationID: run.Chat, Prompt: "Stale retry.",
			}, nil)
			if err == nil || len(rt.prompts()) != before {
				t.Fatal("a stale retry should be refused before starting a turn")
			}
		})
	}
}

func (rt *runnerTest) checkPromptResumesRun(run *runstate.HarnessChainRunDto) {
	t := rt.t
	t.Helper()
	if !run.CanResumeWithPrompt {
		t.Fatalf("run does not offer resumption: %+v", run)
	}
	rt.answers("The answer to the chat message.", "The successor's answer.")
	srv := &Service{cfg: rt.cfg, hub: rt.hub, chainRunner: rt.runner}
	ts := httptest.NewServer(srv.handler())
	defer ts.Close()
	conn := dialClaude(t, ts.URL)
	defer conn.Close()
	readUntil(t, conn, "hello")

	other := mustCreateConversation(t, rt.convs, "/")
	const text = "Finish using the notes above."
	for _, chat := range []string{other.ID, run.Chat} {
		if err := conn.WriteJSON(map[string]string{
			"type": "prompt", "conversationId": chat, "resumeRunId": run.ID, "prompt": text,
			"responseTokenLimit": "40",
		}); err != nil {
			t.Fatal(err)
		}
		if chat == other.ID {
			if frame := readUntil(t, conn, "error"); frame["code"] != "resume_failed" {
				t.Fatalf("refusal = %v", frame)
			}
		}
	}
	readUntil(t, conn, "done")
	rt.waitIdle()
	if got := rt.last(); got.ID != run.ID || got.CanResumeWithPrompt || got.StartedAt != run.StartedAt {
		t.Fatalf("expected the same run to finish, got %+v", got)
	}
	board := rt.board()
	if first := board.FlowNode("flow-node-1"); first.Status != pkgBoards.FlowNodeStatusDone || first.Chat != run.Chat ||
		board.FlowNode("flow-node-2").Status != pkgBoards.FlowNodeStatusDone {
		t.Fatalf("board after resuming = %+v", board.FlowNodes)
	}
	if prompts := rt.prompts(); len(prompts) != 3 || !strings.HasPrefix(prompts[1], text+"\n\nFor this turn, use at most 40 tokens total") ||
		strings.Contains(prompts[2], "tokens total") {
		t.Fatalf("prompts = %q, want the token budget on the chat message only", prompts)
	}
	records, err := rt.convs.Messages(run.Chat)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 4 || records[2].Text != text || records[2].RunID != run.ID ||
		records[2].FlowNodeID != "flow-node-1" || records[3].BlockText() != "The answer to the chat message." {
		t.Fatalf("resumed conversation = %+v", records)
	}
}

// Stop and the chat's Stop are a step apart at the end: a run somebody ended is over, while one
// whose turn was interrupted is kept for the next message in that chat to pick up. Pressing both is
// the first of the two.
func TestStopEndsARunWhoseTurnIsThenStoppedFromTheChat(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionContinue))
	rt.answers(`{"type":"system","subtype":"init","session_id":"sess-1"}` + "\n" +
		`{"type":"assistant","message":{"content":[{"type":"text","text":"Half an answer."}]}}` + "\n" +
		`{"type":"other","note":"still working"}` + "\n")

	rt.play("flow-node-1")
	run := rt.waitTurn()
	rt.stop()
	rt.hub.StopProcess(run.Chat, "tester")

	rt.waitIdle()
	if got := rt.board().FlowNode("flow-node-1").Status; got != pkgBoards.FlowNodeStatusInterrupted {
		t.Errorf("first flow node = %q, want the interrupted turn marked as one whoever else pressed what", got)
	}
	if got := rt.board().FlowNode("flow-node-2").Status; got != "" {
		t.Errorf("second flow node = %q, want nothing after a run that was stopped", got)
	}
}

// Two runs, two chains, one board — which is what the panel exists to show. They mark the same
// board at the same time, and the point of the test is that neither loses the other's marks.
func TestTwoRunsPlayTwoChainsOfOneBoard(t *testing.T) {
	rt := newRunnerTest(t, twoChainBoard())

	rt.play("flow-node-1")
	rt.play("flow-node-3")
	rt.waitIdle()

	board := rt.board()
	for _, id := range []string{"flow-node-1", "flow-node-2", "flow-node-3", "flow-node-4"} {
		if got := board.FlowNode(id).Status; got != pkgBoards.FlowNodeStatusDone {
			t.Errorf("%s = %q, want both chains to have played to the end", id, got)
		}
	}
	if runs := rt.runner.Snapshots(); len(runs) != 2 {
		t.Fatalf("%d runs kept, want the two that played", len(runs))
	}
}

// A run is named at the click, and that name is the whole of what tells two runs of one board
// apart.
func TestARunIsCalledWhatItWasStartedAs(t *testing.T) {
	rt := newRunnerTest(t, twoChainBoard())

	if _, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "flow-node-1", "  Nightly  "); err != nil {
		t.Fatal(err)
	}
	if got := rt.last().Name; got != "Nightly" {
		t.Errorf("name = %q, want what was typed, trimmed", got)
	}
	rt.waitIdle()

	// An empty box is a name all the same: the run says when it started, which is what the box the
	// user was offered had been prefilled with anyway.
	if _, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "flow-node-3", ""); err != nil {
		t.Fatal(err)
	}
	if got := rt.last().Name; !strings.HasPrefix(got, "Started ") {
		t.Errorf("name = %q, want the moment it started", got)
	}
	rt.waitIdle()
}

// A flow node is played by one run. A second play on the same flow node is refused, and — this is the half
// worth stating — the run already on it carries straight on.
func TestPlayRefusesAFlowNodeAnotherRunHolds(t *testing.T) {
	rt := newRunnerTest(t, twoChainBoard())
	// A turn that never emits `result` keeps the first run on its flow node while the second is tried.
	rt.answers(`{"type":"system","subtype":"init","session_id":"sess-1"}` + "\n" +
		`{"type":"assistant","message":{"content":[{"type":"text","text":"Working."}]}}` + "\n")

	rt.play("flow-node-1")
	first := rt.waitTurn()

	if _, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "flow-node-1", "Second"); err == nil {
		t.Error("a flow node another run is holding must be refused rather than played twice")
	}
	if runs := rt.runner.Snapshots(); len(runs) != 1 || runs[0].ID != first.ID {
		t.Fatalf("runs = %+v, want the refused play to have left the first one alone", runs)
	}

	rt.stop()
	rt.hub.StopProcess(first.Chat, "tester")
	rt.waitIdle()
}

// A chain walking into a flow node another run is holding stops there and says whose it is: two turns
// on one flow node would have the second mark written over the first.
func TestAChainStopsAtAFlowNodeAnotherRunHolds(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))
	// Both turns queued up front, one file each: the first never ends — that is the held flow node — and
	// the second answers. Written now rather than between the two plays, because rewriting the file
	// a running stub is still reading is a race, and the whole point of this test is the one that is
	// still running.
	rt.answers(
		`{"type":"system","subtype":"init","session_id":"sess-1"}`+"\n"+
			`{"type":"assistant","message":{"content":[{"type":"text","text":"Working."}]}}`+"\n",
		"The first answer.")

	// The second flow node first, and held: its turn never ends.
	rt.play("flow-node-2")
	held := rt.waitTurn()
	rt.waitSaid(held.Chat)

	// Now the chain, whose first flow node answers and whose second is that held flow node.
	rt.play("flow-node-1")
	rt.waitFor("the chain to end at the held flow node", func() bool {
		for _, run := range rt.runner.Snapshots() {
			if run.RootFlowNodeID == "flow-node-1" && run.State == playback.ChainRunStateEnded {
				return true
			}
		}
		return false
	})

	if got := rt.board().FlowNode("flow-node-1").Status; got != pkgBoards.FlowNodeStatusDone {
		t.Errorf("first flow node = %q, want its own turn marked", got)
	}
	if len(rt.prompts()) != 2 {
		t.Errorf("%d prompts, want the held flow node not to have been sent a second turn", len(rt.prompts()))
	}

	rt.stop()
	rt.hub.StopProcess(held.Chat, "tester")
	rt.waitIdle()
}

// A run stays in the list once it is over, saying so — that is what a Restart is offered on — and
// Restart plays it again from the flow node it started on, under the name it already has.
func TestAnEndedRunIsRestartedFromTheFlowNodeItStartedOn(t *testing.T) {
	rt := newRunnerTest(t, twoChainBoard())

	if _, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "flow-node-1", "Nightly"); err != nil {
		t.Fatal(err)
	}
	rt.waitIdle()

	ended := rt.last()
	if ended.State != playback.ChainRunStateEnded || ended.EndedAt == 0 {
		t.Fatalf("run = %+v, want it kept in the list saying it is over", ended)
	}

	// The flow node still asks what it was asking — a play takes nothing away — so it plays again as it
	// stands: same run, same name, same place in the list.
	if _, err := rt.runner.Restart(access.Identity{User: "tester"}, ended.ID); err != nil {
		t.Fatalf("restart: %v", err)
	}
	again := rt.live()
	if again == nil || again.ID != ended.ID || again.Name != "Nightly" {
		t.Fatalf("run = %+v, want the same run played again under its own name", again)
	}
	rt.waitIdle()
	if runs := rt.runner.Snapshots(); len(runs) != 1 {
		t.Errorf("%d runs, want the restart to have kept one and not made a second", len(runs))
	}
}

// Forget is the only way a run leaves the list, and it is refused while the run is playing: one
// button doing two things is a button nobody can predict.
func TestForgetTakesAnEndedRunOffTheList(t *testing.T) {
	rt := newRunnerTest(t, twoChainBoard())

	rt.play("flow-node-1")
	rt.waitIdle()
	ended := rt.last()

	if err := rt.runner.Forget(ended.ID); err != nil {
		t.Fatalf("forget: %v", err)
	}
	if runs := rt.runner.Snapshots(); len(runs) != 0 {
		t.Errorf("runs = %+v, want the ended run gone", runs)
	}
}

// What the panel draws: the chain a run has walked, the flow node it is on, and what lies ahead of it —
// each with the title and the status the board holds, so a chain run shows without its board.
func TestARunReportsTheChainItIsWalking(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))

	rt.play("flow-node-1")
	rt.waitIdle()

	run := rt.last()
	if len(run.FlowNodes) != 2 {
		t.Fatalf("flow nodes = %+v, want the two flow nodes of the chain", run.FlowNodes)
	}
	if run.FlowNodes[0].ID != "flow-node-1" || run.FlowNodes[0].Title != "First" || !run.FlowNodes[0].Played {
		t.Errorf("first = %+v, want the flow node it played, named and marked as played", run.FlowNodes[0])
	}
	if run.FlowNodes[1].Status != pkgBoards.FlowNodeStatusDone {
		t.Errorf("second = %+v, want the status the board holds", run.FlowNodes[1])
	}
	for _, flowNode := range run.FlowNodes {
		if flowNode.Current {
			t.Errorf("%+v is marked current, and the run is over", flowNode)
		}
	}
}

// Stop is the board's own: the turn under way is left to finish and is filed like any other, and
// nothing after it is started.
func TestChainRunStopEndsTheChainAfterTheTurn(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionContinue))

	rt.play("flow-node-1")
	rt.waitTurn()
	rt.stop()
	rt.waitIdle()

	board := rt.board()
	if board.FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusDone {
		t.Errorf("first flow node = %q, want the turn under way filed and marked", board.FlowNode("flow-node-1").Status)
	}
	if board.FlowNode("flow-node-2").Status != "" {
		t.Error("Stop ends the chain: nothing after the turn under way is played")
	}
}

// A flow node nobody named a model, an effort, a permission mode and a folder for is not Claude's,
// and nothing here writes any of them for it.
func TestPlayRefusesAFlowNodeNothingCanPlay(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"flow-node-1","title":"Somebody's own work"}]}`)

	if _, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "flow-node-1", ""); err == nil {
		t.Error("a flow node with no settings must be refused rather than run on something nobody chose")
	}
	if _, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "no-such-flow-node", ""); err == nil {
		t.Error("a flow node that is not on the board must be refused")
	}
	if _, err := rt.runner.Play(access.Identity{User: "tester"}, "no-such-board", "flow-node-1", ""); err == nil {
		t.Error("a board the store does not hold must be refused")
	}
	if rt.live() != nil {
		t.Error("a refused play must leave no run behind")
	}
}

// The prompt is the title, the description or the success criteria, so a flow node saying none of
// the three has nothing to send. Writing one of them is what offers it a turn.
func TestPlayRefusesAFlowNodeWithNothingToSend(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"flow-node-1","title":"","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"/"}}]}`)

	if _, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "flow-node-1", ""); err == nil {
		t.Error("a flow node with nothing to send must be refused rather than sent as an empty prompt")
	}
	if rt.live() != nil {
		t.Error("a refused play must leave no run behind")
	}
}

// ... while a flow node with no description but a title is played on its name.
func TestPlayTakesAFlowNodeWithNoDescriptionButATitle(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"flow-node-1","title":"Something to send","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"/"}}]}`)

	run, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "flow-node-1", "")
	if err != nil {
		t.Fatalf("a titled flow node was refused: %v", err)
	}
	if run == nil || rt.live() == nil {
		t.Error("a titled flow node leaves no run behind")
	}
	// The run is left to end: its loop writes into the temp store, and the test ending first
	// races the cleanup removing it.
	rt.waitIdle()
}

// And the same rule ends a chain: the flow node after this one has an empty box, so there is
// nothing to send it and the run stops rather than spending a turn on an empty prompt.
func TestChainRunChainStopsAtAFlowNodeWithNothingToSend(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"flow-node-1","title":"First","body":"Do the first thing.","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"/"},
		 "onSuccess":{"flowNode":"flow-node-2","mode":"continue"}},
		{"id":"flow-node-2","title":"","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"/"}}]}`)

	rt.play("flow-node-1")
	rt.waitIdle()

	board := rt.board()
	if board.FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusDone {
		t.Fatalf("first flow node = %q, want the flow node that was played marked done", board.FlowNode("flow-node-1").Status)
	}
	if got := board.FlowNode("flow-node-2").Status; got != "" {
		t.Errorf("second flow node = %q, want the chain stopped at a flow node with nothing to send", got)
	}
	if len(rt.prompts()) != 1 {
		t.Errorf("prompts = %q, want the one flow node that had something to send", rt.prompts())
	}
}

// A flow node with no description is still played on its name: the title stands in for the missing
// description, so the chain carries on to a titled flow node.
func TestChainRunChainPlaysATitledFlowNodeWithNoDescription(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"flow-node-1","title":"First","body":"Do the first thing.","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"/"},
		 "onSuccess":{"flowNode":"flow-node-2","mode":"continue"}},
		{"id":"flow-node-2","title":"Second","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"/"}}]}`)

	rt.play("flow-node-1")
	rt.waitIdle()

	if got := rt.board().FlowNode("flow-node-2").Status; got != pkgBoards.FlowNodeStatusDone {
		t.Errorf("second flow node = %q, want the titled flow node played on its name", got)
	}
	prompts := rt.prompts()
	if len(prompts) != 2 || prompts[1] != "Second" {
		t.Errorf("prompts = %q, want the second turn sent the title alone", prompts)
	}
}

// A conversation is made for a folder and keeps it, so a flow node cannot be handed a chat that
// runs somewhere else. Where a played turn writes is the one thing this board never decides for the
// user.
func TestChainRunChainStopsWhenTheNextFlowNodeRunsElsewhere(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"flow-node-1","title":"First","body":"Do the first thing.","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"/"},"onSuccess":{"flowNode":"flow-node-2"}},
		{"id":"flow-node-2","title":"Second","body":"Do the second thing.","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"units"}}]}`)
	mustMkdir(t, rt.root, "units")

	rt.play("flow-node-1")
	rt.waitIdle()

	if got := rt.board().FlowNode("flow-node-2").Status; got != "" {
		t.Errorf("second flow node = %q, want the chain stopped rather than run in another folder", got)
	}
}

// The board is read again at every step: a flow node edited while its turn ran is still the same
// flow node, and still gets its own mark — and the edit survives the run's write, the mark being
// one field of the flow node rather than the flow node whole.
func TestChainRunFindsItsFlowNodeWhereverTheBoardPutIt(t *testing.T) {
	rt := newRunnerTest(t, chainBoard(pkgBoards.TransitionEnd))
	rt.answers(`{"type":"system","subtype":"init","session_id":"sess-1"}` + "\n" +
		`{"type":"assistant","message":{"content":[{"type":"text","text":"Marked on the right card."}]}}` + "\n" +
		`{"type":"other","note":"still working"}` + "\n")

	rt.play("flow-node-1")
	run := rt.waitTurn()
	rt.waitSaid(run.Chat)

	// The board is edited under the run: the played flow node is retitled and moved, exactly as a
	// person would while its turn runs.
	rt.editFlowNode("flow-node-1", func(flowNode *pkgBoards.FlowNode) {
		flowNode.Title = "First, renamed"
		flowNode.Spot = &pkgBoards.FlowNodeSpot{X: 640, Y: 320}
	})

	rt.hub.StopProcess(run.Chat, "tester")
	rt.waitState(playback.ChainRunStateSuspended)

	after := rt.board().FlowNode("flow-node-1")
	if after.Title != "First, renamed" || after.Spot == nil || after.Spot.X != 640 {
		t.Errorf("flow node = %+v, want the run's write to have kept the edit made under it", after)
	}
	if after.Status != pkgBoards.FlowNodeStatusInterrupted {
		t.Errorf("status = %q, want the stopped turn marked on the flow node however it was edited",
			after.Status)
	}
}

// shutdownBoard is a chain ending on a **Shutdown** flow node, with a third flow node named nowhere: a
// flow node that turns the machine off names nothing after it, so the chain ends there whatever else is
// on the board.
func shutdownBoard() string {
	return `{"flowNodes":[
		{"id":"flow-node-1","title":"The last thing tonight","type":"ai","body":"Do it.",
		 "settings":{"agent":"claude","model":"opus","effort":"high","permission":"bypassPermissions","folder":"/"},
		 "onSuccess":{"flowNode":"flow-node-2","mode":"end"}},
		{"id":"flow-node-2","title":"Good night","type":"shutdown"},
		{"id":"flow-node-3","title":"Tomorrow","type":"ai","body":"Do it tomorrow.","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"/"}}]}`
}

// schedulerBoard is a Scheduler holding for `at`, and the flow node it plays when the hour comes.
func schedulerBoard(at string) string {
	return `{"flowNodes":[
		{"id":"flow-node-1","title":"Overnight","type":"scheduler","at":"` + at + `",
		 "onSuccess":{"flowNode":"flow-node-2","mode":"end"}},
		{"id":"flow-node-2","title":"Tomorrow","type":"ai","body":"Do it tomorrow.","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"/"}}]}`
}

// The whole feature: a chain reaching a Shutdown flow node turns the machine off, and ends there —
// playing anything into a machine on its way down would be starting work to abandon it.
func TestChainRunShutdownFlowNodeEndsTheChainAndTurnsTheMachineOff(t *testing.T) {
	rt := newRunnerTest(t, shutdownBoard())
	asked := rt.powersOff()

	rt.play("flow-node-1")
	rt.waitIdle()

	if !rt.wentOff(asked) {
		t.Fatal("the chain reached a Shutdown flow node and the machine was not turned off")
	}
	board := rt.board()
	if board.FlowNode("flow-node-2").Status != pkgBoards.FlowNodeStatusDone {
		t.Errorf("the flow node = %q, want it marked done before anything goes off", board.FlowNode("flow-node-2").Status)
	}
	if len(rt.prompts()) != 1 {
		t.Errorf("prompts = %q, want nothing said to Claude by a flow node that speaks to nobody", rt.prompts())
	}
}

// It is a flow node like any other, so it is played like any other: the board's Play on it is the whole
// of what it takes.
func TestChainRunShutdownFlowNodeIsPlayedOnItsOwn(t *testing.T) {
	rt := newRunnerTest(t, shutdownBoard())
	asked := rt.powersOff()

	rt.play("flow-node-2")
	rt.waitIdle()

	if !rt.wentOff(asked) {
		t.Fatal("a Shutdown flow node played on its own turns the machine off")
	}
	if len(rt.prompts()) != 0 {
		t.Errorf("prompts = %q, want a flow node that speaks to nobody to speak to nobody", rt.prompts())
	}
}

// A turn that came back an error stops the chain before the flow node is ever reached, which is the
// whole point of putting the machine at the end of one: a machine somebody has to look at stays on.
func TestChainRunShutdownFlowNodeIsNotReachedByAFailedChain(t *testing.T) {
	rt := newRunnerTest(t, shutdownBoard())
	asked := rt.powersOff()
	rt.answers(rt.blockEvents("Started.", "API Error: 400 the request was malformed"))

	rt.play("flow-node-1")
	rt.waitIdle()

	if rt.board().FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusError {
		t.Fatalf("flow node = %q, want the turn's error marked", rt.board().FlowNode("flow-node-1").Status)
	}
	if rt.wentOff(asked) {
		t.Error("a chain that came back an error leaves the machine on")
	}
}

// A turn somebody stopped is somebody at the keyboard, which is the plainest thing there is to say
// the machine is wanted.
func TestChainRunShutdownFlowNodeLeavesAStoppedTurnsMachineOn(t *testing.T) {
	rt := newRunnerTest(t, shutdownBoard())
	asked := rt.powersOff()
	rt.answers(`{"type":"system","subtype":"init","session_id":"sess-1"}` + "\n" +
		`{"type":"assistant","message":{"content":[{"type":"text","text":"Half of it."}]}}` + "\n" +
		`{"type":"other","note":"still working"}` + "\n")

	rt.play("flow-node-1")
	run := rt.waitTurn()
	rt.waitSaid(run.Chat)
	rt.hub.StopProcess(run.Chat, "tester")
	rt.waitState(playback.ChainRunStateSuspended)

	if rt.wentOff(asked) {
		t.Error("a turn that was stopped leaves the machine on")
	}
}

// Where the deployment cannot turn a machine off — a server, the image, every start but the executable
// — the flow node is marked an error: it asked for something that did not happen, and a flow node left saying
// `done` over a machine still running would be the play claiming otherwise.
func TestChainRunShutdownFlowNodeIsAnErrorWhereTheMachineIsNotThisServicesToTurnOff(t *testing.T) {
	rt := newRunnerTest(t, shutdownBoard())
	// No shutdown command: what LoadConfig gives every deployment but `kiao`.
	rt.runner.Shutdown = playback.MachinePowerOff(&runnerconfig.Config{})

	rt.play("flow-node-2")
	rt.waitIdle()

	if got := rt.board().FlowNode("flow-node-2").Status; got != pkgBoards.FlowNodeStatusError {
		t.Errorf("the flow node = %q, want a machine still running marked as what it is", got)
	}
}

func TestChainRunStartHandsOffWithoutAnAgent(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"start","title":"Start","type":"start","onSuccess":{"flowNode":"wait"}},
		{"id":"wait","title":"Wait","type":"scheduler","duration":"1ms","onSuccess":{"flowNode":"review"}},
		{"id":"review","title":"Review","type":"human"}
	]}`)

	rt.play("start")
	rt.waitIdle()

	board := rt.board()
	for id, want := range map[string]string{
		"start":  pkgBoards.FlowNodeStatusDone,
		"wait":   pkgBoards.FlowNodeStatusDone,
		"review": pkgBoards.FlowNodeStatusTodo,
	} {
		if got := board.FlowNode(id).Status; got != want {
			t.Errorf("%s status = %q, want %q", id, got, want)
		}
	}
	if got := rt.prompts(); len(got) != 0 {
		t.Errorf("prompts = %q, want none", got)
	}
}

func TestStartCopiesWorkflowFilesBeforeTheTaskUsesThem(t *testing.T) {
	rt := newRunnerTest(t, `{"workflows":[{"id":"release","name":"Release",
		"values":{"issueId":"release"},"workflowFolder":"/runs/{{workflow.issueId}}","files":["/inputs/brief.md","/inputs/bundle"]}],
		"flowNodes":[
			{"id":"start","type":"start","workflow":"release","onSuccess":{"flowNode":"review"}},
			{"id":"review","type":"ai","title":"Review","workflow":"release",
			 "body":"Read {{workflowFolder}}/brief.md and {{workflowFolder}}/bundle/.assets/notes.",
			 "settings":{"agent":"claude","model":"opus","effort":"high",
			             "permission":"bypassPermissions","folder":"{{ workflowFolder }}/bundle/.assets"}}
		]}`)
	for name, text := range map[string]string{
		"inputs/brief.md":                 "brief",
		"inputs/bundle/.assets/notes":     "nested in a hidden folder",
		"inputs/bundle/.assets/.settings": "hidden in a hidden folder",
	} {
		file := filepath.Join(rt.root, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	rt.play("start")
	rt.waitIdle()
	board := rt.board()
	if start, review := board.FlowNode("start"), board.FlowNode("review"); start.Status != "done" || review.Status != "done" {
		t.Fatalf("start = %s, review = %s", start.Status, review.Status)
	}
	chat, err := rt.convs.Get(board.FlowNode("review").Chat)
	if err != nil || chat.Folder != "runs/release/bundle/.assets" {
		t.Fatalf("conversation folder: %+v, %v", chat, err)
	}
	if prompts := rt.prompts(); len(prompts) != 1 ||
		!strings.HasPrefix(prompts[0], "Read /runs/release/brief.md and /runs/release/bundle/.assets/notes.") {
		t.Fatalf("prompts = %q", prompts)
	}
	for name, want := range map[string]string{
		"brief.md":                 "brief",
		"bundle/.assets/notes":     "nested in a hidden folder",
		"bundle/.assets/.settings": "hidden in a hidden folder",
	} {
		body, err := os.ReadFile(filepath.Join(rt.root, "runs/release", name))
		if err != nil || string(body) != want {
			t.Errorf("%s = %q, %v", name, body, err)
		}
	}
}

func TestStartStopsOnAMissingWorkflowFolderValue(t *testing.T) {
	rt := newRunnerTest(t, `{"workflows":[{"id":"release","name":"Release",
		"workflowFolder":"/runs/{{workflow.issueId}}","files":["/brief.md"]}],
		"flowNodes":[
			{"id":"start","type":"start","workflow":"release","onSuccess":{"flowNode":"review"}},
			{"id":"review","type":"human","workflow":"release","status":"draft"}
		]}`)
	if err := os.WriteFile(filepath.Join(rt.root, "brief.md"), []byte("brief"), 0o644); err != nil {
		t.Fatal(err)
	}

	rt.play("start")
	rt.waitIdle()
	board := rt.board()
	if start, review := board.FlowNode("start"), board.FlowNode("review"); start.Status != "error" || review.Status != "draft" {
		t.Fatalf("start = %s, review = %s", start.Status, review.Status)
	}
	if _, err := os.Stat(filepath.Join(rt.root, "runs")); !os.IsNotExist(err) {
		t.Fatalf("destination after unresolved folder: %v", err)
	}
}

func TestStartStopsBeforeTheSuccessorWhenWorkflowFilesCannotBePrepared(t *testing.T) {
	rt := newRunnerTest(t, `{"workflows":[{"id":"release","name":"Release","workflowFolder":"/release","files":["/missing.md"]}],
		"flowNodes":[
			{"id":"start","type":"start","workflow":"release","onSuccess":{"flowNode":"review"}},
			{"id":"review","type":"human","title":"Review","workflow":"release","status":"draft"}
		]}`)

	rt.play("start")
	rt.waitIdle()
	board := rt.board()
	if start, review := board.FlowNode("start"), board.FlowNode("review"); start.Status != "error" || review.Status != "draft" {
		t.Fatalf("start = %s, review = %s", start.Status, review.Status)
	}
	if _, err := os.Stat(filepath.Join(rt.root, "release")); !os.IsNotExist(err) {
		t.Fatalf("destination after missing source: %v", err)
	}
}

// A Scheduler whose datetime has passed does not wait: a schedule is a floor under the next flow
// node, not a claim that the board was running at the time.
func TestChainRunSchedulerPlaysOnWhenItsDatetimeHasPassed(t *testing.T) {
	rt := newRunnerTest(t, schedulerBoard("2020-01-01T03:00"))

	rt.play("flow-node-1")
	rt.waitIdle()

	board := rt.board()
	if board.FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusDone {
		t.Errorf("the scheduler = %q, want a flow node that has done its waiting marked done",
			board.FlowNode("flow-node-1").Status)
	}
	if board.FlowNode("flow-node-2").Status != pkgBoards.FlowNodeStatusDone {
		t.Errorf("the flow node after it = %q, want the chain carried on", board.FlowNode("flow-node-2").Status)
	}
	if len(rt.prompts()) != 1 {
		t.Errorf("prompts = %q, want the one turn the chain holds", rt.prompts())
	}
}

// The flow node holding for its hour is the run doing the one thing that flow node is for: nothing is
// running, nothing has gone wrong, and the board says which of the two waits it is in.
func TestChainRunSchedulerHoldsForItsDatetime(t *testing.T) {
	rt := newRunnerTest(t, schedulerBoard("2099-01-01T03:00"))

	rt.play("flow-node-1")
	run := rt.waitState(playback.ChainRunStateScheduled)

	if run.FlowNodeID != "flow-node-1" {
		t.Errorf("flow node = %q, want the flow node being waited on", run.FlowNodeID)
	}
	if rt.board().FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusRunning {
		t.Errorf("the scheduler = %q, want the run's mark on the flow node it is holding",
			rt.board().FlowNode("flow-node-1").Status)
	}
	if len(rt.prompts()) != 0 {
		t.Errorf("prompts = %q, want nothing played while the flow node waits", rt.prompts())
	}

	// Stop is what ends a wait here, as it ends the twenty minutes between two tries.
	rt.stop()
	rt.waitIdle()
	if got := rt.board().FlowNode("flow-node-2").Status; got != "" {
		t.Errorf("the flow node after it = %q, want a stopped wait to play nothing", got)
	}
}

// The datetime is a Scheduler's whole configuration, and it is missing the way an effort is missing
// on an AI flow node: there is nothing to play.
func TestChainRunSchedulerWithNoDatetimeIsNotPlayed(t *testing.T) {
	rt := newRunnerTest(t, schedulerBoard(""))

	if _, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "flow-node-1", ""); err == nil {
		t.Fatal("a scheduler naming no datetime has nothing to wait for")
	}
}

// imageBoard is one flow node whose body links two pictures from the DCMS root: one the store
// holds, one that was never there.
const imageBoard = `{"flowNodes":[
		{"id":"flow-node-1","title":"Fix the header",
		 "body":"Here is what it looks like:\n\n![shot](/boards/shot.png)\n\nAnd one that is gone: ![old](/boards/old.png)",
		 "settings":{"agent":"claude","model":"opus","effort":"high","permission":"bypassPermissions","folder":"/"}}
	]}`

// A flow node's images travel with it. The CLI takes text on a pipe, so what reaches the turn is
// the path of the file in the store — the real one, resolved from the DCMS root rather than
// against the folder the turn runs in.
func TestChainRunHandsAFlowNodesImagesToTheTurn(t *testing.T) {
	rt := newRunnerTest(t, imageBoard)
	mustWriteBytes(t, filepath.Join(rt.root, "boards/shot.png"), []byte("0123456789"))

	rt.play("flow-node-1")
	rt.waitIdle()

	prompts := rt.prompts()
	if len(prompts) != 1 {
		t.Fatalf("prompts = %q, want the one flow node", prompts)
	}
	if want := filepath.Join(rt.root, "boards/shot.png") + " (image/png, 10 bytes)"; !strings.Contains(prompts[0], want) {
		t.Errorf("prompt does not name the flow node's image as %q:\n%s", want, prompts[0])
	}
	// A dead link is said out loud and nothing more: the flow node is played as it stands, and no path
	// is handed over for a file the store does not hold.
	if gone := filepath.Join(rt.root, "boards/old.png"); strings.Contains(prompts[0], gone) {
		t.Errorf("prompt names an image that is not in the store:\n%s", prompts[0])
	}
	if rt.board().FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusDone {
		t.Error("the flow node was not played to its end")
	}
}

// The runner's side of it: what it hands the turn is what the store actually holds, whatever else
// the body names.
func TestBoardImagesOfDropsWhatIsNotThere(t *testing.T) {
	rt := newRunnerTest(t, imageBoard)
	mustWriteBytes(t, filepath.Join(rt.root, "boards/shot.png"), []byte("0123456789"))

	images := rt.runner.ImagesOf(&playback.ChainRun{Handle: rt.handle}, *rt.board().FlowNode("flow-node-1"))

	if len(images) != 1 || images[0].Path != filepath.Join(rt.root, "boards/shot.png") {
		t.Errorf("images = %+v, want the one picture the store holds", images)
	}
}

// The boards are one list shared by every machine, so a flow node may perfectly well name an agent
// this host does not offer, or a mode that agent does not have. Both are refused at the click,
// where the message can name the flow node's own words, rather than at the spawn where the run would
// have a conversation on the books already.
func TestPlayRefusesAnUnsupportedHarnessPermission(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"flow-node-1","title":"On an agent nobody has","body":"Do a thing","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"/","agent":"gemini"}},
		{"id":"flow-node-2","title":"In a mode Codex lacks","body":"Do a thing","settings":{"agent":"claude","model":"gpt-5.1-codex",
		 "effort":"high","permission":"manual","folder":"/","agent":"codex"}}]}`)
	rt.hub.Harnesses.Entries = append(rt.hub.Harnesses.Entries, harnessapi.HarnessEntry{
		Name: harnessapi.HarnessCodex, Label: "Codex", Harness: codexHarnessAt(rt.cfg, "codex-stub"),
	})

	_, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "flow-node-1", "")
	if err == nil || !strings.Contains(err.Error(), "gemini") {
		t.Errorf("play of a flow node naming an agent this service has not = %v, want a refusal naming it", err)
	}
	_, err = rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "flow-node-2", "")
	if err == nil || !strings.Contains(err.Error(), "Codex") {
		t.Errorf("play of a flow node asking Codex for manual = %v, want a refusal naming the harness", err)
	}
	if rt.live() != nil {
		t.Error("a refused play must leave no run behind")
	}
}

// The turn uses the harness captured by the task conversation.
func TestAPlayedFlowNodeBindsItsChatToItsHarness(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"flow-node-1","title":"A card","body":"Do a thing","settings":{"agent":"claude","model":"opus",
		 "effort":"high","permission":"bypassPermissions","folder":"/","agent":"claude"}}]}`)

	chat, err := rt.runner.ConversationFor(&playback.ChainRun{Owner: access.Identity{User: "tester"}}, pkgBoards.FlowNode{
		ID: "flow-node-1", Title: "A flow node",
		Settings: pkgBoards.FlowNodeSettings{Model: "opus", Effort: "high",
			Permission: runnerconfig.PermissionModeBypass, Folder: "/", Agent: harnessapi.HarnessClaude},
	}, playback.PlayAgent{Harness: harnessapi.HarnessClaude, Model: "opus"}, "A flow node")
	if err != nil {
		t.Fatalf("conversationFor = %v", err)
	}
	meta, err := rt.convs.Get(chat)
	if err != nil {
		t.Fatal(err)
	}
	if meta.Harness != harnessapi.HarnessClaude {
		t.Errorf("harness = %q, want the one selected for the flow node", meta.Harness)
	}
}

func TestChainRunSchedulerDurationWaitsThenChains(t *testing.T) {
	content := strings.Replace(schedulerBoard(""), `"at":""`, `"duration":"150ms"`, 1)
	rt := newRunnerTest(t, content)
	started := time.Now()
	rt.play("flow-node-1")
	rt.waitState(playback.ChainRunStateScheduled)
	if len(rt.prompts()) != 0 {
		t.Fatal("successor played before the wait elapsed")
	}
	rt.waitIdle()
	if time.Since(started) < 150*time.Millisecond {
		t.Fatal("duration was skipped")
	}
	if rt.board().FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusDone || len(rt.prompts()) != 1 {
		t.Fatal("duration scheduler did not finish and play its successor")
	}
}

func TestChainRunSchedulerDurationCanBeStopped(t *testing.T) {
	content := strings.Replace(schedulerBoard(""), `"at":""`, `"duration":"1h"`, 1)
	rt := newRunnerTest(t, content)
	rt.play("flow-node-1")
	rt.waitState(playback.ChainRunStateScheduled)
	rt.stop()
	rt.waitIdle()
	if len(rt.prompts()) != 0 {
		t.Fatal("stopped duration played its successor")
	}
	if rt.board().FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusInterrupted {
		t.Fatal("stopped scheduler was not marked interrupted")
	}
}
