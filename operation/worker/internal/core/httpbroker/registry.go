package httpbroker

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"

	"kiao/credentialstore"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/filesystem"
)

type Revision struct {
	Integration    string `json:"integration"`
	Commit         string `json:"commit"`
	ContractSHA256 string `json:"contractSha256"`
	ManifestSHA256 string `json:"manifestSha256"`
}

var integrationName = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,63}$`)
var sha256hex = regexp.MustCompile(`^[0-9a-f]{64}$`)

func (r Revision) valid() bool {
	return integrationName.MatchString(r.Integration) && fullCommit.MatchString(r.Commit) && sha256hex.MatchString(r.ContractSHA256) && sha256hex.MatchString(r.ManifestSHA256)
}

type Receipt struct {
	Revision
	Status string            `json:"status"`
	Files  map[string]string `json:"contractFiles"`
}

type snapshot struct {
	Receipt
	Manifest  []byte            `json:"manifest"`
	Documents map[string][]byte `json:"documents"`
}

type Registry struct{ dir string }

// OpenRegistry uses an instance-specific child of the worker's private account directory.
// Container profiles already exclude the entire account directory from caller mounts.
func OpenRegistry(location credentialstore.Location) (*Registry, error) {
	root, err := filepath.Abs(location.Root)
	if err != nil {
		return nil, err
	}
	root, err = filepath.EvalSymlinks(root)
	if err != nil {
		return nil, err
	}
	path := filepath.Join(location.InstanceDirectory(), "http-broker")
	dir, err := credentialstore.ExternalDirectory(root, path)
	if err != nil {
		return nil, err
	}
	if dir != path {
		return nil, fmt.Errorf("registry must not use symbolic links")
	}
	overlap, err := filesystem.OverlappingPath(dir, []string{root})
	if err != nil {
		return nil, err
	}
	if overlap != "" {
		return nil, fmt.Errorf("registry overlaps DCMS through a mount")
	}
	for _, private := range []string{location.Directory, filepath.Dir(location.InstanceDirectory()), location.InstanceDirectory(), dir} {
		if err = os.MkdirAll(private, 0700); err != nil {
			return nil, err
		}
		if err = credentials.CheckPrivateDirectory(private); err != nil {
			return nil, err
		}
	}
	return &Registry{dir: dir}, nil
}

func (r *Registry) file(id Revision) string {
	return filepath.Join(r.dir, id.Integration+"-"+id.Commit+".json")
}

func (r *Registry) load(id Revision) (*snapshot, error) {
	if !id.valid() {
		return nil, fmt.Errorf("invalid revision identity")
	}
	f, err := os.Open(r.file(id))
	if err != nil {
		return nil, err
	}
	defer f.Close()
	// Raw bytes in the snapshot use JSON's base64 representation.
	b, err := io.ReadAll(io.LimitReader(f, 2*(maxTotal+maxFile)))
	if err != nil {
		return nil, err
	}
	var s snapshot
	if err = json.Unmarshal(b, &s); err != nil {
		return nil, err
	}
	if s.Revision != id {
		return nil, fmt.Errorf("unknown revision or digest mismatch")
	}
	return &s, nil
}

func (s *snapshot) contract() (*contract, error) {
	if digest(s.Manifest) != s.ManifestSHA256 || contractDigest(s.Documents) != s.ContractSHA256 {
		return nil, fmt.Errorf("stored content digest mismatch")
	}
	c, err := loadContract(s.Manifest, func(name string) ([]byte, error) {
		b, ok := s.Documents[name]
		if !ok {
			return nil, fmt.Errorf("missing stored blob %q", name)
		}
		return b, nil
	})
	if err != nil {
		return nil, err
	}
	if len(s.Files) != len(s.Documents) {
		return nil, fmt.Errorf("contract file inventory mismatch")
	}
	for name, b := range s.Documents {
		if s.Files[name] != digest(b) {
			return nil, fmt.Errorf("stored digest mismatch for %s", name)
		}
	}
	if c.manifest.Integration != s.Integration || len(c.docs.raw) != len(s.Documents) {
		return nil, fmt.Errorf("stored content does not match revision")
	}
	return c, nil
}

func (r *Registry) write(s *snapshot) error {
	raw, err := json.Marshal(s)
	if err != nil {
		return err
	}
	if err = filesystem.WriteFileAtomic(r.file(s.Revision), raw, 0600); err != nil {
		return err
	}
	dir, err := os.Open(r.dir)
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}

func (r *Registry) lock() (func(), error) {
	release, ok, err := filesystem.AcquireLock(filepath.Join(r.dir, "admin.lock"))
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, fmt.Errorf("registry busy; retry administration command")
	}
	return release, nil
}

func (r *Registry) Import(repo, commit string) (Receipt, error) {
	var empty Receipt
	temp, err := os.MkdirTemp(r.dir, "git-")
	if err != nil {
		return empty, err
	}
	defer os.RemoveAll(temp)
	git, err := openGit(repo, commit, temp)
	if err != nil {
		return empty, err
	}
	raw, err := git.read(manifestFile)
	if err != nil {
		return empty, err
	}
	c, err := loadContract(raw, git.read)
	if err != nil {
		return empty, err
	}
	if err = packageMetadata(git, c.manifest.Integration); err != nil {
		return empty, err
	}
	rev := Revision{c.manifest.Integration, commit, contractDigest(c.docs.raw), digest(raw)}
	receipt := Receipt{Revision: rev, Status: "imported", Files: map[string]string{}}
	for path, blob := range c.docs.raw {
		receipt.Files[path] = digest(blob)
	}
	release, err := r.lock()
	if err != nil {
		return empty, err
	}
	defer release()
	old, err := r.load(rev)
	if err == nil {
		if _, err = old.contract(); err != nil {
			return empty, err
		}
		return old.Receipt, nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return empty, err
	}
	err = r.write(&snapshot{Receipt: receipt, Manifest: raw, Documents: c.docs.raw})
	return receipt, err
}

func (r *Registry) setStatus(id Revision, status string) (Receipt, error) {
	release, err := r.lock()
	if err != nil {
		return Receipt{}, err
	}
	defer release()
	s, err := r.load(id)
	if err != nil {
		return Receipt{}, err
	}
	if status == "approved" {
		if _, err = s.contract(); err != nil {
			return Receipt{}, err
		}
	}
	s.Status = status
	return s.Receipt, r.write(s)
}

func (r *Registry) Approve(id Revision) (Receipt, error) { return r.setStatus(id, "approved") }
func (r *Registry) Revoke(id Revision) (Receipt, error)  { return r.setStatus(id, "revoked") }

// Resolve consults the current approval on every call, including retries and later pages.
func (r *Registry) Resolve(id Revision, operationID string) (*Operation, error) {
	s, err := r.load(id)
	if err != nil {
		return nil, err
	}
	if s.Status != "approved" {
		return nil, fmt.Errorf("revision is %s", s.Status)
	}
	c, err := s.contract()
	if err != nil {
		return nil, err
	}
	if _, ok := c.manifest.Operations[operationID]; !ok {
		return nil, fmt.Errorf("unknown operation %q", operationID)
	}
	return c.operations[operationID], nil
}
