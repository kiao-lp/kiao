package filesystem

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"kiao/agentic-resource-manager/core/entities"
	"kiao/agentic-resource-manager/core/ports"
)

var _ ports.AgenticResources = (*Store)(nil)

func (s *Store) resourceRoots() []string {
	roots := []string{s.AgentRoot}
	if s.DependencyRoot != "" && s.DependencyRoot != s.AgentRoot {
		roots = append(roots, s.DependencyRoot)
	}
	return roots
}

func (s *Store) resource(name string) (string, error) {
	if r := s.snapshot.byName[name]; r != nil {
		return r.dir, nil
	}
	if !validRepositoryName(name) {
		return "", entities.Invalidf("invalid agentic resource name")
	}
	var found string
	for _, root := range s.resourceRoots() {
		dir := filepath.Join(root, name)
		info, err := os.Lstat(dir)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return "", err
		}
		if !info.IsDir() {
			return "", entities.Invalidf("resource must be a directory")
		}
		if s.snapshot.replacesAgent(dir) {
			continue
		}
		if found != "" {
			return "", entities.Conflictf("resource %q is present in several roots", name)
		}
		found = dir
	}
	if found == "" {
		return "", entities.NotFoundf("resource %s", name)
	}
	return found, nil
}

func ignoredResourcePath(path string) bool {
	for _, part := range strings.Split(filepath.ToSlash(path), "/") {
		switch part {
		case ".git", "node_modules", "apm_modules", "dist":
			return true
		}
	}
	return false
}

func validResourcePath(path string) bool {
	return path != "." && fs.ValidPath(path) && !strings.ContainsAny(path, "\\\x00\r\n") && !ignoredResourcePath(path)
}

func resourceFile(root, path string) (string, error) {
	if !validResourcePath(path) {
		return "", entities.Invalidf("invalid resource file path")
	}
	current := root
	for _, part := range strings.Split(path, "/") {
		current = filepath.Join(current, part)
		info, err := os.Lstat(current)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return "", err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return "", entities.Invalidf("resource files cannot traverse symlinks")
		}
	}
	return current, nil
}

func resourceKind(dir, name string) string {
	if _, err := os.Stat(filepath.Join(dir, ".git")); err != nil {
		return ""
	}
	if isAgentDirectory(dir) {
		return "agent"
	}
	prefix, _, _ := strings.Cut(name, "-")
	switch prefix {
	case "agent", "skill", "mcp":
		return prefix
	}
	if _, err := os.Stat(filepath.Join(dir, "SKILL.md")); err == nil {
		return "skill"
	}
	for _, marker := range []string{manifestFile, ".apm", "skills", "plugin.json", ".claude-plugin/plugin.json"} {
		if _, err := os.Stat(filepath.Join(dir, marker)); err == nil {
			return "package"
		}
	}
	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		name := entry.Name()
		if entry.Type().IsRegular() && (strings.HasSuffix(name, ".instructions.md") ||
			strings.HasSuffix(name, ".prompt.md") || strings.HasSuffix(name, definitionSuffix)) {
			return "package"
		}
	}
	return ""
}

func (s *Store) describeResource(ctx context.Context, dir, name, kind string) (*entities.AgenticResource, error) {
	r := &entities.AgenticResource{Name: name, Kind: kind, Files: []string{}}
	if isAgentDirectory(dir) {
		r.AgentDefinition = definitionFile(dir)
	}
	if rsrc := s.snapshot.byDir[dir]; rsrc != nil {
		r.Path, r.Commit = rsrc.Path, s.snapshot.Commit
		r.Version, r.PublishedVersion, r.Description = rsrc.Version, rsrc.Version, rsrc.description
	} else {
		if _, remote, err := s.remote(ctx, dir); err == nil {
			r.Repository = remote
		}
		if commit, err := s.git(ctx, dir, "rev-parse", "HEAD"); err == nil {
			r.Commit = strings.TrimSpace(string(commit))
		}
		tags, err := s.releaseTags(ctx, dir)
		if err != nil {
			return nil, err
		}
		if len(tags) > 0 {
			r.PublishedVersion = tags[len(tags)-1].version.String()
		}
		if manifest, err := readReleaseManifest(dir); err == nil {
			r.Version = manifest.base(tags).String()
			r.Description = manifest.description
		}
		status, err := s.git(ctx, dir, "status", "--porcelain")
		if err != nil {
			return nil, err
		}
		r.Dirty = len(status) > 0
	}
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		relative, _ := filepath.Rel(dir, path)
		if ignoredResourcePath(relative) {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.Type().IsRegular() {
			r.Files = append(r.Files, filepath.ToSlash(relative))
		}
		return nil
	})
	if err == nil {
		r.HasManifest = slices.Contains(r.Files, manifestFile)
		r.EntryFile = entryFile(r)
		if r.Kind == "skill" && filepath.Base(r.EntryFile) == "SKILL.md" {
			r.SkillIdentity = readSkillIdentity(dir, r.EntryFile)
		}
		r.InstructionFiles = resourceInstructions(dir, r.Files)
	}
	return r, err
}

