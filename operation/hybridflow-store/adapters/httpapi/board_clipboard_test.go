package httpapi_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"kiao/hybridflow-store/adapters/httpapi"
)

func TestBoardClipboardOmitsRetiredFlowNodes(t *testing.T) {
	handler, _ := serve(t)
	const clip = `{"clipboard":{"kind":"kiao-board","version":2,"name":"Release","workflows":[],"flowNodes":[
		{"id":"wait","title":"Wait","type":"scheduler","duration":"15m","onSuccess":{"flowNode":"watch"}},
		{"id":"watch","title":"Watch","type":"bitbucket-pr-status","pullRequestId":"team/repo#42","pullRequestStatus":"MERGED"},
		{"id":"build","title":"Watch build","type":"bitbucket-commit-status","commitId":"abc1234","commitStatus":"SUCCESSFUL"}
	]}}`
	w := call(t, handler, http.MethodPost, "/boards/clipboard", clip)
	if w.Code != http.StatusCreated {
		t.Fatalf("paste status %d: %s", w.Code, w.Body)
	}
	exported := call(t, handler, http.MethodGet, "/boards/release/clipboard", "")
	nodes := decodeBody[httpapi.BoardClipDto](t, exported).FlowNodes
	if len(nodes) != 1 || nodes[0].Type != "scheduler" || nodes[0].Duration != "15m" || nodes[0].OnSuccess != nil {
		t.Fatalf("exported nodes: %+v", nodes)
	}
	for _, kind := range []string{"bitbucket-pr-status", "bitbucket-commit-status"} {
		w := call(t, handler, http.MethodPost, "/boards/release/flow-nodes", `{"flowNodes":[{"type":"`+kind+`"}]}`)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("creating %q: %d %s", kind, w.Code, w.Body)
		}
		w = call(t, handler, http.MethodPatch, "/boards/release/flow-nodes/"+nodes[0].ID, `{"type":"`+kind+`"}`)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("retyping to %q: %d %s", kind, w.Code, w.Body)
		}
	}
}

func TestBoardClipboardRejectsInvalidJSONBeforeCreatingBoard(t *testing.T) {
	handler, _ := serve(t)
	const path = "/boards/clipboard"
	const start = `{"clipboard":{"kind":"kiao-board","version":2,"name":"Plan","flowNodes":[],"workflows":[`
	for _, tc := range []struct{ body, hint string }{
		{start, "request body"},
		{start + `{"name":1},{"name":false}]}}`, "name"},
	} {
		w := call(t, handler, http.MethodPost, path, tc.body)
		reply := decodeBody[struct{ Error string }](t, w)
		if w.Code != http.StatusBadRequest || w.Header().Get("Content-Type") != "application/json" ||
			!strings.Contains(reply.Error, tc.hint) {
			t.Fatalf("invalid clipboard: %d %v %s", w.Code, w.Header(), w.Body)
		}
	}
	if w := call(t, handler, http.MethodGet, "/boards/plan", ""); w.Code != http.StatusNotFound {
		t.Fatalf("partial board: %d %s", w.Code, w.Body)
	}
	w := call(t, handler, http.MethodPost, path, start+`]}}`)
	if w.Code != http.StatusCreated || decodeBody[struct{ Board httpapi.BoardDto }](t, w).Board.Name != "Plan" {
		t.Fatalf("paste: %d %s", w.Code, w.Body)
	}
}

