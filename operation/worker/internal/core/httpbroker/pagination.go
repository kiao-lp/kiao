package httpbroker

import (
	"encoding/json"
	"net/url"
	"strconv"
	"strings"
	"unicode"
)

func (p Pagination) validParameter(n Node) bool {
	kind := n.Child("schema").str("type")
	if p.Mode == "offset" {
		return kind == "integer"
	}
	return n.object()["required"] != true && kind == "string"
}

type pageState struct {
	cursor      string
	total       *int
	seen        map[string]bool
	expectedURL *url.URL
	direct      bool
}

func (state *pageState) apply(p *Pagination, u *url.URL) {
	if p == nil {
		return
	}
	if p.Mode == "offset" && state.cursor == "" {
		state.cursor = "0"
	}
	if state.cursor != "" {
		q := u.Query()
		q.Set(p.Query, state.cursor)
		u.RawQuery = q.Encode()
	}
}

func pageInteger(data any, ptr string) (int, bool) {
	val, _ := at(data, ptr)
	num, ok := val.(json.Number)
	if !ok {
		return 0, false
	}
	i, err := strconv.ParseInt(num.String(), 10, 32)
	return int(i), err == nil && i >= 0
}

// Advance by raw provider rows, including rows withheld from the projection.
func (state *pageState) nextOffset(p *Pagination, data any, rowsPtr string) (string, error) {
	offset, ok := pageInteger(data, p.Offset)
	value, _ := at(data, rowsPtr)
	rows, list := value.([]any)
	if !ok || !list || strconv.Itoa(offset) != state.cursor || len(rows) > (1<<31-1)-offset {
		return "", upstream
	}
	end := offset + len(rows)
	done := false
	if p.Total != "" {
		total, ok := pageInteger(data, p.Total)
		if !ok || end > total || state.total != nil && *state.total != total {
			return "", upstream
		}
		state.total = &total
		done = end == total
	}
	if p.Last != "" {
		value, _ := at(data, p.Last)
		last, ok := value.(bool)
		if !ok || (p.Total != "" && last != done) {
			return "", upstream
		}
		done = last
	}
	if done {
		return "", nil
	}
	if len(rows) == 0 {
		return "", upstream
	}
	return strconv.Itoa(end), nil
}

// A link supplies one query value. Never dispatch its URL or adopt its filters.
func nextCursor(current *url.URL, link, key string) (string, error) {
	if link == "" || len(link) > 8192 || strings.ContainsAny(link, "#\\") || strings.HasPrefix(link, "//") ||
		strings.IndexFunc(link, unicode.IsSpace) >= 0 {
		return "", upstream
	}
	ref, err := url.Parse(link)
	if err != nil || ref.User != nil || ref.Opaque != "" || strings.ContainsAny(ref.Path, "%\\") ||
		strings.Contains(strings.ToLower(ref.EscapedPath()), "%2f") {
		return "", upstream
	}
	for segment := range strings.SplitSeq(ref.Path, "/") {
		if segment == "." || segment == ".." {
			return "", upstream
		}
	}
	u := current.ResolveReference(ref)
	if u.Scheme != "https" || u.Host != current.Host || u.EscapedPath() != current.EscapedPath() {
		return "", upstream
	}
	values, err := url.ParseQuery(u.RawQuery)
	if err != nil || len(values[key]) != 1 {
		return "", upstream
	}
	cursor := values.Get(key)
	values.Del(key)
	want := current.Query()
	want.Del(key)
	if values.Encode() != want.Encode() {
		return "", upstream
	}
	return cursor, nil
}

func (state *pageState) advance(op *Operation, status string, data any, u *url.URL, page int, secrets []string) (bool, []string, error) {
	p := op.Policy.Pagination
	if p == nil {
		return false, nil, nil
	}
	var next string
	var err error
	var private []string
	if p.Mode == "offset" {
		next, err = state.nextOffset(p, data, op.Policy.Response[status].Select[p.Items])
	} else {
		v, exists := at(data, p.Next)
		if exists && v != nil {
			next, exists = v.(string)
			if !exists || next == "" {
				return false, nil, upstream
			}
			if p.Mode != "cursor" {
				private = append(private, next)
				next, err = nextCursor(u, next, p.Query)
				if next == "" {
					return false, nil, upstream
				}
			}
			// Numeric page numbers are public counters. Other continuation values stay private.
			if _, e := strconv.ParseUint(next, 10, 64); p.Mode == "cursor" || e != nil {
				private = append(private, next)
			}
		}
		if p.Last != "" {
			v, _ := at(data, p.Last)
			last, ok := v.(bool)
			if !ok || last != (next == "") {
				return false, nil, upstream
			}
		}
	}
	if err != nil || next == "" {
		return false, nil, err
	}
	var argument any = next
	if p.Mode == "offset" {
		argument = json.Number(next)
	}
	if page >= p.MaxPages || unsafeInput(next) || containsSecret(next, secrets) || len(next) > 2048 || strings.IndexFunc(next, unicode.IsControl) >= 0 || state.seen[next] ||
		!op.validates(op.Parameters["query."+p.Query].Child("schema"), argument) {
		return false, nil, upstream
	}
	state.cursor = next
	state.seen[next] = true
	expected := *u
	state.apply(p, &expected)
	state.expectedURL = &expected
	return true, private, nil
}
