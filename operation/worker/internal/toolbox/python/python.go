// Package python resolves each catalogue row to an interpreter of its requested release.
package python

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"kiao/worker/internal/core/process"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolconfig "kiao/worker/internal/toolbox/config"
)

func Version(bin, release string) string {
	if _, err := exec.LookPath(bin); err != nil {
		return ""
	}
	res := process.RunProc([]string{bin, "--version"}, "", 5*time.Second, nil)
	version, ok := strings.CutPrefix(res.Combined(), "Python ")
	if res.OK() && ok && (version == release || strings.HasPrefix(version, release+".")) {
		return version
	}
	return ""
}

// Managed rows must resolve inside the prefix even when a host Python also matches.
func Find(cfg *toolconfig.Config, recipe toolcatalog.Recipe, owned bool) (bin, version string) {
	if cfg.Prefix != "" {
		bin = filepath.Join(cfg.BinDir(), recipe.Bin)
		if version = Version(bin, recipe.Version); version != "" || owned {
			return bin, version
		}
	}
	if owned {
		return "", ""
	}
	dirs := filepath.SplitList(os.Getenv("PATH"))
	for _, name := range []string{recipe.Bin, "python3"} {
		for _, dir := range dirs {
			if !filepath.IsAbs(dir) {
				continue
			}
			bin := filepath.Join(dir, name)
			if version := Version(bin, recipe.Version); version != "" {
				return bin, version
			}
		}
	}
	return "", ""
}
