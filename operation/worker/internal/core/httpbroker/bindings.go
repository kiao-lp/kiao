package httpbroker

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
)

type call struct {
	integration, operation string
	resource, parameters   map[string]any
}

func decodeCall(raw []byte) (call, error) {
	v, err := parseJSON(raw)
	m, ok := v.(map[string]any)
	if err != nil || !ok || len(m) != 4 {
		return call{}, invalid
	}
	i, _ := m["integration"].(string)
	o, _ := m["operation"].(string)
	r, _ := m["resource"].(map[string]any)
	p, _ := m["parameters"].(map[string]any)
	if !integrationName.MatchString(i) || o == "" || len(o) > 256 || r == nil || p == nil || unsafeInput(r) || unsafeInput(p) {
		return call{}, invalid
	}
	return call{i, o, r, p}, nil
}

func unsafeInput(v any) bool {
	switch x := v.(type) {
	case map[string]any:
		for k, child := range x {
			switch strings.ToLower(k) {
			case "url", "baseurl", "tokenurl", "origin", "scheme", "authorization", "proxy-authorization", "headers", "connection", "credential", "authscheme", "method", "cookie":
				return true
			}
			if unsafeInput(child) {
				return true
			}
		}
	case []any:
		return slices.ContainsFunc(x, unsafeInput)
	case string:
		return strings.Contains(x, "://") || strings.HasPrefix(x, "//")
	}
	return false
}

func at(v any, ptr string) (any, bool) {
	parts, err := splitPointer(ptr)
	if err != nil {
		return nil, false
	}
	for _, key := range parts {
		switch obj := v.(type) {
		case map[string]any:
			var ok bool
			v, ok = obj[key]
			if !ok {
				return nil, false
			}
		case []any:
			i, err := strconv.Atoi(key)
			if err != nil || i < 0 || i >= len(obj) || strconv.Itoa(i) != key {
				return nil, false
			}
			v = obj[i]
		default:
			return nil, false
		}
	}
	return v, true
}

// Only subtrees consumed by a binding can appear in caller parameters.
func covered(v any, ptr string, sources map[string]bool) bool {
	if sources[ptr] {
		return true
	}
	switch obj := v.(type) {
	case map[string]any:
		for key, child := range obj {
			if !covered(child, ptr+"/"+escape(key), sources) {
				return false
			}
		}
		return len(obj) != 0 || ptr == ""
	case []any:
		for i, child := range obj {
			if !covered(child, ptr+"/"+strconv.Itoa(i), sources) {
				return false
			}
		}
		return len(obj) != 0
	}
	return false
}

func scalarText(v any) (string, bool) {
	switch x := v.(type) {
	case string:
		return x, strings.IndexFunc(x, unicode.IsControl) < 0
	case json.Number:
		return x.String(), true
	case bool:
		return strconv.FormatBool(x), true
	}
	return "", false
}

func (op *Operation) validates(n Node, v any) bool {
	if n.Value == nil {
		return false
	}
	s, err := op.Documents.CompileSchema(n)
	return err == nil && s.Validate(v) == nil
}

type requestData struct {
	url     *url.URL
	headers http.Header
	body    []byte
}

func (d requestData) httpRequest(ctx context.Context, op *Operation) (*http.Request, error) {
	if len(d.url.RequestURI()) > 8192 {
		return nil, invalid
	}
	req, err := http.NewRequestWithContext(ctx, op.Method, d.url.String(), bytes.NewReader(d.body))
	if err != nil {
		return nil, invalid
	}
	req.Header = d.headers
	accept := "application/json"
	if p := op.Policy.Response["200"].Bytes; p != nil {
		accept = p.MediaType
	} else if p := op.Policy.Artifact; p != nil {
		accept = p.MediaType
	}
	req.Header.Set("Accept", accept)
	if op.Policy.Response["200"].Bytes != nil || op.Policy.Artifact != nil && op.Policy.MaxRedirects != 0 {
		req.Header.Set("Accept-Encoding", "identity")
	}
	return req, nil
}

