// Package containerexec launches commands under worker-administered Docker profiles.
package containerexec

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode"

	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/httpbroker"
)

const ProfileFile = "container-profiles.json"

var (
	ErrProfilesUnavailable = errors.New("container execution is unavailable on this worker")
	ErrProfileDocument     = errors.New("invalid container-profiles.json")
)

type ProfileValidationError struct {
	Field   string
	Message string
}

func (e *ProfileValidationError) Error() string { return e.Message }

type Mount struct {
	Folder string `json:"folder,omitempty"`
	Source string `json:"source,omitempty"`
	Target string `json:"target,omitempty"`
	Access string `json:"access"`
}

func (m Mount) target() string {
	if m.Folder != "" {
		return path.Join(WorkspaceDir, m.Folder)
	}
	return m.Target
}

func (m Mount) validate(field string) error {
	if m.Access != "ro" && m.Access != "rw" {
		return &ProfileValidationError{field + ".access", "Invalid mount access. Choose Read-only or Read-write."}
	}
	if m.Folder != "" {
		if m.Source != "" || m.Target != "" {
			return &ProfileValidationError{field + ".folder", "Conflicting mount sources. Supply a task subfolder, or a DCMS source path and container target."}
		}
		if !credentials.NamedID.MatchString(m.Folder) {
			return &ProfileValidationError{field + ".folder", "Invalid task subfolder. Enter one name such as reports. Start with an ASCII letter or digit and use up to 96 letters, digits, dots, dashes or underscores."}
		}
		return nil
	}
	source, absolute := strings.CutPrefix(m.Source, "/")
	switch {
	case !absolute:
		return &ProfileValidationError{field + ".source", "Enter / for the DCMS root or a folder path starting with /, such as /checkouts/project."}
	case strings.ContainsRune(source, '\\'):
		return &ProfileValidationError{field + ".source", "The DCMS source path contains a backslash. Use forward slashes, as in /checkouts/project."}
	case strings.IndexFunc(source, unicode.IsControl) >= 0:
		return &ProfileValidationError{field + ".source", "The DCMS source path contains a control character. Enter the DCMS folder path on one line."}
	case source != "" && (source == "." || !fs.ValidPath(source)):
		return &ProfileValidationError{field + ".source", "Invalid DCMS source path. Remove any doubled or trailing slashes and any . or .. path components."}
	}
	if m.Target == WorkspaceDir {
		return nil
	}
	target, inWorkspace := strings.CutPrefix(m.Target, WorkspaceDir+"/")
	switch {
	case !inWorkspace || target == "" || strings.ContainsRune(target, '/'):
		return &ProfileValidationError{field + ".target", "Invalid container target. Use /workspace or a single directory name under it, such as /workspace/project."}
	case !credentials.NamedID.MatchString(target):
		return &ProfileValidationError{field + ".target", "Invalid container directory name. After /workspace/, start with an ASCII letter or digit and use up to 96 letters, digits, dots, dashes or underscores."}
	}
	return nil
}

type Profile struct {
	ID                 string             `json:"id"`
	Image              string             `json:"image"`
	Mounts             []Mount            `json:"mounts,omitempty"`
	InheritEnv         []string           `json:"inheritEnv,omitempty"`
	ScriptEnv          []string           `json:"scriptEnv,omitempty"`
	Channels           []Grant            `json:"channels,omitempty"`
	HTTPGrants         []httpbroker.Grant `json:"httpGrants,omitempty"`
	AgentHarnesses     []string           `json:"agentHarnesses,omitempty"`
	TurnTimeoutSeconds int                `json:"turnTimeoutSeconds,omitempty"`
}

type profileDocument struct {
	Version  int       `json:"version"`
	Profiles []Profile `json:"profiles"`
}

var pinnedImage = regexp.MustCompile(`^(?:[a-z0-9][a-z0-9./:_-]*@)?sha256:[a-f0-9]{64}$`)

var nativeAgentHarnesses = []string{"claude", "pi", "vibe"}

func (p Profile) withoutRetiredHarnesses() Profile {
	p.AgentHarnesses = slices.DeleteFunc(slices.Clone(p.AgentHarnesses), func(harness string) bool {
		return harness == "muse"
	})
	return p
}

func (p Profile) revision() string {
	b, _ := json.Marshal(p)
	return fmt.Sprintf("%x", sha256.Sum256(b))
}

func (e *Executor) profiles() ([]Profile, error) {
	if e == nil || e.StatePath == "" {
		return nil, ErrProfilesUnavailable
	}
	f, err := os.Open(filepath.Join(e.StatePath, ProfileFile))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var doc profileDocument
	d := json.NewDecoder(f)
	d.UseNumber()
	d.DisallowUnknownFields()
	if d.Decode(&doc) != nil || d.Decode(&struct{}{}) != io.EOF || doc.Version != 1 {
		return nil, fmt.Errorf("%w: expected a version 1 document with known fields", ErrProfileDocument)
	}
	seen := map[string]bool{}
	for i := range doc.Profiles {
		p := &doc.Profiles[i]
		// Retire stored Bitbucket grants before validating the rest of the profile.
		p.Channels = slices.DeleteFunc(p.Channels, func(grant Grant) bool {
			return grant.Transport == "bitbucket-status"
		})
		// Keep the stored revision so existing sessions on supported harnesses can resume.
		if err := e.validateProfile(p.withoutRetiredHarnesses()); err != nil {
			return nil, fmt.Errorf("%w: profile %q: %v", ErrProfileDocument, p.ID, err)
		}
		if seen[p.ID] {
			return nil, fmt.Errorf("%w: duplicate profile ID %q", ErrProfileDocument, p.ID)
		}
		seen[p.ID] = true
	}
	return doc.Profiles, nil
}

