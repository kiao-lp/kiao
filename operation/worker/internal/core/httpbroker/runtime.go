package httpbroker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"sync"
	"time"

	"kiao/worker/internal/core/credentials"
)

const (
	Endpoint      = "/delegate/http"
	maxRequest    = 64 << 10
	maxResponse   = 1 << 20
	maxPublic     = 256 << 10
	maxDispatches = 128
)

type publicError string

func (e publicError) Error() string { return string(e) }

const (
	notFound     publicError = "not_found"
	conflict     publicError = "conflict"
	precondition publicError = "precondition_failed"
	rateLimited  publicError = "upstream_rate_limited"
	invalid      publicError = "invalid_request"
	denied       publicError = "access_denied"
	upstream     publicError = "upstream_failed"
	limit        publicError = "limit_exceeded"
)

type Grant struct {
	Approval        Revision         `json:"approval"`
	OperationID     string           `json:"operationId"`
	Resource        map[string]any   `json:"resource"`
	Connection      string           `json:"connection"`
	ParameterValues map[string][]any `json:"parameterValues,omitempty"`
	RedirectTargets []RedirectTarget `json:"redirectTargets,omitempty"`
}

func ValidateGrants(grants []Grant) error {
	seen := map[string]bool{}
	for _, g := range grants {
		if !g.Approval.valid() || g.OperationID == "" || g.Resource == nil || !credentials.NamedID.MatchString(g.Connection) {
			return denied
		}
		if len(g.RedirectTargets) > 4 {
			return denied
		}
		for _, target := range g.RedirectTargets {
			if !target.valid() {
				return denied
			}
		}
		id, _ := json.Marshal([]any{g.Approval.Integration, g.OperationID, g.Resource})
		if seen[string(id)] {
			return errors.New("ambiguous HTTP grant for operation and resource")
		}
		seen[string(id)] = true
	}
	return nil
}

type Broker struct {
	Registry *Registry
	Store    *credentials.Store
	// The owner may supply a TLS transport for a private CA. Redirect policy stays here.
	Transport http.RoundTripper
	Log       *slog.Logger
}

type Session struct {
	*Broker
	grants         []Grant
	current        func() bool
	client         *http.Client
	slots          chan struct{}
	mu             sync.Mutex
	bindings       map[string]Connection
	tokens         map[string]token
	polls          map[string]pendingPoll
	dispatches     int
	artifactBudget int64
}

var defaultTransport = &http.Transport{DisableKeepAlives: true, MaxResponseHeaderBytes: 16 << 10, TLSHandshakeTimeout: 5 * time.Second}