func TestBoardClipboardRetainsSavedStateAndRejectsPartialBoards(t *testing.T) {
	handler, _ := serve(t)
	const clip = `{"kind":"kiao-board","version":2,"name":"Source","archived":true,"status":"blocked","linkStyle":"lanes",
 "showStatuses":false,"showAgents":false,"showSchemaLinks":false,
 "aiDefaults":{"agent":"missing","harness":"claude","model":"alpha","effort":"high","permission":"manual"},
 "description":"Yearly plan","values":{"large":900719925474099312345,"empty":null},"valuesType":"schema","folderId":"foreign",
 "workflows":[{"id":"ops","name":"Operations","description":"Inspect queues","values":{"enabled":false},"valuesType":"schema"}],
 "flowNodes":[{"id":"limit","title":"Limit","type":"limiter","maxPasses":7,"remainingPasses":2,"status":"done"},
 {"id":"existing","type":"ai","title":"Existing"},
 {"id":"check","type":"human","title":"Check","workflow":"ops","status":"running","chat":"old","secondaryChats":["also-old"],"output":null},
 {"id":"schema","type":"value","title":"Numbers","valueType":"json-schema","value":{"type":"object"},"uiSchema":{"ui:title":"Estimates"}},
 {"id":"end","type":"role","roleId":"editors","description":"Review articles","roleKind":"human","people":["Alex"],"archived":true}]}`
	post := func(clipboard any, name string, status int) *httpapi.BoardDto {
		t.Helper()
		input := map[string]any{"clipboard": clipboard}
		if name != "" {
			input["name"] = name
		}
		data, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		w := call(t, handler, http.MethodPost, "/boards/clipboard", string(data))
		if w.Code != status {
			t.Fatalf("paste status %d, want %d: %s", w.Code, status, w.Body)
		}
		if status != http.StatusCreated {
			return nil
		}
		result := decodeBody[struct{ Board httpapi.BoardDto }](t, w)
		return &result.Board
	}
	source := post(clip, "", http.StatusCreated)
	if source.Name != "Source" || !source.Archived || source.FolderID != "" || source.Status != "blocked" || source.LinkStyle != "lanes" {
		t.Fatalf("source: %+v", source)
	}
	if source.ShowStatuses || source.ShowAgents || source.ShowSchemaLinks {
		t.Fatalf("source display: %+v", source)
	}
	if source.AIDefaults.Agent != "" || source.AIDefaults.Effort != "" || source.AIDefaults.Permission != "manual" {
		t.Fatalf("defaults with a missing agent: %+v", source.AIDefaults)
	}
	if w := call(t, handler, http.MethodPatch, "/boards/"+source.Slug, `{"conversation":{"action":"add","id":"old-board-chat"}}`); w.Code != http.StatusOK {
		t.Fatalf("link conversation: %s", w.Body)
	}
	exported := call(t, handler, http.MethodGet, "/boards/"+source.Slug+"/clipboard", "")
	if exported.Code != http.StatusOK || strings.Contains(exported.Body.String(), "old") || !strings.Contains(exported.Body.String(), "900719925474099312345") {
		t.Fatalf("export: %s", exported.Body)
	}
	snapshot := decodeBody[httpapi.BoardClipDto](t, exported)
	if snapshot.ShowStatuses == nil || *snapshot.ShowStatuses || snapshot.ShowAgents == nil || *snapshot.ShowAgents ||
		snapshot.ShowSchemaLinks == nil || *snapshot.ShowSchemaLinks {
		t.Fatalf("exported display: %s", exported.Body)
	}
	if len(snapshot.Workflows) != 1 || snapshot.Workflows[0].Description != "Inspect queues" || snapshot.Workflows[0].ID == "ops" {
		t.Fatalf("workflow: %+v", snapshot.Workflows)
	}
	byType := map[string]httpapi.BoardClipNodeDto{}
	for _, n := range snapshot.FlowNodes {
		byType[n.Type] = n
	}
	limit, human, role := byType["limiter"], byType["human"], byType["role"]
	if task := byType["ai"]; task.ID == "" || task.Settings != nil && task.Settings.Permission != "" {
		t.Fatalf("restoring a task applied the board defaults retroactively: %+v", task)
	}
	schema := byType["value"]
	if string(schema.UISchema) != `{"ui:title":"Estimates"}` {
		t.Fatalf("copied schema presentation = %s", schema.UISchema)
	}
	if schema.ID == "" || snapshot.ValuesType != schema.ID || snapshot.Workflows[0].ValuesType != schema.ID {
		t.Fatalf("copied types = %q and %q, schema = %q", snapshot.ValuesType, snapshot.Workflows[0].ValuesType, schema.ID)
	}
	if limit.RemainingPasses == nil || *limit.RemainingPasses != 2 || limit.Status != "ready" || !limit.Repeatable ||
		human.Status != "ready" || human.Workflow != snapshot.Workflows[0].ID || string(human.Output) != "null" ||
		role.RoleID != "editors" || role.Description != "Review articles" || !role.Archived {
		t.Fatalf("saved nodes: %+v", byType)
	}
	for _, name := range []string{"Source (copy)", "Source (copy 2)"} {
		made := post(json.RawMessage(exported.Body.Bytes()), "", http.StatusCreated)
		if made.AIDefaults != source.AIDefaults || made.Chat != "" || len(made.SecondaryChats) != 0 {
			t.Fatalf("copied board settings and links: %+v", made)
		}
		if made.ShowStatuses || made.ShowAgents || made.ShowSchemaLinks {
			t.Fatalf("copied display: %+v", made)
		}
		if made.Name != name || made.ID == source.ID || made.Status != source.Status || made.LinkStyle != source.LinkStyle {
			t.Fatalf("copy: %+v", made)
		}
		detail := decodeBody[httpapi.BoardDetailDto](t, call(t, handler, http.MethodGet, "/boards/"+made.Slug, ""))
		if made.ValuesType == "" || made.ValuesType == schema.ID || detail.Workflows[0].ValuesType != made.ValuesType {
			t.Fatalf("copy types: board = %q, workflows = %+v", made.ValuesType, detail.Workflows)
		}
	}
	post(clip, "Source", http.StatusConflict)
	for _, invalid := range []string{
		strings.Replace(clip, `"lanes"`, `"zigzag"`, 1),
		strings.Replace(clip, "kiao-board", "kiao-workflow", 1), strings.Replace(clip, `"version":2`, `"version":6`, 1),
		strings.Replace(clip, `"workflow":"ops"`, `"workflow":"missing"`, 1), strings.Replace(clip, `"id":"end"`, `"id":"check"`, 1), strings.Replace(clip, `"remainingPasses":2`, `"remainingPasses":9`, 1),
	} {
		post(invalid, "Invalid", http.StatusBadRequest)
	}
	if w := call(t, handler, http.MethodGet, "/boards/invalid", ""); w.Code != http.StatusNotFound {
		t.Fatalf("partial board: %s", w.Body)
	}
	for _, p := range []string{"/boards/source", "/boards/source/workflows/" + snapshot.Workflows[0].ID} {
		if w := call(t, handler, http.MethodPatch, p, `{"description":""}`); w.Code != http.StatusOK {
			t.Fatalf("clear description: %s", w.Body)
		}
	}
}

