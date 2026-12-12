// Package credentialstore defines the versioned file format read by co-located KIAO services.
package credentialstore

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
)

const (
	Hybridflow      = "KIAO_WORKER_HYBRIDFLOW"
	ResourceManager = "KIAO_AGENTIC_RESOURCE_MANAGER"
	LegacyFilename  = "credentials.json"
	Filename        = "account.json"
)

// A new key provider can retain this ID to open installations written with the bootstrap key.
const bootstrapKeyID = "bootstrap-v1"

type Values struct {
	User         string `json:"user,omitempty"`
	URL          string `json:"url,omitempty"`
	Secret       string `json:"secret,omitempty"`
	HostKey      string `json:"hostKey,omitempty"`
	AllowGitPush bool   `json:"allowGitPush,omitempty"`
}

type Usage string

// ScriptSecret is the only usage that permits releasing a value to a System Script.
const ScriptSecret Usage = "script-secret"

type Record struct {
	Values
	Usage    Usage  `json:"usage,omitempty"`
	Tested   bool   `json:"tested,omitempty"`
	Revision uint64 `json:"revision"`
	Seed     bool   `json:"seed,omitempty"`
}

type envelope struct {
	Version int    `json:"version"`
	Key     string `json:"key"`
	Data    []byte `json:"data"`
}

func aead() cipher.AEAD {
	key := sha256.Sum256([]byte("kiao/worker/credential-store/bootstrap/v1"))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		panic(err)
	}
	gcm, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		panic(err)
	}
	return gcm
}

func readPrivateFile(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("credential store must be a private regular file (0600)")
	}
	return os.ReadFile(path)
}

func decode(b []byte, version int, dst any) error {
	var e envelope
	if json.Unmarshal(b, &e) != nil || e.Version != version || e.Key != bootstrapKeyID {
		return errors.New("unsupported or damaged credential store")
	}
	data, err := aead().Open(nil, nil, e.Data, associatedData(e.Version, e.Key))
	if err != nil {
		return errors.New("credential store authentication failed")
	}
	if json.Unmarshal(data, dst) != nil {
		return errors.New("invalid credential store contents")
	}
	return nil
}

func encode(version int, contents any) ([]byte, error) {
	data, err := json.Marshal(contents)
	if err != nil {
		return nil, err
	}
	return json.Marshal(envelope{version, bootstrapKeyID, aead().Seal(nil, nil, data, associatedData(version, bootstrapKeyID))})
}

func associatedData(version int, key string) []byte {
	if version == 1 {
		return []byte(key)
	}
	return fmt.Appendf(nil, "%d:%s", version, key)
}

// ReadLegacy returns a fingerprint of the encrypted file for resumable imports.
func ReadLegacy(path string) (map[string]Record, string, error) {
	b, err := readPrivateFile(path)
	if err != nil {
		return nil, "", err
	}
	var entries map[string]Record
	if err := decode(b, 1, &entries); err != nil {
		return nil, "", err
	}
	if entries == nil {
		return nil, "", errors.New("invalid legacy credential store contents")
	}
	return entries, fmt.Sprintf("%x", sha256.Sum256(b)), nil
}

func EncodeLegacy(entries map[string]Record) ([]byte, error) {
	return encode(1, entries)
}

// ServiceURL accepts a service origin and optional API path. Authentication belongs in Secret.
func ServiceURL(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil || u.ForceQuery || u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("enter an HTTP or HTTPS URL without embedded credentials, query or fragment")
	}
	return u, nil
}
