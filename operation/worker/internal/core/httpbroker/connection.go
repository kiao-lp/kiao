package httpbroker

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"path"
	"reflect"
	"strings"
	"time"
	"unicode"

	"kiao/credentialstore"
	"kiao/worker/internal/core/credentials"
)

// The vault stores the binding and credential in one revision.
type Connection struct {
	Type                 string    `json:"type"`
	BaseURL              string    `json:"baseUrl"`
	AuthScheme           string    `json:"authScheme,omitempty"`
	Mode                 string    `json:"mode"`
	User                 string    `json:"user,omitempty"`
	Secret               string    `json:"secret,omitempty"`
	TokenLifetimeSeconds int       `json:"tokenLifetimeSeconds,omitempty"`
	TokenURL             string    `json:"tokenUrl,omitempty"`
	ExpiresAt            time.Time `json:"expiresAt,omitempty"`
}

type savedConnection struct {
	Connection
	Revoked bool `json:"revoked,omitempty"`
}

func httpsEndpoint(raw string) (*url.URL, bool) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Opaque != "" ||
		strings.ContainsAny(raw, "%?#\\") || strings.IndexFunc(raw, unicode.IsSpace) >= 0 ||
		(u.Path != "" && path.Clean(u.Path) != u.Path) || u.String() != raw {
		return nil, false
	}
	return u, true
}

func (c Connection) valid() bool {
	u, ok := httpsEndpoint(c.BaseURL)
	if !ok || strings.HasSuffix(c.BaseURL, "/") || !credentials.NamedID.MatchString(c.Type) {
		return false
	}
	if c.TokenLifetimeSeconds < 0 || c.TokenLifetimeSeconds > 3600 || c.TokenLifetimeSeconds != 0 && c.Mode != "xray" {
		return false
	}
	if c.Mode == "anonymous" {
		return c.Secret == "" && c.User == "" && c.AuthScheme == "" && c.TokenURL == ""
	}
	if !credentials.NamedID.MatchString(c.AuthScheme) || c.Secret == "" ||
		strings.IndexFunc(c.Secret+c.User, unicode.IsControl) >= 0 {
		return false
	}
	switch c.Mode {
	case "basic":
		return c.User != "" && !strings.Contains(c.User, ":") && c.TokenURL == ""
	case "bearer":
		if c.User != "" || c.TokenURL != "" {
			return false
		}
		if isAsanaConnection(c.Type, c.BaseURL) {
			return validAsanaPAT(c.Secret)
		}
		return validBearer(c.Secret)
	case "xray":
		endpoint, ok := httpsEndpoint(c.TokenURL)
		return ok && c.User != "" && endpoint.Host == u.Host && endpoint.Path == "/api/v2/authenticate"
	case "graph":
		return c.User != "" && validGraphEndpoint(c.TokenURL)
	}
	return false
}

func validGraphEndpoint(raw string) bool {
	endpoint, ok := httpsEndpoint(raw)
	if !ok {
		return false
	}
	tenant, ok := strings.CutSuffix(strings.TrimPrefix(endpoint.Path, "/"), "/oauth2/v2.0/token")
	return ok && credentials.NamedID.MatchString(tenant) && tenant != "common" && tenant != "organizations" && tenant != "consumers"
}

func (c Connection) binding() Connection {
	c.Secret, c.User, c.ExpiresAt = "", "", time.Time{}
	return c
}

func readLimited(r io.Reader, limit int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil || int64(len(b)) > limit {
		return nil, errors.New("invalid message size")
	}
	return b, nil
}

