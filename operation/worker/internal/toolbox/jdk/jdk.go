// Package jdk resolves complete, feature-specific Java installations.
package jdk

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"kiao/worker/internal/core/process"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolconfig "kiao/worker/internal/toolbox/config"
)

func Home(cfg *toolconfig.Config, recipe toolcatalog.Recipe) string {
	if recipe.Channel == toolcatalog.ChannelSystem {
		return filepath.Join("/usr/lib/jvm", "java-"+recipe.Version+"-openjdk")
	}
	if cfg.Prefix == "" {
		return ""
	}
	return cfg.JavaDir(recipe.Version)
}

// HotSpot writes the full patch and build in the JDK's release file. Read it
// locally so polling Configuration does not start two JVMs per installed JDK.
func Version(home, major string) string {
	if home == "" {
		return ""
	}
	for _, tool := range []string{"java", "javac"} {
		path := filepath.Join(home, "bin", tool)
		if _, err := exec.LookPath(path); err != nil {
			return ""
		}
		// A host can link the runtime and compiler to different releases.
		if info, err := os.Lstat(path); err == nil && info.Mode()&os.ModeSymlink != 0 {
			return Probe(home, major)
		}
	}
	data, err := os.ReadFile(filepath.Join(home, "release"))
	if err != nil {
		// Some hosts expose wrapper commands on PATH without release metadata.
		return Probe(home, major)
	}
	var version string
	for line := range strings.Lines(string(data)) {
		key, value, _ := strings.Cut(strings.TrimSpace(line), "=")
		if key == "JAVA_RUNTIME_VERSION" || (key == "JAVA_VERSION" && version == "") {
			version = strings.Trim(value, `"`)
		}
	}
	if featureOf(version) != major {
		return ""
	}
	return version
}

func featureOf(version string) string {
	if i := strings.IndexAny(version, ".+-"); i >= 0 {
		return version[:i]
	}
	return version
}

var javaBanner = regexp.MustCompile(`(?m)^(?:openjdk|java|javac) (?:version )?"?([0-9][0-9a-zA-Z.+_-]*)`)

func Probe(home, major string) string {
	var version string
	for _, tool := range []string{"java", "javac"} {
		result := process.RunProc([]string{filepath.Join(home, "bin", tool), "--version"}, "", 10*time.Second, nil)
		match := javaBanner.FindStringSubmatch(result.Combined())
		if !result.OK() || match == nil || featureOf(match[1]) != major {
			return ""
		}
		if tool == "java" {
			version = match[1]
		}
	}
	return version
}

// A ledger entry owns just this recipe's home. Only unowned rows may be
// satisfied by JAVA_HOME, a PATH selection, or an unselected distribution JDK.
func Find(cfg *toolconfig.Config, recipe toolcatalog.Recipe, owned bool) (home, version string) {
	target := Home(cfg, recipe)
	if version := Version(target, recipe.Version); version != "" || owned {
		return target, version
	}
	homes := []string{os.Getenv("JAVA_HOME")}
	if cfg.BundledPath != "" {
		bundled := *cfg
		bundled.Prefix = cfg.BundledPath
		homes = append(homes, Home(&bundled, recipe))
	}
	for _, bin := range filepath.SplitList(os.Getenv("PATH")) {
		if !filepath.IsAbs(bin) {
			continue
		}
		if path, err := filepath.EvalSymlinks(filepath.Join(bin, "java")); err == nil {
			homes = append(homes, filepath.Dir(filepath.Dir(path)))
		}
	}
	system, _ := filepath.Glob("/usr/lib/jvm/*")
	for _, home := range append(homes, system...) {
		home, err := filepath.EvalSymlinks(home)
		if err != nil || !filepath.IsAbs(home) {
			continue
		}
		if version := Version(home, recipe.Version); version != "" {
			return home, version
		}
	}
	return "", ""
}
