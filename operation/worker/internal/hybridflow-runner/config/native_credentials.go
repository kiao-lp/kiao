package config

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"kiao/credentialstore"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/filesystem"
	"kiao/worker/internal/core/logging"
)

// CLIs renew their own sessions by replacing a native JSON file. Give them a private
// memory-backed directory, keep sessions/projects in their existing directories, and
// capture renewed credentials in the encrypted store.
type NativeCredentials struct {
	store *credentials.Store
	root  string
	link  string
	homes map[string]nativeHome
	mu    sync.Mutex
	last  map[string]nativeProjection
	stop  context.CancelFunc
	done  chan struct{}
}

type nativeHome struct {
	auth, source, sourceAuth string
	dirs                     []string
}

type nativeProjection struct {
	saved, file [32]byte
}

func HarnessCredential(name string) string { return strings.ToUpper(name) + "_TOKEN" }

func nativeRuntimePrefix(directory string) string {
	sum := sha256.Sum256([]byte(directory))
	return fmt.Sprintf("kiao-harness-%d-%x-", os.Getuid(), sum[:12])
}

func (c *Config) StartNativeCredentials() (*NativeCredentials, error) {
	// Each worker projects its sessions into a private runtime. The link is scoped to
	// its instance so crash recovery and co-located renewal target the right worker.
	instance := c.Credentials.InstanceDirectory()
	prefix := nativeRuntimePrefix(instance)
	base := os.Getenv("KIAO_WORKER_CREDENTIALS_RUNTIME_PATH")
	if base == "" {
		base = "/dev/shm"
	}
	base = filepath.Clean(base)
	if !filepath.IsAbs(base) {
		return nil, errors.New("KIAO_WORKER_CREDENTIALS_RUNTIME_PATH must be absolute")
	}
	if base != "/dev/shm" {
		if err := checkPrivateRuntime(base); err != nil {
			return nil, fmt.Errorf("KIAO_WORKER_CREDENTIALS_RUNTIME_PATH: %w", err)
		}
	}
	root, err := os.MkdirTemp(base, prefix)
	if err != nil {
		return nil, err
	}
	ok := false
	defer func() {
		if !ok {
			os.RemoveAll(root)
		}
	}()
	if _, err := credentialstore.ExternalDirectory(c.DCMSRoot, root); err != nil {
		return nil, err
	}
	if err := checkPrivateRuntime(root); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(instance, 0700); err != nil {
		return nil, err
	}
	link := filepath.Join(instance, "native-runtime")
	previous, err := previousNativeRuntime(link, prefix, c.DCMSRoot)
	if err != nil {
		return nil, err
	}
	var oldLink string
	if previous == "" {
		oldDir := c.Credentials.LegacyDirectory()
		legacyLink := filepath.Join(oldDir, "native-runtime")
		if _, err := os.Lstat(legacyLink); err == nil {
			release, locked, err := filesystem.AcquireLock(filepath.Join(oldDir, "credentials.lock"))
			if err != nil {
				return nil, err
			}
			if locked {
				defer release()
				previous, err = previousNativeRuntime(legacyLink, nativeRuntimePrefix(oldDir), c.DCMSRoot)
				if err != nil {
					return nil, err
				}
				oldLink = legacyLink
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
	}
	n := &NativeCredentials{store: c.Credentials, root: root, link: link, homes: map[string]nativeHome{}, last: map[string]nativeProjection{}, done: make(chan struct{})}
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	xdg, err := os.UserConfigDir()
	if err != nil {
		return nil, err
	}
	type homeSpec struct {
		name, env, source, auth, file string
		dirs                          []string
		disabled                      bool
	}
	codex := os.Getenv("CODEX_HOME")
	if codex == "" {
		codex = filepath.Join(home, ".codex")
	}
	claude := os.Getenv("CLAUDE_CONFIG_DIR")
	if claude == "" {
		claude = filepath.Join(home, ".claude")
	}
	vibe := VibeSourceHome()
	for _, spec := range []homeSpec{
		{"codex", "CODEX_HOME", codex, filepath.Join(codex, "auth.json"), "auth.json", []string{"sessions", "archived_sessions", "log", "skills", "tmp", "shell_snapshots", "memories", "plugins"}, c.CodexDisabled},
		{"claude", "CLAUDE_CONFIG_DIR", claude, c.ClaudeCredentialsPath, ".credentials.json", []string{"projects", "todos", "tasks", "skills", "plugins", "plans"}, c.ClaudeDisabled},
		{"muse", "KIAO_WORKER_MUSE_CONFIG_HOME", filepath.Join(xdg, "muse"), filepath.Join(xdg, "muse", "auth.json"), "auth.json", []string{"skills"}, c.MuseDisabled},
		{"vibe", "", vibe, filepath.Join(vibe, VibeTokensFile), VibeTokensFile, nil, c.VibeDisabled},
	} {
		if spec.disabled {
			continue
		}
		id := HarnessCredential(spec.name)
		dir := filepath.Join(root, spec.name)
		if spec.name == "muse" {
			dir = filepath.Join(dir, "muse")
		}
		h := nativeHome{auth: filepath.Join(dir, spec.file), source: spec.source, sourceAuth: spec.auth, dirs: spec.dirs}
		n.homes[id] = h
		if previous != "" && id != VibeCredential {
			relative, err := filepath.Rel(root, dir)
			if err != nil {
				return nil, err
			}
			if err := syncHarnessSettings(filepath.Join(previous, relative), spec.source); err != nil {
				return nil, err
			}
		}
		envName := ""
		switch spec.name {
		case "claude":
			envName = "CLAUDE_CODE_OAUTH_TOKEN"
		case "codex":
			envName = "CODEX_API_KEY"
		}
		if envName != "" && os.Getenv(envName) != "" {
			if err := c.Credentials.Import(id, credentials.Values{Secret: os.Getenv(envName)}, false); err != nil {
				return nil, err
			}
		}
		if err := c.importNativeSession(id, spec.auth); err != nil {
			return nil, err
		}
		if previous != "" {
			relative, err := filepath.Rel(root, h.auth)
			if err != nil {
				return nil, err
			}
			if err := n.recoverSession(id, filepath.Join(previous, relative)); err != nil {
				return nil, err
			}
		}
		if err := n.EnsureHome(id); err != nil {
			return nil, err
		}
		switch spec.name {
		case "muse":
			dir = filepath.Dir(dir)
		case "claude":
			c.ClaudeCredentialsPath = h.auth
		case "vibe":
			// Each Vibe process receives its own VIBE_HOME. Keep the source for model settings.
			continue
		}
		if err = os.Setenv(spec.env, dir); err != nil {
			return nil, err
		}
	}
	if err := os.Setenv("KIAO_WORKER_NATIVE_CREDENTIALS", "1"); err != nil {
		return nil, err
	}
	pending := link + ".new"
	if err := os.Remove(pending); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if err := os.Symlink(root, pending); err != nil {
		return nil, err
	}
	if err := os.Rename(pending, link); err != nil {
		return nil, err
	}
	if oldLink != "" {
		os.Remove(oldLink)
	}
	if previous != "" {
		os.RemoveAll(previous)
	}
	ctx, stop := context.WithCancel(context.Background())
	n.stop = stop
	go func() {
		defer close(n.done)
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				for id := range n.homes {
					if err := n.capture(id, false); err != nil {
						logging.LogMain.Warn("could not persist a renewed harness credential", "entry", id)
					}
				}
			}
		}
	}()
	ok = true
	c.Native = n
	return n, nil
}

