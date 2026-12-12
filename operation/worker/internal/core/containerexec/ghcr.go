package containerexec

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"

	"kiao/worker/internal/core/credentials"
)

const GHCRPushTransport = "ghcr-push"

var ghcrTag = regexp.MustCompile(`^` + credentials.GHCRRepository + `:[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$`)

// GHCRPush publishes an already-tagged image through the execution's qualified engine.
type GHCRPush struct {
	Store   *credentials.Store
	command func(context.Context, ...string) *exec.Cmd
	private string
}

func (p GHCRPush) binding(g Grant) (credentials.Values, error) {
	if g.Destination != credentials.GHCRRegistry || g.Method != "PUSH" || !ghcrTag.MatchString(g.Resource) {
		return credentials.Values{}, errors.New("ghcr-push requires https://ghcr.io, PUSH and an exact /owner/image:tag")
	}
	name, ok := strings.CutPrefix(g.Credential, credentials.GHCRPrefix)
	if !ok || !credentials.NamedID.MatchString(name) || p.Store == nil {
		return credentials.Values{}, errors.New("ghcr-push requires a GHCR publishing credential")
	}
	v := p.Store.Values(g.Credential)
	repo, _, _ := strings.Cut(g.Resource, ":")
	if v.URL != credentials.GHCRRegistry+repo || v.User == "" || strings.ContainsAny(v.User, ":\r\n\x00") ||
		v.Secret == "" || strings.ContainsAny(v.Secret, "\r\n\x00") {
		return credentials.Values{}, errors.New("ghcr-push requires a saved GHCR login and token for the destination repository")
	}
	return v, nil
}

func (p GHCRPush) Check(g Grant) error {
	_, err := p.binding(g)
	return err
}

func (p GHCRPush) Execute(ctx context.Context, g Grant, _ io.Reader, out io.Writer) error {
	v, err := p.binding(g)
	if err != nil {
		return err
	}
	dir, err := os.MkdirTemp(p.private, "ghcr-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	auth := base64.StdEncoding.EncodeToString([]byte(v.User + ":" + v.Secret))
	config, err := json.Marshal(map[string]any{"auths": map[string]any{"ghcr.io": map[string]string{"auth": auth}}})
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(dir, "config.json"), config, 0600); err != nil {
		return err
	}
	ref := "ghcr.io" + g.Resource
	// Docker output can include values returned by the registry. Return only the approved reference.
	if err := p.command(ctx, "--config", dir, "image", "push", ref).Run(); err != nil {
		return err
	}
	return json.NewEncoder(out).Encode(struct {
		Image string `json:"image"`
	}{ref})
}
