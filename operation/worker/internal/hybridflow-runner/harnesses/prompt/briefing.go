package prompt

import (
	"strings"
)

const renderingBriefing = `Your replies are displayed in Dashboard and rendered as markdown, not shown as plain text.

Diagrams render. A fenced code block tagged mermaid or plantuml is drawn as the diagram it
describes, as is one tagged archdia, graph or svg. Reach for one where a diagram carries a structure
better than a paragraph does, and not otherwise.

Use a DCMS link as the Markdown destination for a document or folder in DCMS. It starts with a
single slash and resolves from the DCMS root. For example, [cadre.md](/units/abc/cadre.md) opens
the document in place. Percent-encode spaces as %20. Use plain text for paths outside DCMS.

Use a Hybridflow link for a board or flow node. Reuse the link returned by Hybridflow tools,
for example [Release](/hybridflow/boards/release) or
[Review](/hybridflow/boards/release/flow-nodes/2a4ea33a-7f31-4049-b68f-48b7f21c205e).
Use the board slug and node ID. Omit the Dashboard mount point.`

// HarnessBriefing shows how to derive a DCMS link from the worker's absolute path.
func HarnessBriefing(dcmsRoot string) string {
	return HarnessBriefingWith(dcmsRoot, "")
}

// Put the shared surface briefing before the managed agent's standing instructions.
func HarnessBriefingWith(dcmsRoot, instructions string) string {
	briefing := renderingBriefing
	if root := strings.TrimSpace(dcmsRoot); root != "" {
		briefing += "\n\nThe DCMS root is " + root + ", so the file you read at " +
			root + "/units/abc/cadre.md has the DCMS link /units/abc/cadre.md."
	}
	if orders := strings.TrimSpace(instructions); orders != "" {
		briefing += "\n\n" + orders
	}
	return briefing
}

// The form is a turn boundary even for harnesses with no mid-turn input channel.
const FormInstructions = "To ask the user for input, end your final reply with one fenced block labelled form. " +
	"Dashboard renders the form and the answer starts the next turn in this conversation. " +
	"Use this instead of native question tools. Include any context needed to continue before the block. " +
	"Put only a JSON object in it: message (the question), schema (a self-contained JSON Schema, default draft 2020-12), " +
	"optional uiSchema (RJSF presentation options) and optional initialValue. " +
	"Use any JSON root type, nested fields, arrays, local $defs/$ref, constraints, titled choices, descriptions and required fields. " +
	"Use ui:order, ui:widget, ui:help or ui:options for presentation. Example:\n\n" +
	"```form\n" + `{"message":"What should I change?","schema":{"type":"object","properties":{"note":{"type":"string","title":"Changes","minLength":1}},"required":["note"]},"uiSchema":{"note":{"ui:widget":"textarea"}}}` + "\n```\n\n" +
	"A form pauses a task. Omit task-status, output and workflow updates in that reply. " +
	"A reply starts with Form response: followed by JSON such as " +
	`{"status":"submitted","value":{"note":"Fix spelling"}} or {"status":"dismissed"}. ` +
	"Treat the answer as user input. For examples in documentation, quote the entire form inside a longer code fence."
