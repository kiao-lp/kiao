package install

import (
	"context"
	"fmt"
	"kiao/worker/internal/core/equipment"
	"kiao/worker/internal/core/process"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolfaults "kiao/worker/internal/toolbox/faults"
	"kiao/worker/internal/toolbox/inventory"
	"os/exec"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"golang.org/x/mod/semver"
)

const releaseCheckTimeout = 5 * time.Second

// Release URLs require a complete version, including its patch number.
var releaseVersion = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+`)

func usesVersionCommand(comp toolcatalog.Component, recipe toolcatalog.Recipe) bool {
	return recipe.Channel == toolcatalog.ChannelClaudeRelease || recipe.Channel == toolcatalog.ChannelCodexRelease ||
		comp.Harness == "vibe" || recipe.Channel == toolcatalog.ChannelNodeTarball
}

func (s *Service) updateRecipe(comp toolcatalog.Component, platform string) (toolcatalog.Recipe, bool) {
	recipe, ok := comp.RecipeFor(platform)
	if !ok || comp.Kind != toolcatalog.KindRuntime {
		return recipe, false
	}
	floating := recipe.Version == "" || recipe.Version == "latest"
	switch recipe.Channel {
	case toolcatalog.ChannelClaudeRelease:
		_, ok = ClaudeTarget(platform)
		ok = ok && comp.Harness != "" && floating
	case toolcatalog.ChannelCodexRelease:
		_, ok = CodexTarget()
		ok = ok && comp.Harness != "" && floating
	case toolcatalog.ChannelPiRelease:
		ok = recipe.MinorUpdates && comp.Harness == "pi" && recipe.Version == equipment.PiVersion
	case toolcatalog.ChannelUV:
		ok = recipe.MinorUpdates && comp.Harness == "vibe" && recipe.Package == "mistral-vibe"
	case toolcatalog.ChannelNodeTarball:
		ok = runtime.GOOS == "linux" && (recipe.Version == "" || recipe.Version == "lts")
	case toolcatalog.ChannelTemurin:
		ok = runtime.GOOS == "linux"
	case toolcatalog.ChannelUVPython:
		ok = strings.Count(recipe.Version, ".") == 1
	case toolcatalog.ChannelSystem:
		ok = len(recipe.Packages) > 0 && (recipe.IsJDK() || recipe.Bin == "node")
	default:
		return recipe, false
	}
	if !ok {
		return recipe, false
	}
	_, blocked := s.blocked(comp, recipe, platform)
	return recipe, !blocked
}

func harnessVersion(ctx context.Context, path string) string {
	ctx, cancel := context.WithTimeout(ctx, releaseCheckTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "--version")
	cmd.WaitDelay = time.Second
	output, err := cmd.Output()
	if err != nil {
		return ""
	}
	return process.FirstLine(string(output))
}

func validHarnessVersion(version string) bool {
	return releaseVersion.MatchString(version) && semver.IsValid("v"+version)
}

func parsedHarnessVersion(output string) string {
	fields := strings.Fields(output)
	if len(fields) > 0 && (fields[0] == "codex-cli" || fields[0] == "vibe-acp" || fields[0] == "vibe") {
		fields = fields[1:]
	}
	if len(fields) == 0 {
		return ""
	}
	version := strings.TrimPrefix(fields[0], "v")
	if validHarnessVersion(version) {
		return version
	}
	return ""
}

// A host JDK or Python can be shadowed only when the toolbox destination is free.
// A system package can be upgraded only if it supplies the detected runtime.
func (s *Service) canUpdateRow(row ToolboxComponentDto, comp toolcatalog.Component, platform string) bool {
	if s.cfg.Prefix == "" || (row.State != StateInstalled && row.State != StatePresent) {
		return false
	}
	recipe, ok := s.updateRecipe(comp, platform)
	if !ok {
		return false
	}
	if recipe.Channel == toolcatalog.ChannelSystem {
		pkg := strings.TrimSuffix(recipe.Packages[0], "-jdk")
		return row.Runtime != nil && strings.HasPrefix(row.Runtime.Package, pkg+"-")
	}
	if row.State == StatePresent && (recipe.Channel == toolcatalog.ChannelTemurin || recipe.Channel == toolcatalog.ChannelUVPython) {
		return row.CanInstall
	}
	return true
}

// CheckUpdates uses a separate request so publisher lookups do not delay the inventory.
func (s *Service) CheckUpdates(ctx context.Context) map[string]ToolboxUpdateDto {
	updates := map[string]ToolboxUpdateDto{}
	if strings.TrimSpace(s.cfg.Prefix) == "" {
		return updates
	}
	in := &installer{cfg: s.cfg, log: &jobLog{}, client: s.releaseClient}
	var checking sync.WaitGroup
	var mu sync.Mutex
	platform := s.cfg.Platform()
	for _, comp := range s.catalog.All() {
		recipe, ok := s.updateRecipe(comp, platform)
		if !ok {
			continue
		}
		checking.Go(func() {
			row := s.rowFor(ctx, comp, platform, nil)
			if !row.ChecksUpdates {
				return
			}
			next, err := in.newerRelease(ctx, recipe, row.Version)
			if err != nil && ctx.Err() == nil {
				inventory.LogToolbox.Warn("could not check for a toolbox update", "component", comp.ID, "error", err)
			}
			if next.version != "" || err != nil {
				mu.Lock()
				updates[comp.ID] = ToolboxUpdateDto{Version: next.version, CheckFailed: err != nil}
				mu.Unlock()
			}
		})
	}
	checking.Wait()
	return updates
}

func (s *Service) Update(id string) (*ToolboxJobDto, error) {
	if strings.TrimSpace(s.cfg.Prefix) == "" {
		return nil, toolfaults.ErrToolboxDisabled
	}
	comp, ok := s.catalog.Get(id)
	if !ok {
		return nil, fmt.Errorf("%w: %s", toolfaults.ErrUnknownComponent, id)
	}
	recipe, ok := s.updateRecipe(comp, s.cfg.Platform())
	if !ok {
		return nil, fmt.Errorf("%w: %s has no automatic release check", toolfaults.ErrNotHere, comp.Title)
	}
	closure, err := s.installPlan([]string{id}, id)
	if err != nil {
		return nil, err
	}
	job, err := s.runner.start("update", closure, func(log *jobLog) error {
		ctx := context.Background()
		row := s.rowFor(ctx, comp, s.cfg.Platform(), nil)
		if !row.ChecksUpdates {
			return fmt.Errorf("%s cannot be updated. Select Re-read in Extensions and Components to check the installation", comp.Title)
		}
		in := &installer{cfg: s.cfg, log: log, client: s.releaseClient}
		next, err := in.newerRelease(ctx, recipe, row.Version)
		if err != nil {
			return err
		}
		if next.version == "" {
			log.printf("%s is up to date", comp.Title)
			return nil
		}
		if err := s.cfg.EnsureLayout(); err != nil {
			return err
		}
		if err := s.doInstall(closure[:len(closure)-1], s.cfg.Platform(), log); err != nil {
			return err
		}
		log.printf("Updating %s to %s", comp.Title, next.version)
		entry, err := in.installUpdate(comp, recipe, next)
		if err != nil {
			return err
		}
		if recipe.Channel == toolcatalog.ChannelPiRelease {
			log.printf("Choose Pi %s in the execution profiles that should use it. Existing profiles keep their version.", entry.Version)
			return s.recordPiInstallation(id, entry)
		}
		if comp.Harness != "" {
			if err := s.ledger.RecordHarnessUpdate(id, entry); err != nil {
				return err
			}
			s.warnOffPath(comp, log)
			return nil
		}
		// Updating an image package must never grant permission to uninstall it.
		if recipe.Channel == toolcatalog.ChannelSystem && row.State == StatePresent {
			return nil
		}
		return s.record(id, entry, log)
	})
	if err != nil {
		return nil, err
	}
	return job.dto(), nil
}

func (in *installer) installUpdate(comp toolcatalog.Component, recipe toolcatalog.Recipe, next release) (inventory.Entry, error) {
	entry := inventory.Entry{Installed: true, InstalledAt: inventory.Stamp()}
	switch recipe.Channel {
	case toolcatalog.ChannelTemurin:
		version, err := in.installTemurinAsset(recipe, next.temurin)
		entry.Version = version
		return entry, err
	case toolcatalog.ChannelPiRelease:
		recipe.Version = next.version
		command, version, err := in.installPiRelease(recipe, next.piIntegrity)
		entry.Command, entry.Version = command, version
		return entry, err
	case toolcatalog.ChannelSystem:
		return in.upgradeAlpine(comp, recipe, next.version)
	case toolcatalog.ChannelNodeTarball:
		recipe.Version = "v" + next.version
	default:
		recipe.Version = next.version
	}
	entry, err := in.install(comp, recipe)
	if err == nil && recipe.Channel == toolcatalog.ChannelUV && (entry.Version != next.version ||
		parsedHarnessVersion(harnessVersion(context.Background(), entry.Command)) != next.version) {
		return entry, fmt.Errorf("%s did not report the requested version %s", comp.Title, next.version)
	}
	return entry, err
}