func TestBoardHistoryIsExplicitAndRetainsDormantReferences(t *testing.T) {
	handler, _ := serve(t)
	clip := `{"clipboard":{"kind":"kiao-board","version":2,"name":"History","workflows":[],"flowNodes":[
		{"id":"old","type":"start","archived":true,"onSuccess":{"flowNode":"task"}},
		{"id":"new","type":"start","onSuccess":{"flowNode":"task"}},
		{"id":"task","type":"hybrid","inputType":"schema","outputType":"schema","onSuccess":{"flowNode":"exit"}},
		{"id":"exit","type":"end","archived":true},
		{"id":"field","type":"value","valueType":"schema","value":{}},
		{"id":"schema","type":"value","valueType":"json-schema","value":{},"archived":true}
	]}}`
	w := call(t, handler, http.MethodPost, "/boards/clipboard", clip)
	if w.Code != http.StatusCreated {
		t.Fatalf("restore backup: %d %s", w.Code, w.Body)
	}
	read := func(query string) []httpapi.FlowNodeDto {
		return decodeBody[httpapi.BoardDetailDto](t, call(t, handler, http.MethodGet, "/boards/history"+query, "")).FlowNodes
	}
	live := read("")
	if len(live) != 3 {
		t.Fatalf("active board: %+v", live)
	}
	for _, node := range live {
		if node.Archived || (node.Type == "hybrid" && node.OnSuccess != nil && node.OnSuccess.FlowNode != "") {
			t.Fatalf("unexpected archived node or link: %+v", node)
		}
	}
	stored := read("?archived=1")
	if len(stored) != 6 {
		t.Fatalf("history: %+v", stored)
	}
	var schema, task, value httpapi.FlowNodeDto
	for _, node := range stored {
		switch {
		case node.Type == "hybrid":
			task = node
		case node.Type == "value" && node.Archived:
			schema = node
		case node.Type == "value":
			value = node
		}
	}
	if schema.ID == "" || task.InputType != schema.ID || task.OutputType != schema.ID || value.ValueType != schema.ID || task.OnSuccess == nil || task.OnSuccess.FlowNode == "" {
		t.Fatalf("lost dormant references: %+v", stored)
	}
}
