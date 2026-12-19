package config

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"

	"kiao/credentialstore"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/filesystem"
)

// MigrateCredentials runs under the instance state lock after legacy harness-state adoption.
// Each source is retired only after its replacement has been encrypted and synced.
func (c *Config) MigrateCredentials() error {
	if err := c.ImportServiceCredentials(); err != nil {
		return err
	}
	return c.Credentials.Migrate("worker-credentials-v1", c.migrateLegacyCredentials)
}

// ImportServiceCredentials is also used when a deployment retires its worker environment file.
func (c *Config) ImportServiceCredentials() error {
	s := c.Credentials
	for _, service := range []struct {
		id        string
		value     credentials.Values
		ephemeral bool
	}{
		{credentials.Hybridflow, credentials.Values{URL: c.HybridflowURL, Secret: c.HybridflowToken}, c.HybridflowEphemeral},
		{credentials.ResourceManager, credentials.Values{URL: c.AgenticURL, Secret: c.AgenticToken}, c.AgenticEphemeral},
	} {
		// A malformed bootstrap URL must still allow the owner to open the panel and repair it.
		if _, err := credentialstore.ServiceURL(service.value.URL); err != nil {
			service.value.URL = ""
		}
		if service.ephemeral {
			s.SetLaunch(service.id, service.value)
			continue
		}
		if err := s.Import(service.id, service.value, true); err != nil {
			return err
		}
	}
	return nil
}

func (c *Config) migrateLegacyCredentials() error {
	s := c.Credentials
	if err := c.migrateAtlassian(); err != nil {
		return err
	}
	dir := filepath.Join(c.StatePath, "harness-secrets")
	items, err := os.ReadDir(dir)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	for _, item := range items {
		if !item.Type().IsRegular() || !credentials.NamedID.MatchString(item.Name()) {
			continue
		}
		path := filepath.Join(dir, item.Name())
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if err = s.AdoptLegacy(credentials.PiPrefix+item.Name(), credentials.Values{Secret: strings.TrimSpace(string(b))}, true); err != nil {
			return err
		}
		if err = os.Remove(path); err != nil {
			return err
		}
	}
	// A profile may refer to a missing value. Preserve its reference and let the panel fill it.
	doc, err := c.piEnvironmentRefs()
	if err != nil {
		return err
	}
	for _, name := range doc {
		if err := s.AdoptLegacy(credentials.PiEnvPrefix+name, credentials.Values{Secret: os.Getenv(name)}, false); err != nil {
			return err
		}
	}
	return c.migrateGit()
}

func (c *Config) piEnvironmentRefs() ([]string, error) {
	b, err := os.ReadFile(filepath.Join(c.StatePath, "harness-profiles.json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var doc struct {
		Profiles []struct{ Connections []struct{ SecretRef string } }
	}
	if json.Unmarshal(b, &doc) != nil {
		return nil, errors.New("cannot read Pi profile references for credential migration")
	}
	var names []string
	for _, p := range doc.Profiles {
		for _, conn := range p.Connections {
			if name, ok := strings.CutPrefix(conn.SecretRef, "env:"); ok && credentials.EnvName.MatchString(name) {
				names = append(names, name)
			}
		}
	}
	return names, nil
}

func (c *Config) migrateAtlassian() error {
	path := filepath.Join(c.StatePath, AtlassianConfigFile)
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var doc map[string]json.RawMessage
	if json.Unmarshal(b, &doc) != nil || doc == nil {
		return errors.New("cannot migrate atlassian.json: expected an object")
	}
	changed := false
	for name, id := range map[string]string{"bitbucket": credentials.Bitbucket, "confluence": credentials.Confluence} {
		raw, ok := doc[name]
		if !ok {
			continue
		}
		var fields map[string]json.RawMessage
		if json.Unmarshal(raw, &fields) != nil {
			return fmt.Errorf("cannot migrate %s in atlassian.json", name)
		}
		var v credentials.Values
		for field, dest := range map[string]*string{"email": &v.User, "token": &v.Secret, "url": &v.URL} {
			if raw, ok := fields[field]; ok {
				if json.Unmarshal(raw, dest) != nil {
					return fmt.Errorf("expected a string for %s.%s in atlassian.json", name, field)
				}
				delete(fields, field)
				changed = true
			}
		}
		if err := c.Credentials.AdoptLegacy(id, v, true); err != nil {
			return err
		}
		doc[name], err = json.Marshal(fields)
		if err != nil {
			return err
		}
	}
	if !changed {
		return nil
	}
	b, err = json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return err
	}
	return filesystem.WriteFileAtomic(path, append(b, '\n'), 0600)
}

