package filesystem

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
	"kiao/agentic-resource-manager/core/entities"
)

func isSkillProjection(name string) bool {
	return strings.HasPrefix(name, ".agents/skills/") || strings.HasPrefix(name, ".claude/skills/")
}

func isAgentOrRuleProjection(name string) bool {
	return strings.HasPrefix(name, ".claude/agents/") || strings.HasPrefix(name, ".codex/agents/") || strings.HasPrefix(name, ".claude/rules/")
}

func editableProjectionFilter(project string) func(string) bool {
	if isAgentDirectory(project) {
		return func(name string) bool { return isSkillProjection(name) || isAgentOrRuleProjection(name) }
	}
	return isSkillProjection
}

func managedProjections(project string, include func(string) bool, localSkills bool) (map[string]string, error) {
	data, err := os.ReadFile(filepath.Join(project, "apm.lock.yaml"))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return projectionHashes(data, include, localSkills)
}

type projectionLock struct {
	LocalHashes  map[string]string `yaml:"local_deployed_file_hashes"`
	Dependencies []struct {
		Hashes map[string]string `yaml:"deployed_file_hashes"`
	} `yaml:"dependencies"`
}

func readProjectionLock(data []byte) (projectionLock, error) {
	var lock projectionLock
	if err := yaml.Unmarshal(data, &lock); err != nil {
		return lock, &entities.OperationError{Message: "Fix the YAML in apm.lock.yaml or regenerate it from apm.yml.", Cause: err}
	}
	return lock, nil
}

func projectionHashes(data []byte, include func(string) bool, localSkills bool) (map[string]string, error) {
	lock, err := readProjectionLock(data)
	if err != nil {
		return nil, err
	}
	projections := map[string]string{}
	for _, dependency := range lock.Dependencies {
		maps.Copy(projections, dependency.Hashes)
	}
	for name, hash := range lock.LocalHashes {
		if isAgentOrRuleProjection(name) || localSkills && isSkillProjection(name) {
			projections[name] = hash
		}
	}
	for name := range projections {
		if !include(name) {
			delete(projections, name)
		} else if filepath.ToSlash(filepath.Clean(name)) != name || strings.ContainsAny(name, "\r\n") {
			return nil, entities.Invalidf("invalid projection path in apm.lock.yaml")
		}
	}
	return projections, nil
}

// A release worktree may also contain legacy skill projections from an earlier lock.
func (s *Store) clearReleaseProjections(ctx context.Context, project string) error {
	files, err := s.git(ctx, project, "ls-files", "-z", "--", ".agents/skills", ".claude/skills", ".claude/agents", ".codex/agents", ".claude/rules")
	if err != nil || len(files) == 0 {
		return err
	}
	localSkills := isAgentDirectory(project)
	current, err := managedProjections(project, editableProjectionFilter(project), localSkills)
	if err != nil {
		return err
	}
	pending := map[string]string{}
	for _, name := range strings.Split(strings.TrimSuffix(string(files), "\x00"), "\x00") {
		if !isSkillProjection(name) && current[name] == "" {
			continue
		}
		path, err := resourceFile(project, name)
		if err != nil {
			return err
		}
		content, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		hash := sha256.Sum256(content)
		pending[name] = "sha256:" + hex.EncodeToString(hash[:])
	}
	removeMatching := func(hashes map[string]string) error {
		for name, hash := range pending {
			if hashes[name] == hash {
				if err := os.Remove(filepath.Join(project, name)); err != nil {
					return err
				}
				delete(pending, name)
			}
		}
		return nil
	}
	if err = removeMatching(current); err != nil || len(pending) == 0 {
		return err
	}
	history, err := s.git(ctx, project, "log", "--format=%H", "--all", "--", "apm.lock.yaml")
	if err != nil {
		return err
	}
	for _, commit := range strings.Fields(string(history)) {
		lock, err := s.git(ctx, project, "show", commit+":apm.lock.yaml")
		if err != nil {
			continue // The commit can have removed the lock.
		}
		hashes, err := projectionHashes(lock, isSkillProjection, localSkills)
		if err == nil {
			if err = removeMatching(hashes); err != nil {
				return err
			}
		}
		if len(pending) == 0 {
			return nil
		}
	}
	for name := range pending {
		if current[name] != "" {
			return entities.Conflictf("generated file %s was edited; preserve its changes before restoring the projection", name)
		}
	}
	return nil
}

func verifiedProjections(project string, include func(string) bool) ([]string, error) {
	projections, err := managedProjections(project, include, false)
	if err != nil {
		return nil, err
	}
	paths := make([]string, 0, len(projections))
	for name, expected := range projections {
		path, err := resourceFile(project, name)
		if err != nil {
			return nil, err
		}
		content, err := os.ReadFile(path)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		hash := sha256.Sum256(content)
		if expected != "sha256:"+hex.EncodeToString(hash[:]) {
			return nil, entities.Conflictf("generated file %s was edited; preserve its changes before restoring the projection", name)
		}
		paths = append(paths, name)
	}
	return paths, nil
}

func clearManagedSkillProjections(project string) error {
	paths, err := verifiedProjections(project, isSkillProjection)
	if err != nil {
		return err
	}
	for _, path := range paths {
		if err = os.Remove(filepath.Join(project, path)); err != nil {
			return err
		}
	}
	return nil
}