func (op *Operation) request(g Grant, c Connection, in call, taskID string) (requestData, error) {
	u, ok := httpsEndpoint(c.BaseURL)
	if !ok || !op.validates(op.ResourceSchema, in.resource) {
		return requestData{}, invalid
	}
	result := requestData{url: u, headers: make(http.Header)}
	query := url.Values{}
	segments := map[string]string{}
	if poll := op.Policy.Poll; poll != nil {
		name := poll.PathParameter
		if !taskSegment.MatchString(taskID) || !op.validates(op.Parameters["path."+name].Child("schema"), taskID) {
			return requestData{}, denied
		}
		segments[name] = taskID
	}
	var body any
	hasBody := false
	sources := map[string]bool{}
	for target, b := range op.Policy.Bindings {
		var v any
		var found bool
		switch {
		case b.FromResource != nil:
			v, found = at(in.resource, *b.FromResource)
		case b.FromParameters != nil:
			source := *b.FromParameters
			sources[source] = true
			v, found = at(in.parameters, source)
			// Even an opaque filter, list of IDs or nested mutation body is an exact
			// owner-authorized value. Schema validity alone grants no resource.
			if found && !slices.ContainsFunc(g.ParameterValues[source], func(allowed any) bool { return sameJSON(allowed, v) }) {
				return requestData{}, denied
			}
		default:
			var err error
			v, err = parseJSON(b.Const)
			found = err == nil
		}
		if ptr, isBody := strings.CutPrefix(target, "body#"); isBody {
			if !found {
				continue
			}
			keys, _ := splitPointer(ptr)
			var err error
			body, err = op.putBody(body, jsonBody(op.RequestBody), keys, v)
			if err != nil {
				return requestData{}, err
			}
			hasBody = true
			continue
		}
		param := op.Parameters[target]
		if !found {
			if param.object()["required"] == true {
				return requestData{}, invalid
			}
			continue
		}
		if !op.validates(param.Child("schema"), v) {
			return requestData{}, invalid
		}
		name := param.str("name")
		if param.str("in") == "query" {
			if style := param.str("style"); style != "" && style != "form" {
				return requestData{}, invalid
			}
			if list, ok := v.([]any); ok {
				values := make([]string, 0, len(list))
				for _, item := range list {
					val, ok := scalarText(item)
					if !ok || param.object()["explode"] == false && strings.Contains(val, ",") {
						return requestData{}, invalid
					}
					values = append(values, val)
				}
				if len(values) == 0 || param.object()["explode"] == false {
					query.Set(name, strings.Join(values, ","))
				} else {
					query[name] = values
				}
				continue
			}
		}
		value, ok := scalarText(v)
		if !ok {
			return requestData{}, invalid
		}
		switch param.str("in") {
		case "path":
			if style := param.str("style"); style != "" && style != "simple" {
				return requestData{}, invalid
			}
			if value == "" || value == "." || value == ".." || strings.ContainsAny(value, "/%\\?#") {
				return requestData{}, invalid
			}
			if strings.ContainsAny(value, "{}") && !bracedUUID.MatchString(value) {
				return requestData{}, invalid
			}
			segments[name] = value
		case "query":
			query.Set(name, value)
		case "header":
			// Authentication and routing headers belong to the transport.
			if len(value) > 4096 || (param.str("style") != "" && param.str("style") != "simple") {
				return requestData{}, invalid
			}
			switch http.CanonicalHeaderKey(name) {
			case "If-Match", "If-None-Match":
				result.headers.Set(name, value)
			case "X-Atlassian-Token":
				if p := op.Policy.RequestBody; p == nil || p.MediaType != multipartMedia || b.Const == nil || value != "no-check" {
					return requestData{}, denied
				}
				result.headers.Set(name, value)
			default:
				return requestData{}, denied
			}
		default:
			return requestData{}, denied
		}
	}
	if p := op.Policy.RequestBody; p != nil {
		sources[p.Base64FromParameters] = true
	}
	if !covered(in.parameters, "", sources) {
		return requestData{}, invalid
	}
	escaped, err := fillRoute(op.Path, segments)
	if err != nil {
		return requestData{}, err
	}
	route, err := url.PathUnescape(escaped)
	if err != nil || !strings.HasPrefix(route, "/") || strings.ContainsAny(route, "%?#\\") ||
		(route != "/" && path.Clean(route) != strings.TrimSuffix(route, "/")) || strings.Contains(route, "//") {
		return requestData{}, invalid
	}
	u.RawPath = u.EscapedPath() + escaped
	u.Path += route
	u.RawQuery = query.Encode()
	if op.Policy.RequestBody != nil {
		raw, media, err := op.nativeBody(in, g)
		if err != nil {
			return requestData{}, err
		}
		result.body = raw
		result.headers.Set("Content-Type", media)
	} else if hasBody {
		if !op.validates(jsonBody(op.RequestBody), body) {
			return requestData{}, invalid
		}
		result.body, _ = json.Marshal(body)
		result.headers.Set("Content-Type", "application/json")
		if len(result.body) > maxRequest {
			return requestData{}, invalid
		}
	} else if op.RequestBody.object()["required"] == true {
		return requestData{}, invalid
	}
	return result, nil
}

var bracedUUID = regexp.MustCompile(`^\{[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}\}$`)

// Expand the approved template once so data can never become another placeholder.
func fillRoute(template string, values map[string]string) (string, error) {
	var route strings.Builder
	end := 0
	for _, m := range placeholder.FindAllStringSubmatchIndex(template, -1) {
		value, ok := values[template[m[2]:m[3]]]
		if !ok {
			return "", invalid
		}
		if strings.Contains(value, "{") && ((m[0] > 0 && template[m[0]-1] != '/') || (m[1] < len(template) && template[m[1]] != '/')) {
			return "", invalid
		}
		route.WriteString((&url.URL{Path: template[end:m[0]]}).EscapedPath())
		route.WriteString(strings.ReplaceAll(url.QueryEscape(value), "+", "%20"))
		end = m[1]
	}
	route.WriteString((&url.URL{Path: template[end:]}).EscapedPath())
	return route.String(), nil
}

