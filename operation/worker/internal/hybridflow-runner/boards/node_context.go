package boards

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"kiao/worker/internal/core/filesystem"
)

var contextSlot = regexp.MustCompile(
	`\{\{\s*(?:(input|board|workflow|context)(?:\.([^{}\s]+))?|role\.([A-Za-z0-9_-]+))\s*\}\}|` +
		`\{\{\s*(boardFolder|workflowFolder)\s*\}\}(/?)`)

func HasContextReference(text string) bool { return contextSlot.MatchString(text) }

// ContextReferenceSpans gives the byte ranges of the references inside text.
func ContextReferenceSpans(text string) [][]int {
	spans := contextSlot.FindAllStringIndex(text, -1)
	for _, span := range spans {
		// Text interpolation can consume the slash after a folder reference.
		if text[span[1]-1] == '/' {
			span[1]--
		}
	}
	return spans
}

type NodeContext struct {
	Input    json.RawMessage
	Board    *Board
	Workflow *Workflow
	Roles    map[string]string
}

func (b *BoardContent) NodeContext(flowNode *FlowNode) NodeContext {
	values := NodeContext{Input: b.Input(flowNode.ID), Board: b.Board, Workflow: b.Workflow(flowNode.Workflow)}
	for _, node := range b.FlowNodes {
		if node.Type == flowNodeTypeRole && !node.Archived && node.RoleID != "" {
			if values.Roles == nil {
				values.Roles = make(map[string]string)
			}
			values.Roles[node.RoleID] = strings.Join(node.People, ", ")
		}
	}
	return values
}

// DisplayTitle uses the board's values and keeps unresolved references visible.
func (b *BoardContent) DisplayTitle(node *FlowNode) string {
	title := node.Title
	if HasContextReference(title) {
		values := b.NodeContext(node)
		title, _ = values.resolver().render(title, values.groups(), nodeText, false)
	}
	if title = strings.TrimSpace(title); title == "" {
		return "Untitled"
	}
	return title
}

func (c NodeContext) RenderField(field, text string) (string, error) {
	value, err := c.Render(text)
	if err != nil {
		return "", fmt.Errorf("could not resolve %s: %w", field, err)
	}
	return strings.TrimSpace(value), nil
}

// A board definition sees its own scope. A workflow also sees its parent board.
type groupScope struct {
	name   string
	group  *ContextGroup
	folder string
}

func (c NodeContext) groups() []groupScope {
	var groups []groupScope
	if c.Board != nil {
		groups = append(groups, groupScope{"board", &c.Board.ContextGroup, c.Board.BoardFolder})
	}
	if c.Workflow != nil {
		groups = append(groups, groupScope{"workflow", &c.Workflow.ContextGroup, c.Workflow.WorkflowFolder})
	}
	return groups
}

type contextResolver struct {
	context NodeContext
	active  map[string]bool
	cache   map[string]any
}

func (c NodeContext) resolver() *contextResolver {
	return &contextResolver{context: c, active: map[string]bool{}, cache: map[string]any{}}
}

func (c NodeContext) ReferenceResolver() func(string) (any, error) {
	r, scopes := c.resolver(), c.groups()
	return func(slot string) (any, error) { return r.reference(slot, scopes) }
}

func (c NodeContext) Render(text string) (string, error) {
	return c.resolver().render(text, c.groups(), nodeText, true)
}

type templateKind int

const (
	nodeText templateKind = iota
	groupValueText
	groupFolderText
)

func (r *contextResolver) render(text string, scopes []groupScope, kind templateKind, strict bool) (string, error) {
	var firstErr error
	result := contextSlot.ReplaceAllStringFunc(text, func(slot string) string {
		if firstErr != nil {
			return slot
		}
		value, err := r.resolve(contextSlot.FindStringSubmatch(slot), scopes, kind)
		if err != nil {
			if strict {
				firstErr = err
			}
			return slot
		}
		if s, ok := value.(string); ok {
			return s
		}
		return string(jsonOf(value))
	})
	return result, firstErr
}

func (r *contextResolver) cached(key string, read func() (any, error)) (any, error) {
	if value, ok := r.cache[key]; ok {
		return value, nil
	}
	if r.active[key] {
		return nil, fmt.Errorf("cyclic context reference at %s", key)
	}
	r.active[key] = true
	value, err := read()
	delete(r.active, key)
	if err == nil {
		r.cache[key] = value
	}
	return value, err
}

func decodeContextValue(raw json.RawMessage) (any, error) {
	var value any
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	err := decoder.Decode(&value)
	return value, err
}

func (r *contextResolver) reference(slot string, scopes []groupScope) (any, error) {
	match := contextSlot.FindStringSubmatch(slot)
	if match == nil || match[0] != slot {
		return nil, fmt.Errorf("invalid value reference %q", slot)
	}
	return r.resolve(match, scopes, nodeText)
}

