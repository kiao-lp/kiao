package containerexec

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"

	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
)

const (
	AttachmentDir   = "/run/kiao/attachments"
	AgentPackageDir = "/run/kiao/agent"
	CodexHelper     = "/run/kiao/worker"
	codexVolumeDir  = "/var/tmp"
	codexUserLabel  = "kiao.codex.user"
)

// Constructed by the turn engine from the pinned publication and conversation.
// These paths are never taken from a tool request or an agent's prompt.
type AgentResources struct {
	Harness      string
	Conversation string
	Model        string
	Package      string
	Attachments  []string
	Resume       bool
}

// Pin the complete profile before recording the conversation and check it again
// before preparing a turn, including credentials that may have been revoked.
func (e *Executor) CodexRevision(id string) (string, error) {
	revision, err := e.Revision(id)
	if err != nil {
		return "", err
	}
	p, err := e.profile(id)
	if err != nil {
		return "", err
	}
	if revision != p.revision() {
		return "", errors.New("the container profile changed")
	}
	if err := p.validateCodex(); err != nil {
		return "", err
	}
	for _, g := range p.Channels {
		if err := e.Transports[g.Transport].Check(g); err != nil {
			return "", err
		}
	}
	return revision, nil
}

func (p Profile) supportsCodex() bool {
	return slices.ContainsFunc(p.Channels, func(g Grant) bool { return g.Operation == responsesOperation() })
}

func (p Profile) validateAgent(harness string) error {
	if harness == "codex" {
		return p.validateCodex()
	}
	if !slices.Contains(nativeAgentHarnesses, harness) || !slices.Contains(p.AgentHarnesses, harness) {
		return errors.New("the selected image is not enabled for this harness")
	}
	return nil
}

func (e *Executor) AgentRevision(harness, id string) (string, error) {
	if harness == "codex" {
		return e.CodexRevision(id)
	}
	p, err := e.profile(id)
	if err != nil {
		return "", err
	}
	if err = p.validateAgent(harness); err != nil {
		return "", err
	}
	return p.revision(), nil
}

func (p Profile) validateCodex() error {
	if !p.supportsCodex() {
		return errors.New("the selected profile needs a codex-responses grant")
	}
	// Host authenticator variables have no place in the projected environment.
	for _, name := range p.InheritEnv {
		switch name {
		case "CODEX_API_KEY", "OPENAI_API_KEY", ResponsesCredential, "KIAO_MCP_ACCESS_TOKEN", "KIAO_MCP_TURN_TOKEN", "KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN", "KIAO_HYBRIDFLOW_STORE_SERVICE_TOKEN":
			return errors.New("the Codex profile can inherit only public environment variables")
		}
	}
	return nil
}

func codexVolume(hostRoot, conversation, profileRevision string) string {
	digest := sha256.Sum256([]byte(hostRoot + "\x00" + conversation + "\x00" + profileRevision))
	return "kiao-codex-" + hex.EncodeToString(digest[:])
}

func (i *invocation) prepareAgent(ctx context.Context, hostDir, hostRoot string, p Profile, c *AgentResources) ([]string, error) {
	if err := p.validateAgent(c.Harness); err != nil {
		return nil, err
	}
	if (c.Harness == "codex" && c.Model == "") || c.Conversation == "" {
		return nil, errors.New("incomplete container agent execution grant")
	}
	var args []string
	if c.Package != "" {
		// The sealed APM deployment contains only publication files. Copy it into
		// the qualified execution directory, including on workers with external state.
		target := filepath.Join(i.dir, "agent")
		if err := stageCodexPackage(ctx, c.Package, target); err != nil {
			return nil, err
		}
		args = append(args, "--mount", BindMount(filepath.Join(hostDir, "agent"), AgentPackageDir, true))
	}
	for _, file := range c.Attachments {
		name := filepath.Base(file)
		staged := filepath.Join(i.dir, "attachment-"+name)
		// Only upload IDs resolved by the attachment store reach here. Refuse
		// links and special files even if the stored entry changed since lookup.
		if err := stageCodexFile(file, staged, false); err != nil {
			return nil, err
		}
		args = append(args, "--mount", BindMount(filepath.Join(hostDir, filepath.Base(staged)), filepath.Join(AttachmentDir, name), true))
	}
	name := codexVolume(hostRoot, c.Conversation, p.revision())
	labelPrefix := "kiao.codex"
	if c.Harness != "codex" {
		labelPrefix = "kiao." + c.Harness
		name = strings.Replace(name, "kiao-codex-", "kiao-"+c.Harness+"-", 1)
	}
	if !c.Resume {
		out, err := i.Command(ctx, "volume", "create", "--label", labelPrefix+".conversation="+c.Conversation,
			"--label", codexUserLabel+"="+i.user, name).Output()
		if err != nil || strings.TrimSpace(string(out)) != name {
			return nil, errors.New("could not prepare the agent conversation volume")
		}
	}
	label := `{{with .Labels}}{{index . "` + codexUserLabel + `"}}{{end}}`
	out, err := i.Command(ctx, "volume", "inspect", "--format", label, name).Output()
	if err != nil {
		return nil, errors.New("the container session volume is unavailable")
	}
	switch strings.TrimSpace(string(out)) {
	case "", User:
		// Older volumes contain session files owned by the original fixed UID.
		i.user = User
	case i.user:
	default:
		return nil, errors.New("the DCMS mount owner changed since this container session started. Start a new conversation or restore the directory ownership")
	}
	return append(args, "--mount", "type=volume,source="+name+",target="+codexVolumeDir), nil
}

// The execution directory is private on the host. Files in the read-only bind
// must still be readable by the payload UID when the worker uses a private umask.
func stageCodexPackage(ctx context.Context, source, target string) error {
	return fs.WalkDir(os.DirFS(source), ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		dest := filepath.Join(target, name)
		if entry.IsDir() {
			if err := os.Mkdir(dest, 0755); err != nil {
				return err
			}
			return os.Chmod(dest, 0755)
		}
		if !entry.Type().IsRegular() {
			return errors.New("agent package contains a non-regular file")
		}
		return stageCodexFile(filepath.Join(source, name), dest, true)
	})
}

func stageCodexFile(source, target string, executable bool) error {
	src, err := os.OpenFile(source, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return err
	}
	defer src.Close()
	info, err := src.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return errors.New("only regular files can be staged for Codex")
	}
	mode := fs.FileMode(0444)
	if executable && info.Mode().Perm()&0111 != 0 {
		mode = 0555
	}
	dst, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return err
	}
	_, err = io.Copy(dst, src)
	return errors.Join(err, dst.Chmod(mode), dst.Close())
}
