package install

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"kiao/worker/internal/core/equipment"
	"kiao/worker/internal/core/errors"
	"kiao/worker/internal/core/filesystem"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolconfig "kiao/worker/internal/toolbox/config"
	"kiao/worker/internal/toolbox/inventory"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// The image build runs this same check against its own Alpine Node runtime.
//
//go:embed pi/kiao-node-check.cjs
var piNodeCheck string

// The modular entry point loads dependencies pinned by the installation lock.
const piLauncher = `#!/bin/sh
pi_node="$(dirname "$0")/../../../node/bin/node"
if [ ! -x "$pi_node" ]; then pi_node=node; fi
exec "$pi_node" --require "$(dirname "$0")/../kiao-node-check.cjs" "$(dirname "$0")/../node_modules/@earendil-works/pi-coding-agent/dist/cli.js" "$@"
`

func writePiLauncher(command string) error {
	if err := filesystem.WriteFileAtomic(filepath.Join(filepath.Dir(command), "..", "kiao-node-check.cjs"), []byte(piNodeCheck), 0o644); err != nil {
		return err
	}
	return filesystem.WriteFileAtomic(command, []byte(piLauncher), 0o755)
}

// npm ci installs the qualified Pi dependencies with lifecycle scripts disabled.
//
//go:embed pi/pi-coding-agent-install-package.json pi/pi-coding-agent-install-package-lock.json
var piManifests embed.FS

var piInstallManifests = [...]struct{ name, destination, sha256 string }{
	{"pi-coding-agent-install-package.json", "package.json", "2207f66af1d2630b1cc96cb45df74c145eda5e18d2804fecfb5617c7f6a7ed9b"},
	{"pi-coding-agent-install-package-lock.json", "package-lock.json", "6fdf5ce6d60c3c3d2ac27b23b74af25646c4f7078be2b224763734122e8e9e1a"},
}

const (
	piWSVersion         = "8.23.3"
	piMinimatchVersion  = "11.0.25"
	piCrossSpawnVersion = "7.1.2"
	piSemverVersion     = "7.8.6"
)

func piPackageVersion(module string) string {
	data, err := os.ReadFile(filepath.Join(module, "package.json"))
	var pkg struct{ Version string }
	if err != nil || json.Unmarshal(data, &pkg) != nil {
		return ""
	}
	return pkg.Version
}

// Pi's version alone cannot distinguish two installations of the same release.
func piPayloadCurrent(target, version string) bool {
	modules := filepath.Join(target, "node_modules")
	agent := filepath.Join(modules, "@earendil-works", "pi-coding-agent")
	return piPackageVersion(agent) == version &&
		filesystem.FileExists(filepath.Join(agent, "dist", "cli.js")) &&
		piPackageVersion(filepath.Join(modules, "ws")) == piWSVersion &&
		piPackageVersion(filepath.Join(modules, "minimatch")) == piMinimatchVersion &&
		piPackageVersion(filepath.Join(modules, "cross-spawn")) == piCrossSpawnVersion &&
		piPackageVersion(filepath.Join(modules, "semver")) == piSemverVersion
}

func piInstallationCurrent(target string) bool {
	launcher, err := os.ReadFile(filepath.Join(target, "bin", "pi"))
	return err == nil && string(launcher) == piLauncher && piPayloadCurrent(target, filepath.Base(target))
}

func verifiedPiManifest(name, expected string) ([]byte, error) {
	data, err := piManifests.ReadFile("pi/" + name)
	if err != nil {
		return nil, err
	}
	digest := sha256.Sum256(data)
	if hex.EncodeToString(digest[:]) != expected {
		return nil, fmt.Errorf("Pi install manifest integrity mismatch: %s", name)
	}
	return data, nil
}

func piNodeCompatible(version string) bool {
	parts := strings.Split(strings.TrimPrefix(strings.TrimSpace(version), "v"), ".")
	if len(parts) < 2 {
		return false
	}
	major, majorErr := strconv.Atoi(parts[0])
	minor, minorErr := strconv.Atoi(parts[1])
	return majorErr == nil && minorErr == nil && (major >= 24 || (major == 23 && minor >= 8) || (major == 22 && minor >= 19))
}

func (in *installer) installPiCLI(recipe toolcatalog.Recipe) (string, string, error) {
	return in.installPiRelease(recipe, "")
}

