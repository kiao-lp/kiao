package install

import (
	"fmt"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolconfig "kiao/worker/internal/toolbox/config"
	"kiao/worker/internal/toolbox/inventory"
	"kiao/worker/internal/toolbox/jdk"
	"kiao/worker/internal/toolbox/mcp"
	"slices"
	"strings"
)

// installSystem hands the packages to apk, through kiao-dev when it is there so that the install
// is written to the declaration the container replays at every start. Reachable only where the
// process is root and the platform has a recipe for it, which today is the `kiao` image alone.
func (in *installer) installSystem(recipe toolcatalog.Recipe) (string, error) {
	add, _, ok := toolconfig.SystemInstaller(in.cfg.Platform())
	if !ok {
		return "", fmt.Errorf("this system has no package manager this service may use")
	}
	if recipe.IsJDK() {
		add = append(add, "--upgrade")
	}
	if err := in.run(append(add, recipe.Packages...), in.cfg.Prefix); err != nil {
		return "", err
	}
	if recipe.IsJDK() {
		version := jdk.Version(jdk.Home(in.cfg, recipe), recipe.Version)
		if version == "" {
			return "", fmt.Errorf("installed package does not provide JDK %s", recipe.Version)
		}
		return version, nil
	}
	version, _, _ := mcp.Present(in.cfg, recipe)
	return version, nil
}

// Existing Alpine packages already have an owner and a declaration. Upgrade
// only the named packages without adding new entries to the apk world file.
func (in *installer) upgradeAlpine(comp toolcatalog.Component, recipe toolcatalog.Recipe, want string) (inventory.Entry, error) {
	entry := inventory.Entry{Installed: true, InstalledAt: inventory.Stamp()}
	if err := in.run(append([]string{"apk", "upgrade", "--no-cache"}, recipe.Packages...), in.cfg.Prefix); err != nil {
		return entry, err
	}
	version, _, ok := mcp.Present(in.cfg, recipe)
	matches := strings.TrimPrefix(version, "v") == want
	if recipe.IsJDK() {
		actual, err := jdkNumbers(version)
		expected, _ := jdkNumbers(want)
		matches = err == nil && slices.Equal(actual, expected)
	}
	if !ok || !matches {
		return entry, fmt.Errorf("after the Alpine upgrade %s reported %q, expected %s", comp.Title, version, want)
	}
	entry.Version = version
	return entry, nil
}