func entryFile(r *entities.AgenticResource) string {
	if r.Kind == "skill" {
		if slices.Contains(r.Files, "SKILL.md") {
			return "SKILL.md"
		}
		for _, file := range r.Files {
			if strings.HasPrefix(strings.TrimPrefix(file, ".apm/"), "skills/") && strings.HasSuffix(file, "/SKILL.md") {
				return file
			}
		}
	}
	if r.HasManifest {
		return manifestFile
	}
	if len(r.Files) > 0 {
		return r.Files[0]
	}
	return ""
}

func resourceInstructions(dir string, files []string) []string {
	var sources []string
	for _, path := range files {
		folder, _, nested := strings.Cut(path, "/")
		switch {
		case strings.HasPrefix(path, ".apm/resources/"):
			continue
		case strings.HasPrefix(path, ".apm/instructions/"), strings.HasPrefix(path, "instructions/"):
			if strings.HasSuffix(path, ".md") {
				sources = append(sources, path)
			}
		case strings.HasSuffix(path, ".instructions.md") && (!nested || !strings.HasPrefix(folder, ".") || folder == ".apm"):
			sources = append(sources, path)
		}
	}
	if len(sources) == 0 || !slices.Contains(files, manifestFile) {
		return sources
	}
	// A local dependency can select a file or live inside the package tree.
	data, err := os.ReadFile(filepath.Join(dir, manifestFile))
	if err != nil {
		return sources
	}
	dependencies, err := apmDependencies(data)
	if err != nil {
		return sources
	}
	for _, dep := range dependencies {
		local := localAPMDependencyPath(dep)
		if local == "" {
			continue
		}
		local = filepath.ToSlash(filepath.Clean(local))
		sources = slices.DeleteFunc(sources, func(path string) bool {
			return path == local || strings.HasPrefix(path, local+"/")
		})
	}
	return sources
}

func (s *Store) ListResources(ctx context.Context) ([]entities.AgenticResource, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []entities.AgenticResource{}
	known := map[string]bool{}
	for _, r := range s.snapshot.Resources {
		project, err := s.describeResource(ctx, r.dir, r.Name, r.Kind)
		if err != nil {
			return nil, err
		}
		out = append(out, *project)
	}
	for _, root := range s.resourceRoots() {
		entries, err := os.ReadDir(root)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		for _, entry := range entries {
			name := entry.Name()
			if !entry.IsDir() || !validRepositoryName(name) || s.snapshot.byName[name] != nil {
				continue
			}
			dir := filepath.Join(root, name)
			if s.snapshot.replacesAgent(dir) {
				continue
			}
			kind := resourceKind(dir, name)
			if kind == "" {
				continue
			}
			if known[name] {
				return nil, entities.Conflictf("resource %q is present in several roots", name)
			}
			known[name] = true
			project, err := s.describeResource(ctx, dir, name, kind)
			if err != nil {
				return nil, err
			}
			out = append(out, *project)
		}
	}
	return out, nil
}

func (s *Store) FindResource(ctx context.Context, name string) (*entities.AgenticResource, error) {
	if r := s.snapshot.byName[name]; r != nil {
		return s.describeResource(ctx, r.dir, name, r.Kind)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	dir, err := s.resource(name)
	if err != nil {
		return nil, err
	}
	kind := resourceKind(dir, name)
	if kind == "" {
		return nil, entities.NotFoundf("resource %s", name)
	}
	return s.describeResource(ctx, dir, name, kind)
}

func (s *Store) ResourceOperation(ctx context.Context, name, operation, message, confirmation string, bump entities.ReleaseBump) error {
	if r := s.snapshot.byName[name]; r != nil {
		return r.readOnly()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	dir, err := s.resource(name)
	if err != nil {
		return err
	}
	if operation != "install" && resourceKind(dir, name) == "" {
		return entities.NotFoundf("resource %s", name)
	}
	switch operation {
	case "install":
		err = s.installDraftDependencies(ctx, dir)
	case "pull":
		_, err = s.git(ctx, dir, "pull", "--ff-only")
	case "push":
		remote, remoteURL, e := s.remote(ctx, dir)
		if e != nil {
			return e
		}
		if remote == "" {
			return entities.Invalidf("repository has no remote")
		}
		if isAgentDirectory(dir) {
			if err = s.checkAgentGitPush(ctx, dir, remoteURL, confirmation); err != nil {
				return err
			}
		}
		_, err = s.git(ctx, dir, "push", "--follow-tags", remote, "HEAD")
		if err == nil {
			_, err = s.git(ctx, dir, "push", remote, "--tags")
		}
	case "publish":
		if isAgentDirectory(dir) {
			return entities.Invalidf("publish the agent through its editor")
		}
		manifest, err := readReleaseManifest(dir)
		if err != nil {
			return err
		}
		tags, err := s.releaseTags(ctx, dir)
		if err != nil {
			return err
		}
		version, err := manifest.base(tags).Bump(bump)
		if err != nil {
			return err
		}
		return s.commitRelease(ctx, dir, manifest, version, message, func(stage string) error {
			if err := s.lockLocalDependencies(ctx, stage, dir); err != nil {
				return err
			}
			if err := s.restoreResourceDependencies(ctx, stage); err != nil {
				return err
			}
			return s.keepSkillProjectionsLocal(ctx, stage)
		}, nil)
	default:
		return entities.Invalidf("unknown resource operation")
	}
	return err
}

func isAgentDirectory(dir string) bool {
	_, err := os.Stat(filepath.Join(dir, configurationFile))
	return err == nil
}
