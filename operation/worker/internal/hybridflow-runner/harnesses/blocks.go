package harnesses

import (
	"time"
)

const BlockKindText = "text"

const BlockKindThinking = "thinking"

const BlockKindToolUse = "tool_use"

const (
	TextPhaseCommentary    = "commentary"
	TextPhasePartialAnswer = "partial_answer"
	TextPhaseFinalAnswer   = "final_answer"
)

// turnBlock preserves the harness's reply order.
type TurnBlock struct {
	Kind string
	// text carries blockKindText and blockKindThinking. A redacted thinking block has none.
	Text string
	// Phase classifies assistant text when supplied by the harness.
	Phase string
	// For tool_use: tool name, short input summary, and full input.
	Name   string
	Input  string
	Detail string
	// toolUseID joins separately arriving calls and results.
	ToolUseID string
	// Some harnesses report the outcome with the call. Others send it separately.
	Result   string
	IsError  bool
	ExitCode *int
	// Timing is transcript-only; the wire omits it.
	At         time.Time
	DurationMs int64
}

// wireBlock is the live subset of a transcript block, also used by sync. Timing stays on disk.
func WireBlock(block TurnBlock) map[string]any {
	frame := map[string]any{"kind": block.Kind}
	if block.Kind == BlockKindToolUse {
		frame["name"] = block.Name
		if block.Input != "" {
			frame["input"] = block.Input
		}
		if block.Detail != "" {
			frame["detail"] = block.Detail
		}
		if block.ToolUseID != "" {
			frame["toolUseId"] = block.ToolUseID
		}
		if block.Result != "" {
			frame["result"] = block.Result
		}
		if block.IsError {
			frame["isError"] = true
		}
		if block.ExitCode != nil {
			frame["exitCode"] = *block.ExitCode
		}
		return frame
	}
	frame["text"] = block.Text
	return frame
}

// promptFile covers uploaded attachments and store images; store images have no upload id or TTL.
type PromptFile struct {
	Path      string
	MediaType string
	Size      int64
}
