package credentials

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"

	"kiao/credentialstore"
	faults "kiao/worker/internal/core/errors"
)

type Field struct {
	ReadOnly  bool   `json:"readOnly,omitempty"`
	Name      string `json:"name"`
	Label     string `json:"label"`
	Optional  bool   `json:"optional,omitempty"`
	Pattern   string `json:"pattern,omitempty"`
	Message   string `json:"message,omitempty"`
	Multiline bool   `json:"multiline,omitempty"`
}

// Demand describes declarations, independently of the stored value and its grants.
type Demand string

const (
	Declared   Demand = "declared"
	Undeclared Demand = "none"
	Unknown    Demand = "unknown"
)

// Requester is public catalogue metadata. A declaration says nothing about
// grants, successful use or the contents of the declaring configuration.
type Requester struct {
	Kind        string `json:"kind"`
	Name        string `json:"name,omitempty"`
	ID          string `json:"id,omitempty"`
	Integration string `json:"integration,omitempty"`
	Purpose     string `json:"purpose,omitempty"`
}

func UniqueRequesters(requesters []Requester) []Requester {
	slices.SortFunc(requesters, func(a, b Requester) int {
		return cmp.Or(strings.Compare(a.Kind, b.Kind), strings.Compare(a.Integration, b.Integration),
			strings.Compare(a.Name, b.Name), strings.Compare(a.ID, b.ID), strings.Compare(a.Purpose, b.Purpose))
	})
	return slices.Compact(requesters)
}

type Requirement struct {
	Demand             Demand       `json:"demand,omitempty"`
	Requesters         []Requester  `json:"requesters,omitempty"`
	UnavailableSources []string     `json:"unavailableSources,omitempty"`
	ID                 string       `json:"id"`
	Name               string       `json:"name"`
	Fields             []Field      `json:"fields"`
	Acquire            string       `json:"acquire,omitempty"`
	Test               string       `json:"test,omitempty"`
	Scope              ProjectScope `json:"scope,omitempty"`
	Description        string       `json:"description,omitempty"`
	// SecretPresent excludes obsolete credential formats from the configured status.
	SecretPresent func(string) bool `json:"-"`
	// A connection test can itself rotate the secret for the session it verified.
	SameSession func(before, after string) bool `json:"-"`
	projectID   string
}

// ConnectionInfo is the public binding of a named HTTP broker credential.
type ConnectionInfo struct {
	Name       string `json:"name,omitempty"`
	Type       string `json:"type"`
	AuthScheme string `json:"authScheme"`
	Mode       string `json:"mode"`
	TokenURL   string `json:"tokenUrl,omitempty"`
}

type Entry struct {
	Connection *ConnectionInfo `json:"connection,omitempty"`
	Requirement
	HostKey            string `json:"hostKey,omitempty"`
	AllowGitPush       *bool  `json:"allowGitPush,omitempty"`
	User               string `json:"user,omitempty"`
	VerifiedAccount    string `json:"verifiedAccount,omitempty"`
	URL                string `json:"url,omitempty"`
	HasSecret          bool   `json:"hasSecret"`
	Tested             bool   `json:"tested"`
	ReadOnly           bool   `json:"readOnly,omitempty"`
	AllowSystemScripts *bool  `json:"allowSystemScripts,omitempty"`
}

type Procedure struct {
	ID      string                                      `json:"id"`
	Kind    string                                      `json:"kind"`
	Methods []string                                    `json:"methods,omitempty"`
	Harness string                                      `json:"harness,omitempty"`
	Run     func(context.Context, string, Values) error `json:"-"`
}

// ManagedConnections owns its private record format and the lifecycle of a
// named connection. Ordinary credential patches must never edit that record.
type ManagedConnections interface {
	List(ctx context.Context, snapshot Snapshot, discover bool) (entries, templates []Entry, err error)
	Change(ctx context.Context, id string, patch *Patch) (Entry, error)
	Test(ctx context.Context, id string) (Entry, error)
}