func (e *Executor) validateProfile(p Profile) error {
	if !credentials.NamedID.MatchString(p.ID) {
		return &ProfileValidationError{"id", "Start with a letter or number. Use up to 96 letters, numbers, dots, dashes or underscores."}
	}
	if !pinnedImage.MatchString(p.Image) {
		return &ProfileValidationError{"image", "Enter a repository digest or image ID with a 64-digit lowercase SHA-256 hash."}
	}
	if p.TurnTimeoutSeconds < 0 || p.TurnTimeoutSeconds > 2147483647 {
		return &ProfileValidationError{"turnTimeoutSeconds", "Enter a whole number of seconds between 0 and 2147483647."}
	}
	targets := map[string]int{}
	for i, m := range p.Mounts {
		field := fmt.Sprintf("mounts.%d", i)
		if err := m.validate(field); err != nil {
			return err
		}
		targetField := field + ".target"
		if m.Folder != "" {
			targetField = field + ".folder"
		}
		target := m.target()
		_, workspaceMounted := targets[WorkspaceDir]
		if workspaceMounted || (target == WorkspaceDir && len(targets) > 0) {
			return &ProfileValidationError{targetField, "A mount at /workspace covers the entire workspace. Keep it as the only mount or give each mount its own directory under /workspace."}
		}
		if previous, duplicate := targets[target]; duplicate {
			return &ProfileValidationError{targetField, fmt.Sprintf("Mount %d already uses %s. Choose a different container directory.", previous+1, target)}
		}
		targets[target] = i
	}
	for _, env := range []struct {
		field string
		names []string
	}{{"inheritEnv", p.InheritEnv}, {"scriptEnv", p.ScriptEnv}} {
		for _, name := range env.names {
			if !credentials.EnvName.MatchString(name) {
				return &ProfileValidationError{env.field, "Enter variable names using letters, numbers and underscores. Start each with a letter or underscore."}
			}
		}
	}
	if err := httpbroker.ValidateGrants(p.HTTPGrants); err != nil {
		return &ProfileValidationError{"httpGrants", err.Error()}
	}
	for i, harness := range p.AgentHarnesses {
		if !slices.Contains(nativeAgentHarnesses, harness) || slices.Contains(p.AgentHarnesses[:i], harness) {
			return &ProfileValidationError{"agentHarnesses", "Choose a distinct container harness: claude, pi or vibe."}
		}
	}
	if len(p.AgentHarnesses) > 0 && len(p.InheritEnv) > 0 {
		return &ProfileValidationError{"inheritEnv", "Isolated agent images use a clean process environment."}
	}
	grants := map[Operation]bool{}
	for i, g := range p.Channels {
		field := fmt.Sprintf("channels.%d", i)
		if g.Transport == "" || e.Transports[g.Transport] == nil {
			return &ProfileValidationError{field, "Choose a channel transport supported by this worker."}
		}
		if g.Destination == "" || g.Resource == "" || g.Method == "" {
			return &ProfileValidationError{field, "Enter a destination, resource and operation for this channel."}
		}
		if grants[g.Operation] {
			return &ProfileValidationError{field, "Each channel needs a distinct transport, destination, resource and operation."}
		}
		grants[g.Operation] = true
	}
	return nil
}

func (e *Executor) List() ([]string, error) {
	return e.ListForHarness("")
}

func (e *Executor) ListCodex() ([]string, error) { return e.ListForHarness("codex") }

func (e *Executor) ListForHarness(harness string) ([]string, error) {
	profiles, err := e.profiles()
	ids := make([]string, 0, len(profiles))
	for _, p := range profiles {
		if harness == "" || p.validateAgent(harness) == nil {
			ids = append(ids, p.ID)
		}
	}
	slices.Sort(ids)
	return ids, err
}

func (e *Executor) profile(id string) (Profile, error) {
	profiles, err := e.profiles()
	if err != nil {
		return Profile{}, err
	}
	for _, p := range profiles {
		if p.ID == id {
			return p, nil
		}
	}
	return Profile{}, fmt.Errorf("container profile %q: %w", id, ErrProfileNotFound)
}

func (e *Executor) Revision(id string) (string, error) {
	p, err := e.profile(id)
	if err != nil {
		return "", err
	}
	return p.revision(), nil
}

func (e *Executor) profileAtRevision(id, revision string) (Profile, error) {
	p, err := e.profile(id)
	if err != nil {
		return Profile{}, err
	}
	if p.revision() != revision {
		return Profile{}, ErrProfileChanged
	}
	return p, nil
}

func (p Profile) environment(explicit []string) (map[string]string, error) {
	env := map[string]string{"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/tmp"}
	for _, name := range p.InheritEnv {
		if v, ok := os.LookupEnv(name); ok {
			env[name] = v
		}
	}
	for _, entry := range explicit {
		name, v, ok := strings.Cut(entry, "=")
		if !ok || !slices.Contains(p.ScriptEnv, name) || strings.ContainsRune(v, 0) {
			return nil, errors.New("the execution environment contains a variable outside the profile")
		}
		env[name] = v
	}
	return env, nil
}