// ConfigureConnection preserves the destination of a name even after revocation.
// A different origin, identity protocol or token issuer requires a new name and grant.
func ConfigureConnection(store *credentials.Store, name string, input io.Reader) error {
	if !credentials.NamedID.MatchString(name) {
		return errors.New("invalid connection name")
	}
	id := credentialstore.HTTPBrokerPrefix + name
	before := store.Values(id)
	var config *Connection
	if input != nil {
		b, err := readLimited(input, 16<<10)
		if err != nil {
			return err
		}
		config = new(Connection)
		d := json.NewDecoder(bytes.NewReader(b))
		d.DisallowUnknownFields()
		if _, err := parseJSON(b); err != nil || d.Decode(config) != nil {
			return errors.New("invalid connection configuration")
		}
	}
	_, err := saveConnection(store, id, before, config)
	return err
}

// Dashboard patches and CLI replacements share the same binding checks,
// revocation marker and compare-and-swap against the original vault record.
func saveConnection(store *credentials.Store, id string, before credentials.Values, config *Connection) (savedConnection, error) {
	var old, next savedConnection
	if before.Secret != "" && json.Unmarshal([]byte(before.Secret), &old) != nil {
		return next, errors.New("invalid saved connection")
	}
	if config == nil {
		if before.Secret == "" {
			return next, errors.New("unknown connection")
		}
		next = old
		next.Secret, next.Revoked = "", true
	} else {
		if !config.valid() {
			return next, errors.New("invalid connection configuration")
		}
		if before.Secret != "" && old.binding() != config.binding() {
			return next, errors.New("connection destination or scheme changed; use a new connection name")
		}
		next.Connection = *config
	}
	b, err := json.Marshal(next)
	if err != nil {
		return next, errors.New("invalid connection")
	}
	return next, store.ReplaceIfCurrent(id, before, credentials.Values{Secret: string(b)})
}

func (b *Broker) connection(g Grant, op *Operation) (Connection, uint64, error) {
	snap, err := b.Store.Snapshot()
	if err != nil {
		return Connection{}, 0, denied
	}
	values, revision := snap.VersionedValues(credentialstore.HTTPBrokerPrefix + g.Connection)
	var c savedConnection
	if json.Unmarshal([]byte(values.Secret), &c) != nil || c.Revoked || !c.valid() ||
		(!c.ExpiresAt.IsZero() && !c.ExpiresAt.After(time.Now())) ||
		c.Type != op.Policy.Authentication.ConnectionType || c.AuthScheme != op.Policy.Authentication.Scheme ||
		!op.permitsConnection(c.Connection) {
		return Connection{}, 0, denied
	}
	return c.Connection, revision, nil
}

func (op *Operation) permitsConnection(c Connection) bool {
	if servers, ok := op.Servers.Value.([]any); ok && len(servers) > 0 {
		found := false
		for _, v := range servers {
			s, _ := v.(map[string]any)
			found = found || s["url"] == c.BaseURL || s["url"] == "/"
		}
		if !found {
			return false
		}
	}
	return op.permitsAuthentication(c)
}

func (op *Operation) permitsAuthentication(c Connection) bool {
	auth, scheme := op.Policy.Authentication, op.SecurityScheme
	if auth.Exchange != "" {
		if auth.Exchange != c.Mode {
			return false
		}
		switch c.Mode {
		case "xray":
			return scheme.str("type") == "http" && strings.EqualFold(scheme.str("scheme"), "bearer")
		case "graph":
			flow := scheme.Child("flows").Child("clientCredentials")
			return scheme.str("type") == "oauth2" && flow.str("tokenUrl") == c.TokenURL
		}
		return false
	}
	return c.Mode == "anonymous" && scheme.Value == nil ||
		(c.Mode == "basic" || c.Mode == "bearer") && scheme.str("type") == "http" && strings.EqualFold(scheme.str("scheme"), c.Mode)
}

func sameJSON(a, b any) bool {
	// Profile JSON may have been decoded with the public HTTP API's number representation.
	if reflect.DeepEqual(a, b) {
		return true
	}
	x, e := json.Marshal(a)
	y, f := json.Marshal(b)
	return e == nil && f == nil && bytes.Equal(x, y)
}
