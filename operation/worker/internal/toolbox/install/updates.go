package install

import (
	"context"
	"fmt"
	"kiao/worker/internal/core/process"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolfaults "kiao/worker/internal/toolbox/faults"
	"kiao/worker/internal/toolbox/inventory"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/mod/semver"
)

const releaseCheckTimeout = 5 * time.Second

// Release URLs require a complete version, including its patch number.
var releaseVersion = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+`)

func isUpdatableHarnessChannel(channel string) bool {
	return channel == toolcatalog.ChannelClaudeRelease || channel == toolcatalog.ChannelCodexRelease
}

func (s *Service) updateRecipe(comp toolcatalog.Component, platform string) (toolcatalog.Recipe, bool) {
	recipe, ok := comp.RecipeFor(platform)
	if !ok || comp.Kind != toolcatalog.KindRuntime || comp.Harness == "" ||
		(recipe.Version != "" && recipe.Version != "latest") {
		return recipe, false
	}
	if _, blocked := s.blocked(comp, recipe, platform); blocked {
		return recipe, false
	}
	switch recipe.Channel {
	case toolcatalog.ChannelClaudeRelease:
		_, ok = ClaudeTarget(platform)
	case toolcatalog.ChannelCodexRelease:
		_, ok = CodexTarget()
	default:
		ok = false
	}
	return recipe, ok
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
	if len(fields) > 0 && fields[0] == "codex-cli" {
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

// newerHarnessRelease compares the publisher's current release with the executable on disk.
// The returned version is the install pin for this attempt, regardless of later releases.
func (in *installer) newerHarnessRelease(ctx context.Context, channel, path string) (string, error) {
	current := parsedHarnessVersion(harnessVersion(ctx, path))
	if current == "" {
		return "", fmt.Errorf("could not determine the installed version of %s", path)
	}
	ctx, cancel := context.WithTimeout(ctx, releaseCheckTimeout)
	defer cancel()
	var latest string
	var err error
	if channel == toolcatalog.ChannelClaudeRelease {
		latest, err = in.latestClaudeVersion(ctx)
	} else {
		var tag string
		tag, err = in.latestCodexTag(ctx)
		latest = strings.TrimPrefix(tag, "rust-v")
	}
	if err != nil {
		return "", err
	}
	if semver.Compare("v"+latest, "v"+current) <= 0 {
		return "", nil
	}
	return latest, nil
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
		path, found := s.RuntimeBinary(comp.ID)
		if !found {
			continue
		}
		checking.Go(func() {
			version, err := in.newerHarnessRelease(ctx, recipe.Channel, path)
			if err != nil && ctx.Err() == nil {
				inventory.LogToolbox.Warn("could not check for a harness update", "component", comp.ID, "error", err)
			}
			if version != "" || err != nil {
				mu.Lock()
				updates[comp.ID] = ToolboxUpdateDto{Version: version, CheckFailed: err != nil}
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
	job, err := s.runner.start("update", []string{id}, func(log *jobLog) error {
		path, found := s.RuntimeBinary(id)
		if !found {
			return fmt.Errorf("%s is missing. Select Re-read in Extensions and Components to install it", comp.Title)
		}
		in := &installer{cfg: s.cfg, log: log, client: s.releaseClient}
		version, err := in.newerHarnessRelease(context.Background(), recipe.Channel, path)
		if err != nil {
			return err
		}
		if version == "" {
			log.printf("%s is up to date", comp.Title)
			return nil
		}
		if err := s.cfg.EnsureLayout(); err != nil {
			return err
		}
		log.printf("Updating %s to %s", comp.Title, version)
		recipe.Version = version
		entry, err := in.install(comp, recipe)
		if err != nil {
			return err
		}
		if err := s.ledger.RecordHarnessUpdate(id, entry); err != nil {
			return err
		}
		s.warnOffPath(comp, log)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return job.dto(), nil
}
