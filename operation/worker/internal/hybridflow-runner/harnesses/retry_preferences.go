package harnesses

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"kiao/worker/internal/core/filesystem"
)

// Retry settings are independent of model catalogues and Pi profile revisions.
type RetryPreferences struct {
	RetryStalledTurns bool `json:"retryStalledTurns"`
}

func (r *HarnessRegistry) RetryPreferences(name string) (RetryPreferences, error) {
	if r.RetryPreferencesDir == "" || !r.IsEnabled(name) {
		return RetryPreferences{}, nil
	}
	data, err := os.ReadFile(filepath.Join(r.RetryPreferencesDir, name+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return RetryPreferences{}, nil
	}
	if err != nil {
		return RetryPreferences{}, err
	}
	var prefs RetryPreferences
	if err := json.Unmarshal(data, &prefs); err != nil {
		return RetryPreferences{}, err
	}
	return prefs, nil
}

func (r *HarnessRegistry) SaveRetryPreferences(name string, prefs RetryPreferences) error {
	if r.RetryPreferencesDir == "" || !r.IsEnabled(name) {
		return errors.New("harness retry settings are unavailable")
	}
	if err := os.MkdirAll(r.RetryPreferencesDir, 0o700); err != nil {
		return err
	}
	data, err := json.Marshal(prefs)
	if err != nil {
		return err
	}
	return filesystem.WriteFileAtomic(filepath.Join(r.RetryPreferencesDir, name+".json"), append(data, '\n'), 0o600)
}
