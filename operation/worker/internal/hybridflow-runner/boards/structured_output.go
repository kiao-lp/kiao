package boards

import (
	"bytes"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

type OutputContract struct {
	schema *jsonschema.Schema
	raw    json.RawMessage
}

func CompileOutput(raw json.RawMessage) (*OutputContract, error) {
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("invalid output schema: %w", err)
	}
	c := jsonschema.NewCompiler()
	c.DefaultDraft(jsonschema.Draft2020)
	c.UseLoader(jsonschema.SchemeURLLoader{})
	const location = "urn:hybridflow:output"
	if err := c.AddResource(location, doc); err != nil {
		return nil, err
	}
	schema, err := c.Compile(location)
	if err != nil {
		return nil, fmt.Errorf("invalid output schema: %w", err)
	}
	return &OutputContract{schema: schema, raw: append(json.RawMessage(nil), raw...)}, nil
}

func (c *OutputContract) Prompt(prompt string) string {
	if c == nil {
		return prompt
	}
	return prompt + "\n\nWhen completing the task successfully, include exactly one fenced code block labelled output " +
		"in your final message. Put valid JSON matching the schema below inside it. This block is exported as input " +
		"to the next task; prose and other code blocks are not exported. Do not wrap the JSON in another object " +
		"or a JSON string beyond what the schema requires, and do not put comments in it.\n\nSyntax:\n```output\n<JSON matching the schema>\n```\n\nJSON Schema:\n" + string(c.raw)
}

var codeFenceLine = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})(.*)$")

type codeFence struct {
	label      string
	start, end int // Line numbers. A negative end marks an unclosed fence.
}

func codeFences(lines []string) []codeFence {
	var blocks []codeFence
	var fence string
	var block codeFence
	for index, line := range lines {
		match := codeFenceLine.FindStringSubmatch(line)
		if match == nil {
			continue
		}
		if fence == "" {
			fence = match[1]
			block = codeFence{label: strings.TrimSpace(match[2]), start: index, end: -1}
		} else if match[1][0] == fence[0] && len(match[1]) >= len(fence) && strings.TrimSpace(match[2]) == "" {
			block.end = index
			blocks = append(blocks, block)
			fence = ""
		}
	}
	if fence != "" {
		blocks = append(blocks, block)
	}
	return blocks
}

func (c *OutputContract) Extract(message string) (json.RawMessage, error) {
	if c == nil {
		return nil, nil
	}
	return c.extractBlock(message, nil)
}

// ScriptOutput keeps the exit-code result for scripts without an export.
// A selected schema must accept that result or the explicit output block.
func (c *OutputContract) ScriptOutput(stdout string, exitCode int) (json.RawMessage, error) {
	fallback := json.RawMessage(fmt.Sprintf(`{"exitCode":%d}`, exitCode))
	if c == nil {
		return fallback, nil
	}
	return c.extractBlock(stdout, fallback)
}

func (c *OutputContract) extractBlock(message string, fallback json.RawMessage) (json.RawMessage, error) {
	raw, err := ReadOutputBlock(message)
	if err != nil {
		return nil, err
	}
	if raw == nil {
		if fallback != nil {
			if err := c.Validate(fallback); err != nil {
				return nil, fmt.Errorf("the exit code alone does not match the schema. Write one output block to stdout")
			}
			return fallback, nil
		}
		return nil, fmt.Errorf("the final message must contain exactly one complete output block")
	}
	if err := c.Validate(raw); err != nil {
		return nil, err
	}
	return raw, nil
}

// Schema returns the card's output contract for provenance and comparison.
func (c *OutputContract) Schema() json.RawMessage {
	if c == nil {
		return nil
	}
	return bytes.Clone(c.raw)
}

// ReadOutputBlock extracts a single optional JSON export before schema validation.
func ReadOutputBlock(message string) (json.RawMessage, error) {
	var raw []byte
	lines := strings.Split(strings.ReplaceAll(message, "\r\n", "\n"), "\n")
	for _, block := range codeFences(lines) {
		if block.label != "output" {
			continue
		}
		if raw != nil || block.end < 0 {
			return nil, fmt.Errorf("expected exactly one complete output block")
		}
		raw = []byte(strings.TrimSpace(strings.Join(lines[block.start+1:block.end], "\n")))
	}
	if raw == nil {
		return nil, nil
	}
	if !json.Valid(raw) {
		return nil, fmt.Errorf("the output block is not valid JSON")
	}
	var compact bytes.Buffer
	_ = json.Compact(&compact, raw)
	return compact.Bytes(), nil
}

// Validate checks a supplied JSON value against the selected output schema.
func (c *OutputContract) Validate(raw json.RawMessage) error {
	value, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
	if err != nil {
		return err
	}
	if err := c.schema.Validate(value); err != nil {
		return fmt.Errorf("output does not match its JSON Schema: %w", err)
	}
	return nil
}

// Input reads completed predecessor outputs. A parallel gateway uses board order.
// Direct play of an exclusive gateway uses the most recent completed predecessor.
func (b *BoardContent) Input(id string) json.RawMessage {
	preds := b.PredecessorsOf(id)
	if len(preds) == 0 {
		return nil
	}
	if b.FlowNode(id).Type == FlowNodeTypeExclusiveGateway {
		var latest *FlowNode
		for i := range preds {
			node := &preds[i]
			if node.Completed() && (latest == nil || node.Completion > latest.Completion) {
				latest = node
			}
		}
		if latest == nil {
			return nil
		}
		return bytes.Clone(latest.Output)
	}
	values := make([]json.RawMessage, len(preds))
	hasOutput := false
	for i, node := range preds {
		if node.Completed() && len(node.Output) > 0 {
			values[i], hasOutput = node.Output, true
		}
	}
	if !hasOutput {
		return nil
	}
	if len(values) == 1 {
		return append(json.RawMessage(nil), values[0]...)
	}
	raw, _ := json.Marshal(values)
	return raw
}