// Open verifies every grant before the executor can mount the socket. The callback
// re-reads the claimed profile revision for each subsequent dispatch and result.
func (b *Broker) Open(grants []Grant, current func() bool) (*Session, error) {
	if b == nil || b.Registry == nil || b.Store == nil || current == nil || !current() {
		return nil, denied
	}
	// Keep the authority of this socket independent of subsequent profile edits.
	raw, err := json.Marshal(grants)
	if err != nil {
		return nil, denied
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	grants = nil
	if err := decoder.Decode(&grants); err != nil {
		return nil, denied
	}
	if err := ValidateGrants(grants); err != nil {
		return nil, err
	}
	tr := b.Transport
	if tr == nil {
		tr = defaultTransport
	}
	s := &Session{Broker: b, grants: grants, current: current, slots: make(chan struct{}, 4), tokens: map[string]token{}, bindings: map[string]Connection{},
		artifactBudget: maxArtifactBudget, polls: map[string]pendingPoll{},
		client: &http.Client{Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	for _, g := range grants {
		op, connection, _, err := s.access(g)
		if err != nil || !op.validates(op.ResourceSchema, g.Resource) {
			return nil, denied
		}
		if artifact := op.Policy.Artifact; artifact != nil {
			if _, ok := artifact.digest(g.Resource); !ok {
				return nil, denied
			}
		}
		if p := op.Policy.RequestBody; p != nil && !p.grantValid(g.Resource) {
			return nil, denied
		}
		if len(g.RedirectTargets) > op.Policy.MaxRedirects {
			return nil, denied
		}
		base, _ := httpsEndpoint(connection.BaseURL)
		for _, target := range g.RedirectTargets {
			if target.ConnectionAuth && (!target.sameService(base) || len(target.SignedQuery) != 0) {
				return nil, denied
			}
		}
		if follow := op.Policy.Response["202"].FollowUp; follow != "" {
			if _, ok := s.followUpGrant(g, follow); !ok {
				return nil, denied
			}
		}
		s.bindings[g.Connection] = connection.binding()
	}
	return s, nil
}

func (s *Session) access(g Grant) (*Operation, Connection, uint64, error) {
	if !s.current() {
		return nil, Connection{}, 0, denied
	}
	op, err := s.Registry.Resolve(g.Approval, g.OperationID)
	if err != nil {
		return nil, Connection{}, 0, denied
	}
	conn, rev, err := s.connection(g, op)
	if expected, ok := s.bindings[g.Connection]; ok && expected != conn.binding() {
		return nil, Connection{}, 0, denied
	}
	return op, conn, rev, err
}

func (s *Session) send(req *http.Request, live func() bool, expires time.Time) (*http.Response, error) {
	if !live() || (!expires.IsZero() && !expires.After(time.Now())) {
		return nil, denied
	}
	s.mu.Lock()
	if s.dispatches >= maxDispatches {
		s.mu.Unlock()
		return nil, limit
	}
	s.dispatches++
	s.mu.Unlock()
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, upstream
	}
	return resp, nil
}

func (s *Session) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	var grant Grant
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	r = r.WithContext(ctx)
	var status int
	var data []byte
	var result *publicResponse
	var err error
	switch {
	case !validRequest(r):
		err = invalid
	default:
		select {
		case s.slots <- struct{}{}:
			defer func() { <-s.slots }()
			result, err = s.handle(r, &grant)
		default:
			err = limit
		}
	}
	if result != nil {
		status = result.status
		if result.artifact != nil {
			defer result.artifact.close()
			w.Header().Set("Content-Type", result.artifact.mediaType)
			w.Header().Set("Content-Length", strconv.FormatInt(result.artifact.size, 10))
			w.Header().Set("X-Content-Type-Options", "nosniff")
		} else if result.empty {
			w.Header().Del("Content-Type")
			w.Header().Set("Content-Length", "0")
		} else {
			data = result.body
			if result.mediaType != "" {
				w.Header().Set("Content-Type", result.mediaType)
				w.Header().Set("Content-Length", strconv.Itoa(len(data)))
				w.Header().Set("X-Content-Type-Options", "nosniff")
			}
		}
	}
	if err != nil {
		switch err {
		case invalid:
			status = http.StatusBadRequest
		case denied:
			status = http.StatusForbidden
		case notFound:
			status = http.StatusNotFound
		case conflict:
			status = http.StatusConflict
		case precondition:
			status = http.StatusPreconditionFailed
		case limit, rateLimited:
			status = http.StatusTooManyRequests
		default:
			err, status = upstream, http.StatusBadGateway
		}
		data, _ = json.Marshal(map[string]any{"code": err.Error(), "status": status})
	}
	logger := s.Log
	if logger == nil {
		logger = slog.Default()
	}
	logger.Info("delegated HTTP call", "component", "http-broker", "integration", grant.Approval.Integration, "operation", grant.OperationID, "status", status)
	w.WriteHeader(status)
	if result != nil && result.artifact != nil {
		_, _ = io.Copy(w, contextReader{ctx: ctx, reader: result.artifact.file})
		return
	}
	if len(data) != 0 {
		_, _ = w.Write(data)
	}
}

func validRequest(r *http.Request) bool {
	if r.Method != http.MethodPost || r.URL.RequestURI() != Endpoint || r.URL.IsAbs() || r.Host != "localhost" ||
		len(r.Trailer) != 0 || !jsonMedia(r.Header.Get("Content-Type")) {
		return false
	}
	for key := range r.Header {
		switch http.CanonicalHeaderKey(key) {
		case "Content-Type", "Content-Length", "Accept", "Accept-Encoding", "Connection", "User-Agent", "Expect":
		default:
			return false
		}
	}
	return true
}

type publicResponse struct {
	status    int
	body      []byte
	mediaType string
	empty     bool
	artifact  *artifactResponse
}

func (s *Session) handle(r *http.Request, matched *Grant) (*publicResponse, error) {
	raw, err := readLimited(r.Body, maxRequest)
	if err != nil {
		return nil, invalid
	}
	in, err := decodeCall(raw)
	if err != nil {
		return nil, err
	}
	for _, g := range s.grants {
		if g.Approval.Integration == in.integration && g.OperationID == in.operation && sameJSON(g.Resource, in.resource) {
			*matched = g
			return s.execute(r.Context(), g, in)
		}
	}
	return nil, denied
}

func (s *Session) execute(ctx context.Context, g Grant, in call) (*publicResponse, error) {
	return s.exchangeOperation(ctx, g, in, &callBudget{})
}

// All prerequisite reads and pages share the enclosing call's revision, time and bytes.
type callBudget struct {
	started  bool
	revision uint64
	read     int
	private  []string
}

func (s *Session) exchangeOperation(ctx context.Context, g Grant, in call, budget *callBudget) (*publicResponse, error) {
	var result map[string]any
	pages := pageState{seen: map[string]bool{}}
	for page := 1; ; page++ {
		op, c, rev, err := s.access(g)
		if err != nil || (budget.started && rev != budget.revision) {
			return nil, denied
		}
		budget.started, budget.revision = true, rev
		var poll pendingPoll
		if op.Policy.Poll != nil {
			poll, err = s.pending(g, rev, in.parameters, op.Policy.Poll.MaxAttempts)
			if err != nil {
				return nil, err
			}
			in.parameters = map[string]any{}
		}
		data, err := op.request(g, c, in, poll.taskID)
		if err != nil {
			return nil, err
		}
		pagination := op.Policy.Pagination
		dispatchGrant := g
		if pages.direct {
			// The previous hop matched a fixed, authenticated redirect target on
			// this connection. Resume that collection with only the checked cursor.
			data.url = pages.expectedURL
			dispatchGrant.RedirectTargets = nil
		}
		pages.apply(pagination, data.url)
		if pagination != nil && pagination.Mode == "offset" && !op.validates(op.Parameters["query."+pagination.Query].Child("schema"), json.Number(pages.cursor)) {
			return nil, invalid
		}
		req, err := data.httpRequest(ctx, op)
		if err != nil {
			return nil, err
		}
		if err := s.preflight(ctx, g, op.Policy.Preflight, budget, req.Header); err != nil {
			return nil, err
		}
		if body := op.Policy.RequestBody; body != nil && body.XMLReport != nil {
			if err := s.verifyReportIssues(ctx, g, body.XMLReport, budget); err != nil {
				return nil, err
			}
		}
		if artifact := op.Policy.Artifact; artifact != nil {
			if _, ok := artifact.digest(in.resource); !ok {
				return nil, invalid
			}
			if !s.reserveArtifact(artifact.MaxBytes) {
				return nil, limit
			}
		}
		live := func() bool {
			_, _, now, err := s.access(g)
			return ctx.Err() == nil && err == nil && now == rev
		}
		auth, err := s.authorize(ctx, req, g.Connection, c, rev, live)
		if err != nil {
			return nil, err
		}
		resp, err := s.dispatch(req, op, dispatchGrant, rev, &auth, live)
		if err != nil {
			return nil, err
		}
		if pages.expectedURL != nil && resp.Request.URL.String() != pages.expectedURL.String() {
			resp.Body.Close()
			return nil, upstream
		}
		auth.secrets = append(auth.secrets, poll.private...)
		hadPrivateReads := len(budget.private) != 0
		budget.private = append(budget.private, auth.secrets...)
		if artifact := op.Policy.Artifact; artifact != nil {
			var inspect []string
			if op.Policy.MaxRedirects > 0 || hadPrivateReads {
				inspect = budget.private
			}
			return s.readArtifact(resp, artifact, in.resource, inspect, live)
		}
		wire := op.Policy.Response[strconv.Itoa(resp.StatusCode)]
		if wire.Empty || wire.Bytes != nil || wire.FollowUp != "" {
			out, err := s.wireResult(wire, resp, data.url, op, g, rev, budget.private)
			if !live() {
				return nil, denied
			}
			return out, err
		}
		provider, n, err := readProvider(resp, maxResponse-budget.read)
		budget.read += n
		if !live() {
			return nil, denied
		}
		if err != nil {
			return nil, err
		}
		more, continuation, err := pages.advance(op, strconv.Itoa(resp.StatusCode), provider, resp.Request.URL, page, auth.secrets)
		if err != nil {
			return nil, err
		}
		if more && auth.redirect != nil {
			// Subsequent pages may reuse only the actual authenticated final hop.
			if !auth.redirect.ConnectionAuth {
				return nil, upstream
			}
			pages.direct = true
		}
		budget.private = append(budget.private, continuation...)
		projected, err := op.project(resp.StatusCode, provider, in.resource, budget.private)
		if err != nil {
			return nil, err
		}
		if page == 1 {
			result = projected
		} else {
			rows, a := result[pagination.Items].([]any)
			added, b := projected[pagination.Items].([]any)
			if !a || !b {
				return nil, upstream
			}
			result[pagination.Items] = append(rows, added...)
		}
		out, _ := json.Marshal(result)
		if len(out) > maxPublic {
			return nil, upstream
		}
		if !more {
			public, err := op.Documents.Resolve(manifestFile, op.Policy.Response[strconv.Itoa(resp.StatusCode)].PublicSchema)
			if err != nil || !op.validates(public, result) {
				return nil, upstream
			}
			if page > 1 {
				if _, err := op.publicValue(public, result, budget.private, 0); err != nil {
					return nil, upstream
				}
			}
			if a := op.Policy.Aggregate; a != nil {
				reduced, err := a.reduce(op, result, budget.private)
				if err != nil {
					return nil, err
				}
				out, _ = json.Marshal(reduced)
				if len(out) > maxPublic {
					return nil, upstream
				}
			}
			if !live() {
				return nil, denied
			}
			return &publicResponse{status: resp.StatusCode, body: out}, nil
		}
	}
}

func providerStatus(status int) error {
	switch status {
	case 404:
		return notFound
	case 409:
		return conflict
	case 412:
		return precondition
	case 429:
		return rateLimited
	}
	if status < 200 || status >= 300 {
		return upstream
	}
	return nil
}

func readProvider(resp *http.Response, remaining int) (any, int, error) {
	defer resp.Body.Close()
	if err := providerStatus(resp.StatusCode); err != nil {
		return nil, 0, err
	}
	if !jsonMedia(resp.Header.Get("Content-Type")) {
		return nil, 0, upstream
	}
	raw, err := readLimited(resp.Body, int64(remaining))
	if err != nil {
		return nil, 0, upstream
	}
	v, err := parseJSON(raw)
	if err != nil {
		return nil, 0, upstream
	}
	return v, len(raw), nil
}
