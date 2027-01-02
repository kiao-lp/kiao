package install

import (
	"context"
	"crypto/sha256"
	"fmt"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolconfig "kiao/worker/internal/toolbox/config"
	"kiao/worker/internal/toolbox/jdk"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
)

// adoptiumLatest is the API that answers, for a feature release, the current GA binary and its
// checksum. Asking it is what makes "the JDK" a moving target the panel keeps up with rather than
// a URL that rots in the catalogue.
const adoptiumLatest = "https://api.adoptium.net/v3/assets/latest/%s/hotspot?os=%s&architecture=%s&image_type=jdk"

// A JDK release can have a fourth patch number and a numeric build.
// Distribution suffixes after the build do not change release ordering.
var jdkRelease = regexp.MustCompile(`^([0-9]+)(?:\.([0-9]+))?(?:\.([0-9]+))?(?:\.([0-9]+))?(?:\+([0-9]+)(?:-[A-Za-z0-9_.+-]+)?)?$`)

func jdkNumbers(version string) ([]uint64, error) {
	fields := jdkRelease.FindStringSubmatch(version)
	if fields == nil {
		return nil, fmt.Errorf("invalid JDK version %q", version)
	}
	parts := make([]uint64, len(fields)-1)
	for i, field := range fields[1:] {
		if field != "" {
			n, err := strconv.ParseUint(field, 10, 32)
			if err != nil {
				return nil, err
			}
			parts[i] = n
		}
	}
	return parts, nil
}

type temurinAsset struct {
	ReleaseName string `json:"release_name"`
	Binary      struct {
		Package struct {
			Link     string
			Name     string
			Checksum string
		}
	}
}

func (a temurinAsset) version() string {
	return strings.TrimPrefix(a.ReleaseName, "jdk-")
}

func (in *installer) latestTemurin(ctx context.Context, major string) (*temurinAsset, error) {
	if runtime.GOOS != "linux" {
		return nil, fmt.Errorf("Temurin installation requires Linux")
	}
	arch, ok := toolconfig.HostArch()
	if !ok {
		return nil, fmt.Errorf("no Temurin build is published for this machine's architecture")
	}
	if _, err := strconv.ParseUint(major, 10, 16); err != nil {
		return nil, fmt.Errorf("invalid JDK feature release %q", major)
	}
	if arch == "arm64" {
		arch = "aarch64"
	}
	osName := "linux"
	if in.cfg.Platform() == toolcatalog.PlatformAlpine {
		osName = "alpine-linux"
	}
	var assets []temurinAsset
	if err := in.getJSONContext(ctx, fmt.Sprintf(adoptiumLatest, major, osName, arch), &assets); err != nil {
		return nil, err
	}
	for _, asset := range assets {
		version := asset.version()
		if parts, err := jdkNumbers(version); err != nil || strconv.FormatUint(parts[0], 10) != major {
			continue
		}
		pkg := asset.Binary.Package
		if pkg.Link != "" && len(pkg.Checksum) == sha256.Size*2 {
			return &asset, nil
		}
	}
	return nil, fmt.Errorf("Adoptium publishes no verified JDK %s for %s/%s", major, osName, arch)
}

func (in *installer) installTemurin(recipe toolcatalog.Recipe) (string, error) {
	asset, err := in.latestTemurin(context.Background(), recipe.Version)
	if err != nil {
		return "", err
	}
	return in.installTemurinAsset(recipe, asset)
}

// Stage and check both executables before replacing a working JDK.
func (in *installer) installTemurinAsset(recipe toolcatalog.Recipe, asset *temurinAsset) (string, error) {
	pkg := asset.Binary.Package
	in.log.printf("Installing Adoptium %s", asset.ReleaseName)
	work, err := os.MkdirTemp(in.cfg.Prefix, ".temurin-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(work)
	archive := filepath.Join(work, "jdk.tar.gz")
	if err := in.download(pkg.Link, archive, pkg.Checksum); err != nil {
		return "", err
	}
	stage := filepath.Join(work, "jdk")
	if err := in.unpackInto(archive, stage); err != nil {
		return "", err
	}
	crossStaging := in.cfg.Target != "" && in.cfg.Target != toolconfig.DetectPlatform()
	version := jdk.Version(stage, recipe.Version)
	if version == "" || (!crossStaging && jdk.Probe(stage, recipe.Version) == "") {
		return "", fmt.Errorf("download does not provide working java and javac for JDK %s", recipe.Version)
	}
	actual, err := jdkNumbers(version)
	want, _ := jdkNumbers(asset.version())
	if err != nil || !slices.Equal(actual, want) {
		return "", fmt.Errorf("JDK archive for %s reported %q", asset.ReleaseName, version)
	}
	if err := publishRuntimeTree(stage, in.cfg.JavaDir(recipe.Version)); err != nil {
		return "", err
	}
	return version, nil
}

func (s *Service) describeJDK(row *ToolboxComponentDto, recipe toolcatalog.Recipe, owned bool) string {
	home, version := jdk.Find(s.cfg, recipe, owned)
	row.Version = version
	switch {
	case owned && version == "":
		row.State = StateMissing
		row.Reason = fmt.Sprintf("install again to restore JDK %s at %s", recipe.Version, home)
	case owned:
		row.State = StateInstalled
		row.Reason = "JAVA_HOME=" + home
	case version != "":
		row.State = StatePresent
		row.Reason = "Provided by this machine. JAVA_HOME=" + home
		// A separate installation may coexist with the host's JDK.
		_, err := os.Lstat(jdk.Home(s.cfg, recipe))
		row.CanInstall = recipe.Channel == toolcatalog.ChannelTemurin && s.cfg.Prefix != "" && os.IsNotExist(err)
	default:
		row.State = StateAvailable
	}
	return filepath.Join(home, "bin", "java")
}