func (in *installer) installPiRelease(recipe toolcatalog.Recipe, integrity string) (string, string, error) {
	update := recipe.Version != equipment.PiVersion
	if update && (!recipe.MinorUpdates || !equipment.ManagedPiVersion(recipe.Version) || integrity == "") {
		return "", "", fmt.Errorf("Pi %s has not passed RPC qualification", recipe.Version)
	}
	npm, err := in.npmCommand()
	if err != nil {
		return "", "", err
	}
	// A cross-target build stages portable npm files, never the host's Node.
	// Qualify the image's runtime in the Dockerfile and again in the launcher.
	stagingForTarget := in.cfg.Target != "" && in.cfg.Target != toolconfig.DetectPlatform()
	if !stagingForTarget {
		node := filepath.Join(in.cfg.NodeDir(), "bin", "node")
		if !filesystem.FileExists(node) {
			node = "node"
		}
		version, err := in.output([]string{node, "--version"})
		if err != nil {
			return "", "", err
		}
		if !piNodeCompatible(version) {
			return "", "", fmt.Errorf("Pi requires Node.js 22.19+, 23.8+ or 24+ with Zstandard support; found %s. Install or update Node.js LTS in Extensions and Components", strings.TrimSpace(version))
		}
		if _, err := in.output([]string{node, "--eval", piNodeCheck}); err != nil {
			return "", "", err
		}
	}
	target := filepath.Join(in.cfg.Prefix, "pi", recipe.Version)
	command := filepath.Join(target, "bin", "pi")
	if !update && piInstallationCurrent(target) {
		cached := stagingForTarget
		if !stagingForTarget {
			current, err := in.output([]string{command, "--version"})
			cached = err == nil && strings.TrimSpace(current) == recipe.Version
		}
		if cached {
			if err := writePiLauncher(command); err != nil {
				return "", "", err
			}
			return command, recipe.Version, nil
		}
	}
	root := filepath.Dir(target)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return "", "", err
	}
	stage, err := os.MkdirTemp(root, ".install-")
	if err != nil {
		return "", "", err
	}
	defer os.RemoveAll(stage)
	if update {
		if err := in.stagePiLock(npm, stage, recipe.Version, integrity); err != nil {
			return "", "", err
		}
	} else {
		for _, asset := range piInstallManifests {
			data, err := verifiedPiManifest(asset.name, asset.sha256)
			if err != nil {
				return "", "", err
			}
			if err := os.WriteFile(filepath.Join(stage, asset.destination), data, 0o644); err != nil {
				return "", "", err
			}
		}
	}
	if err := in.run(append(npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", stage), stage); err != nil {
		return "", "", err
	}
	if !piPayloadCurrent(stage, recipe.Version) {
		return "", "", fmt.Errorf("Pi installation requires the modular CLI for Pi %s with ws %s, minimatch %s, cross-spawn %s and semver %s", recipe.Version, piWSVersion, piMinimatchVersion, piCrossSpawnVersion, piSemverVersion)
	}
	if err := os.MkdirAll(filepath.Join(stage, "bin"), 0o755); err != nil {
		return "", "", err
	}
	if err := writePiLauncher(filepath.Join(stage, "bin", "pi")); err != nil {
		return "", "", err
	}
	if update {
		if err := in.probePiRelease(stage, recipe.Version); err != nil {
			return "", "", err
		}
	}
	if err := publishRuntimeTree(stage, target); err != nil {
		return "", "", err
	}
	in.log.printf("installed Pi %s at %s", recipe.Version, command)
	return command, recipe.Version, nil
}

// The newest installation is the default for new profiles. Retain the exact
// IDs of earlier installations and prefer a writable copy over the image.
func (s *Service) HarnessInstallations() []equipment.HarnessInstallation {
	comp, ok := s.catalog.ForHarness("pi")
	if !ok {
		return nil
	}
	entry, _ := s.ledger.Get(comp.ID)
	versions := []string{}
	if entry.Installed {
		versions = append(versions, entry.Version)
		versions = append(versions, entry.PreviousPiVersions...)
	}
	if !slices.Contains(versions, equipment.PiVersion) {
		versions = append(versions, equipment.PiVersion)
	}
	var installations []equipment.HarnessInstallation
	for _, version := range versions {
		if !equipment.ManagedPiVersion(version) {
			continue
		}
		for _, root := range []string{s.cfg.Prefix, s.cfg.BundledPath} {
			if root == "" {
				continue
			}
			target := filepath.Join(root, "pi", version)
			if piInstallationCurrent(target) {
				installations = append(installations, equipment.HarnessInstallation{
					ID: "pi-" + version, Harness: "pi", Version: version,
					Path: filepath.Join(target, "bin", "pi"), Protocol: equipment.PiRPCProtocol,
				})
				break
			}
		}
	}
	return installations
}

func (s *Service) recordPiInstallation(id string, entry inventory.Entry) error {
	previous, _ := s.ledger.Get(id)
	if previous.Installed && equipment.ManagedPiVersion(previous.Version) {
		entry.PreviousPiVersions = previous.PreviousPiVersions
		if entry.Version != previous.Version {
			entry.PreviousPiVersions = append([]string{previous.Version}, entry.PreviousPiVersions...)
		}
	}
	return s.ledger.RecordHarnessUpdate(id, entry)
}

func (s *Service) restorePreviousPi(id string, entry inventory.Entry) error {
	entry.Version = entry.PreviousPiVersions[0]
	entry.PreviousPiVersions = entry.PreviousPiVersions[1:]
	entry.Command = filepath.Join(s.cfg.Prefix, "pi", entry.Version, "bin", "pi")
	entry.InstalledAt = ""
	return s.ledger.RecordHarnessUpdate(id, entry)
}

func (s *Service) OnHarnessInstallationRemoval(check func(id string) []string) {
	s.installationRemoval = check
}

func (s *Service) piRemovalRefusal(version string) error {
	if s.installationRemoval != nil {
		if profiles := s.installationRemoval("pi-" + version); len(profiles) > 0 {
			return faults.Invalid("Pi version is used by: " + strings.Join(profiles, ", ") + ". Select another installation in these profiles before removing it")
		}
	}
	return nil
}
