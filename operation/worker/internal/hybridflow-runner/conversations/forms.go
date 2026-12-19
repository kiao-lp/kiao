package conversations

import (
	"errors"

	"kiao/worker/internal/hybridflow-runner/boards"
)

var ErrFormClosed = errors.New("This form is no longer waiting for an answer. Reopen the conversation to see the latest reply.")

// Extract before transcript text is capped. The form travels as data, keeping
// its definition out of rendered Markdown and out of task completion directives.
func (rec *ConversationRecord) ExtractForm() {
	block, _ := rec.finalTextBlock()
	if block == nil {
		return
	}
	form, text, err := boards.ParseConversationForm(block.Text)
	if err != nil {
		rec.FormError = err.Error()
		block.Text = rec.FormError
	} else if form != nil {
		rec.Form = form
		block.Text = text
	}
}

// PendingForm consults the original assistant record, never a schema supplied by
// the answering client. Forked transcripts have no pending request of their own.
func (s *ConversationStore) PendingForm(id, turnID string) (ConversationRecord, error) {
	entry, err := s.Entry(id)
	if err != nil {
		return ConversationRecord{}, err
	}
	entry.Mu.Lock()
	defer entry.Mu.Unlock()
	if turnID == "" || entry.meta.PendingFormID != turnID {
		return ConversationRecord{}, ErrFormClosed
	}
	records, err := readTranscript(s.transcriptPath(id))
	if err != nil {
		return ConversationRecord{}, err
	}
	for i := len(records) - 1; i >= 0; i-- {
		rec := records[i]
		if rec.Role == RoleNotice {
			continue
		}
		if rec.Role == RoleAssistant && rec.TurnID == turnID && rec.Form != nil {
			return rec, nil
		}
		break
	}
	return ConversationRecord{}, ErrFormClosed
}