// Inventory includes fixed credentials the owner can prepare before their first use.
// Named families have separate prefix templates.
type Inventory struct {
	Entries   []Requirement
	Available []Requirement
	Warnings  []string
}

type Catalog struct {
	Inventory   func(ctx context.Context, snapshot Snapshot, discover bool) Inventory
	Connections ManagedConnections
	Store       *Store
	// Providers are registered during assembly and consulted on each request.
	Providers  []func() []Requirement
	Procedures map[string]Procedure
	// NamedKeyTemplates supplies additional credential families. Each template ID is a key prefix.
	NamedKeyTemplates func() []Requirement
	// Apply lets a native CLI consume a manually entered credential.
	Apply map[string]func(Values) error
}

func (c *Catalog) builtInRequirements() []Requirement {
	var reqs []Requirement
	for _, provider := range c.Providers {
		for _, r := range provider() {
			r.Fields = slices.Clone(r.Fields)
			for i, field := range r.Fields {
				if field.Label == "" {
					r.Fields[i].Label = map[string]string{"user": "User name", "secret": "Secret", "url": "URL"}[field.Name]
				}
			}
			reqs = append(reqs, r)
		}
	}
	return reqs
}

func (c *Catalog) inventory(ctx context.Context, snapshot Snapshot, discover bool) Inventory {
	if c.Inventory == nil {
		return Inventory{}
	}
	return c.Inventory(ctx, snapshot, discover)
}

var EnvName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

var NamedID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$`)

func PiKey(id string) Requirement {
	return Requirement{
		ID: PiPrefix + id, Name: "Pi API key · " + id, Fields: []Field{Token("API key")},
		Description: "Authenticates requests to a model provider configured in a Pi profile.",
	}
}

func GitKey(id string) Requirement {
	return Requirement{ID: GitPrefix + id, Name: "Git SSH key · " + id, Fields: []Field{
		{Name: "url", Label: "Repository SSH URL", Optional: true},
		{Name: "hostKey", Label: "SSH server public key", Optional: true},
		{Name: "secret", Label: "Private key", Multiline: true, Pattern: `^-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY-----`, Message: "Paste a private key in OpenSSH or PEM format."},
	}, Test: "git-read", Description: "Authenticates Git over SSH. Imported keys keep their filenames. Pin the SSH server key to reserve this identity for execution profile grants and its read test."}
}

const (
	GHCRPrefix     = "GHCR_PUBLISH."
	GHCRRegistry   = "https://ghcr.io"
	GHCRRepository = `/[a-z0-9][a-z0-9-]*/[a-z0-9]+([._-]+[a-z0-9]+)*`
)

func GHCRKey(id string) Requirement {
	return Requirement{ID: GHCRPrefix + id, Name: "GHCR publishing credential · " + id, Fields: []Field{
		{Name: "url", Label: "GHCR repository URL", Pattern: `^https://ghcr\.io` + GHCRRepository + `$`, Message: "Enter https://ghcr.io/owner/image without a tag."},
		{Name: "user", Label: "GitHub login", Pattern: `^[a-zA-Z0-9][a-zA-Z0-9-]*$`, Message: "Enter the GitHub login that owns the token."},
		Token("GHCR token"),
	}, Description: "The worker uses this token to publish images to one GHCR repository. Select an exact tag in the execution profile."}
}

func Token(label string) Field {
	return Field{Name: "secret", Label: label, Pattern: `^[^\r\n]+$`, Message: "Enter the credential on one line."}
}