// Existing Git remotes can select a custom IdentityFile through an SSH Host block.
// ssh -G resolves that configuration locally without opening a network connection.
func gitIdentityFiles(root, home string) map[string]bool {
	files := map[string]bool{}
	remotes, _ := exec.Command("git", "-C", root, "remote", "-v").Output()
	hosts := map[string]bool{}
	for _, line := range strings.Split(string(remotes), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		raw := fields[1]
		var host string
		if u, err := url.Parse(raw); err == nil && u.Scheme == "ssh" {
			host = u.Hostname()
			if u.User != nil {
				host = u.User.Username() + "@" + host
			}
		} else if before, _, ok := strings.Cut(raw, ":"); ok && !strings.Contains(raw, "://") && !strings.Contains(before, "/") {
			host = before
		}
		if host == "" || hosts[host] {
			continue
		}
		hosts[host] = true
		output, err := exec.Command("ssh", "-G", "--", host).Output()
		if err != nil {
			continue
		}
		for _, setting := range strings.Split(string(output), "\n") {
			path, ok := strings.CutPrefix(setting, "identityfile ")
			if !ok {
				continue
			}
			if rel, ok := strings.CutPrefix(path, "~/"); ok {
				path = filepath.Join(home, rel)
			}
			if filepath.IsAbs(path) {
				files[filepath.Clean(path)] = true
			}
		}
	}
	return files
}

func (c *Config) migrateGit() error {
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	dir := os.Getenv("KIAO_WORKER_GIT_SSH_DIRECTORY")
	dedicated := dir != ""
	files := map[string]bool{}
	if !dedicated {
		dir = filepath.Join(home, ".ssh")
		files = gitIdentityFiles(c.DCMSRoot, home)
	}
	entries, err := os.ReadDir(dir)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	for _, entry := range entries {
		name := entry.Name()
		if strings.HasSuffix(name, ".pub") {
			continue
		}
		// Shared SSH homes can hold unrelated administration keys. Import Git-named
		// identities and OpenSSH defaults there, or all keys in an explicitly dedicated directory.
		gitName := strings.ToLower(name)
		gitNamed := strings.Contains(gitName, "git") || strings.Contains(gitName, "bitbucket")
		standard := slices.Contains([]string{"id_ed25519", "id_ed25519_sk", "id_rsa", "id_ecdsa", "id_ecdsa_sk", "id_dsa"}, name)
		if dedicated || gitNamed || standard {
			files[filepath.Join(dir, name)] = true
		}
	}
	names := map[string]bool{}
	for _, path := range slices.Sorted(maps.Keys(files)) {
		info, err := os.Stat(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() || info.Size() > 128<<10 {
			continue
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		first, _, _ := strings.Cut(string(data), "\n")
		if !strings.HasPrefix(first, "-----BEGIN ") || !strings.HasSuffix(strings.TrimSpace(first), "PRIVATE KEY-----") {
			continue
		}
		name := filepath.Base(path)
		if !credentials.NamedID.MatchString(name) || names[name] {
			digest := sha256.Sum256([]byte(path))
			name = fmt.Sprintf("identity-%x", digest[:8])
		}
		names[name] = true
		if err := c.Credentials.AdoptLegacy(credentials.GitPrefix+name, credentials.Values{Secret: string(data)}, false); err != nil {
			return err
		}
	}
	return nil
}
