package filesystem

import (
	"archive/tar"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"
	"kiao/agentic-resource-manager/core/entities"
)

type localResource struct {
	Name   string `json:"name"`
	Commit string `json:"commit"`
}
type localLock struct {
	Resources []localResource `json:"resources"`
}

func localAPMDependencyPath(dependency any) string {
	switch value := dependency.(type) {
	case string:
		if strings.HasPrefix(value, "./") || strings.HasPrefix(value, "../") || strings.HasPrefix(value, "~/") || filepath.IsAbs(value) {
			return value
		}
	case map[string]any:
		if value["git"] == nil {
			path, _ := value["path"].(string)
			return path
		}
	}
	return ""
}

func outsideProject(relative string) bool {
	return relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator))
}

// managedLocalSource finds the source clone of an external or captured resource.
func (s *Store) managedLocalSource(project, directory string) (string, string, error) {
	if r := s.snapshot.byDir[directory]; r != nil {
		return r.Name, r.dir, nil
	}
	relative, err := filepath.Rel(project, directory)
	if err != nil {
		return "", "", err
	}
	name := filepath.Base(directory)
	external := outsideProject(relative)
	if !external && relative != filepath.Join(".apm", "resources", name) {
		return "", "", nil
	}
	known, err := s.resource(name)
	if !external && errors.Is(err, entities.ErrNotFound) {
		return name, "", nil
	}
	if err != nil {
		return "", "", err
	}
	known, err = filepath.Abs(known)
	if err != nil {
		return "", "", err
	}
	if external && directory != known {
		return "", "", entities.Invalidf("dependency %s must name a configured resource repository", relative)
	}
	return name, known, nil
}

type localDependencyPaths struct {
	preparedProject string
	draftProject    string
	preparedOwner   string
	originOwner     string
}

type localDependencyKind int

const (
	localDependencyGit localDependencyKind = iota
	localDependencyInternal
	localDependencyCapture
)

type localDependencyResolution struct {
	kind         localDependencyKind
	directory    string // Prepared directory for an internal dependency, source clone for a capture.
	resourceName string
	gitURL       string
}

func (s *Store) resolveLocalDependency(ctx context.Context, paths localDependencyPaths, reference string) (localDependencyResolution, error) {
	if filepath.IsAbs(reference) || strings.HasPrefix(reference, "~/") {
		return localDependencyResolution{}, entities.Invalidf("local APM dependencies must use relative paths")
	}
	directory := filepath.Join(paths.preparedOwner, reference)
	inProject, err := filepath.Rel(paths.preparedProject, directory)
	if err != nil {
		return localDependencyResolution{}, err
	}
	switch {
	case paths.originOwner != paths.preparedOwner && outsideProject(filepath.Clean(reference)):
		// A captured resource can refer to a sibling of its source clone.
		directory = filepath.Join(paths.originOwner, reference)
	case outsideProject(inProject):
		directory = filepath.Join(paths.draftProject, inProject)
	}

	name, source, err := s.managedLocalSource(paths.preparedProject, directory)
	if err != nil {
		return localDependencyResolution{}, err
	}
	if source != "" {
		remote, err := s.dependencyRemote(ctx, source)
		if err != nil {
			return localDependencyResolution{}, err
		}
		if remote != "" {
			return localDependencyResolution{kind: localDependencyGit, gitURL: remote}, nil
		}
	}

	inProject, err = filepath.Rel(paths.preparedProject, directory)
	if err != nil {
		return localDependencyResolution{}, err
	}
	if outsideProject(inProject) {
		return localDependencyResolution{kind: localDependencyCapture, directory: directory, resourceName: name}, nil
	}
	resolution := localDependencyResolution{kind: localDependencyInternal, directory: directory}
	if resourcePath, ok := strings.CutPrefix(filepath.ToSlash(inProject), ".apm/resources/"); ok {
		resolution.resourceName, _, _ = strings.Cut(resourcePath, "/")
	}
	return resolution, nil
}