func (c *Catalog) Find(id string) (Requirement, error) {
	if strings.HasPrefix(id, ProjectPrefix) {
		m, err := c.Store.ProjectManifest()
		if err != nil {
			return Requirement{}, faults.Invalid(err.Error())
		}
		if r, ok := m.find(id); ok {
			return r, nil
		}
		return Requirement{}, os.ErrNotExist
	}
	for _, r := range c.builtInRequirements() {
		if r.ID == id {
			return r, nil
		}
	}
	// Resolve edits locally. Repairing a service connection must not depend on
	// that service, and cached declarations must never authorize a mutation.
	if c.Inventory != nil {
		snapshot, err := c.Store.Snapshot()
		if err != nil {
			return Requirement{}, err
		}
		inventory := c.inventory(context.Background(), snapshot, false)
		for _, r := range append(inventory.Entries, inventory.Available...) {
			if r.ID == id {
				r.Demand, r.Requesters, r.UnavailableSources = "", nil, nil
				return r, nil
			}
		}
	}
	for _, template := range c.templates() {
		if name, ok := strings.CutPrefix(id, template.ID); ok && NamedID.MatchString(name) {
			template.ID, template.Name = id, template.Name+name
			return template, nil
		}
	}
	return Requirement{}, os.ErrNotExist
}

func (c *Catalog) templates() []Requirement {
	templates := []Requirement{GitKey(""), GHCRKey("")}
	if c.NamedKeyTemplates != nil {
		templates = append(templates, c.NamedKeyTemplates()...)
	}
	return templates
}

func (s Snapshot) entry(r Requirement) Entry {
	v, readOnly := s.lookup(r.storageScope(s.vault, s.context), r.ID)
	if readOnly {
		r.Test = ""
	}
	entry := Entry{Requirement: r, User: v.User, URL: v.URL, HasSecret: v.Secret != "", Tested: v.Tested, ReadOnly: readOnly}
	if r.SecretPresent != nil && !r.SecretPresent(v.Secret) {
		entry.HasSecret, entry.Tested = false, false
	}
	if strings.HasPrefix(r.ID, GitPrefix) {
		entry.HostKey = v.HostKey
		entry.AllowGitPush = new(v.AllowGitPush)
	}
	if r.canDesignateScriptSecret(v) {
		entry.AllowSystemScripts = new(v.Usage == credentialstore.ScriptSecret)
	}
	return entry
}

func Validate(r Requirement, v Values) error {
	gitKey := strings.HasPrefix(r.ID, GitPrefix)
	delegatedGit := gitKey && (v.HostKey != "" || v.AllowGitPush)
	for _, field := range r.Fields {
		var value string
		switch field.Name {
		case "user":
			value = v.User
		case "url":
			value = v.URL
		case "secret":
			value = v.Secret
		case "hostKey":
			value = v.HostKey
		}
		if value == "" {
			if field.Optional {
				continue
			}
			return faults.Invalid("Enter " + field.Label + ".")
		}
		if field.Pattern != "" {
			ok, err := regexp.MatchString(field.Pattern, value)
			if err != nil {
				return fmt.Errorf("invalid credential requirement %s", r.ID)
			}
			if !ok {
				if field.Message != "" {
					return faults.Invalid(field.Message)
				}
				return faults.Invalid("Check " + field.Label + ".")
			}
		}
		if field.Name == "url" && !delegatedGit {
			if gitKey {
				u, err := url.Parse(value)
				if err != nil || u.Scheme != "ssh" || u.Hostname() == "" || u.Path == "" || u.RawQuery != "" || u.Fragment != "" || (u.User != nil && strings.Contains(u.User.String(), ":")) {
					return faults.Invalid("Use an SSH URL like ssh://git@example.com/team/repo.git. A colon after the host introduces a port.")
				}
			} else if _, err := credentialstore.ServiceURL(value); err != nil {
				return faults.Invalid("Enter an HTTP or HTTPS URL without embedded credentials, query or fragment.")
			}
		}
	}
	if delegatedGit {
		_, err := gitRepository(v)
		if err != nil {
			return faults.Invalid(err.Error())
		}
	}
	return nil
}

