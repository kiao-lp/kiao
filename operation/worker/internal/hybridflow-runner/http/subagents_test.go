package runnerhttp

import (
	pkgConversations "kiao/worker/internal/hybridflow-runner/conversations"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
	"strings"
	"testing"
)

func TestBlockTextReadsADelegationAsItsLine(t *testing.T) {
	rec := pkgConversations.ConversationRecord{Blocks: []pkgConversations.ConversationBlock{
		{Kind: harnessapi.BlockKindText, Text: "before "},
		{Kind: pkgConversations.BlockKindSubagent, Text: "child did things",
			Subagent: &pkgConversations.ConversationSubagent{Blocks: []pkgConversations.ConversationBlock{
				{Kind: harnessapi.BlockKindText, Text: "the child's own paragraph"},
			}}},
		{Kind: harnessapi.BlockKindText, Text: " after"},
	}}
	if got := rec.BlockText(); got != "before child did things after" {
		t.Errorf("blockText = %q, want the delegation's line in place", got)
	}
	if got := rec.BlockTail(); got != " after" {
		t.Errorf("blockTail = %q, want the last line said", got)
	}
	tail := pkgConversations.ConversationRecord{Blocks: []pkgConversations.ConversationBlock{
		{Kind: pkgConversations.BlockKindSubagent, Text: "child did things"},
	}}
	if got := tail.BlockTail(); got != "child did things" {
		t.Errorf("blockTail = %q, want a delegation the turn ended on", got)
	}
}

// The flat tool list holds what the turn did through its children too, where the delegation
// stands — a reader that knows no subagents still sees every call.
func TestBlockToolsCollectsTheChildrensCalls(t *testing.T) {
	rec := pkgConversations.ConversationRecord{Blocks: []pkgConversations.ConversationBlock{
		{Kind: harnessapi.BlockKindToolUse, Name: "Bash", Input: "ls"},
		{Kind: pkgConversations.BlockKindSubagent, Subagent: &pkgConversations.ConversationSubagent{Blocks: []pkgConversations.ConversationBlock{
			{Kind: harnessapi.BlockKindToolUse, Name: "Read", Input: "x"},
			{Kind: pkgConversations.BlockKindSubagent, Subagent: &pkgConversations.ConversationSubagent{Blocks: []pkgConversations.ConversationBlock{
				{Kind: harnessapi.BlockKindToolUse, Name: "Grep", Input: "y"},
			}}},
		}}},
	}}
	tools := rec.BlockTools()
	if len(tools) != 3 || tools[0].Name != "Bash" || tools[1].Name != "Read" || tools[2].Name != "Grep" {
		t.Errorf("tools = %+v, want the turn's and its children's in order", tools)
	}
}

// A delegation's blocks draw on the record's own budgets: past the tool cap the oldest calls go —
// the child's with them — and the delegation says it was cut along with the record.
func TestCapBlocksSpendsTheBudgetsInsideDelegations(t *testing.T) {
	child := []pkgConversations.ConversationBlock{}
	for i := 0; i < 10; i++ {
		child = append(child, pkgConversations.ConversationBlock{Kind: harnessapi.BlockKindToolUse, Name: "Read"})
	}
	rec := pkgConversations.ConversationRecord{Blocks: []pkgConversations.ConversationBlock{
		{Kind: pkgConversations.BlockKindSubagent, Text: "child did things",
			Subagent: &pkgConversations.ConversationSubagent{Blocks: child}},
	}}
	for i := 0; i < pkgConversations.MaxRecordTools; i++ {
		rec.Blocks = append(rec.Blocks, pkgConversations.ConversationBlock{Kind: harnessapi.BlockKindToolUse, Name: "Bash"})
	}
	capped := pkgConversations.CapBlocks(rec)
	// Walked backwards, the parent's own calls spend the budget first: the child's ten are the
	// oldest and go, and the delegation's list is empty rather than dropped.
	sub := capped.Blocks[0].Subagent
	if sub == nil || len(sub.Blocks) != 0 || !sub.Truncated {
		t.Fatalf("subagent = %+v, want its calls cut and marked", sub)
	}
	if !capped.Truncated {
		t.Error("Truncated = false, want the record marked with its delegation")
	}
	if got := len(capped.Blocks); got != pkgConversations.MaxRecordTools+1 {
		t.Errorf("%d blocks kept, want the delegation and the newest %d calls", got, pkgConversations.MaxRecordTools)
	}
}

// A child's dumped file is as unbounded as its parent's: results are held to what a transcript
// can show however deep the call sits.
func TestCapBlocksHoldsNestedResults(t *testing.T) {
	rec := pkgConversations.ConversationRecord{Blocks: []pkgConversations.ConversationBlock{
		{Kind: pkgConversations.BlockKindSubagent, Subagent: &pkgConversations.ConversationSubagent{Blocks: []pkgConversations.ConversationBlock{
			{Kind: harnessapi.BlockKindToolUse, Name: "Bash", Result: strings.Repeat("x", protocol.MaxBlockResultChars+10)},
		}}},
	}}
	capped := pkgConversations.CapBlocks(rec)
	got := capped.Blocks[0].Subagent.Blocks[0].Result
	if len([]rune(got)) > protocol.MaxBlockResultChars+len([]rune(protocol.TruncationMarker)) {
		t.Errorf("nested result kept %d runes, want it held to the cap", len([]rune(got)))
	}
	if !capped.Truncated {
		t.Error("Truncated = false, want the record marked")
	}
}

// Records without delegations obey the text budget, newest-first cuts and truncation marker.
func TestCapBlocksWithoutDelegationsIsUnchanged(t *testing.T) {
	rec := pkgConversations.ConversationRecord{Blocks: []pkgConversations.ConversationBlock{
		{Kind: harnessapi.BlockKindText, Text: "old"},
		{Kind: harnessapi.BlockKindToolUse, Name: "Bash"},
		{Kind: harnessapi.BlockKindText, Text: "new"},
	}}
	capped := pkgConversations.CapBlocks(rec)
	if capped.Truncated || len(capped.Blocks) != 3 {
		t.Fatalf("blocks = %+v truncated=%v, want the reply untouched", capped.Blocks, capped.Truncated)
	}
}

// The transcript endpoint returns the recorded delegation and its nested blocks.
func TestBlockDtoOfReportsADelegation(t *testing.T) {
	dto := pkgConversations.BlockDtoOf(pkgConversations.ConversationBlock{Kind: pkgConversations.BlockKindSubagent, Text: "child did things",
		Subagent: &pkgConversations.ConversationSubagent{SubagentID: "sub-1", Status: "completed",
			Blocks: []pkgConversations.ConversationBlock{{Kind: harnessapi.BlockKindToolUse, Name: "Read", Input: "x"}}}})
	if dto.Kind != pkgConversations.BlockKindSubagent || dto.Text != "child did things" {
		t.Fatalf("dto = %+v, want the delegation where it happened", dto)
	}
	if dto.Subagent == nil || dto.Subagent.SubagentID != "sub-1" || dto.Subagent.Status != "completed" {
		t.Fatalf("subagent = %+v, want the delegation's metadata", dto.Subagent)
	}
	if len(dto.Subagent.Blocks) != 1 || dto.Subagent.Blocks[0].Name != "Read" {
		t.Errorf("blocks = %+v, want what the child did", dto.Subagent.Blocks)
	}
	plain := pkgConversations.BlockDtoOf(pkgConversations.ConversationBlock{Kind: harnessapi.BlockKindText, Text: "plain"})
	if plain.Subagent != nil {
		t.Errorf("subagent = %+v, want none on a block that holds none", plain.Subagent)
	}
}