// APM owns its install transaction. Retain the projections KIAO moves out of
// its way until that transaction succeeds in the editable working tree.
func (s *Store) installDraftDependencies(ctx context.Context, project string) error {
	paths, err := verifiedProjections(project, editableProjectionFilter(project))
	if err != nil {
		return err
	}
	if len(paths) == 0 {
		return s.restoreResourceDependencies(ctx, project)
	}
	backupRoot := filepath.Join(project, ".git")
	if info, err := os.Lstat(backupRoot); err != nil || !info.IsDir() {
		// A linked worktree or a standalone APM project has no .git directory here.
		backupRoot = filepath.Dir(project)
	}
	backup, err := os.MkdirTemp(backupRoot, ".kiao-install-")
	if err != nil {
		return err
	}
	var moved []string
	for _, name := range paths {
		to := filepath.Join(backup, name)
		if err = os.MkdirAll(filepath.Dir(to), 0700); err != nil {
			break
		}
		if err = os.Rename(filepath.Join(project, name), to); err != nil {
			break
		}
		moved = append(moved, name)
	}
	if err == nil {
		err = s.restoreResourceDependencies(ctx, project)
	}
	if err != nil {
		var restoreErrors error
		for _, name := range moved {
			to, restoreErr := resourceFile(project, name)
			if restoreErr == nil {
				restoreErr = os.MkdirAll(filepath.Dir(to), 0755)
			}
			if restoreErr == nil {
				restoreErr = os.Link(filepath.Join(backup, name), to)
			}
			if restoreErr != nil {
				restoreErrors = errors.Join(restoreErrors, restoreErr)
			}
		}
		if restoreErrors != nil {
			return &entities.OperationError{Message: err.Error() + " The original files were retained in " + backup + ".", Cause: errors.Join(err, restoreErrors)}
		}
	}
	if cleanupErr := os.RemoveAll(backup); cleanupErr != nil {
		return errors.Join(err, cleanupErr)
	}
	return err
}

// A clean checkout lets APM establish ownership when it installs these files.
func (s *Store) keepSkillProjectionsLocal(ctx context.Context, project string) error {
	projections, err := managedProjections(project, isSkillProjection, false)
	if err != nil {
		return err
	}
	paths := make([]string, 0, len(projections))
	for name := range projections {
		if _, err := resourceFile(project, name); err != nil {
			return err
		}
		paths = append(paths, name)
	}
	slices.Sort(paths)
	if err = writeSkillProjectionIgnores(project, paths); err != nil {
		return err
	}
	for chunk := range slices.Chunk(paths, 256) {
		args := append([]string{"--literal-pathspecs", "rm", "-f", "--cached", "--ignore-unmatch", "--"}, chunk...)
		if _, err = s.git(ctx, project, args...); err != nil {
			return err
		}
	}
	return nil
}

func writeSkillProjectionIgnores(project string, paths []string) error {
	const header = "# Kiao APM skill projection paths\n"
	const footer = "# End Kiao APM skill projection paths\n"
	path, err := resourceFile(project, ".gitignore")
	if err != nil {
		return err
	}
	data, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	existing := string(data)
	updated := existing
	if prefix, rest, found := strings.Cut(existing, header); found {
		_, remaining, found := strings.Cut(rest, footer)
		if !found {
			return entities.Invalidf("incomplete APM skill projection paths in .gitignore")
		}
		updated = prefix + remaining
	}
	if len(paths) > 0 {
		if updated != "" && !strings.HasSuffix(updated, "\n") {
			updated += "\n"
		}
		var block strings.Builder
		block.WriteString(header)
		escape := strings.NewReplacer(" ", "\\ ", "[", "\\[", "*", "\\*", "?", "\\?")
		for _, name := range paths {
			block.WriteString("/" + escape.Replace(name) + "\n")
		}
		block.WriteString(footer)
		updated += block.String()
	}
	if updated == existing {
		return nil
	}
	return atomicWrite(path, []byte(updated))
}

func (s *Store) restoreResourceDependencies(ctx context.Context, dir string) error {
	if _, err := os.Stat(filepath.Join(dir, "SKILL.md")); err == nil {
		data, err := os.ReadFile(filepath.Join(dir, manifestFile))
		if os.IsNotExist(err) {
			return entities.Invalidf("Add %s to the root of the skill repository.", manifestFile)
		}
		if err != nil {
			return err
		}
		var manifest struct {
			Dependencies struct {
				APM []any `yaml:"apm"`
				MCP []any `yaml:"mcp"`
			} `yaml:"dependencies"`
		}
		if err = yaml.Unmarshal(data, &manifest); err != nil {
			return entities.Invalidf("Check the YAML syntax and dependency declarations in %s.", manifestFile)
		}
		if len(manifest.Dependencies.APM) == 0 && len(manifest.Dependencies.MCP) == 0 {
			_, err = s.compiler.Run(ctx, dir, "deps", "list")
			return err
		}
	}
	_, err := s.compiler.Run(ctx, dir, "install", "--trust-transitive-mcp")
	return err
}