func (c *Catalog) Update(r Requirement, p Patch) error {
	return c.edit(r, func(vault credentialstore.Vault, scope string, old record) error {
		v := old.Values
		for _, input := range []struct {
			name  string
			value *string
			dest  *string
		}{{"user", p.User, &v.User}, {"url", p.URL, &v.URL}, {"secret", p.Secret, &v.Secret}, {"hostKey", p.HostKey, &v.HostKey}} {
			if input.value == nil {
				continue
			}
			if !slices.ContainsFunc(r.Fields, func(f Field) bool { return f.Name == input.name }) {
				return faults.Invalid("This entry does not accept that field.")
			}
			if input.name == "secret" {
				*input.dest = *input.value
			} else {
				*input.dest = strings.TrimSpace(*input.value)
			}
		}
		if p.AllowGitPush != nil {
			if !strings.HasPrefix(r.ID, GitPrefix) {
				return faults.Invalid("Only a Git SSH key accepts a delegated push grant.")
			}
			v.AllowGitPush = *p.AllowGitPush
		}
		usage, err := r.scriptUsage(old, p)
		if err != nil {
			return err
		}
		// Revocation also works if the project has changed its value format.
		revokingOnly := p.AllowSystemScripts != nil && !*p.AllowSystemScripts && v == old.Values
		if !revokingOnly {
			if err := Validate(r, v); err != nil {
				return err
			}
		}
		if v == old.Values && usage == old.Usage && !old.Seed {
			return nil
		}
		return c.persist(vault, scope, r.ID, old, record{Values: v, Usage: usage})
	})
}

func (c *Catalog) Check(ctx context.Context, r Requirement) error {
	procedure := c.Procedures[r.Test]
	if procedure.Run == nil {
		return faults.Invalid("No test procedure is available.")
	}
	snapshot, err := c.Store.Snapshot()
	if err != nil {
		return err
	}
	scope := r.storageScope(snapshot.vault, snapshot.context)
	before, readOnly := snapshot.lookup(scope, r.ID)
	if readOnly {
		return launchManagedError()
	}
	err = Validate(r, before.Values)
	if err == nil {
		err = procedure.Run(ctx, r.ID, before.Values)
	}
	if saveErr := c.edit(r, func(v credentialstore.Vault, currentScope string, current record) error {
		rotated := current.Revision == before.Revision+1 && r.SameSession != nil &&
			r.SameSession(before.Secret, current.Secret)
		if currentScope != scope || (current.Revision != before.Revision && !rotated) {
			return faults.Invalid("The entry changed during the test. Test the saved values again.")
		}
		if passed := err == nil; current.Tested != passed {
			current.Tested = passed
			v.Put(scope, r.ID, current)
			return c.Store.save(v)
		}
		return nil
	}); saveErr != nil {
		return saveErr
	}
	if err != nil {
		var client *faults.ClientError
		if errors.As(err, &client) {
			return err
		}
		return faults.Invalid("The credential test failed.")
	}
	return nil
}

func launchManagedError() error {
	return faults.Invalid("This connection is managed by the running instance.")
}

func (c *Catalog) edit(r Requirement, apply func(credentialstore.Vault, string, record) error) error {
	s := c.Store
	return s.withVault(func(v credentialstore.Vault) error {
		scope := r.storageScope(v, s.location.Context)
		s.mu.RLock()
		old, readOnly := (Snapshot{v, s.location.Context, s.launch}).lookup(scope, r.ID)
		s.mu.RUnlock()
		if readOnly {
			return launchManagedError()
		}
		return apply(v, scope, old)
	})
}

func (c *Catalog) Clear(r Requirement) error {
	return c.edit(r, func(v credentialstore.Vault, scope string, old record) error {
		return c.persist(v, scope, r.ID, old, record{})
	})
}

// persist expects the store lock. Publish the edit after the native projection succeeds.
func (c *Catalog) persist(vault credentialstore.Vault, scope, id string, old, next record) error {
	s := c.Store
	apply := c.Apply[id]
	if apply != nil {
		if err := apply(next.Values); err != nil {
			return errors.Join(err, apply(old.Values))
		}
	}
	next.Revision = old.Revision + 1
	vault.Put(scope, id, next)
	err := s.save(vault)
	if err != nil && apply != nil {
		vault.Put(scope, id, old)
		return errors.Join(err, s.save(vault), apply(old.Values))
	}
	return err
}
