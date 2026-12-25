package install

import (
	"crypto/sha256"
	"fmt"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolconfig "kiao/worker/internal/toolbox/config"
	"kiao/worker/internal/toolbox/jdk"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
)

// adoptiumLatest is the API that answers, for a feature release, the current GA binary and its
// checksum. Asking it is what makes "the JDK" a moving target the panel keeps up with rather than
// a URL that rots in the catalogue.
const adoptiumLatest = "https://api.adoptium.net/v3/assets/latest/%s/hotspot?os=%s&architecture=%s&image_type=jdk"

// Stage and check both executables before replacing a working JDK.
func (in *installer) installTemurin(recipe toolcatalog.Recipe) (string, error) {
	if runtime.GOOS != "linux" {
		return "", fmt.Errorf("Temurin installation requires Linux")
	}
	arch, ok := toolconfig.HostArch()
	if !ok {
		return "", fmt.Errorf("no Temurin build is published for this machine's architecture")
	}

	if _, err := strconv.ParseUint(recipe.Version, 10, 16); err != nil {
		return "", fmt.Errorf("invalid JDK feature release %q", recipe.Version)
	}
	if arch == "arm64" {
		arch = "aarch64"
	}
	osName := "linux"
	if in.cfg.Platform() == toolcatalog.PlatformAlpine {
		osName = "alpine-linux"
	}
	var assets []struct {
		ReleaseName string `json:"release_name"`
		Binary      struct {
			Package struct {
				Link     string `json:"link"`
				Name     string `json:"name"`
				Checksum string `json:"checksum"`
			} `json:"package"`
		} `json:"binary"`
	}
	if err := in.getJSON(fmt.Sprintf(adoptiumLatest, recipe.Version, osName, arch), &assets); err != nil {
		return "", err
	}
	if len(assets) == 0 || assets[0].Binary.Package.Link == "" {
		return "", fmt.Errorf("Adoptium publishes no JDK %s for %s/%s", recipe.Version, osName, arch)
	}
	pkg := assets[0].Binary.Package
	in.log.printf("Adoptium's current JDK %s is %s", recipe.Version, assets[0].ReleaseName)

	if len(pkg.Checksum) != sha256.Size*2 {
		return "", fmt.Errorf("Adoptium did not supply a SHA-256 checksum for %s", pkg.Name)
	}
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
