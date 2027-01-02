package httpbroker

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode"

	"kiao/credentialstore"
	"kiao/worker/internal/core/credentials"
	faults "kiao/worker/internal/core/errors"
)

const (
	asanaSite        = "https://app.asana.com"
	asanaAccountTest = "asana-account"
	asanaPATHelp     = "Paste the personal access token from Asana on one line."
)

// Asana tokens are opaque and may contain a colon. Admit visible ASCII for the header.
var asanaPAT = regexp.MustCompile(`^[!-~]+$`)

func isAsanaConnection(kind, site string) bool {
	return kind == "asana" && site == asanaSite
}

func validAsanaPAT(secret string) bool {
	return len(secret) <= 16<<10 && asanaPAT.MatchString(secret)
}

func (c *Connections) Test(ctx context.Context, id string) (credentials.Entry, error) {
	var empty credentials.Entry
	name, ok := strings.CutPrefix(id, credentialstore.HTTPBrokerPrefix)
	if !ok || !credentials.NamedID.MatchString(name) {
		return empty, os.ErrNotExist
	}
	snapshot, err := c.Store.Snapshot()
	if err != nil {
		return empty, err
	}
	values, revision := snapshot.VersionedValues(id)
	var saved savedConnection
	if json.Unmarshal([]byte(values.Secret), &saved) != nil || saved.Mode != "bearer" ||
		!isAsanaConnection(saved.Type, saved.BaseURL) {
		return empty, os.ErrNotExist
	}
	var account string
	switch {
	case saved.Revoked || !saved.valid():
		err = faults.Invalid("Save an Asana personal access token before testing the connection.")
	case !saved.ExpiresAt.IsZero() && !saved.ExpiresAt.After(time.Now()):
		err = faults.Invalid("The Asana connection has expired. Save a new personal access token.")
	default:
		account, err = c.testAsanaAccount(ctx, saved.Secret)
	}
	if saveErr := c.Store.RecordConnectionAccount(id, revision, account); saveErr != nil {
		return empty, saveErr
	}
	if err != nil {
		return empty, err
	}
	return savedSpec(saved).entry(name, saved, account), nil
}

func (c *Connections) testAsanaAccount(ctx context.Context, secret string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, asanaSite+"/api/1.0/users/me?opt_fields=name", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+secret)
	req.Header.Set("Accept", "application/json")
	transport := c.transport
	if transport == nil {
		transport = defaultTransport
	}
	client := &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	response, err := client.Do(req)
	if err != nil {
		return "", faults.Invalid("The worker could not reach Asana. Try again.")
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden {
		return "", faults.Invalid("Asana refused access for this token. Check the token and its Asana access, then test again.")
	}
	invalidResponse := faults.Invalid("Asana did not return an account. Try the connection test again.")
	if response.StatusCode != http.StatusOK || !jsonMedia(response.Header.Get("Content-Type")) {
		return "", invalidResponse
	}
	data, err := readLimited(response.Body, 64<<10)
	var result struct {
		Data struct{ Name string } `json:"data"`
	}
	if err != nil || json.Unmarshal(data, &result) != nil {
		return "", invalidResponse
	}
	account := strings.TrimSpace(result.Data.Name)
	if account == "" || len(account) > 1024 || strings.IndexFunc(account, unicode.IsControl) >= 0 ||
		strings.Contains(account, secret) {
		return "", invalidResponse
	}
	return account, nil
}
