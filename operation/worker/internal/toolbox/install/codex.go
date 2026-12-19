package install

import (
	"context"
	"fmt"
	"io"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// codexReleases is where OpenAI publishes the CLI. `latest` redirects to the current tag, and every
// release carries a codex-package_SHA256SUMS listing a digest per asset — the same arrangement
// nodejs.org's SHASUMS256.txt has, and read by the same helper.
const codexReleases = "https://github.com/openai/codex/releases"

// codexChecksums is the asset that lists the others' digests.
const codexChecksums = "codex-package_SHA256SUMS"

// installCodexCLI unpacks the Codex package as <prefix>/codex and links <prefix>/bin/codex into it.
func (in *installer) installCodexCLI(recipe toolcatalog.Recipe) (string, error) {
	target, ok := CodexTarget()
	if !ok {
		return "", fmt.Errorf("no Codex build is published for this machine")
	}

	tag := recipe.Version
	if tag == "" || tag == "latest" {
		resolved, err := in.latestCodexTag(context.Background())
		if err != nil {
			return "", err
		}
		tag = resolved
		in.log.printf("the current Codex release is %s", tag)
	} else if !strings.HasPrefix(tag, "rust-v") {
		// Preinstall pins are ordinary versions (codex-cli@0.162.1); release URLs use rust-v.
		tag = "rust-v" + strings.TrimPrefix(tag, "v")
	}
	if !validHarnessVersion(strings.TrimPrefix(tag, "rust-v")) {
		return "", fmt.Errorf("%q is not a Codex release tag", tag)
	}

	base := codexReleases + "/download/" + tag + "/"
	asset := "codex-package-" + target + ".tar.gz"
	sum, err := in.checksumFromSHASUMS(base+codexChecksums, asset)
	if err != nil {
		return "", err
	}
	work, err := os.MkdirTemp(in.cfg.Prefix, ".codex-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(work)
	archive := filepath.Join(work, asset)
	if err := in.download(base+asset, archive, sum); err != nil {
		return "", err
	}
	stage := filepath.Join(work, "codex")
	if err := os.Mkdir(stage, 0o755); err != nil {
		return "", err
	}
	if err := in.run([]string{"tar", "-xzf", archive, "-C", stage}, in.cfg.Prefix); err != nil {
		return "", err
	}
	bin := filepath.Join(stage, "bin", "codex")
	if _, err := exec.LookPath(bin); err != nil {
		return "", fmt.Errorf("the downloaded Codex package has no executable bin/codex: %w", err)
	}
	version := strings.TrimPrefix(tag, "rust-v")
	if in.cfg.Target == "" && parsedHarnessVersion(harnessVersion(context.Background(), bin)) == "" {
		return "", fmt.Errorf("the downloaded Codex %s did not report its version", version)
	}

	if err := in.publishCodex(stage); err != nil {
		return "", err
	}
	return version, nil
}

func (in *installer) publishCodex(stage string) error {
	// Relative, and to the real binary rather than to a copy of it: codex resolves its ripgrep and
	// its sandbox helper from where the executable actually is, so bin/codex has to stay inside the
	// tree — and a relative link is what lets that whole prefix be copied somewhere else, which is
	// exactly what the image build does with it.
	link := filepath.Join(in.cfg.BinDir(), "codex")
	dest := in.cfg.CodexDir()
	target := filepath.Join("..", filepath.Base(dest), "bin", "codex")
	stagedLink := ""
	if current, _ := os.Readlink(link); current != target {
		if info, err := os.Lstat(link); err == nil && info.IsDir() {
			return fmt.Errorf("cannot link %s because a directory exists there", link)
		}
		work, err := os.MkdirTemp(in.cfg.BinDir(), ".codex-link-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(work)
		stagedLink = filepath.Join(work, "codex")
		if err := os.Symlink(target, stagedLink); err != nil {
			return err
		}
	}
	if err := publishRuntimeTree(stage, dest); err != nil {
		return fmt.Errorf("cannot publish the Codex package at %s: %w", dest, err)
	}
	if stagedLink != "" {
		if err := os.Rename(stagedLink, link); err != nil {
			return fmt.Errorf("cannot link %s: %w", link, err)
		}
	}
	in.log.printf("installed %s -> %s", link, filepath.Join(dest, "bin", "codex"))
	return nil
}

// codexTarget names the build for this machine, in the spelling the release assets use. Linux is
// always the musl build — statically linked, so it runs on Alpine and on a glibc distribution
// alike, which is the choice OpenAI's own installer makes and the reason this channel needs no
// libc of its own.
func CodexTarget() (string, bool) {
	var arch string
	switch runtime.GOARCH {
	case "amd64":
		arch = "x86_64"
	case "arm64":
		arch = "aarch64"
	default:
		return "", false
	}
	switch runtime.GOOS {
	case "linux":
		return arch + "-unknown-linux-musl", true
	case "darwin":
		return arch + "-apple-darwin", true
	}
	return "", false
}

// latestCodexTag asks GitHub which release is current, by following the redirect it publishes for
// exactly that question. The API would answer it too, and rate-limits an unauthenticated caller to
// sixty questions an hour — which a build host behind one address shares with everything else on it.
func (in *installer) latestCodexTag(ctx context.Context) (string, error) {
	url := codexReleases + "/latest"
	in.log.printf("asking %s", url)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	resp, err := in.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("reading %s: %w", url, err)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("reading %s: the server answered %s", url, resp.Status)
	}
	landed := resp.Request.URL.Path
	tag, ok := strings.CutPrefix(landed, "/openai/codex/releases/tag/")
	if !ok || !strings.HasPrefix(tag, "rust-v") || !validHarnessVersion(strings.TrimPrefix(tag, "rust-v")) {
		return "", fmt.Errorf("%s led to %s, which names no release", url, landed)
	}
	return tag, nil
}
