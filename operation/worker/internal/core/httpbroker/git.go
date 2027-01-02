package httpbroker

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

var fullCommit = regexp.MustCompile(`^([0-9a-f]{40}|[0-9a-f]{64})$`)
var semver = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-((0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(\.(0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*))?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$`)

type limitedBuffer struct {
	buf   bytes.Buffer
	limit int
}

func (w *limitedBuffer) Write(p []byte) (int, error) {
	if len(p) > w.limit-w.buf.Len() {
		return 0, fmt.Errorf("Git output exceeds %d bytes", w.limit)
	}
	return w.buf.Write(p)
}

type gitReader struct {
	dir   string
	env   []string
	files map[string]string
}

func (r *gitReader) git(limit int, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = r.dir
	cmd.Env = r.env
	out := &limitedBuffer{limit: limit}
	cmd.Stdout = out
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("git %s: %w", args[0], err)
	}
	return out.buf.Bytes(), nil
}

func (r *gitReader) read(name string) ([]byte, error) {
	oid := r.files[name]
	if oid == "" {
		return nil, fmt.Errorf("missing regular Git blob %q", name)
	}
	b, err := r.git(maxFile, "cat-file", "blob", oid)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", name, err)
	}
	return b, nil
}

// Read trees in a neutral Git directory. Source repo configuration, checkout filters,
// hooks, replacement refs and promisor remotes have no role in reading these objects.
func openGit(repo, commit, temp string) (*gitReader, error) {
	if !fullCommit.MatchString(commit) {
		return nil, fmt.Errorf("expected full lowercase Git commit ID")
	}
	repo, err := filepath.Abs(repo)
	if err != nil {
		return nil, err
	}
	env := []string{
		"PATH=" + os.Getenv("PATH"), "LC_ALL=C", "GIT_CONFIG_NOSYSTEM=1",
		"GIT_CONFIG_GLOBAL=/dev/null", "GIT_NO_REPLACE_OBJECTS=1", "GIT_ALLOW_PROTOCOL=",
		"GIT_TERMINAL_PROMPT=0",
	}
	r := &gitReader{dir: repo, env: env, files: map[string]string{}}
	// The supplied directory can be one of several integrations in the same
	// repository. Select its committed subtree before enumerating any blobs.
	prefix, err := r.git(8192, "rev-parse", "--show-prefix")
	if err != nil {
		return nil, err
	}
	obj, err := r.git(8192, "rev-parse", "--path-format=absolute", "--git-path", "objects")
	if err != nil {
		return nil, err
	}
	objectDir := strings.TrimSuffix(string(obj), "\n")
	if !filepath.IsAbs(objectDir) {
		return nil, fmt.Errorf("Git object directory must be absolute")
	}
	r.dir = temp
	format := "sha1"
	if len(commit) == 64 {
		format = "sha256"
	}
	if _, err = r.git(1024, "init", "--quiet", "--bare", "--template=", "--object-format="+format, "."); err != nil {
		return nil, err
	}
	r.env = append(r.env, "GIT_DIR="+temp, "GIT_OBJECT_DIRECTORY="+objectDir)
	kind, err := r.git(24, "cat-file", "-t", commit)
	if err != nil || string(kind) != "commit\n" {
		return nil, fmt.Errorf("unknown Git commit %s", commit)
	}
	subtree := commit + ":" + strings.TrimSuffix(string(prefix), "\n")
	tree, err := r.git(maxFile, "ls-tree", "-rz", "--full-tree", subtree)
	if err != nil {
		return nil, err
	}
	for _, entry := range strings.Split(strings.TrimSuffix(string(tree), "\x00"), "\x00") {
		header, name, _ := strings.Cut(entry, "\t")
		fields := strings.Fields(header)
		if len(fields) != 3 {
			return nil, fmt.Errorf("invalid Git tree entry")
		}
		if fields[1] == "blob" && (fields[0] == "100644" || fields[0] == "100755") {
			if _, ok := r.files[name]; ok {
				return nil, fmt.Errorf("ambiguous Git blob %q", name)
			}
			r.files[name] = fields[2]
		}
	}
	return r, nil
}

func packageMetadata(r *gitReader, integration string) error {
	b, err := r.read("apm.yml")
	if err != nil {
		return err
	}
	var apm struct{ Name, Version string }
	decoder := yaml.NewDecoder(bytes.NewReader(b))
	if err = decoder.Decode(&apm); err != nil {
		return err
	}
	currentName, previousName := "managed-"+integration, "courtier-"+integration
	if decoder.Decode(new(any)) != io.EOF ||
		(apm.Name != currentName && apm.Name != previousName) || !semver.MatchString(apm.Version) {
		return fmt.Errorf("expected a single APM package named %s or %s with a semantic version", currentName, previousName)
	}
	skill, err := r.read("SKILL.md")
	if err != nil {
		return err
	}
	skill = bytes.ReplaceAll(skill, []byte("\r\n"), []byte("\n"))
	front, ok := bytes.CutPrefix(skill, []byte("---\n"))
	if !ok {
		return fmt.Errorf("missing skill front matter")
	}
	front, _, ok = bytes.Cut(front, []byte("\n---\n"))
	var meta struct{ Name, Description string }
	if !ok || yaml.Unmarshal(front, &meta) != nil || meta.Name != apm.Name || strings.TrimSpace(meta.Description) == "" {
		return fmt.Errorf("incomplete skill metadata")
	}
	for name := range r.files {
		if strings.HasPrefix(name, "scripts/") {
			return nil
		}
	}
	return fmt.Errorf("missing caller client in scripts/")
}
