package install

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/mod/semver"
	"kiao/worker/internal/toolbox/catalog"
)

// Keep the exact artifact selected by the job. The JDK recipe version names
// its home, so it must remain the feature number throughout installation.
type release struct {
	version     string
	temurin     *temurinAsset
	piIntegrity string
}

func stableVersion(version string) bool {
	v := "v" + version
	return semver.Canonical(v) == v && semver.Prerelease(v) == ""
}

func newerInMajor(candidate, current string) bool {
	return stableVersion(candidate) && semver.Major("v"+candidate) == semver.Major("v"+current) &&
		semver.Compare("v"+candidate, "v"+current) > 0
}

func (in *installer) newerRelease(ctx context.Context, recipe catalog.Recipe, installed string) (release, error) {
	ctx, cancel := context.WithTimeout(ctx, releaseCheckTimeout)
	defer cancel()
	if recipe.IsJDK() {
		return in.newerJDK(ctx, recipe, installed)
	}
	current := parsedHarnessVersion(installed)
	if current == "" {
		return release{}, fmt.Errorf("could not determine the installed version of %s", recipe.Bin)
	}
	var latest release
	var err error
	switch recipe.Channel {
	case catalog.ChannelClaudeRelease:
		latest.version, err = in.latestClaudeVersion(ctx)
	case catalog.ChannelCodexRelease:
		var tag string
		tag, err = in.latestCodexTag(ctx)
		latest.version = strings.TrimPrefix(tag, "rust-v")
	case catalog.ChannelNodeTarball:
		var tag string
		tag, err = in.nodeRelease(ctx, semver.Major("v"+current))
		latest.version = strings.TrimPrefix(tag, "v")
	case catalog.ChannelPiRelease:
		latest, err = in.piRelease(ctx, current, false)
	case catalog.ChannelUV:
		latest.version, err = in.vibeRelease(ctx, current)
	case catalog.ChannelUVPython:
		latest.version, err = in.pythonRelease(ctx, recipe.Version)
	case catalog.ChannelSystem:
		latest.version, err = alpineRelease(ctx, recipe)
	default:
		return release{}, fmt.Errorf("no release check for %s", recipe.Channel)
	}
	if err != nil || !newerInMajor(latest.version, current) {
		return release{}, err
	}
	return latest, nil
}

func (in *installer) newerJDK(ctx context.Context, recipe catalog.Recipe, current string) (release, error) {
	before, err := jdkNumbers(current)
	if err != nil {
		return release{}, err
	}
	var latest release
	if recipe.Channel == catalog.ChannelSystem {
		latest.version, err = alpineRelease(ctx, recipe)
	} else {
		latest.temurin, err = in.latestTemurin(ctx, recipe.Version)
		if err == nil {
			latest.version = latest.temurin.version()
		}
	}
	if err != nil {
		return release{}, err
	}
	after, err := jdkNumbers(latest.version)
	if err != nil || before[0] != after[0] || slices.Compare(after, before) <= 0 {
		return release{}, err
	}
	return latest, nil
}

const (
	piRegistry   = "https://registry.npmjs.org/@earendil-works%2fpi-coding-agent"
	vibeRegistry = "https://pypi.org/pypi/mistral-vibe/json"
)

func (in *installer) piRelease(ctx context.Context, current string, exact bool) (release, error) {
	var index struct {
		Versions map[string]struct {
			Deprecated string
			Dist       struct{ Integrity string }
		}
	}
	if err := in.getJSONContext(ctx, piRegistry, &index); err != nil {
		return release{}, err
	}
	if len(index.Versions) == 0 {
		return release{}, fmt.Errorf("npm returned no Pi releases")
	}
	selected := current
	if !exact {
		for version, pkg := range index.Versions {
			if pkg.Deprecated == "" && newerInMajor(version, selected) {
				selected = version
			}
		}
		if selected == current {
			return release{}, nil
		}
	}
	pkg := index.Versions[selected]
	if pkg.Deprecated != "" || !strings.HasPrefix(pkg.Dist.Integrity, "sha512-") {
		return release{}, fmt.Errorf("npm returned no usable release digest for Pi %s", selected)
	}
	return release{version: selected, piIntegrity: pkg.Dist.Integrity}, nil
}

