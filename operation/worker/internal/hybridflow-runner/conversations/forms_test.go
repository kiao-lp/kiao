package conversations

import (
	"errors"
	"testing"

	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
)

const formBlock = "```form\n" + `{"message":"Ready?","schema":{"type":"boolean"}}` + "\n```"

func TestExtractFormOnlyFromFinalAssistantText(t *testing.T) {
	for _, blocks := range [][]ConversationBlock{
		{{Kind: harnessapi.BlockKindText, Text: formBlock, Phase: harnessapi.TextPhaseCommentary}},
		{{Kind: harnessapi.BlockKindText, Text: formBlock, Phase: harnessapi.TextPhasePartialAnswer}},
		{{Kind: harnessapi.BlockKindText, Text: formBlock}, {Kind: harnessapi.BlockKindToolUse}},
		{{Kind: harnessapi.BlockKindText, Text: formBlock}, {Kind: harnessapi.BlockKindText, Text: "Done."}},
		{{Kind: harnessapi.BlockKindThinking, Text: formBlock}},
	} {
		record := ConversationRecord{Role: RoleAssistant, Blocks: blocks}
		record.ExtractForm()
		if record.Form != nil || record.FormError != "" {
			t.Fatalf("acted on intermediate blocks: %+v", blocks)
		}
	}
}

func TestFormReplyConsumedOnceAcrossTabs(t *testing.T) {
	store := newTestConversationStore(t)
	meta := mustCreate(t, store, "chat")
	record := ConversationRecord{Role: RoleAssistant, TurnID: "request", Blocks: []ConversationBlock{
		{Kind: harnessapi.BlockKindText, Text: formBlock, Phase: harnessapi.TextPhaseFinalAnswer},
	}}
	record.ExtractForm()
	mustAppend(t, store, meta.ID, record, nil)
	mustAppend(t, store, meta.ID, ConversationRecord{Role: RoleNotice, Text: "Waiting."}, nil)
	pending, err := store.PendingForm(meta.ID, "request")
	if err != nil || pending.Form == nil || pending.Blocks[0].Text != "Ready?" {
		t.Fatalf("pending: %+v, %v", pending, err)
	}
	results := make(chan error, 2)
	for _, turn := range []string{"a", "b"} {
		go func() {
			_, err := store.AppendAndUpdate(meta.ID, ConversationRecord{Role: RoleUser, TurnID: turn, Text: "true", FormReplyTo: "request"}, nil)
			results <- err
		}()
	}
	accepted, refused := 0, 0
	for range 2 {
		if err := <-results; err == nil {
			accepted++
		} else if errors.Is(err, ErrFormClosed) {
			refused++
		} else {
			t.Fatal(err)
		}
	}
	if accepted != 1 || refused != 1 || len(mustMessages(t, store, meta.ID)) != 3 {
		t.Fatalf("%d accepted, %d refused", accepted, refused)
	}
}
