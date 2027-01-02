package filesystem

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"kiao/agentic-resource-manager/core/entities"
)

// A delivered catalogue selects one repository revision. Name, path and agent ID
// are separate keys. A directory basename need not be a catalogue name.
type snapshot struct {
	Commit              string
	PublishedAt         time.Time
	Resources           []*snapshotResource
	byID, byName, byDir map[string]*snapshotResource
}

type snapshotResource struct {
	Name, Kind, ID, Path, Version string
	dir, staging, description     string
	agent                         *entities.Agent
}

// LoadSnapshot runs once before serving requests. Reject a partial delivery as
// a unit, so a broken package cannot fall back to an older local checkout.
func (s *Store) LoadSnapshot(root string) error {
	root, err := filepath.Abs(root)
	if err != nil {
		return err
	}
	data, err := os.ReadFile(filepath.Join(root, "catalogue.json"))
	if err != nil {
		return err
	}
	var index snapshot
	if err = json.Unmarshal(data, &index); err != nil {
		return err
	}
	if !commitID.MatchString(index.Commit) || index.PublishedAt.IsZero() || index.Resources == nil {
		return entities.Invalidf("missing snapshot commit, date or resources")
	}
	index.byID = map[string]*snapshotResource{}
	index.byName = map[string]*snapshotResource{}
	index.byDir = map[string]*snapshotResource{}
	for _, r := range index.Resources {
		if r == nil || !validRepositoryName(r.Name) || index.byName[r.Name] != nil ||
			(r.Kind != "agent" && r.Kind != "mcp" && r.Kind != "skill") {
			return entities.Invalidf("invalid or duplicate resource in catalogue.json")
		}
		r.dir, err = resourceFile(root, "sources/"+r.Path)
		if err != nil {
			return err
		}
		for other := range index.byDir {
			if r.dir == other || strings.HasPrefix(r.dir, other+string(os.PathSeparator)) || strings.HasPrefix(other, r.dir+string(os.PathSeparator)) {
				return entities.Invalidf("overlapping resource path %q", r.Path)
			}
		}
		manifest, err := readReleaseManifest(r.dir)
		if err != nil {
			return fmt.Errorf("%s: %w", r.Path, err)
		}
		if manifest.version.String() != r.Version {
			return entities.Invalidf("incorrect version for %s", r.Path)
		}
		r.description = manifest.description
		index.byName[r.Name], index.byDir[r.dir] = r, r
		if r.Kind == "agent" {
			if r.ID == "" || index.byID[r.ID] != nil {
				return entities.Invalidf("missing or duplicate ID for %s", r.Name)
			}
			if err := r.loadAgent(root, &index); err != nil {
				return fmt.Errorf("%s: %w", r.Path, err)
			}
			index.byID[r.ID] = r
		}
	}
	s.snapshot = index
	return nil
}

func (r *snapshotResource) loadAgent(root string, index *snapshot) error {
	agent, err := readDraftMetadata(r.dir)
	if err != nil {
		return err
	}
	if agent.ID != r.ID {
		return entities.Invalidf("agent ID differs from the catalogue")
	}
	read := workingFileReader(r.dir)
	if err := readAgentDefinition(agent, definitionFile(r.dir), read); err != nil {
		return err
	}
	lock, err := read("apm.lock.yaml")
	if err != nil {
		return err
	}
	r.staging, err = resourceFile(root, "packages/"+r.Name)
	if err != nil {
		return err
	}
	installed, err := workingFileReader(r.staging)("deployment/apm.lock.yaml")
	if err != nil {
		return err
	}
	if len(lock) == 0 || !bytes.Equal(lock, installed) {
		return entities.Invalidf("deployment does not match apm.lock.yaml")
	}
	agent.Project, agent.Path, agent.Version = r.Name, r.Path, r.Version
	agent.Repository, agent.DraftError, agent.HasUnpublishedChanges = "", "", false
	version := agent.Publish(r.Version, index.PublishedAt)
	version.Commit, version.Path = index.Commit, r.Path
	digest := sha256.Sum256(lock)
	version.LockDigest = hex.EncodeToString(digest[:])
	version.HasBrokerManifest = new(bytes.Contains(lock, []byte("kiao-broker.json")))
	version.PackageCached = true
	agent.Published, r.agent = &version, agent
	return nil
}

// A previously managed clone may have been renamed while keeping its ID.
func (index *snapshot) replacesAgent(dir string) bool {
	if len(index.byID) == 0 || !isAgentDirectory(dir) {
		return false
	}
	a, err := readDraftMetadata(dir)
	return err == nil && index.byID[a.ID] != nil
}

func (r *snapshotResource) readOnly() error {
	return entities.Invalidf("Edit %s in the source repository and deliver a new commit.", r.Path)
}