func (op *Operation) putBody(current any, schema Node, keys []string, value any) (any, error) {
	if len(keys) == 0 {
		return value, nil
	}
	s, err := op.Documents.dereference(schema)
	if err != nil {
		return nil, invalid
	}
	key := keys[0]
	if s.str("type") == "array" {
		i, err := strconv.Atoi(key)
		if err != nil || i < 0 || i >= 1024 {
			return nil, invalid
		}
		arr, _ := current.([]any)
		if i >= len(arr) {
			arr = append(arr, make([]any, i+1-len(arr))...)
		}
		arr[i], err = op.putBody(arr[i], s.Child("items"), keys[1:], value)
		return arr, err
	}
	obj, _ := current.(map[string]any)
	if obj == nil {
		obj = map[string]any{}
	}
	obj[key], err = op.putBody(obj[key], s.Child("properties").Child(key), keys[1:], value)
	return obj, err
}

func (op *Operation) project(status int, data any, resource map[string]any, secrets []string) (map[string]any, error) {
	key := strconv.Itoa(status)
	projection, ok := op.Policy.Response[key]
	if !ok || !op.validates(jsonBody(op.Responses[key]), data) {
		return nil, upstream
	}
	if body := op.Policy.RequestBody; body != nil && body.XMLReport != nil && !body.XMLReport.checkResult(data, resource) {
		return nil, upstream
	}
	for _, check := range projection.RequireText {
		val, _ := at(data, check.Body)
		content, ok := val.(string)
		want, _ := at(resource, check.Resource)
		anchor, _ := want.(string)
		if check.Format == "storageParagraph" {
			var prefix, suffix bool
			content, prefix = strings.CutPrefix(content, "<p>")
			content, suffix = strings.CutSuffix(content, "</p>")
			ok = ok && prefix && suffix && !strings.ContainsAny(content, "<>&")
		}
		if !ok || strings.TrimSpace(anchor) == "" || strings.Index(content, anchor) < 0 || strings.Index(content, anchor) != strings.LastIndex(content, anchor) {
			return nil, precondition
		}
	}
	for _, check := range projection.RequireEqual {
		if when := check.When; when != nil {
			value, _ := at(data, when.Body)
			state, ok := value.(string)
			if !ok {
				return nil, upstream
			}
			if state != when.Value {
				continue
			}
		}
		got, a := at(data, check.Body)
		want, b := at(resource, check.Resource)
		if !a || !b || !sameJSON(got, want) {
			return nil, upstream
		}
	}
	for _, check := range projection.RequireEachEqual {
		value, _ := at(data, check.Items)
		rows, ok := value.([]any)
		want, found := at(resource, check.Resource)
		if !ok || !found {
			return nil, upstream
		}
		for _, row := range rows {
			got, ok := at(row, check.Field)
			if !ok || !sameJSON(got, want) {
				return nil, upstream
			}
		}
	}
	public, err := op.Documents.Resolve(manifestFile, projection.PublicSchema)
	if err != nil {
		return nil, upstream
	}
	selected := map[string]any{}
	for name, ptr := range projection.Select {
		v, found := at(data, ptr)
		if filter, ok := projection.FilterRows[name]; ok {
			v, err = filter.selectRows(v, resource)
			if err != nil {
				return nil, err
			}
		}
		if found {
			selected[name] = v
		}
	}
	value, err := op.publicValue(public, selected, secrets, 0)
	if err != nil {
		return nil, upstream
	}
	result, ok := value.(map[string]any)
	if !ok {
		return nil, upstream
	}
	return result, nil
}

// Whitelist object properties at every depth, including objects inside lists.
func (op *Operation) publicValue(schema Node, v any, secrets []string, depth int) (any, error) {
	s, err := op.Documents.dereference(schema)
	if err != nil || s.Value == nil || depth > 64 {
		return nil, upstream
	}
	switch x := v.(type) {
	case map[string]any:
		out := map[string]any{}
		for name := range s.Child("properties").object() {
			if child, ok := x[name]; ok {
				out[name], err = op.publicValue(s.Child("properties").Child(name), child, secrets, depth+1)
				if err != nil {
					return nil, err
				}
			}
		}
		return out, nil
	case []any:
		out := make([]any, len(x))
		for i, child := range x {
			out[i], err = op.publicValue(s.Child("items"), child, secrets, depth+1)
			if err != nil {
				return nil, err
			}
		}
		return out, nil
	case string:
		if containsSecret(x, secrets) {
			return nil, upstream
		}
	}
	return v, nil
}
