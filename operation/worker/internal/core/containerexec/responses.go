package containerexec

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"kiao/worker/internal/core/credentials"
)

const (
	ResponsesTransport  = "codex-responses"
	ResponsesCredential = "CODEX_RESPONSES_KEY"
	responsesOrigin     = "https://api.openai.com"
	responsesPath       = "/v1/responses"
	maxResponseRequest  = 32 << 20
)

func responsesOperation() Operation {
	return Operation{Transport: ResponsesTransport, Destination: responsesOrigin, Resource: responsesPath, Method: http.MethodPost}
}

// Responses uses the project's dedicated API identity only for inline, stateless
// inference. Server-side tools, remote media and stored provider resources have
// separate authority and are outside this grant.
type Responses struct {
	Store  *credentials.Store
	client *http.Client
}

func (t Responses) key(g Grant) (string, error) {
	if g.Operation != responsesOperation() || g.Credential != ResponsesCredential || t.Store == nil {
		return "", errors.New("Codex requires a POST grant for the OpenAI Responses API and its dedicated project key")
	}
	key := t.Store.Values(ResponsesCredential).Secret
	if strings.TrimSpace(key) == "" || strings.ContainsAny(key, "\r\n") {
		return "", errors.New("configure the container Codex API key in Credential Store")
	}
	return key, nil
}

func (t Responses) Check(g Grant) error { _, err := t.key(g); return err }

var responsesClient = &http.Client{
	Transport:     &http.Transport{ResponseHeaderTimeout: 90 * time.Second, IdleConnTimeout: 60 * time.Second},
	Timeout:       15 * time.Minute,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func (t Responses) Execute(ctx context.Context, g Grant, body io.Reader, out io.Writer) error {
	key, err := t.key(g)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, responsesOrigin+responsesPath, body)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	client := t.client
	if client == nil {
		client = responsesClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return errors.New("Codex provider unavailable")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		return errors.New("Codex provider refused inference")
	}
	// An upstream diagnostic may quote an authorization value, even on an SSE
	// stream that already returned 200. A complete event line spans HTTP chunks.
	lines := bufio.NewScanner(resp.Body)
	lines.Buffer(make([]byte, 32<<10), maxResponseRequest)
	for lines.Scan() {
		line := strings.ReplaceAll(lines.Text(), key, "[redacted]")
		if _, err := io.WriteString(out, line+"\n"); err != nil {
			return err
		}
	}
	return lines.Err()
}

// Re-encode validated JSON before dispatch so duplicate keys and ignored fields
// cannot have another meaning at the provider. The output contains inline input
// and client-executed tool declarations only.
func inferenceBody(raw []byte, model string) ([]byte, bool) {
	var data map[string]any
	if json.Unmarshal(raw, &data) != nil || model == "" || data["model"] != model || data["stream"] != true {
		return nil, false
	}
	input, ok := data["input"].([]any)
	if !ok {
		return nil, false
	}
	for _, value := range input {
		item, ok := value.(map[string]any)
		if !ok {
			return nil, false
		}
		switch item["type"] {
		case "message", nil:
			if !inlineContent(item["content"]) {
				return nil, false
			}
		case "function_call", "custom_tool_call", "reasoning":
		case "function_call_output", "custom_tool_call_output":
			if !inlineContent(item["output"]) {
				return nil, false
			}
		default:
			return nil, false
		}
		// Object IDs are references to the provider's stored responses.
		delete(item, "id")
	}
	if tools, exists := data["tools"]; exists && !clientTools(tools) {
		return nil, false
	}
	allowed := map[string]any{"model": model, "input": input, "store": false, "stream": true}
	for _, field := range []string{"instructions", "tools", "parallel_tool_calls", "reasoning", "text", "service_tier", "max_output_tokens", "temperature", "top_p"} {
		if v, exists := data[field]; exists {
			allowed[field] = v
		}
	}
	allowed["include"] = []string{"reasoning.encrypted_content"}
	b, err := json.Marshal(allowed)
	return b, err == nil
}

func inlineContent(value any) bool {
	if _, ok := value.(string); ok {
		return true
	}
	items, ok := value.([]any)
	if !ok {
		return false
	}
	for _, v := range items {
		part, ok := v.(map[string]any)
		if !ok {
			return false
		}
		switch part["type"] {
		case "input_text", "output_text":
			if _, ok := part["text"].(string); !ok {
				return false
			}
		case "input_image":
			u, _ := part["image_url"].(string)
			if !strings.HasPrefix(u, "data:image/") || part["file_id"] != nil {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func clientTools(value any) bool {
	tools, ok := value.([]any)
	if !ok {
		return false
	}
	for _, v := range tools {
		tool, ok := v.(map[string]any)
		if !ok {
			return false
		}
		switch tool["type"] {
		case "function", "custom":
		case "namespace":
			if !clientTools(tool["tools"]) {
				return false
			}
		default:
			return false
		}
	}
	return true
}

type responseStream struct{ http.ResponseWriter }

func (s responseStream) Write(p []byte) (int, error) {
	n, err := s.ResponseWriter.Write(p)
	if err == nil {
		err = http.NewResponseController(s.ResponseWriter).Flush()
	}
	return n, err
}

func serveResponses(w http.ResponseWriter, r *http.Request, model string, grants map[Operation]Grant, t Transport) {
	g, ok := grants[responsesOperation()]
	if !ok || t == nil || model == "" || r.Method != http.MethodPost || r.URL.RequestURI() != responsesPath {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxResponseRequest))
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	body, valid := inferenceBody(raw, model)
	if !valid {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	w.Header().Set("Content-Type", "text/event-stream")
	if err := t.Execute(r.Context(), g, bytes.NewReader(body), responseStream{w}); err != nil {
		http.Error(w, "Codex provider request failed", http.StatusBadGateway)
	}
}
