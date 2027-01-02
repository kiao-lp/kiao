package install

import (
	"context"
	"encoding/json"
	"fmt"
	"kiao/worker/internal/core/filesystem"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolconfig "kiao/worker/internal/toolbox/config"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"golang.org/x/mod/semver"
)

// nodeDistIndex is the manifest nodejs.org publishes of every release it has, newest first, each
// saying whether it is an LTS line. "the latest LTS" is a question with a moving answer, so it is
// asked at install time rather than pinned in the catalogue.
const nodeDistIndex = "https://nodejs.org/dist/index.json"

// installNode fetches the official Node build, verified against the SHASUMS256.txt published
// beside it, and unpacks it as <prefix>/node.
func (in *installer) installNode(recipe toolcatalog.Recipe) (string, error) {
	arch, ok := toolconfig.HostArch()
	if !ok {
		return "", fmt.Errorf("no Node build is published for this machine's architecture")
	}

	version := recipe.Version
	if version == "" || version == "lts" {
		resolved, err := in.nodeRelease(context.Background(), "")
		if err != nil {
			return "", err
		}
		version = resolved
		in.log.printf("the current Node LTS is %s", version)
	}

	name := fmt.Sprintf("node-%s-linux-%s.tar.gz", version, arch)
	base := "https://nodejs.org/dist/" + version + "/"

	sum, err := in.checksumFromSHASUMS(base+"SHASUMS256.txt", name)
	if err != nil {
		return "", err
	}
	archive := filepath.Join(in.cfg.DownloadDir(), name)
	if err := in.download(base+name, archive, sum); err != nil {
		return "", err
	}
	defer os.Remove(archive)

	work, err := os.MkdirTemp(in.cfg.Prefix, ".node-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(work)
	stage := filepath.Join(work, "node")
	if err := in.unpackInto(archive, stage); err != nil {
		return "", err
	}
	if !filesystem.FileExists(filepath.Join(stage, "bin", "npm")) {
		return "", fmt.Errorf("Node %s archive does not provide npm", version)
	}
	verified, err := in.versionOf(filepath.Join(stage, "bin", "node"), "--version")
	if err != nil {
		return "", err
	}
	if verified != version {
		return "", fmt.Errorf("Node.js archive for %s reported %q", version, verified)
	}
	return verified, publishRuntimeTree(stage, in.cfg.NodeDir())
}

// A new installation follows LTS. An update stays on the installed major,
// even when a newer major has become the default LTS.
func (in *installer) nodeRelease(ctx context.Context, major string) (string, error) {
	var releases []struct {
		Version string          `json:"version"`
		LTS     json.RawMessage `json:"lts"`
	}
	if err := in.getJSONContext(ctx, nodeDistIndex, &releases); err != nil {
		return "", err
	}
	var best string
	for _, r := range releases {
		if major == "" {
			if len(r.LTS) == 0 || r.LTS[0] != '"' {
				continue
			}
		} else if semver.Major(r.Version) != major {
			continue
		}
		if stableVersion(strings.TrimPrefix(r.Version, "v")) && semver.Compare(r.Version, best) > 0 {
			best = r.Version
		}
	}
	if best == "" {
		return "", fmt.Errorf("nodejs.org lists no matching stable release")
	}
	return best, nil
}

// nodeBin is the node this service runs a server with: the prefix's if it installed one, the
// deployment's configured one otherwise (the same value the migrations and the kiao-mcp bundle
// use). Resolved to an absolute path at install time and written into the ledger, so a turn is
// never handed a command whose meaning depends on a PATH this service does not control.
func (in *installer) nodeBin() string {
	if bin := filepath.Join(in.cfg.NodeDir(), "bin", "node"); filesystem.FileExists(bin) {
		return bin
	}
	if path, err := exec.LookPath(in.cfg.NodeBinary); err == nil {
		return path
	}
	return in.cfg.NodeBinary
}
