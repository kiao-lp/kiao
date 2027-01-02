package credentialstore

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const (
	AccountPathEnv = "KIAO_CREDENTIALS_PATH"
	LegacyPathEnv  = "KIAO_WORKER_CREDENTIALS_PATH"
)

type Location struct {
	Directory       string
	Root            string
	LegacyDirectory string
	Context         Context
}

func (l Location) InstanceDirectory() string {
	return filepath.Join(l.Directory, "instances", l.Context.RootID)
}

func Locate(root, account, legacy string) (Location, error) {
	root, err := filepath.Abs(root)
	if err != nil {
		return Location{}, err
	}
	root, err = filepath.EvalSymlinks(root)
	if err != nil {
		return Location{}, err
	}
	var base string
	if account == "" || legacy == "" {
		xdg, err := os.UserConfigDir()
		if err != nil {
			return Location{}, err
		}
		base = filepath.Join(xdg, "kiao", "credentials")
	}
	if account == "" {
		account = base
	}
	account, err = ExternalDirectory(root, account)
	if err != nil {
		return Location{}, fmt.Errorf("%s: %w", AccountPathEnv, err)
	}

	rootID := fingerprint(root)
	if legacy == "" {
		legacy, err = physical(filepath.Join(base, rootID))
		if err != nil {
			return Location{}, err
		}
		if inside(root, legacy) {
			legacy = filepath.Join("/var/tmp", LegacyTempPrefix()+rootID)
		}
	}
	legacy, err = ExternalDirectory(root, legacy)
	if err != nil {
		return Location{}, fmt.Errorf("%s: %w", LegacyPathEnv, err)
	}
	return Location{account, root, legacy, Context{rootID, LegacyScope(legacy)}}, nil
}

func LegacyTempPrefix() string { return fmt.Sprintf("kiao-credentials-%d-", os.Geteuid()) }

func LegacyScope(directory string) string { return "legacy:" + fingerprint(directory) }

func fingerprint(path string) string {
	sum := sha256.Sum256([]byte(path))
	return fmt.Sprintf("%x", sum[:16])
}

func physical(path string) (string, error) {
	resolved, err := filepath.EvalSymlinks(path)
	if errors.Is(err, os.ErrNotExist) {
		if _, linkErr := os.Lstat(path); !errors.Is(linkErr, os.ErrNotExist) {
			return "", fmt.Errorf("cannot resolve directory %s", path)
		}
		parent, err := physical(filepath.Dir(path))
		return filepath.Join(parent, filepath.Base(path)), err
	}
	return resolved, err
}

func inside(root, path string) bool {
	rel, err := filepath.Rel(root, path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// ExternalDirectory resolves symlinks before a caller creates or accesses private state.
func ExternalDirectory(root, dir string) (string, error) {
	if !filepath.IsAbs(dir) {
		return "", errors.New("expected an absolute directory")
	}
	root, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", err
	}
	dir, err = physical(filepath.Clean(dir))
	if err != nil {
		return "", err
	}
	if inside(root, dir) || inside(dir, root) {
		return "", errors.New("choose a dedicated directory outside the DCMS root")
	}
	return dir, nil
}
