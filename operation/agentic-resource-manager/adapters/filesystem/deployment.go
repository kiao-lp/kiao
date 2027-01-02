package filesystem

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"kiao/agentic-resource-manager/core/entities"
)

const missingPublicationLock = "This publication is missing apm.lock.yaml. Publish a new version with its APM lockfile."

func installedAPMLock(dir string) ([]byte, error) {
	path := filepath.Join(dir, "apm.lock.yaml")
	lock, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		// APM omits the lock for a successful install with no dependencies.
		lock = []byte("lockfile_version: '1'\ndependencies: []\n")
		err = atomicWrite(path, lock)
	}
	return lock, err
}

func (s *Store) lockReleaseDeployment(ctx context.Context, source string) error {
	deployment, err := os.MkdirTemp("", "kiao-agent-release-lock-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(deployment)
	lock, err := installedAPMLock(source)
	if err != nil {
		return err
	}
	// Reuse resolved dependency pins, then let APM inventory the files it installs
	// before any compiled AGENTS.md can absorb the separate Claude rules.
	if err = os.WriteFile(filepath.Join(deployment, "apm.lock.yaml"), lock, 0600); err != nil {
		return err
	}
	if err = s.installDeployment(ctx, source, deployment, false); err != nil {
		return err
	}
	lock, err = installedAPMLock(deployment)
	if err != nil {
		return err
	}
	// The agent keeps its own skill projections in Git. Use the same bytes that
	// the deployment lock records so a later release can verify and regenerate them.
	projections, err := readProjectionLock(lock)
	if err != nil {
		return err
	}
	for name := range projections.LocalHashes {
		if !isSkillProjection(name) {
			continue
		}
		built, err := resourceFile(deployment, name)
		if err != nil {
			return err
		}
		content, err := os.ReadFile(built)
		if err != nil {
			return err
		}
		projected, err := resourceFile(source, name)
		if err != nil {
			return err
		}
		if err = os.MkdirAll(filepath.Dir(projected), 0755); err != nil {
			return err
		}
		if err = atomicWrite(projected, content); err != nil {
			return err
		}
	}
	return atomicWrite(filepath.Join(source, "apm.lock.yaml"), lock)
}

// APM 0.39.1 resolves paths between captured packages relative to --root.
// Keep their original identity for the lock and remove the link before packaging.
func (s *Store) installDeployment(ctx context.Context, source, deployment string, frozen bool) error {
	resources := filepath.Join(source, ".apm", "resources")
	if info, err := os.Stat(resources); err == nil && info.IsDir() {
		link := filepath.Join(deployment, ".apm", "resources")
		if err := os.MkdirAll(filepath.Dir(link), 0700); err != nil {
			return err
		}
		if err := os.Symlink(resources, link); err != nil {
			return err
		}
		defer os.Remove(link)
	} else if err != nil && !os.IsNotExist(err) {
		return err
	}
	args := []string{"install"}
	if frozen {
		args = append(args, "--frozen")
	}
	_, err := s.compiler.Run(ctx, source, append(args, "--trust-transitive-mcp", "--root", deployment)...)
	return err
}

func (s *Store) buildDeployment(ctx context.Context, repository, commit string) (*entities.AgentPackage, error) {
	staging, err := os.MkdirTemp("", "kiao-agent-deployment-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(staging)
	source := filepath.Join(staging, "source")
	archive, err := s.git(ctx, repository, "archive", "--format=tar", commit)
	if err != nil {
		return nil, err
	}
	if err = extractResource(source, archive); err != nil {
		return nil, err
	}
	lock, err := os.ReadFile(filepath.Join(source, "apm.lock.yaml"))
	if os.IsNotExist(err) {
		return nil, entities.Invalidf(missingPublicationLock)
	}
	if err != nil {
		return nil, err
	}
	if err = clearManagedSkillProjections(source); err != nil {
		var problem *entities.OperationError
		if errors.As(err, &problem) {
			return nil, entities.Invalidf("%s Correct the generated files and their lock in the draft, then publish a new version.", problem.Message)
		}
		return nil, err
	}
	deployment := filepath.Join(staging, "deployment")
	if err = os.MkdirAll(deployment, 0700); err != nil {
		return nil, err
	}
	if err = os.WriteFile(filepath.Join(deployment, "apm.lock.yaml"), lock, 0600); err != nil {
		return nil, err
	}
	if err = s.installDeployment(ctx, source, deployment, true); err != nil {
		return nil, err
	}
	// Deliver the publication's lock even if APM normalizes its deployment copy.
	if err = os.WriteFile(filepath.Join(deployment, "apm.lock.yaml"), lock, 0600); err != nil {
		return nil, err
	}
	bundle := &entities.AgentPackage{Format: entities.AgentPackageFormat, Project: "deployment", Commit: commit}
	return collectDeployment(staging, source, bundle)
}

func collectDeployment(staging, source string, bundle *entities.AgentPackage) (*entities.AgentPackage, error) {
	bundle.Files = map[string][]byte{}
	var total int64
	root := filepath.Join(staging, bundle.Project)
	add := func(file, name string, entry fs.DirEntry) error {
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return entities.Invalidf("deployment contains a non-regular file: %s", file)
		}
		if info.Size() > 8<<20 || total+info.Size() > 64<<20 {
			return entities.Invalidf("agent package exceeds its delivery limit")
		}
		content, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		total += int64(len(content))
		bundle.Files[bundle.Project+"/"+filepath.ToSlash(name)] = content
		return nil
	}
	apmLocal := filepath.Join(root, ".apm-local")
	err := filepath.WalkDir(root, func(file string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		// APM keeps its per-installation identity in the deployment root.
		if file == apmLocal || entry.Name() == ".git" {
			if entry.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if entry.IsDir() {
			return nil
		}
		name, err := filepath.Rel(root, file)
		if err != nil {
			return err
		}
		return add(file, name, entry)
	})
	if err != nil {
		return nil, err
	}
	// APM preserves dependencies under apm_modules, but only projects the
	// project's own rules. Projection names can collide between packages.
	const rules = ".apm/instructions"
	dir, err := resourceFile(source, rules)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	for _, entry := range entries {
		if !strings.HasSuffix(entry.Name(), ".instructions.md") {
			continue
		}
		if err := add(filepath.Join(dir, entry.Name()), rules+"/"+entry.Name(), entry); err != nil {
			return nil, err
		}
	}
	return bundle, nil
}
