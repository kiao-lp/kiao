package httpbroker

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strings"
)

type Poll struct {
	FromOperation string `json:"fromOperation"`
	PathParameter string `json:"pathParameter"`
	MaxAttempts   int    `json:"maxAttempts,omitempty"`
}

type pendingPoll struct {
	grant    Grant
	revision uint64
	attempts int
	taskID   string
	private  []string
}

var taskSegment = regexp.MustCompile("^[A-Za-z0-9][A-Za-z0-9._~-]{0,255}$")

func (c *contract) checkPoll(op *Operation) error {
	policy := op.Policy
	if p := policy.Poll; p != nil {
		source, ok := c.manifest.Operations[p.FromOperation]
		slot := "{" + p.PathParameter + "}"
		schema, err := c.docs.dereference(op.Parameters["path."+p.PathParameter].Child("schema"))
		if !ok || source.Response["202"].FollowUp != op.ID || source.Authentication != policy.Authentication ||
			op.Method != "GET" || !strings.HasSuffix(op.Path, "/"+slot) || strings.Count(op.Path, slot) != 1 ||
			op.RequestBody.Value != nil || policy.Pagination != nil || policy.Artifact != nil ||
			err != nil || schema.str("type") != "string" {
			return fmt.Errorf("poll requires a paired GET with a final private task parameter")
		}
		for _, binding := range policy.Bindings {
			if binding.FromParameters != nil {
				return fmt.Errorf("poll parameters are reserved for the worker handle")
			}
		}
	}
	for status, response := range policy.Response {
		if response.FollowUp == "" {
			continue
		}
		next := c.manifest.Operations[response.FollowUp].Poll
		loc, err := c.docs.dereference(op.locationSchema(status))
		if status != "202" || (op.Method != "POST" && op.Method != "PUT" && op.Method != "PATCH" && op.Method != "DELETE") ||
			next == nil || next.FromOperation != op.ID || err != nil || loc.str("type") != "string" {
			return fmt.Errorf("followUp needs a 202 Location and a paired poll operation")
		}
	}
	return nil
}

func sameGrant(a, b Grant) bool {
	return a.Approval == b.Approval && a.OperationID == b.OperationID && a.Connection == b.Connection && sameJSON(a.Resource, b.Resource)
}

func (s *Session) followUpGrant(source Grant, operation string) (Grant, bool) {
	source.OperationID = operation
	for _, candidate := range s.grants {
		if sameGrant(source, candidate) {
			return candidate, true
		}
	}
	return Grant{}, false
}

func (s *Session) accepted(resp *http.Response, base *url.URL, op *Operation, source Grant, rev uint64, secrets []string) (*publicResponse, error) {
	if err := readEmpty(resp); err != nil {
		return nil, err
	}
	u, private, err := op.readLocation(resp, base, secrets)
	if err != nil {
		return nil, err
	}
	grant, ok := s.followUpGrant(source, op.Policy.Response["202"].FollowUp)
	if !ok {
		return nil, denied
	}
	poll, c, now, err := s.access(grant)
	if err != nil || now != rev {
		return nil, denied
	}
	taskID := path.Base(u.Path)
	in := call{resource: grant.Resource, parameters: map[string]any{}}
	expected, err := poll.request(grant, c, in, taskID)
	if err != nil || u.Scheme != expected.url.Scheme || u.Host != expected.url.Host ||
		u.EscapedPath() != expected.url.EscapedPath() || u.Query().Encode() != expected.url.Query().Encode() {
		return nil, upstream
	}
	handle := rand.Text()
	private = append(private, taskID)
	s.mu.Lock()
	s.polls[handle] = pendingPoll{grant: grant, revision: rev, taskID: taskID, private: append(private, secrets...)}
	s.mu.Unlock()
	b, _ := json.Marshal(map[string]string{"handle": handle})
	return &publicResponse{status: http.StatusAccepted, body: b}, nil
}

func (s *Session) pending(grant Grant, revision uint64, parameters map[string]any, maxAttempts int) (pendingPoll, error) {
	handle, ok := parameters["handle"].(string)
	if !ok || handle == "" || len(parameters) != 1 {
		return pendingPoll{}, invalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.polls[handle]
	if !ok || p.revision != revision || !sameGrant(grant, p.grant) {
		return pendingPoll{}, denied
	}
	if maxAttempts > 0 && p.attempts >= maxAttempts {
		return pendingPoll{}, limit
	}
	p.attempts++
	s.polls[handle] = p
	return p, nil
}
