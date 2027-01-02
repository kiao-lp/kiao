package httpbroker

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"

	"kiao/credentialstore"
	"kiao/worker/internal/core/credentials"
	faults "kiao/worker/internal/core/errors"
)

const siteHelp = "Enter an HTTPS site URL without credentials, query, fragment or trailing slash."

type Connections struct {
	mu        sync.Mutex
	last      []ConnectionSpec
	Store     *credentials.Store
	Discover  func(context.Context) ([]ConnectionSpec, error)
	transport http.RoundTripper
}

func (c *Connections) specs(ctx context.Context) ([]ConnectionSpec, error) {
	if c.Discover == nil {
		return nil, nil
	}
	specs, err := c.Discover(ctx)
	specs = mergeSpecs(specs)
	// A single integration can use different connections, e.g. an API and
	// a download gateway. Make both choices identifiable in the composer.
	counts := map[string]int{}
	for _, spec := range specs {
		counts[spec.title()]++
	}
	for i, spec := range specs {
		if counts[spec.title()] > 1 {
			specs[i].variant = spec.Type + " · " + spec.Scheme
		}
	}
	return specs, err
}

func (s ConnectionSpec) prefix() string {
	// Colon is outside the alphabet of a saved connection name.
	return credentialstore.HTTPBrokerPrefix + s.key() + ":"
}

func (s ConnectionSpec) integrationName() string {
	name := strings.ReplaceAll(s.Integration, "-", " ")
	if name != "" && name[0] >= 'a' && name[0] <= 'z' {
		name = strings.ToUpper(name[:1]) + name[1:]
	}
	return name
}

func (s ConnectionSpec) title() string {
	name := s.integrationName()
	if s.variant != "" {
		name += " · " + s.variant
	}
	return name + " · Managed access"
}

func (s ConnectionSpec) entry(name string, saved savedConnection, account string) credentials.Entry {
	requesters := s.requesters(saved.BaseURL)
	if name != "" && len(requesters) > 0 {
		// The setup title can come from a different integration in this group.
		s.Integration = requesters[0].Integration
	}
	info := &credentials.ConnectionInfo{Name: name, Type: s.Type, AuthScheme: s.Scheme, Mode: s.Mode, TokenURL: s.TokenURL}
	url := credentials.Field{Name: "url", Label: "Site URL", ReadOnly: name != "" || len(s.Servers) == 1,
		Message: siteHelp}
	fields := []credentials.Field{url}
	secret := credentials.Token("API token")
	site := saved.BaseURL
	if name == "" && len(s.Servers) == 1 {
		site = s.Servers[0]
	}
	var test string
	switch s.Mode {
	case "basic":
		fields = append(fields, credentials.Field{Name: "user", Label: "Account", Pattern: `^[^:\r\n]+$`, Message: "Enter an account without a colon."})
	case "bearer":
		secret.Label, secret.Pattern, secret.Message = "Bearer token", bearerSyntax.String(), "Enter a valid bearer token."
		if isAsanaConnection(s.Type, site) {
			secret.Label = "Personal access token"
			secret.Pattern = asanaPAT.String()
			secret.Message = asanaPATHelp
			test = asanaAccountTest
		}
	case "xray", "graph":
		fields = append(fields, credentials.Field{Name: "user", Label: "Client ID"})
		secret.Label = "Client secret"
	}
	entry := credentials.Entry{Connection: info, URL: site, Requirement: credentials.Requirement{
		ID: s.prefix(), Name: s.title() + " · ", Fields: append(fields, secret), Test: test,
		Description: "The worker signs in to the service for approved operations without sharing the secret with agents.",
		Requesters:  requesters,
	}}
	if test == asanaAccountTest {
		entry.Description = "The worker uses the personal access token for approved Asana operations and keeps it private."
	}
	if name != "" {
		entry.ID = credentialstore.HTTPBrokerPrefix + name
		entry.Name += name
		entry.User = saved.User
		entry.HasSecret = !saved.Revoked && saved.Secret != ""
		if test != "" && entry.HasSecret {
			entry.VerifiedAccount, entry.Tested = account, account != ""
		}
		info.TokenURL = saved.TokenURL
	}
	return entry
}

func savedSpec(saved savedConnection) ConnectionSpec {
	spec := ConnectionSpec{Integration: saved.Type, Type: saved.Type, Scheme: saved.AuthScheme, Mode: saved.Mode}
	if saved.Mode == "graph" {
		spec.TokenURL = saved.TokenURL
	}
	return spec
}

