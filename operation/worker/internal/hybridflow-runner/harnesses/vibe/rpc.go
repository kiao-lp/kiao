package vibe

import (
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"

	turntrace "kiao/worker/internal/hybridflow-runner/conversations/trace"
)

type configOption struct {
	ID      string
	Value   string `json:"currentValue"`
	Options []struct{ Value string }
}

func (o configOption) offered(value string) bool {
	for _, choice := range o.Options {
		if choice.Value == value {
			return true
		}
	}
	return false
}

type response struct {
	ProtocolVersion int
	SessionID       string
	ConfigOptions   []configOption
	StopReason      string
	Usage           *struct{ InputTokens, OutputTokens, CachedReadTokens int64 }
}

func (r response) option(id string) configOption {
	for _, o := range r.ConfigOptions {
		if o.ID == id {
			return o
		}
	}
	return configOption{}
}

var errSessionNotFound = errors.New("Mistral Vibe could not find this session.")

var errAuth = errors.New("Mistral Vibe could not sign in. Open Credential Store, select Mistral Vibe and sign in through your browser.")

var errUnsupportedEffort = errors.New("The selected Mistral Vibe model does not support this reasoning effort. Choose another effort for this model.")

func rpcError(method string, code int, message string) error {
	// Vibe's raw provider errors can include credentials and request bodies.
	switch code {
	case -32000:
		return errAuth
	case -31001:
		return errors.New("Mistral Vibe reached a usage limit. Check your provider quota before retrying.")
	case -31002:
		return errors.New("Mistral Vibe could not load its configuration. Check the selected provider and model in config.toml.")
	case -31003, -31004:
		return errors.New("The conversation is too long for Mistral Vibe. Compact it or start a new one.")
	case -31005:
		return errors.New("The model declined the request. Try rephrasing your message.")
	case -31006:
		return errors.New("Mistral Vibe could not compact the conversation. Retry or start a new one.")
	case -31007:
		return errors.New("Mistral Vibe could not read the attached image. Check its format and size.")
	case -31008:
		return errors.New("The selected Mistral Vibe model does not accept images. Choose a model with image support.")
	case -31009:
		return errors.New("Mistral Vibe could not check the account. Retry when the provider is available.")
	case -31010, -31011:
		return errors.New("This Mistral Vibe session is already open. Close the other session and retry.")
	case -31012:
		return errors.New("This Mistral plan does not include the selected model. Choose a different model.")
	case -31013:
		return errors.New("The connection to the Mistral Vibe session ended. Retry your message.")
	case -32603:
		if method == "session/prompt" && strings.Contains(message, "reasoning_effort") && strings.Contains(message, "is not supported for this model") {
			return errUnsupportedEffort
		}
	case -32602:
		if method == "session/resume" || method == "session/load" {
			return errSessionNotFound
		}
		if method == "session/fork" {
			return errors.New("Mistral Vibe could not fork at this reply. Try a more recent reply.")
		}
	}
	return fmt.Errorf("Mistral Vibe refused %s (ACP error %d).", method, code)
}

// Calls run in sequence. While waiting for each reply, service notifications
// and reverse requests, whose IDs are independent of ours.
func (d *driver) call(method string, params map[string]any) (response, error) {
	d.next++
	var empty response
	if err := d.send(map[string]any{"id": d.next, "method": method, "params": params}); err != nil {
		return empty, fmt.Errorf("Could not send %s to Mistral Vibe. %w", method, err)
	}
	// Session parameters contain resolved MCP credentials. Only log the method.
	d.run.Trace.Note("Mistral Vibe ACP " + method)
	for d.stdout.Scan() {
		d.run.Activity.Signal()
		raw := d.stdout.Bytes()
		var frame struct {
			JSONRPC string
			ID      json.RawMessage
			Method  string
			Params  json.RawMessage
			Result  *response
			Error   *struct {
				Code    int
				Message string
			}
		}
		if json.Unmarshal(raw, &frame) != nil || frame.JSONRPC != "2.0" {
			return empty, errors.New("Mistral Vibe returned an invalid ACP message.")
		}
		// A load replays private history. Provider errors can contain credentials.
		if method != "session/load" && frame.Error == nil && d.run.Trace.StreamKept() {
			d.run.Trace.StreamLine(turntrace.TraceOut, string(raw))
		}
		if frame.Method != "" {
			if len(frame.ID) > 0 {
				if err := d.request(frame.ID, frame.Method, frame.Params); err != nil {
					return empty, err
				}
			} else if frame.Method == "session/update" && method == "session/load" {
				d.matchFork(frame.Params)
			} else if frame.Method == "session/update" && method == "session/prompt" {
				if err := d.update(frame.Params); err != nil {
					return empty, err
				}
			}
			continue
		}
		if string(frame.ID) != strconv.Itoa(d.next) {
			return empty, errors.New("Mistral Vibe returned an unexpected ACP response.")
		}
		if frame.Error != nil {
			return empty, rpcError(method, frame.Error.Code, frame.Error.Message)
		}
		if frame.Result == nil {
			return empty, errors.New("Mistral Vibe omitted its ACP result.")
		}
		return *frame.Result, nil
	}
	if err := d.stdout.Err(); err != nil {
		return empty, fmt.Errorf("Could not read the Mistral Vibe response. %w", err)
	}
	return empty, fmt.Errorf("Mistral Vibe exited during %s. Check the vibe-acp installation and worker configuration.", method)
}