func (s *Store) lockLocalDependencies(ctx context.Context, preparedProject, draftProject string) error {
	preparedProject, err := filepath.Abs(preparedProject)
	if err != nil {
		return err
	}
	draftProject, err = filepath.Abs(draftProject)
	if err != nil {
		return err
	}
	lock := localLock{Resources: []localResource{}}
	if data, e := os.ReadFile(filepath.Join(preparedProject, "kiao.lock.json")); e == nil {
		if err = json.Unmarshal(data, &lock); err != nil {
			return err
		}
	}
	seen := map[string]bool{}
	used := map[string]bool{}
	var visit func(string, string) error
	visit = func(preparedOwner, originOwner string) error {
		if seen[preparedOwner] {
			return nil
		}
		seen[preparedOwner] = true
		paths := localDependencyPaths{
			preparedProject: preparedProject,
			draftProject:    draftProject,
			preparedOwner:   preparedOwner,
			originOwner:     originOwner,
		}
		manifestPath := filepath.Join(preparedOwner, "apm.yml")
		data, err := os.ReadFile(manifestPath)
		if err != nil {
			return err
		}
		var manifest map[string]any
		if err = yaml.Unmarshal(data, &manifest); err != nil {
			return err
		}
		dependencies, _ := manifest["dependencies"].(map[string]any)
		apm, _ := dependencies["apm"].([]any)
		changed := false
		for i, dep := range apm {
			relative := localAPMDependencyPath(dep)
			if relative == "" {
				continue
			}
			object, _ := dep.(map[string]any)
			resolution, err := s.resolveLocalDependency(ctx, paths, relative)
			if err != nil {
				return err
			}
			switch resolution.kind {
			case localDependencyGit:
				delete(object, "path")
				if object == nil {
					object = map[string]any{}
				}
				object["git"] = resolution.gitURL
				apm[i] = object
				changed = true
			case localDependencyInternal:
				if resolution.resourceName != "" {
					used[resolution.resourceName] = true
				}
				if !strings.HasPrefix(relative, "./") && !strings.HasPrefix(relative, "../") && object != nil {
					object["path"] = "./" + relative
					apm[i] = object
					changed = true
				}
				if err = visit(resolution.directory, resolution.directory); err != nil {
					return err
				}
			case localDependencyCapture:
				name := resolution.resourceName
				vendor := filepath.Join(preparedProject, ".apm", "resources", name)
				if !seen[vendor] {
					revision, err := s.captureLocalDependency(ctx, resolution.directory, vendor, name)
					if err != nil {
						return err
					}
					for i := range lock.Resources {
						if lock.Resources[i].Name == name {
							lock.Resources[i].Commit = revision
							revision = ""
							break
						}
					}
					if revision != "" {
						lock.Resources = append(lock.Resources, localResource{Name: name, Commit: revision})
					}
				}
				used[name] = true
				if object == nil {
					object = map[string]any{}
				}
				target, err := relativeDependencyPath(preparedOwner, vendor)
				if err != nil {
					return err
				}
				object["path"] = target
				apm[i] = object
				changed = true
				if err = visit(vendor, resolution.directory); err != nil {
					return err
				}
			}
		}
		if changed {
			dependencies["apm"] = apm
			manifest["dependencies"] = dependencies
			data, err = yaml.Marshal(manifest)
			if err != nil {
				return err
			}
			if err = atomicWrite(manifestPath, data); err != nil {
				return err
			}
		}
		return nil
	}
	if err = visit(preparedProject, draftProject); err != nil {
		return err
	}
	resources := []localResource{}
	for _, resource := range lock.Resources {
		if !validRepositoryName(resource.Name) {
			return entities.Invalidf("invalid resource name in kiao.lock.json")
		}
		if used[resource.Name] {
			resources = append(resources, resource)
		} else if err = os.RemoveAll(filepath.Join(preparedProject, ".apm", "resources", resource.Name)); err != nil {
			return err
		}
	}
	lock.Resources = resources
	sort.Slice(lock.Resources, func(i, j int) bool { return lock.Resources[i].Name < lock.Resources[j].Name })
	data, err := json.MarshalIndent(lock, "", "  ")
	if err != nil {
		return err
	}
	return atomicWrite(filepath.Join(preparedProject, "kiao.lock.json"), append(data, '\n'))
}

