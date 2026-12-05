package playback

import (
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"

	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/hybridflow-runner/boards"
)

var scriptCredentialSlot = regexp.MustCompile(`\{\{\s*credential(?:\.[^{}]*)?\s*\}\}`)
var scriptCredentialID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]*$`)

func resolveScriptEnvironment(templates map[string]string, values boards.NodeContext, store *credentials.Store) ([]string, []string, error) {
	environment := make([]string, 0, len(templates))
	var snapshot *credentials.Snapshot
	var manifest *credentials.ProjectManifest
	secrets := map[string]struct{}{}
	resolveCredential := func(reference string) (string, error) {
		path := strings.TrimPrefix(strings.TrimSpace(reference), "credential.")
		separator := strings.LastIndexByte(path, '.')
		if separator < 0 || !scriptCredentialID.MatchString(path[:separator]) {
			return "", errors.New("expected a credential ID and field in {{credential.ID.field}}")
		}
		id, field := path[:separator], path[separator+1:]
		if store == nil {
			return "", errors.New("the Credential Store is unavailable")
		}
		if snapshot == nil {
			current, err := store.Snapshot()
			if err != nil {
				return "", fmt.Errorf("could not read the Credential Store: %w", err)
			}
			snapshot = &current
		}
		var entry credentials.Values
		if strings.HasPrefix(id, credentials.ProjectPrefix) {
			if manifest == nil {
				current, err := store.ProjectManifest()
				if err != nil {
					return "", err
				}
				manifest = &current
			}
			var declared bool
			entry, declared = snapshot.ProjectValues(*manifest, id)
			if !declared {
				return "", fmt.Errorf("%s is not declared in %s", id, credentials.ProjectManifestFile)
			}
		} else {
			entry = snapshot.Values(id)
		}
		var value string
		switch field {
		case "user":
			value = entry.User
		case "url":
			value = entry.URL
		case "secret":
			value = entry.Secret
		default:
			return "", errors.New("a credential reference must select user, url or secret")
		}
		if value == "" {
			return "", fmt.Errorf("the Credential Store has no value for %s", path)
		}
		if field == "secret" {
			secrets[value] = struct{}{}
		}
		return value, nil
	}
	for _, name := range slices.Sorted(maps.Keys(templates)) {
		if !credentials.EnvName.MatchString(name) {
			return nil, nil, errors.New("the script has an invalid environment variable name")
		}
		value, err := renderScriptVariable(templates[name], values, resolveCredential)
		if err != nil {
			return nil, nil, fmt.Errorf("could not resolve environment variable %q (%w)", name, err)
		}
		if strings.ContainsRune(value, 0) {
			return nil, nil, fmt.Errorf("environment variable %q contains a NUL byte", name)
		}
		environment = append(environment, name+"="+value)
	}
	return environment, slices.Collect(maps.Keys(secrets)), nil
}

func renderScriptVariable(template string, values boards.NodeContext, credential func(string) (string, error)) (string, error) {
	// Scan the template only. A resolved value may itself contain literal placeholders.
	var result strings.Builder
	end := 0
	for _, span := range scriptCredentialSlot.FindAllStringIndex(template, -1) {
		text, err := values.Render(template[end:span[0]])
		if err != nil {
			return "", err
		}
		value, err := credential(template[span[0]+2 : span[1]-2])
		if err != nil {
			return "", err
		}
		result.WriteString(text)
		result.WriteString(value)
		end = span[1]
	}
	tail, err := values.Render(template[end:])
	if err != nil {
		return "", err
	}
	if end == 0 {
		return tail, nil
	}
	result.WriteString(tail)
	return result.String(), nil
}