func (c *Connections) List(ctx context.Context, snapshot credentials.Snapshot, discover bool) (entries, templates []credentials.Entry, err error) {
	var specs []ConnectionSpec
	if discover {
		specs, err = c.specs(ctx)
	}
	var unavailable []string
	if !discover || err != nil {
		unavailable = []string{"agent publications"}
	}
	current := map[string]bool{}
	for _, s := range specs {
		current[s.key()] = true
		template := s.entry("", savedConnection{}, "")
		template.Demand, template.UnavailableSources = credentials.Declared, unavailable
		templates = append(templates, template)
	}
	// Keep missing setup rows identifiable on a partial read. Only live specs
	// supply templates, and Change always rechecks the current publication.
	if discover {
		c.mu.Lock()
		if err == nil {
			c.last = slices.Clone(specs)
			for i := range c.last {
				c.last[i].origins = nil
			}
		} else {
			for _, old := range c.last {
				if !current[old.key()] {
					specs = append(specs, old)
				}
			}
		}
		c.mu.Unlock()
	}
	matches := map[string]ConnectionSpec{}
	for _, s := range specs {
		matches[s.key()] = s
	}
	fallback := credentials.Undeclared
	if !discover || err != nil {
		fallback = credentials.Unknown
	}
	configured := map[string]bool{}
	for _, id := range snapshot.IDs(credentialstore.HTTPBrokerPrefix) {
		values := snapshot.Values(id)
		var saved savedConnection
		if json.Unmarshal([]byte(values.Secret), &saved) != nil || !credentials.NamedID.MatchString(saved.Type) {
			err = errors.New("invalid saved connection")
			continue
		}
		if saved.Mode == "anonymous" {
			continue
		}
		spec := savedSpec(saved)
		demand := fallback
		if match, ok := matches[spec.key()]; ok && match.accepts(saved.BaseURL) {
			if current[spec.key()] {
				demand = credentials.Declared
			}
			spec = match
			configured[spec.key()] = true
		}
		entry := spec.entry(strings.TrimPrefix(id, credentialstore.HTTPBrokerPrefix), saved, values.User)
		entry.Demand, entry.UnavailableSources = demand, unavailable
		entries = append(entries, entry)
	}
	for _, s := range specs {
		if configured[s.key()] {
			continue
		}
		entry := s.entry("", savedConnection{}, "")
		entry.Name = s.title()
		entry.Demand, entry.UnavailableSources = credentials.Unknown, unavailable
		if current[s.key()] {
			entry.Demand = credentials.Declared
		}
		entry.Fields = append([]credentials.Field{{Name: "connectionName", Label: "Connection name", Pattern: credentials.NamedID.String(),
			Message: "Start with a letter or number. Use up to 96 letters, numbers, dots, dashes or underscores."}}, entry.Fields...)
		entries = append(entries, entry)
	}
	return entries, templates, err
}

func (s ConnectionSpec) accepts(url string) bool {
	return len(s.Servers) == 0 || slices.Contains(s.Servers, url)
}

func (c *Connections) Change(ctx context.Context, id string, patch *credentials.Patch) (credentials.Entry, error) {
	var empty credentials.Entry
	target := strings.TrimPrefix(id, credentialstore.HTTPBrokerPrefix)
	key, name, creating := strings.Cut(target, ":")
	if !creating {
		name = target
	}
	if !credentials.NamedID.MatchString(name) || creating && patch == nil {
		return empty, faults.Invalid("Check the connection name.")
	}
	id = credentialstore.HTTPBrokerPrefix + name
	before := c.Store.Values(id)
	var current savedConnection
	var spec ConnectionSpec
	if creating {
		if before.Secret != "" {
			return empty, faults.Invalid("A connection with this name already exists.")
		}
		specs, _ := c.specs(ctx)
		for _, candidate := range specs {
			if candidate.key() == key {
				spec = candidate
				break
			}
		}
		if spec.Type == "" {
			return empty, faults.Invalid("This connection type is unavailable. Refresh Credential Store and check the agent publication.")
		}
		current.Connection = Connection{Type: spec.Type, Mode: spec.Mode, AuthScheme: spec.Scheme, TokenURL: spec.TokenURL}
	} else {
		if json.Unmarshal([]byte(before.Secret), &current) != nil || current.Mode == "anonymous" || !credentials.NamedID.MatchString(current.Type) {
			return empty, os.ErrNotExist
		}
		spec = savedSpec(current)
	}
	var config *Connection
	if patch != nil {
		if patch.AllowGitPush != nil || patch.AllowSystemScripts != nil || patch.HostKey != nil || patch.User != nil && spec.Mode == "bearer" {
			return empty, faults.Invalid("This connection does not accept that field.")
		}
		next := current.Connection
		if patch.URL != nil {
			next.BaseURL = strings.TrimSpace(*patch.URL)
		}
		if patch.User != nil {
			next.User = strings.TrimSpace(*patch.User)
		}
		if patch.Secret != nil {
			next.Secret = *patch.Secret
		}
		if !creating && next.BaseURL != current.BaseURL {
			return empty, faults.Invalid("Use a new connection name for a different site.")
		}
		site, ok := httpsEndpoint(next.BaseURL)
		if !ok || strings.HasSuffix(next.BaseURL, "/") {
			return empty, faults.Invalid(siteHelp)
		}
		if !spec.accepts(next.BaseURL) {
			return empty, faults.Invalid("Use a site URL declared by this integration.")
		}
		if next.Mode == "xray" {
			next.TokenURL = "https://" + site.Host + "/api/v2/authenticate"
		}
		if next.Mode == "bearer" && isAsanaConnection(next.Type, next.BaseURL) && !validAsanaPAT(next.Secret) {
			return empty, faults.Invalid(asanaPATHelp)
		}
		if !next.valid() {
			return empty, faults.Invalid("Check the account and credential for this connection.")
		}
		if data, err := json.Marshal(next); err != nil || len(data) > 16<<10 {
			return empty, faults.Invalid("The connection exceeds the 16 KiB limit.")
		}
		config = &next
	}
	saved, err := saveConnection(c.Store, id, before, config)
	if err != nil {
		return empty, err
	}
	return spec.entry(name, saved, ""), nil
}
