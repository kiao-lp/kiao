package httpbroker

import (
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

// The profile fixes the origin, path and resource-selecting query. Only the
// named private query values may be supplied by the preceding provider.
type RedirectTarget struct {
	URL            string   `json:"url"`
	SignedQuery    []string `json:"signedQuery,omitempty"`
	ConnectionAuth bool     `json:"connectionAuth,omitempty"`
}

var queryKey = regexp.MustCompile("^[A-Za-z0-9_.~-]{1,128}$")

func locationReference(raw string) (*url.URL, error) {
	if raw == "" || len(raw) > 8192 || strings.ContainsAny(raw, "#\\") || strings.HasPrefix(raw, "//") ||
		strings.IndexFunc(raw, unicode.IsSpace) >= 0 {
		return nil, upstream
	}
	u, err := url.Parse(raw)
	if err != nil || u.Opaque != "" || u.User != nil || u.ForceQuery ||
		(u.IsAbs() && (u.Scheme != "https" || u.Hostname() == "")) {
		return nil, upstream
	}
	// Check before resolving a relative reference, which would clean dot segments.
	p := u.Path
	if strings.ContainsAny(p, "\\%") || strings.Contains(strings.ToLower(u.EscapedPath()), "%2f") ||
		strings.Contains(p, "//") || strings.IndexFunc(p, unicode.IsControl) >= 0 {
		return nil, upstream
	}
	for segment := range strings.SplitSeq(p, "/") {
		if segment == "." || segment == ".." {
			return nil, upstream
		}
	}
	q, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return nil, upstream
	}
	for key, values := range q {
		if !queryKey.MatchString(key) || len(values) != 1 || strings.IndexFunc(values[0], unicode.IsControl) >= 0 {
			return nil, upstream
		}
	}
	return u, nil
}

func (target RedirectTarget) valid() bool {
	u, err := locationReference(target.URL)
	if err != nil || !u.IsAbs() || u.Path == "" || len(target.SignedQuery) > 16 {
		return false
	}
	seen := u.Query()
	for _, key := range target.SignedQuery {
		if !queryKey.MatchString(key) || seen.Has(key) {
			return false
		}
		seen.Set(key, "")
	}
	return true
}

func (target RedirectTarget) sameService(base *url.URL) bool {
	u, _ := url.Parse(target.URL) // Validated when opening the session.
	return u.Host == base.Host && (u.Path == base.Path || strings.HasPrefix(u.Path, base.Path+"/"))
}

func (target RedirectTarget) match(u *url.URL) ([]string, bool) {
	want, _ := url.Parse(target.URL)
	if u.Scheme != want.Scheme || u.Host != want.Host || u.EscapedPath() != want.EscapedPath() {
		return nil, false
	}
	values := u.Query()
	var private []string
	for _, key := range target.SignedQuery {
		value := values.Get(key)
		if value == "" {
			return nil, false
		}
		private = append(private, value, url.QueryEscape(value))
		values.Del(key)
	}
	return private, values.Encode() == want.Query().Encode()
}

func redirectStatus(status int) bool {
	switch status {
	case 301, 302, 303, 307, 308:
		return true
	}
	return false
}

func (op *Operation) locationSchema(status string) Node {
	headers := op.Responses[status].Child("headers")
	var schema Node
	for name := range headers.object() {
		if strings.EqualFold(name, "Location") {
			if schema.Value != nil {
				return Node{}
			}
			header, err := op.Documents.dereference(headers.Child(name))
			if err != nil {
				return Node{}
			}
			schema = header.Child("schema")
		}
	}
	return schema
}

func (op *Operation) readLocation(resp *http.Response, base *url.URL, credentials []string) (*url.URL, []string, error) {
	values := resp.Header.Values("Location")
	if len(values) != 1 || !op.validates(op.locationSchema(strconv.Itoa(resp.StatusCode)), values[0]) {
		return nil, nil, upstream
	}
	ref, err := locationReference(values[0])
	if err != nil {
		return nil, nil, err
	}
	u := base.ResolveReference(ref)
	query, _ := url.QueryUnescape(u.RawQuery)
	if len(u.String()) > 8192 || containsSecret(u.String(), credentials) || containsSecret(u.Path, credentials) || containsSecret(query, credentials) {
		return nil, nil, upstream
	}
	return u, []string{values[0], u.String()}, nil
}

func (c *contract) checkExchangePolicy(op *Operation) error {
	p := op.Policy
	if p.RequestBody != nil {
		if err := c.checkNativeBody(op, p.RequestBody); err != nil {
			return err
		}
	}
	if p.MaxRedirects > 0 {
		if op.Method != "GET" || p.Poll != nil || op.RequestBody.Value != nil {
			return fmt.Errorf("redirects require a GET without a request body")
		}
		declared := false
		for status := range op.Responses {
			code, _ := strconv.Atoi(status)
			if redirectStatus(code) {
				schema, err := c.docs.dereference(op.locationSchema(status))
				if err != nil || schema.str("type") != "string" {
					return fmt.Errorf("redirect %s needs a Location response header", status)
				}
				declared = true
			}
		}
		if !declared {
			return fmt.Errorf("no redirect status declared")
		}
	}
	return c.checkPoll(op)
}

// Every hop is a fresh GET. Neither caller headers nor the previous service's
// credentials are copied by the HTTP client.
func (s *Session) dispatch(req *http.Request, op *Operation, g Grant, rev uint64, auth *authorization, live func() bool) (*http.Response, error) {
	initial := req
	credentials := auth.secrets
	seen := map[string]bool{req.URL.String(): true}
	for hop := 0; ; hop++ {
		resp, err := s.send(req, live, auth.expires)
		if err != nil {
			return nil, err
		}
		if resp.StatusCode == 401 || resp.StatusCode == 403 {
			s.mu.Lock()
			if t := s.tokens[g.Connection]; t.revision == rev && req.Header.Get("Authorization") == "Bearer "+t.value {
				delete(s.tokens, g.Connection)
			}
			s.mu.Unlock()
		}
		if !redirectStatus(resp.StatusCode) {
			resp.Request = req
			return resp, nil
		}
		resp.Body.Close()
		if hop >= op.Policy.MaxRedirects || hop >= len(g.RedirectTargets) {
			return nil, upstream
		}
		u, private, err := op.readLocation(resp, req.URL, credentials)
		if err != nil || seen[u.String()] {
			return nil, upstream
		}
		target := &g.RedirectTargets[hop]
		signed, ok := target.match(u)
		if !ok {
			return nil, upstream
		}
		auth.redirect = target
		seen[u.String()] = true
		auth.secrets = append(auth.secrets, private...)
		auth.secrets = append(auth.secrets, signed...)
		req, err = http.NewRequestWithContext(req.Context(), http.MethodGet, u.String(), nil)
		if err != nil {
			return nil, upstream
		}
		req.Header.Set("Accept", initial.Header.Get("Accept"))
		req.Header.Set("Accept-Encoding", "identity")
		if target.ConnectionAuth {
			req.Header.Set("Authorization", initial.Header.Get("Authorization"))
		}
	}
}
