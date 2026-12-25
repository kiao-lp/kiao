package config

import (
	"encoding/json"
	"os"
	"path/filepath"

	"kiao/worker/internal/core/filesystem"
)

const (
	VibeCredential = "VIBE_TOKEN"
	VibeTokensFile = "oidc_tokens.json"
)

func VibeSourceHome() string {
	if home := os.Getenv("VIBE_HOME"); home != "" {
		abs, _ := filepath.Abs(home)
		return abs
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".vibe")
}

// Vibe stores one JSON-encoded OIDC bundle inside its versioned token file.
// Keep the whole file for refresh and let Vibe check issuer, audience and expiry.
type VibeTokens struct {
	Access  string `json:"access_token"`
	Refresh string `json:"refresh_token"`
	ID      string `json:"id_token"`
}

func ParseVibeSession(raw string) (VibeTokens, bool) {
	var file struct {
		Version int
		Entries map[string]string
	}
	var tokens VibeTokens
	if json.Unmarshal([]byte(raw), &file) != nil || file.Version != 1 ||
		json.Unmarshal([]byte(file.Entries["cli-oidc:v1:tokens"]), &tokens) != nil {
		return VibeTokens{}, false
	}
	return tokens, tokens.Access != "" && tokens.ID != ""
}

func HasVibeSession(raw string) bool {
	_, ok := ParseVibeSession(raw)
	return ok
}

// Select OIDC even on a signed-out host with a legacy key in its OS keyring.
func WriteVibeMechanism(home string) error {
	const mechanism = `{"version":1,"mechanism":"oidc","source":"explicit","ignore_shell_api_key":true}`
	return filesystem.WriteFileAtomic(filepath.Join(home, "auth_mechanism.json"), []byte(mechanism), 0600)
}

func (n *NativeCredentials) VibeHome() (string, error) {
	if err := n.EnsureHome(VibeCredential); err != nil {
		return "", err
	}
	return filepath.Dir(n.homes[VibeCredential].auth), nil
}