func (in *installer) vibeRelease(ctx context.Context, current string) (string, error) {
	var index struct {
		Releases map[string][]struct{ Yanked bool }
	}
	if err := in.getJSONContext(ctx, vibeRegistry, &index); err != nil {
		return "", err
	}
	if len(index.Releases) == 0 {
		return "", fmt.Errorf("PyPI returned no Mistral Vibe releases")
	}
	best := current
	for version, files := range index.Releases {
		for _, file := range files {
			if !file.Yanked && newerInMajor(version, best) {
				best = version
				break
			}
		}
	}
	return best, nil
}

// Both Python rows use one snapshot per request. A re-read or an update job
// gets a fresh installer and retries a failed lookup.
type pythonReleaseIndex struct {
	once      sync.Once
	downloads map[string]struct{}
	err       error
}

func (in *installer) loadPythonIndex(ctx context.Context) error {
	source := os.Getenv("UV_PYTHON_DOWNLOADS_JSON_URL")
	if source == "" {
		source = pythonDownloads
	}
	if !strings.HasPrefix(source, "file:") {
		return in.getJSONContext(ctx, source, &in.pythonIndex.downloads)
	}
	u, err := url.Parse(source)
	if err != nil {
		return err
	}
	f, err := os.Open(u.Path)
	if err != nil {
		return err
	}
	defer f.Close()
	return json.NewDecoder(io.LimitReader(f, 8<<20)).Decode(&in.pythonIndex.downloads)
}

// Astral keys each CPython archive by release, variant, OS, CPU and libc.
func (in *installer) pythonRelease(ctx context.Context, series string) (string, error) {
	index := &in.pythonIndex
	index.once.Do(func() { index.err = in.loadPythonIndex(ctx) })
	if index.err != nil {
		return "", index.err
	}
	arch := map[string]string{"amd64": "x86_64", "arm64": "aarch64", "386": "i686"}[runtime.GOARCH]
	if arch == "" {
		arch = runtime.GOARCH
	}
	libc := "none"
	if runtime.GOOS == "linux" {
		libc = "gnu"
		if in.cfg.Platform() == catalog.PlatformAlpine {
			libc = "musl"
		}
	}
	suffix := "-" + runtime.GOOS + "-" + arch + "-" + libc
	var best string
	for key := range index.downloads {
		name, ok := strings.CutSuffix(key, suffix)
		version, cpython := strings.CutPrefix(name, "cpython-")
		if ok && cpython && strings.HasPrefix(version, series+".") && stableVersion(version) && semver.Compare("v"+version, "v"+best) > 0 {
			best = version
		}
	}
	if best == "" {
		return "", fmt.Errorf("no CPython %s download for %s", series, suffix[1:])
	}
	return best, nil
}

// Alpine encodes the JDK build as _pN. The package revision (-rN) is
// independent of the upstream runtime version displayed by the toolbox.
var apkVersion = regexp.MustCompile(`^([0-9]+(?:\.[0-9]+){0,3})(?:_p([0-9]+))?-r[0-9]+$`)

func alpineRelease(ctx context.Context, recipe catalog.Recipe) (string, error) {
	pkg := recipe.Packages[0]
	cmd := exec.CommandContext(ctx, "apk", "list", "--available", "--no-cache", pkg)
	cmd.WaitDelay = time.Second
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("checking Alpine package %s: %w", pkg, err)
	}
	for line := range strings.Lines(string(out)) {
		fields := strings.Fields(line)
		if len(fields) == 0 || !strings.HasPrefix(fields[0], pkg+"-") {
			continue
		}
		match := apkVersion.FindStringSubmatch(strings.TrimPrefix(fields[0], pkg+"-"))
		if match != nil {
			if recipe.IsJDK() && match[2] != "" {
				return match[1] + "+" + match[2], nil
			}
			return match[1], nil
		}
	}
	return "", fmt.Errorf("no Alpine release for %s", pkg)
}
