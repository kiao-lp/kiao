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
	reader := store.ScriptSecrets()
	secrets := map[string]struct{}{}
	resolveCredential := func(reference string) (string, error) {
		path := strings.TrimPrefix(strings.TrimSpace(reference), "credential.")
		separator := strings.LastIndexByte(path, '.')
		if separator < 0 || !scriptCredentialID.MatchString(path[:separator]) || !scriptCredentialID.MatchString(path[separator+1:]) {
			return "", errors.New("expected a credential ID and field in {{credential.ID.field}}")
		}
		id, field := path[:separator], path[separator+1:]
		value, err := reader.Resolve(id, field)
		if err != nil {
			return "", fmt.Errorf("{{credential.%s}}: %w", path, err)
		}
		secrets[value] = struct{}{}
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