// Recovery also accepts the private tmpfs directory used before a change of service configuration.
func previousNativeRuntime(link, prefix, dcmsRoot string) (string, error) {
	path, err := os.Readlink(link)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if !filepath.IsAbs(path) || filepath.Clean(path) != path || !strings.HasPrefix(filepath.Base(path), prefix) {
		return "", errors.New("unrecognized native credential runtime link")
	}
	if err := checkPrivateRuntime(path); errors.Is(err, os.ErrNotExist) {
		return "", nil
	} else if err != nil {
		return "", err
	}
	return credentialstore.ExternalDirectory(dcmsRoot, path)
}

// WithCodexSessionAlias makes a retired runtime's session paths readable while
// Codex resolves them. The temporary directory contains only a link to the journals.
func (n *NativeCredentials) WithCodexSessionAlias(home string, resume func() error) error {
	root := filepath.Dir(home)
	prefix := nativeRuntimePrefix(n.store.InstanceDirectory())
	if !filepath.IsAbs(home) || filepath.Clean(home) != home || filepath.Base(home) != "codex" ||
		!strings.HasPrefix(filepath.Base(root), prefix) {
		return errors.New("unrecognized Codex session runtime")
	}
	base := filepath.Dir(root)
	if base != "/dev/shm" {
		if err := checkPrivateRuntime(base); err != nil {
			return err
		}
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	stage, err := os.MkdirTemp(base, prefix)
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	stagedHome := filepath.Join(stage, "codex")
	if err := os.Mkdir(stagedHome, 0700); err != nil {
		return err
	}
	source := n.homes[HarnessCredential("codex")].source
	if err := os.Symlink(filepath.Join(source, "sessions"), filepath.Join(stagedHome, "sessions")); err != nil {
		return err
	}
	if err := os.Rename(stage, root); err != nil {
		return err
	}
	defer os.RemoveAll(root)
	return resume()
}

func linkHarnessConfig(source, dest, auth string, persistentDirs []string) error {
	children, err := os.ReadDir(source)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	for _, child := range children {
		if child.Name() == auth {
			continue
		}
		if err := os.Symlink(filepath.Join(source, child.Name()), filepath.Join(dest, child.Name())); err != nil {
			return err
		}
	}
	for _, name := range persistentDirs {
		if _, err := os.Lstat(filepath.Join(dest, name)); errors.Is(err, os.ErrNotExist) {
			if err := os.MkdirAll(filepath.Join(source, name), 0700); err != nil {
				return err
			}
			if err := os.Symlink(filepath.Join(source, name), filepath.Join(dest, name)); err != nil {
				return err
			}
		}
	}
	return nil
}

func (c *Config) importNativeSession(id, path string) error {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	raw, ok := nativeJSON(id, data)
	if !ok {
		return nil
	}
	session := credentials.Values{Secret: raw}
	var old credentials.Values
	if id == VibeCredential {
		old = c.Credentials.Values(id)
	}
	// An existing browser session supersedes a legacy key. An explicit
	// clear is an empty record, which Import leaves untouched.
	if old.Secret != "" && !HasVibeSession(old.Secret) {
		err = c.Credentials.ReplaceIfCurrent(id, old, session)
	} else {
		err = c.Credentials.Import(id, session, false)
	}
	if err != nil {
		return err
	}
	if rel, err := filepath.Rel(c.StatePath, path); err == nil && filepath.IsLocal(rel) && c.Credentials.Values(id).Secret == raw {
		if current, err := os.ReadFile(path); err == nil && bytes.Equal(data, current) {
			return os.Remove(path)
		}
	}
	return nil
}

func nativeJSON(id string, data []byte) (string, bool) {
	var compact bytes.Buffer
	if len(data) > 256<<10 || json.Compact(&compact, data) != nil || !strings.HasPrefix(compact.String(), "{") || compact.String() == "{}" {
		return "", false
	}
	raw := compact.String()
	if id == VibeCredential && !HasVibeSession(raw) {
		return "", false
	}
	return raw, true
}

func (n *NativeCredentials) write(id, path, secret string) error {
	_, session := nativeJSON(id, []byte(secret))
	if secret == "" || (!session && (id == "CLAUDE_TOKEN" || id == VibeCredential)) {
		// Claude's opaque setup token and legacy Vibe keys have no native session.
		err := os.Remove(path)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		n.last[id] = nativeProjection{sha256.Sum256([]byte(secret)), sha256.Sum256(nil)}
		return n.mark(path, secret, nil)
	}
	raw := []byte(secret)
	if !session {
		var value any
		switch id {
		case "CODEX_TOKEN":
			value = map[string]string{"auth_mode": "apikey", "OPENAI_API_KEY": secret}
		case "MUSE_TOKEN":
			value = map[string]any{"schema_version": 1, "providers": map[string]any{"meta": map[string]string{"api_key": secret}}}
		default:
			return fmt.Errorf("use the harness API-key login to set this credential")
		}
		raw, _ = json.Marshal(value)
	}
	if err := filesystem.WriteFileAtomic(path, raw, 0600); err != nil {
		return err
	}
	n.last[id] = nativeProjection{sha256.Sum256([]byte(secret)), sha256.Sum256(raw)}
	return n.mark(path, secret, raw)
}

// Native settings written by atomically replacing a symlink (or created for the first time)
// belong to the original CLI home. Sessions, plugins and skills already share directories.
func syncHarnessSettings(runtime, source string) error {
	children, err := os.ReadDir(runtime)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, child := range children {
		name := child.Name()
		if !child.Type().IsRegular() {
			continue
		}
		switch name {
		case "config.toml", "settings.json", "settings.local.json", ".claude.json", "CLAUDE.md",
			"AGENTS.md", "history.jsonl", "models_cache.json", "version.json", "trust.json":
		default:
			if !strings.HasSuffix(name, ".sqlite") && !strings.HasSuffix(name, ".sqlite-wal") && !strings.HasSuffix(name, ".sqlite-shm") {
				continue
			}
		}
		info, err := child.Info()
		if err != nil {
			return err
		}
		dest := filepath.Join(source, name)
		if target, err := os.Stat(dest); err == nil && target.ModTime().After(info.ModTime()) {
			continue
		}
		f, err := os.Open(filepath.Join(runtime, name))
		if err != nil {
			return err
		}
		err = filesystem.WriteStreamAtomic(dest, f, 0600)
		f.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

// A crash can fall between a CLI rotating its refresh token and the next poll. Match both
// the last projected file and the vault value before adopting that pending rotation.
func (n *NativeCredentials) mark(path, secret string, data []byte) error {
	marker := fmt.Sprintf("%x %x", sha256.Sum256([]byte(secret)), sha256.Sum256(data))
	return filesystem.WriteFileAtomic(path+".kiao-revision", []byte(marker), 0600)
}

func (n *NativeCredentials) recoverSession(id, path string) error {
	marker, err := os.ReadFile(path + ".kiao-revision")
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	v := n.store.Values(id)
	before, projected, _ := strings.Cut(string(marker), " ")
	if fmt.Sprintf("%x", sha256.Sum256([]byte(v.Secret))) != before || fmt.Sprintf("%x", sha256.Sum256(data)) == projected {
		return nil
	}
	if raw, ok := nativeJSON(id, data); ok {
		return n.store.ReplaceIfCurrent(id, v, credentials.Values{Secret: raw})
	}
	return nil
}

// HasHome reports whether the harness has a projected native home.
func (n *NativeCredentials) HasHome(id string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	_, ok := n.homes[id]
	return ok
}

// EnsureHome restores a missing or stale CLI home from the account vault. A CLI can
// also remove its auth file during sign-in, so an unchanged projection is left alone.
func (n *NativeCredentials) EnsureHome(id string) error {
	return n.store.WithValues(id, func(v credentials.Values) error {
		return n.project(id, v.Secret, false)
	})
}

func (n *NativeCredentials) Apply(id string, v credentials.Values) error {
	return n.project(id, v.Secret, true)
}

func (n *NativeCredentials) project(id, secret string, replace bool) error {
	n.mu.Lock()
	defer n.mu.Unlock()
	h, ok := n.homes[id]
	if !ok {
		return errors.New("harness credential is unavailable")
	}
	if err := checkPrivateRuntime(n.root); errors.Is(err, os.ErrNotExist) {
		if err := os.Mkdir(n.root, 0700); err != nil {
			return err
		}
		if err := checkPrivateRuntime(n.root); err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	dir := filepath.Dir(h.auth)
	if info, err := os.Lstat(dir); err == nil {
		if !info.IsDir() {
			return fmt.Errorf("invalid native credential directory %s", dir)
		}
		if replace || n.last[id].saved != sha256.Sum256([]byte(secret)) {
			return n.write(id, h.auth, secret)
		}
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}

	// Publish the configuration links and the auth file together. A failed restore can be retried.
	parent := filepath.Dir(dir)
	if err := os.MkdirAll(parent, 0700); err != nil {
		return err
	}
	stage, err := os.MkdirTemp(parent, ".session-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	file := filepath.Base(h.auth)
	if id == VibeCredential {
		if err := WriteVibeMechanism(stage); err != nil {
			return err
		}
	} else if err := linkHarnessConfig(h.source, stage, file, h.dirs); err != nil {
		return err
	}
	if err := n.write(id, filepath.Join(stage, file), secret); err != nil {
		return err
	}
	return os.Rename(stage, dir)
}

func (n *NativeCredentials) Capture(name string) error {
	return n.capture(HarnessCredential(name), true)
}

func (n *NativeCredentials) capture(id string, required bool) error {
	// Serialize with a manual update. Never hold the native lock while acquiring the store lock.
	before := n.store.Values(id)
	path := n.homes[id].auth
	n.mu.Lock()
	err := checkPrivateRuntime(n.root)
	var data []byte
	if err == nil {
		data, err = os.ReadFile(path)
	}
	if errors.Is(err, os.ErrNotExist) && !required {
		n.mu.Unlock()
		return n.EnsureHome(id)
	}
	if err != nil {
		n.mu.Unlock()
		return err
	}
	digest := sha256.Sum256(data)
	last := n.last[id]
	n.mu.Unlock()
	if last.saved != sha256.Sum256([]byte(before.Secret)) {
		if required {
			return errors.New("the saved harness credential changed during sign-in")
		}
		return n.EnsureHome(id)
	}
	if digest == last.file && !required {
		return nil
	}
	value, ok := nativeJSON(id, data)
	if !ok {
		return errors.New("the harness did not produce a usable credential")
	}
	if err := n.store.ReplaceIfCurrent(id, before, credentials.Values{Secret: value}); err != nil {
		return err
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	// A simultaneous manual save may already have replaced this file.
	current, err := os.ReadFile(path)
	if err == nil && sha256.Sum256(current) == digest {
		n.last[id] = nativeProjection{sha256.Sum256([]byte(value)), digest}
		return n.mark(path, value, data)
	}
	return nil
}

func (n *NativeCredentials) Close() {
	n.stop()
	<-n.done
	for id := range n.homes {
		if err := n.capture(id, false); err != nil {
			logging.LogMain.Error("could not save harness credential on shutdown", "entry", id)
			return
		}
	}
	for id, h := range n.homes {
		if id == VibeCredential {
			continue
		}
		if err := syncHarnessSettings(filepath.Dir(h.auth), h.source); err != nil {
			logging.LogMain.Error("could not persist harness settings on shutdown", "error", err)
			return
		}
	}
	os.Remove(n.link)
	os.RemoveAll(n.root)
}

func (n *NativeCredentials) Directory() string { return n.root }

// Original homes can sit in a store granted as a workspace. Protect their
// linked session directories too, including links into another mount root.
func (n *NativeCredentials) PrivatePaths() []string {
	paths := []string{n.root}
	for _, h := range n.homes {
		paths = append(paths, h.source, h.sourceAuth, filepath.Join(h.source, filepath.Base(h.auth)))
		for _, d := range h.dirs {
			paths = append(paths, filepath.Join(h.source, d))
		}
	}
	return paths
}

// ClaudeSetupToken is an opaque manually supplied token. The CLI manages native OAuth sessions in its own file.
func (c *Config) ClaudeSetupToken() string {
	if c == nil || c.Credentials == nil {
		return ""
	}
	value := c.Credentials.Values(HarnessCredential("claude")).Secret
	if strings.HasPrefix(strings.TrimSpace(value), "{") {
		return ""
	}
	return value
}
