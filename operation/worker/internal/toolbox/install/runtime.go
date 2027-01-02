package install

import (
	"context"
	"kiao/worker/internal/toolbox/catalog"
	"kiao/worker/internal/toolbox/inventory"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

type imageRuntimeInventory struct {
	directories []string
	packages    map[string]bool
}

// The image records apk's installed package IDs and the roots of its bundled runtime trees.
func readImageRuntimeInventory(path string) imageRuntimeInventory {
	var image imageRuntimeInventory
	if path == "" {
		return image
	}
	body, err := os.ReadFile(path)
	if err != nil {
		inventory.LogToolbox.Warn("could not read image runtime inventory", "error", err)
		return image
	}
	image.packages = make(map[string]bool)
	for _, line := range strings.Split(string(body), "\n") {
		line = strings.TrimSpace(line)
		if filepath.IsAbs(line) {
			image.directories = append(image.directories, resolvedRuntimePath(line))
		} else if line != "" {
			image.packages[line] = true
		}
	}
	return image
}

func (s *Service) describeRuntime(ctx context.Context, row *ToolboxComponentDto, recipe catalog.Recipe, path string) {
	if row.Kind != catalog.KindRuntime || (row.State != StateInstalled && row.State != StatePresent) {
		return
	}
	if recipe.Channel == catalog.ChannelPiRelease {
		if installations := s.HarnessInstallations(); len(installations) > 0 {
			path = installations[0].Path
		}
	}
	if path == "" {
		path, _ = s.RuntimeBinary(row.ID)
	}
	row.Runtime = s.runtimeProvenance(ctx, path, row.State == StateInstalled, recipe)
}

func (s *Service) runtimeProvenance(ctx context.Context, path string, installed bool, recipe catalog.Recipe) *ToolboxRuntimeDto {
	if path == "" {
		return nil
	}
	resolved := resolvedRuntimePath(path)
	component := &ToolboxRuntimeDto{Origin: RuntimeExternal, Path: path}
	for _, root := range s.imageRuntimes.directories {
		if runtimePathUnder(root, resolved) {
			component.Origin = RuntimeImage
			return component
		}
	}

	packageID := runtimePackage(ctx, s.cfg.Platform(), resolved)
	component.Package = packageID
	switch {
	case s.imageRuntimes.packages[packageID]:
		component.Origin = RuntimeImage
	case installed &&
		((packageID != "" && recipe.Channel == catalog.ChannelSystem) ||
			runtimePathUnder(resolvedRuntimePath(s.cfg.Prefix), resolved)):
		component.Origin = RuntimeToolbox
	case packageID != "":
		component.Origin = RuntimeSystem
	}
	return component
}

func resolvedRuntimePath(path string) string {
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		return resolved
	}
	return path
}

func runtimePathUnder(root, path string) bool {
	if root == "" {
		return false
	}
	relative, err := filepath.Rel(root, path)
	return err == nil && filepath.IsLocal(relative)
}

func runtimePackage(ctx context.Context, platform, path string) string {
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	switch platform {
	case catalog.PlatformAlpine:
		output, err := exec.CommandContext(ctx, "apk", "info", "--who-owns", path).Output()
		if err == nil {
			_, owner, _ := strings.Cut(strings.TrimSpace(string(output)), " is owned by ")
			return owner
		}
	case catalog.PlatformDebian:
		output, err := exec.CommandContext(ctx, "dpkg-query", "--search", "--", path).Output()
		if err != nil {
			return ""
		}
		// Accept only an exact match. dpkg-query can also report diversions and glob matches.
		for _, line := range strings.Split(string(output), "\n") {
			owner, file, _ := strings.Cut(line, ": ")
			if file != path || strings.Contains(owner, " ") {
				continue
			}
			version, err := exec.CommandContext(ctx, "dpkg-query", "--show", "--showformat=${Version}", "--", owner).Output()
			if err == nil {
				return owner + " " + strings.TrimSpace(string(version))
			}
		}
	}
	return ""
}
