package httpbroker

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type token struct {
	revision           uint64
	destination, value string
	expires            time.Time
}

var bearerSyntax = regexp.MustCompile(`^[A-Za-z0-9._~+/-]+=*$`)

func validBearer(s string) bool { return len(s) <= 16<<10 && bearerSyntax.MatchString(s) }

func jsonMedia(value string) bool {
	kind, _, err := mime.ParseMediaType(value)
	return err == nil && (kind == "application/json" || strings.HasPrefix(kind, "application/") && strings.HasSuffix(kind, "+json"))
}

type authorization struct {
	redirect *RedirectTarget
	secrets  []string
	expires  time.Time
}

func containsSecret(value string, secrets []string) bool {
	for _, secret := range secrets {
		if secret != "" && strings.Contains(value, secret) {
			return true
		}
	}
	return false
}

func (s *Session) authorize(ctx context.Context, req *http.Request, name string, c Connection, rev uint64, live func() bool) (authorization, error) {
	auth := authorization{secrets: []string{c.Secret}, expires: c.ExpiresAt}
	switch c.Mode {
	case "anonymous":
		return auth, nil
	case "basic":
		req.SetBasicAuth(c.User, c.Secret)
		auth.secrets = append(auth.secrets, strings.TrimPrefix(req.Header.Get("Authorization"), "Basic "))
		return auth, nil
	case "bearer":
		req.Header.Set("Authorization", "Bearer "+c.Secret)
		return auth, nil
	}
	s.mu.Lock()
	t := s.tokens[name]
	s.mu.Unlock()
	if t.revision != rev || t.destination != c.BaseURL || !t.expires.After(time.Now().Add(time.Second)) {
		var err error
		t, err = s.exchange(ctx, c, live)
		if err != nil {
			return authorization{}, err
		}
		t.revision, t.destination = rev, c.BaseURL
		s.mu.Lock()
		s.tokens[name] = t
		s.mu.Unlock()
	}
	if !t.expires.After(time.Now()) {
		return authorization{}, upstream
	}
	req.Header.Set("Authorization", "Bearer "+t.value)
	auth.secrets = append(auth.secrets, c.User, t.value)
	auth.expires = t.expires
	return auth, nil
}

func (s *Session) exchange(ctx context.Context, c Connection, live func() bool) (token, error) {
	var body io.Reader
	var media string
	switch c.Mode {
	case "xray":
		b, _ := json.Marshal(map[string]string{"client_id": c.User, "client_secret": c.Secret})
		body, media = bytes.NewReader(b), "application/json"
	case "graph":
		u, _ := httpsEndpoint(c.BaseURL)
		form := url.Values{"grant_type": {"client_credentials"}, "client_id": {c.User}, "client_secret": {c.Secret}, "scope": {u.Scheme + "://" + u.Host + "/.default"}}
		body, media = strings.NewReader(form.Encode()), "application/x-www-form-urlencoded"
	default:
		return token{}, denied
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.TokenURL, body)
	if err != nil {
		return token{}, denied
	}
	req.Header.Set("Content-Type", media)
	req.Header.Set("Accept", "application/json")
	response, err := s.send(req, live, c.ExpiresAt)
	if err != nil {
		return token{}, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK || !jsonMedia(response.Header.Get("Content-Type")) {
		return token{}, upstream
	}
	b, err := readLimited(response.Body, 32<<10)
	if err != nil {
		return token{}, upstream
	}
	decoded, err := parseJSON(b)
	if err != nil {
		return token{}, upstream
	}
	now := time.Now()
	var t token
	if c.Mode == "xray" {
		t.value, _ = decoded.(string)
		t.expires, err = xrayExpiry(t.value, now, c.TokenLifetimeSeconds)
		if err != nil {
			return token{}, err
		}
	} else {
		obj, _ := decoded.(map[string]any)
		t.value, _ = obj["access_token"].(string)
		kind, _ := obj["token_type"].(string)
		var seconds string
		switch n := obj["expires_in"].(type) {
		case json.Number:
			seconds = n.String()
		case string:
			seconds = n
		}
		lifetime, err := strconv.ParseInt(seconds, 10, 32)
		if err != nil || lifetime < 1 || !strings.EqualFold(kind, "Bearer") {
			return token{}, upstream
		}
		t.expires = now.Add(time.Duration(lifetime) * time.Second)
	}
	if !validBearer(t.value) || !t.expires.After(now) {
		return token{}, upstream
	}
	if cap := now.Add(time.Hour); t.expires.After(cap) {
		t.expires = cap
	}
	if !c.ExpiresAt.IsZero() && t.expires.After(c.ExpiresAt) {
		t.expires = c.ExpiresAt
	}
	return t, nil
}

func xrayExpiry(value string, now time.Time, seconds int) (time.Time, error) {
	segments := strings.Split(value, ".")
	if len(segments) != 3 {
		if seconds > 0 {
			return now.Add(time.Duration(seconds) * time.Second), nil
		}
		return time.Time{}, upstream
	}
	claims, err := base64.RawURLEncoding.DecodeString(segments[1])
	if err != nil {
		return time.Time{}, upstream
	}
	obj, err := parseJSON(claims)
	exp, _ := at(obj, "/exp")
	n, ok := exp.(json.Number)
	if err != nil || !ok {
		return time.Time{}, upstream
	}
	sec, err := n.Int64()
	if err != nil {
		return time.Time{}, upstream
	}
	// TLS authenticates the issuer. Its expiry can only shorten the local ceiling.
	expiry := time.Unix(sec, 0)
	if cap := now.Add(time.Duration(seconds) * time.Second); seconds > 0 && cap.Before(expiry) {
		expiry = cap
	}
	return expiry, nil
}
