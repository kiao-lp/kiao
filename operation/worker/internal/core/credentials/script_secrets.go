package credentials

import (
	"errors"
	"fmt"
	"regexp"
	"strings"

	"kiao/credentialstore"
	faults "kiao/worker/internal/core/errors"
)

// A project can request a name and scope. Only an owner edit can designate the
// supplied value as a script secret, in the same vault record as that value.
func (r Requirement) canDesignateScriptSecret(old record) bool {
	return r.projectID != "" && (old.Usage == "" || old.Usage == credentialstore.ScriptSecret)
}

// Project secrets can be multiline. Reject private key files pasted into that
// field, including keys saved as ordinary project values by an older worker.
var privateKeyHeader = regexp.MustCompile(`(?m)^[ \t]*(?:-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|---- BEGIN SSH2 (?:ENCRYPTED )?PRIVATE KEY ----|PuTTY-User-Key-File-[0-9]+:)`)

const sshScriptGuidance = "SSH private keys are reserved for worker-managed SSH operations. Use the worker's Git integration for repository access."
const internalScriptGuidance = "direct access is denied. Use the configured worker service or tool for this credential"

func (r Requirement) scriptUsage(old record, p Patch) (credentialstore.Usage, error) {
	usage := old.Usage
	if p.AllowSystemScripts != nil {
		if !r.canDesignateScriptSecret(old) {
			return "", faults.Invalid("Only a project script secret can be authorized for Hybridflow scripts.")
		}
		if !*p.AllowSystemScripts {
			return "", nil
		}
		if usage != credentialstore.ScriptSecret && (p.Secret == nil || *p.Secret == "") {
			return "", faults.Invalid("Enter the script secret value when authorizing Hybridflow scripts.")
		}
		usage = credentialstore.ScriptSecret
	}
	if usage == credentialstore.ScriptSecret && p.Secret != nil && privateKeyHeader.MatchString(*p.Secret) {
		return "", faults.Invalid(sshScriptGuidance)
	}
	return usage, nil
}

// ScriptSecrets resolves references for one script attempt from a consistent
// vault snapshot. Cards with no project references need no vault or manifest.
type ScriptSecrets struct {
	store    *Store
	snapshot *Snapshot
	manifest ProjectManifest
}

func (s *Store) ScriptSecrets() *ScriptSecrets { return &ScriptSecrets{store: s} }

func (s *ScriptSecrets) Resolve(id, field string) (string, error) {
	if !strings.HasPrefix(id, ProjectPrefix) {
		if field == "url" || field == "user" {
			return "", errors.New("this field belongs to a worker integration. Put a public URL or user name in a board or workflow value")
		}
		if strings.HasPrefix(id, GitPrefix) {
			return "", errors.New(sshScriptGuidance)
		}
		return "", errors.New(internalScriptGuidance)
	}
	if field != "secret" {
		return "", errors.New("a project script secret only provides the secret field")
	}
	if s.store == nil {
		return "", errors.New("the Credential Store is unavailable")
	}
	if s.snapshot == nil {
		manifest, err := s.store.ProjectManifest()
		if err != nil {
			return "", err
		}
		snapshot, err := s.store.Snapshot()
		if err != nil {
			return "", fmt.Errorf("could not read the Credential Store: %w", err)
		}
		s.manifest, s.snapshot = manifest, &snapshot
	}
	req, ok := s.manifest.find(id)
	if !ok {
		return "", fmt.Errorf("declare the project script secret in %s", ProjectManifestFile)
	}
	entry, _ := s.snapshot.vault.Get(req.storageScope(s.snapshot.vault, s.snapshot.context), id)
	if !req.canDesignateScriptSecret(entry) {
		return "", errors.New(internalScriptGuidance)
	}
	if privateKeyHeader.MatchString(entry.Secret) {
		return "", errors.New(sshScriptGuidance)
	}
	if entry.Usage != credentialstore.ScriptSecret || entry.Secret == "" {
		return "", errors.New("a saved value and the owner's grant are required. Enter a dedicated script secret and authorize Hybridflow scripts in Tools → Credential Store")
	}
	return entry.Secret, nil
}
