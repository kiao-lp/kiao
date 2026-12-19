package config

import (
	"encoding/json"
	"errors"
	"fmt"
	vault "kiao/worker/internal/core/credentials"
	"os"
	"path/filepath"
)

const AtlassianConfigFile = "atlassian.json"

type AtlassianToken struct {
	URL   string `json:"url,omitempty"`
	Email string `json:"email"`
	Token string `json:"token"`
}

type BitbucketConfig struct {
	AtlassianToken
	Workspace  string `json:"workspace"`
	Repository string `json:"repository"`
}

type AtlassianConfig struct {
	Bitbucket  BitbucketConfig `json:"bitbucket"`
	Confluence AtlassianToken  `json:"confluence"`
}

// ReadAtlassian combines repository defaults with the current credentials at the start of an event.
func (c *Config) ReadAtlassian() (AtlassianConfig, error) {
	var credentials AtlassianConfig
	if c == nil || c.Config == nil || c.StatePath == "" {
		return credentials, errors.New("the worker has no state directory for " + AtlassianConfigFile)
	}
	path := filepath.Join(c.StatePath, AtlassianConfigFile)
	data, err := os.ReadFile(path)
	if c.Credentials != nil && errors.Is(err, os.ErrNotExist) {
		data = []byte("{}")
		err = nil
	}
	if err != nil {
		return credentials, fmt.Errorf("cannot read Atlassian configuration: %w", err)
	}
	if err := json.Unmarshal(data, &credentials); err != nil {
		return AtlassianConfig{}, fmt.Errorf("Atlassian configuration in %s must be a JSON object with string fields", path)
	}
	if c.Credentials != nil {
		b := c.Credentials.Values(vault.Bitbucket)
		f := c.Credentials.Values(vault.Confluence)
		credentials.Bitbucket.AtlassianToken = AtlassianToken{Email: b.User, Token: b.Secret}
		credentials.Confluence = AtlassianToken{URL: f.URL, Email: f.User, Token: f.Secret}
	}
	return credentials, nil
}