func (s *Store) captureLocalDependency(ctx context.Context, source, destination, name string) (string, error) {
	if s.snapshot.byDir[source] != nil {
		if err := os.RemoveAll(destination); err != nil {
			return "", err
		}
		return s.snapshot.Commit, os.CopyFS(destination, os.DirFS(source))
	}
	status, err := s.git(ctx, source, "status", "--porcelain")
	if err != nil {
		return "", err
	}
	if len(status) > 0 {
		return "", entities.Conflictf("resource %s has uncommitted changes", name)
	}
	commit, err := s.git(ctx, source, "rev-parse", "HEAD")
	if err != nil {
		return "", err
	}
	revision := strings.TrimSpace(string(commit))
	archive, err := s.git(ctx, source, "archive", "--format=tar", revision)
	if err != nil {
		return "", err
	}
	if err = os.RemoveAll(destination); err != nil {
		return "", err
	}
	return revision, extractResource(destination, archive)
}

func extractResource(destination string, data []byte) error {
	reader := tar.NewReader(bytes.NewReader(data))
	for {
		header, err := reader.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if header.Typeflag == tar.TypeXGlobalHeader || header.Typeflag == tar.TypeXHeader {
			continue
		}
		name := path.Clean(header.Name)
		if name == ".." || strings.HasPrefix(name, "../") || path.IsAbs(name) {
			return entities.Invalidf("resource archive leaves project")
		}
		target := filepath.Join(destination, filepath.FromSlash(name))
		if header.Typeflag == tar.TypeDir {
			if err = os.MkdirAll(target, 0755); err != nil {
				return err
			}
			continue
		}
		if header.Typeflag != tar.TypeReg || header.Size < 0 || header.Size > 8<<20 {
			return entities.Invalidf("invalid resource archive entry")
		}
		if err = os.MkdirAll(filepath.Dir(target), 0755); err != nil {
			return err
		}
		content, err := io.ReadAll(reader)
		if err != nil {
			return err
		}
		if err = atomicWrite(target, content); err != nil {
			return err
		}
	}
}

var commitID = regexp.MustCompile(`^[0-9a-f]{40}$`)

func packageCacheKey(id, commit string) string {
	return entities.AgentPackageFormat + ":" + id + ":" + commit
}

func (s *Store) AgentPackage(ctx context.Context, id, commit string) (*entities.AgentPackage, error) {
	if r := s.snapshot.byID[id]; r != nil {
		if r.agent.Published.Commit != commit {
			return nil, entities.NotFoundf("Agent publication is unavailable in this delivery.")
		}
		return collectDeployment(r.staging, r.dir, &entities.AgentPackage{Format: entities.AgentPackageFormat, Project: "deployment", Commit: commit})
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !commitID.MatchString(commit) {
		return nil, entities.Invalidf("a full Git commit is required")
	}
	dir, _, err := s.findMetadata(id)
	if err != nil {
		if errors.Is(err, entities.ErrNotFound) {
			return nil, entities.NotFoundf("The agent repository is missing from the resource manager. Restore the repository or select an available agent.")
		}
		return nil, err
	}
	versions, err := s.versions(ctx, dir, id)
	if err != nil {
		return nil, err
	}
	published := false
	for _, v := range versions {
		if v.Commit == commit {
			published = true
		}
	}
	if !published {
		return nil, entities.NotFoundf("The selected publication is missing from the agent repository. Restore its release tag or choose an available version.")
	}
	cacheKey := packageCacheKey(id, commit)
	if s.cache != nil {
		if data, e := s.cache.Read(cacheKey); e == nil {
			var bundle entities.AgentPackage
			if e = json.Unmarshal(data, &bundle); e == nil && bundle.Format == entities.AgentPackageFormat && bundle.Commit == commit && bundle.Project == "deployment" {
				s.recordPackageFailure(id, commit, nil)
				return &bundle, nil
			}
		}
	}

	bundle, err := s.buildDeployment(ctx, dir, commit)
	if err != nil {
		if ctx.Err() == nil {
			s.recordPackageFailure(id, commit, err)
		}
		return nil, err
	}
	if s.cache != nil {
		content, e := json.Marshal(bundle)
		if e != nil {
			return nil, e
		}
		if e = s.cache.Write(cacheKey, content); e != nil {
			err := &entities.OperationError{Message: "Could not save the prepared publication. Check free space and write access to the resource manager's package cache.", Cause: e}
			s.recordPackageFailure(id, commit, err)
			return nil, err
		}
	}

	s.recordPackageFailure(id, commit, nil)
	return bundle, nil
}
