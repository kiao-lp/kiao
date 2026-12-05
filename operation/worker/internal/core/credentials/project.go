package credentials

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"kiao/credentialstore"
)

const (
	ProjectManifestFile = ".kiao-credentials.json"
	ProjectPrefix       = "PROJECT."
)

type ProjectScope string

const (
	SharedScope ProjectScope = "shared"
	LocalScope  ProjectScope = "local"
)

type ProjectManifest struct {
	Version     int           `json:"version"`
	ProjectID   string        `json:"projectId"`
	Credentials []Declaration `json:"credentials"`
}

type Declaration struct {
	Name        string       `json:"name"`
	Scope       ProjectScope `json:"scope"`
	Description string       `json:"description,omitempty"`
	Multiline   bool         `json:"multiline,omitempty"`
}

var projectID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func (s *Store) ProjectManifest() (ProjectManifest, error) {
	path := filepath.Join(s.location.Root, ProjectManifestFile)
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return ProjectManifest{}, nil
	}
	if err != nil {
		return ProjectManifest{}, fmt.Errorf("cannot read %s", ProjectManifestFile)
	}
	if !info.Mode().IsRegular() {
		return ProjectManifest{}, fmt.Errorf("%s must be a regular file", ProjectManifestFile)
	}
	f, err := os.Open(path)
	if err != nil {
		return ProjectManifest{}, fmt.Errorf("cannot open %s", ProjectManifestFile)
	}
	defer f.Close()
	var m ProjectManifest
	d := json.NewDecoder(f)
	d.DisallowUnknownFields()
	if d.Decode(&m) != nil || d.Decode(&struct{}{}) != io.EOF {
		return ProjectManifest{}, fmt.Errorf("%s must contain a valid project credential manifest", ProjectManifestFile)
	}
	if m.Version != 1 {
		return ProjectManifest{}, fmt.Errorf("%s requires version 1", ProjectManifestFile)
	}
	m.ProjectID = strings.ToLower(m.ProjectID)
	if !projectID.MatchString(m.ProjectID) {
		return ProjectManifest{}, fmt.Errorf("%s requires a stable UUID as projectId", ProjectManifestFile)
	}
	seen := make(map[string]bool, len(m.Credentials))
	for i, d := range m.Credentials {
		if !NamedID.MatchString(d.Name) || seen[d.Name] {
			return ProjectManifest{}, fmt.Errorf("%s credential %d must have a valid, unique name", ProjectManifestFile, i+1)
		}
		if d.Scope != SharedScope && d.Scope != LocalScope {
			return ProjectManifest{}, fmt.Errorf("%s credential %s needs scope shared or local", ProjectManifestFile, d.Name)
		}
		seen[d.Name] = true
	}
	return m, nil
}

func (d Declaration) requirement(projectID string) Requirement {
	field := Token("Value")
	if d.Multiline {
		field = Field{Name: "secret", Label: "Value", Multiline: true}
	}
	return Requirement{ID: ProjectPrefix + d.Name, Name: d.Name, Scope: d.Scope, Fields: []Field{field},
		Description: d.Description, projectID: projectID}
}

func (m ProjectManifest) find(id string) (Requirement, bool) {
	for _, d := range m.Credentials {
		if ProjectPrefix+d.Name == id {
			return d.requirement(m.ProjectID), true
		}
	}
	return Requirement{}, false
}

func (r Requirement) storageScope(v credentialstore.Vault, context credentialstore.Context) string {
	switch r.Scope {
	case SharedScope:
		return ""
	case LocalScope:
		return "project:" + r.projectID
	default:
		return v.Scope(context, r.ID)
	}
}

func (s Snapshot) ProjectValues(m ProjectManifest, id string) (Values, bool) {
	req, ok := m.find(id)
	if !ok {
		return Values{}, false
	}
	r, _ := s.vault.Get(req.storageScope(s.vault, s.context), id)
	return r.Values, true
}
