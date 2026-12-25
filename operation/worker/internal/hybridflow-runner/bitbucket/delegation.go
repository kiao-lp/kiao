package bitbucket

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
)

const StatusTransport = "bitbucket-status"

// DelegatedStatus performs one status check with the current vault identity.
type DelegatedStatus struct {
	Store *credentials.Store
	HTTP  http.RoundTripper
}

func (t DelegatedStatus) statusCheck(g containerexec.Grant) (StatusCheck, error) {
	resource, ok := strings.CutPrefix(g.Resource, repositoriesPath)
	if g.Transport != StatusTransport || g.Destination != apiOrigin || g.Method != http.MethodGet ||
		g.Credential != credentials.Bitbucket || t.Store == nil || !ok {
		return nil, errors.New("bitbucket-status requires a Bitbucket Cloud GET grant with the Bitbucket credential")
	}
	v := t.Store.Values(credentials.Bitbucket)
	config := runnerconfig.BitbucketConfig{AtlassianToken: runnerconfig.AtlassianToken{Email: v.User, Token: v.Secret}}
	parts := strings.Split(resource, "/")
	switch {
	case len(parts) == 4 && parts[2] == "pullrequests":
		return NewPullRequest(config, parts[0]+"/"+parts[1]+"#"+parts[3])
	case len(parts) == 5 && parts[2] == "commit" && parts[4] == "statuses" && parts[3] == strings.ToLower(parts[3]):
		return NewCommit(config, parts[0]+"/"+parts[1]+"@"+parts[3])
	}
	return nil, errors.New("bitbucket-status requires the exact path of a pull request or a commit's build statuses")
}

func (t DelegatedStatus) Check(g containerexec.Grant) error {
	_, err := t.statusCheck(g)
	return err
}

func (t DelegatedStatus) Execute(ctx context.Context, g containerexec.Grant, _ io.Reader, out io.Writer) error {
	check, err := t.statusCheck(g)
	if err != nil {
		return err
	}
	client := NewClient()
	upstream := t.HTTP
	if upstream == nil {
		upstream = http.DefaultTransport
	}
	client.Transport = statusResource{path: g.Resource, upstream: upstream}
	ctx, cancel := context.WithTimeout(ctx, client.Timeout)
	defer cancel()
	state, err := check(ctx, client)
	if err != nil {
		return err
	}
	// The PR client reads a provider string. Only known states are public. The
	// commit client already maps build states to its closed aggregate (or "").
	if !strings.HasSuffix(g.Resource, "/statuses") && !ValidPullRequestStatus(state) {
		return errors.New("Bitbucket returned an unknown pull request state")
	}
	return json.NewEncoder(out).Encode(struct {
		State string `json:"state"`
	}{state})
}

// Bitbucket supplies pagination links. Check the actual outbound request before
// sending credentials, including when a link still points to the API host.
type statusResource struct {
	path     string
	upstream http.RoundTripper
}

func (s statusResource) RoundTrip(r *http.Request) (*http.Response, error) {
	u := r.URL
	denied := errors.New("Bitbucket request outside the granted status resource")
	if r.Method != http.MethodGet || u.Scheme != "https" || u.Host != apiHost || u.User != nil ||
		u.EscapedPath() != s.path || u.Fragment != "" {
		return nil, denied
	}
	if !strings.HasSuffix(s.path, "/statuses") {
		if u.RawQuery != pullRequestQuery {
			return nil, denied
		}
		return s.upstream.RoundTrip(r)
	}
	params, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return nil, denied
	}
	for name, values := range params {
		if len(values) != 1 || values[0] == "" {
			return nil, denied
		}
		switch name {
		case "fields":
			if values[0] != commitStatusFields {
				return nil, denied
			}
		case "page", "pagelen":
		default:
			return nil, denied
		}
	}
	if !params.Has("fields") {
		r = r.Clone(r.Context())
		params.Set("fields", commitStatusFields)
		r.URL.RawQuery = params.Encode()
	}
	return s.upstream.RoundTrip(r)
}