func (r *contextResolver) resolve(match []string, scopes []groupScope, kind templateKind) (any, error) {
	// Stored values can contain literal task input and role placeholders.
	if kind == groupValueText && (match[1] == "input" || match[3] != "") {
		return match[0], nil
	}
	if kind == groupFolderText && match[1] == "input" {
		return nil, fmt.Errorf("a group folder cannot depend on task input")
	}
	if folder := match[4]; folder != "" {
		for i, scope := range scopes {
			if scope.name+"Folder" != folder || scope.folder == "" {
				continue
			}
			link, err := r.folder(scopes[:i+1])
			if err != nil || link == "/" {
				return link, err
			}
			return link + match[5], nil
		}
		return nil, fmt.Errorf("the node has no folder for %s", folder)
	}
	if role := match[3]; role != "" {
		people, ok := r.context.Roles[role]
		if !ok {
			return nil, fmt.Errorf("the board has no role with ID %q", role)
		}
		return people, nil
	}
	namespace, path := match[1], match[2]
	if namespace == "input" {
		if len(r.context.Input) == 0 {
			return nil, fmt.Errorf("the predecessor has no successful output for input")
		}
		value, err := r.cached("input", func() (any, error) { return decodeContextValue(r.context.Input) })
		if err != nil {
			return nil, err
		}
		return contextPath(value, path, namespace, namespace+"."+path)
	}
	if path == "" {
		// Select the owner of each field before resolving it, including shadowed nulls.
		keys := map[string]bool{"id": true, "name": true}
		for _, scope := range scopes {
			if scope.name == namespace || namespace == "context" {
				for key := range scope.group.Values {
					keys[key] = true
				}
			}
		}
		values := make(map[string]any, len(keys))
		for _, key := range slices.Sorted(maps.Keys(keys)) {
			value, err := r.groupValue(namespace, key, "", scopes)
			if err != nil {
				return nil, err
			}
			values[key] = value
		}
		return values, nil
	}
	key, rest, _ := strings.Cut(path, ".")
	return r.groupValue(namespace, key, rest, scopes)
}

func (r *contextResolver) groupValue(namespace, key, rest string, scopes []groupScope) (any, error) {
	field := strings.TrimSuffix(namespace+"."+key+"."+rest, ".")
	for i := len(scopes) - 1; i >= 0; i-- {
		scope := scopes[i]
		if namespace != "context" && namespace != scope.name {
			continue
		}
		raw, found := scope.group.Values[key]
		switch key {
		case "id":
			return contextPath(scope.group.ID, rest, namespace, field)
		case "name":
			return contextPath(scope.group.Name, rest, namespace, field)
		}
		if !found {
			continue
		}
		value, err := r.cached(scope.name+"."+key, func() (any, error) {
			value, err := decodeContextValue(raw)
			if err != nil {
				return nil, err
			}
			return r.expand(value, scopes[:i+1])
		})
		if err != nil {
			return nil, err
		}
		return contextPath(value, rest, namespace, field)
	}
	return nil, fmt.Errorf("%s has no field %q", namespace, namespace+"."+key)
}

// An exact reference retains its JSON type. Interpolated text is rendered once.
func (r *contextResolver) expand(value any, scopes []groupScope) (any, error) {
	switch v := value.(type) {
	case string:
		if match := contextSlot.FindStringSubmatch(v); match != nil {
			if match[0] == v {
				return r.resolve(match, scopes, groupValueText)
			}
			return r.render(v, scopes, groupValueText, true)
		}
	case map[string]any:
		for key, item := range v {
			next, err := r.expand(item, scopes)
			if err != nil {
				return nil, err
			}
			v[key] = next
		}
	case []any:
		for i, item := range v {
			next, err := r.expand(item, scopes)
			if err != nil {
				return nil, err
			}
			v[i] = next
		}
	}
	return value, nil
}

func contextPath(value any, path, namespace, field string) (any, error) {
	result, found := findContextField(value, path)
	if !found {
		return nil, fmt.Errorf("%s has no field %q", namespace, field)
	}
	return result, nil
}

func (r *contextResolver) folder(scopes []groupScope) (string, error) {
	scope := scopes[len(scopes)-1]
	value, err := r.cached(scope.name+"Folder", func() (any, error) {
		folder, err := r.render(scope.folder, scopes, groupFolderText, true)
		if err != nil {
			return nil, fmt.Errorf("could not resolve the %s folder: %w", scope.name, err)
		}
		virtual := filesystem.NormaliseVirtual(folder)
		if strings.TrimSpace(folder) == "" || strings.ContainsRune(folder, 0) || virtual == ".." || strings.HasPrefix(virtual, "../") {
			return nil, fmt.Errorf("invalid resolved %s folder %q", scope.name, folder)
		}
		return "/" + virtual, nil
	})
	if err != nil {
		return "", err
	}
	return value.(string), nil
}

// PrepareFolders visits groups in nesting order, so workflow sources can come from the board folder.
// workflowID is empty for the board folder.
func (c NodeContext) PrepareFolders(prepare func(path string, files []string, workflowID string) error) error {
	r, scopes := c.resolver(), c.groups()
	for i, scope := range scopes {
		if scope.folder == "" {
			continue
		}
		path, err := r.folder(scopes[:i+1])
		if err == nil {
			workflowID := ""
			if scope.name == "workflow" {
				workflowID = scope.group.ID
			}
			err = prepare(path, scope.group.Files, workflowID)
		}
		if err != nil {
			return fmt.Errorf("%s %q: %w", scope.name, scope.group.Name, err)
		}
	}
	return nil
}

func (c NodeContext) WorkflowFolder() (string, error) {
	if c.Workflow == nil || c.Workflow.WorkflowFolder == "" {
		return "", nil
	}
	return c.resolver().folder(c.groups())
}

func findContextField(value any, path string) (any, bool) {
	if path == "" {
		return value, true
	}
	for _, key := range strings.Split(path, ".") {
		switch held := value.(type) {
		case map[string]any:
			var found bool
			value, found = held[key]
			if !found {
				return nil, false
			}
		case []any:
			index, err := strconv.Atoi(key)
			if err != nil || index < 0 || index >= len(held) {
				return nil, false
			}
			value = held[index]
		default:
			return nil, false
		}
	}
	return value, true
}
