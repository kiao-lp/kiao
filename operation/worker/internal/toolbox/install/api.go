package install

import (
	"context"
	"fmt"
	"kiao/worker/internal/core/equipment"
	"kiao/worker/internal/core/filesystem"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolconfig "kiao/worker/internal/toolbox/config"
	"kiao/worker/internal/toolbox/docker"
	toolfaults "kiao/worker/internal/toolbox/faults"
	"kiao/worker/internal/toolbox/inventory"
	"kiao/worker/internal/toolbox/jdk"
	"kiao/worker/internal/toolbox/mcp"
	"kiao/worker/internal/toolbox/python"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
)

// Service is this library, wired. One per process.
type Service struct {
	*mcp.Registry
	cfg           *toolconfig.Config
	catalog       *toolcatalog.Catalog
	ledger        *inventory.Ledger
	runner        *runner
	releaseClient *http.Client
	imageRuntimes imageRuntimeInventory

	// bundled is what the deployment staged rather than what this panel installed: the kiao-mcp
	// servers, handed over by the program because their path is the hybridflow runner's own
	// configuration. They appear in the panel as rows that can be switched on and off and never
	// installed, which is the truth about them.
	bundled map[string]equipment.MCPServer

	installationRemoval func(id string) []string
}

// Start assembles the library and returns it ready to mount. The ledger is read before anything is
// served, and seeded on a store that has none from the MCP servers the deployment already
// configured — without that, this build would silently take those servers away from every turn,
// because the env variable stops being the authority the moment the ledger exists.
//
// bundled is the staged kiao-mcp servers, keyed by the short name the catalogue's `bundled` recipes
// name (`files`, `hybridflow`, and any overlaid one). An empty map is a deployment that staged no
// bundle, and those rows then read as unavailable.
func Start(cfg *toolconfig.Config, bundled map[string]equipment.MCPServer, seed []string) (*Service, error) {
	catalog, err := toolcatalog.LoadCatalog(cfg.CatalogDir)
	if err != nil {
		return nil, err
	}
	ledger, err := inventory.OpenLedger(cfg.LedgerPath())
	if err != nil {
		return nil, err
	}
	inventory.LogToolbox.Info("toolbox catalog", "sources", catalog.Sources(), "components", len(catalog.All()))

	// Seeded with the *catalogue* ids of the bundled servers the deployment named, which is what
	// the panel and the ledger speak; `files` on the wire of the old env variable is `kiao-files`
	// here.
	var seedIDs []string
	for _, short := range seed {
		if id, ok := bundledIDFor(catalog, short); ok {
			seedIDs = append(seedIDs, id)
		}
	}
	if err := ledger.Seed(seedIDs); err != nil {
		return nil, err
	}

	// Older Alpine installations recorded apk's unversioned python3 under "python".
	// The image owns that package. Only a uv installation can own the new row.
	if cfg.Platform() == toolcatalog.PlatformAlpine {
		comp, _ := catalog.Get("python")
		recipe, _ := comp.RecipeFor(toolcatalog.PlatformAlpine)
		old, _ := ledger.Get("python")
		if recipe.Channel == toolcatalog.ChannelUVPython && old.Installed && old.Command == "" &&
			(old.Version == "" || strings.HasPrefix(old.Version, "Python ")) {
			if err := ledger.Remove("python"); err != nil {
				return nil, err
			}
		}
	}

	svc := &Service{
		cfg: cfg, catalog: catalog, ledger: ledger, runner: &runner{}, bundled: bundled,
		Registry:      mcp.NewRegistry(cfg, catalog, ledger, bundled),
		releaseClient: &http.Client{Timeout: downloadTimeout},
		imageRuntimes: readImageRuntimeInventory(cfg.ImageInventory),
	}
	if strings.TrimSpace(cfg.Prefix) == "" {
		inventory.LogToolbox.Info("toolbox installs nothing in this deployment; set KIAO_WORKER_TOOLBOX_PATH to enable it")
	} else {
		inventory.LogToolbox.Info("toolbox ready", "prefix", cfg.Prefix, "platform", cfg.Platform())
	}
	// A component dropped from the catalogue leaves its ledger entry behind, and its files in the
	// prefix. Nothing reads either — MCPServers skips an id the catalogue does not declare and the
	// panel has no row to show — so the only way anyone learns the bytes are still there is if the
	// service says so once, at the moment it notices.
	if orphans := ledger.Orphans(catalog); len(orphans) > 0 {
		inventory.LogToolbox.Warn("the ledger records components this catalogue no longer declares; their files are still in the prefix",
			"components", orphans, "prefix", cfg.Prefix)
	}
	if servers := svc.MCPServers(); len(servers) > 0 {
		names := make([]string, 0, len(servers))
		for _, s := range servers {
			names = append(names, s.Name)
		}
		inventory.LogToolbox.Info("MCP servers registered for turns", "servers", names)
	}
	return svc, nil
}

// bundledIDFor answers the catalogue id whose bundled recipe names this short name.
func bundledIDFor(catalog *toolcatalog.Catalog, short string) (string, bool) {
	for _, comp := range catalog.All() {
		recipe, ok := comp.RecipeFor(toolcatalog.PlatformGeneric)
		if ok && recipe.Channel == toolcatalog.ChannelBundled && recipe.Package == short {
			return comp.ID, true
		}
	}
	return "", false
}

// State builds the whole panel in one answer: what this deployment can do, and every row with the
// one thing it is waiting for.
func (s *Service) State(ctx context.Context) ToolboxDto {
	platform := s.cfg.Platform()
	enabled := strings.TrimSpace(s.cfg.Prefix) != ""

	dto := ToolboxDto{
		Enabled:  enabled,
		Platform: platform,
		Strict:   len(s.MCPServers()) > 0,
	}
	if enabled {
		dto.Prefix = s.cfg.Prefix
	}
	if j := s.runner.latest(); j != nil {
		dto.Job = j.dto()
	}

	// Installed-ness of the dependencies is computed once for the whole list, so a row can say
	// which of its requirements are actually missing rather than repeating the catalogue.
	installed := map[string]bool{}
	for _, comp := range s.catalog.All() {
		for _, dep := range comp.Requires {
			if _, known := installed[dep]; !known {
				required, _ := s.catalog.Get(dep)
				installed[dep] = s.isPresent(required, platform)
			}
		}
	}

	for _, comp := range s.catalog.All() {
		dto.Components = append(dto.Components, s.rowFor(ctx, comp, platform, installed))
	}
	return dto
}

// rowFor is one component as the panel reads it.
func (s *Service) rowFor(ctx context.Context, comp toolcatalog.Component, platform string, installed map[string]bool) ToolboxComponentDto {
	entry, hasEntry := s.ledger.Get(comp.ID)

	row := ToolboxComponentDto{
		ID:          comp.ID,
		Kind:        comp.Kind,
		Harness:     comp.Harness,
		Title:       comp.Title,
		Role:        comp.Role,
		Requires:    comp.Requires,
		Version:     entry.Version,
		InstalledAt: entry.InstalledAt,
		Registered:  hasEntry && entry.Enabled,
		Tools:       entry.Tools,
		ToolBytes:   entry.ToolBytes,
		ProbedAt:    entry.ProbedAt,
	}
	// A harness row reads the same field the other way round: a server nobody registered is not
	// handed to a turn, while a harness nobody has said anything about is offered — it is a CLI on
	// the machine, and the panel's silence is not a reason to hide it from the dropdown.
	if comp.Harness != "" {
		row.Registered = !hasEntry || entry.Enabled
	}
	for _, dep := range comp.Requires {
		if !installed[dep] {
			row.MissingRequires = append(row.MissingRequires, dep)
		}
	}

	recipe, ok := comp.RecipeFor(platform)
	if !ok {
		row.State = StateUnavailable
		row.Reason = fmt.Sprintf("the catalogue has no recipe for %s", platform)
		return row
	}
	row.Channel = recipe.Channel
	if comp.ID == docker.ComponentID {
		s.describeDocker(ctx, &row, entry, recipe, platform)
		return row
	}
	if comp.ID == "graphviz" && s.cfg.RemotePlantUML {
		row.State, row.Version = StateUnavailable, ""
		row.Runtime = &ToolboxRuntimeDto{Origin: RuntimeRenderer}
		return row
	}

	if reason, blocked := s.blocked(comp, recipe, platform); blocked {
		row.State = StateBlocked
		row.Reason = reason
		return row
	}

	var runtimePath string
	switch {
	case recipe.IsJDK():
		runtimePath = s.describeJDK(&row, recipe, entry.Installed)

	case recipe.Channel == toolcatalog.ChannelUVPython:
		runtimePath = s.describePython(&row, recipe, entry.Installed)

	case recipe.Channel == toolcatalog.ChannelBundled:
		if _, staged := s.bundled[recipe.Package]; !staged {
			row.State = StateUnavailable
			row.Reason = "this deployment stages no kiao-mcp bundle"
			return row
		}
		row.State = StateInstalled

	case recipe.Channel == toolcatalog.ChannelRemote:
		row.State = StateInstalled

	case hasEntry && entry.Installed:
		row.State = StateInstalled
		command := entry.Command
		if recipe.Channel == toolcatalog.ChannelSystem && comp.Kind == toolcatalog.KindRuntime {
			row.Version, _, _ = s.presentOutside(comp, recipe)
		}
		if usesVersionCommand(comp, recipe) {
			// Older installs did not record Command. Read the binary because installations can
			// share a toolbox prefix even when they have separate ledgers.
			command = filepath.Join(s.cfg.BinDir(), recipe.Bin)
			if recipe.Channel == toolcatalog.ChannelNodeTarball {
				command = filepath.Join(s.cfg.NodeDir(), "bin", recipe.Bin)
			}
			row.Version = harnessVersion(ctx, command)
		}
		// The ledger is a record, not a guarantee: a prefix cleared by hand leaves it claiming an
		// install that is not there. Saying so is the difference between a broken turn and a row
		// with a button that fixes it.
		switch {
		case recipe.Channel == toolcatalog.ChannelPiRelease && !equipment.ManagedPiVersion(entry.Version):
			row.State = StateMissing
			row.Reason = fmt.Sprintf("Pi %s is required; install it and select it in your execution profiles", recipe.Version)
		case recipe.Channel == toolcatalog.ChannelPiRelease && !piInstallationCurrent(filepath.Join(s.cfg.Prefix, "pi", entry.Version)):
			row.State = StateMissing
			row.Reason = "Pi needs updated files. Install it again to keep using your existing profiles and sessions."
		case command != "" && !filesystem.FileExists(command):
			row.State = StateMissing
			row.Reason = "recorded as installed, but " + command + " is gone; install it again"
		// An installed server whose probe fails keeps its installed status and reports the failure,
		// so the panel distinguishes files on disk from a working MCP server.
		case entry.ProbeError != "":
			row.State = StateUnresponsive
			row.Reason = "installed, but it did not answer when it was started: " + entry.ProbeError
		}

	default:
		var version, missing string
		var here bool
		if usesVersionCommand(comp, recipe) {
			var path string
			path, missing, here = mcp.RuntimePath(s.cfg, recipe)
			if here {
				version = harnessVersion(ctx, path)
			}
		} else {
			version, missing, here = s.presentOutside(comp, recipe)
		}
		if here {
			row.State = StatePresent
			row.Version = version
			break
		}
		row.State = StateAvailable
		// A runtime the machine half has is the confusing row: `node` is right there and the panel
		// offers to install one anyway. Saying which piece is missing is the difference between a
		// button that looks redundant and one that looks necessary.
		if missing != "" && missing != recipe.Bin {
			row.Reason = fmt.Sprintf("this machine has %s but no %s; installing puts a complete one in the toolbox",
				recipe.Bin, missing)
		}
	}

	row.CanInstall = row.CanInstall || row.State == StateAvailable || row.State == StateMissing ||
		row.State == StateUnresponsive || (row.State == StateInstalled && (recipe.IsJDK() || recipe.Channel == toolcatalog.ChannelFFmpegRelease))
	s.describeRuntime(ctx, &row, recipe, runtimePath)
	if row.Runtime != nil && row.Runtime.Origin == RuntimeToolbox {
		switch recipe.Channel {
		case toolcatalog.ChannelNodeTarball, toolcatalog.ChannelUVBootstrap,
			toolcatalog.ChannelUV, toolcatalog.ChannelNPM:
			row.CanInstall = true
		}
	}
	row.ChecksUpdates = s.canUpdateRow(row, comp, platform)
	if row.State == StatePresent && row.Runtime == nil && row.Reason == "" {
		row.Reason = "Already on this machine."
	}
	return row
}

// blocked answers the preconditions that make a component not worth offering at all: a remote
// server with no credential, a channel this system has no way of running.
func (s *Service) blocked(comp toolcatalog.Component, recipe toolcatalog.Recipe, platform string) (string, bool) {
	if len(comp.RequiresEnv) > 0 {
		if _, ok := mcp.FirstSetEnv(comp.RequiresEnv); !ok {
			return comp.PreconditionHint, true
		}
	}
	switch recipe.Channel {
	case toolcatalog.ChannelNodeTarball, toolcatalog.ChannelTemurin:
		if _, ok := toolconfig.HostArch(); !ok {
			return "no build is published for this machine's architecture", true
		}
	case toolcatalog.ChannelFFmpegRelease:
		if _, ok := ffmpegTarget(); !ok {
			return "no FFmpeg build is published for this machine", true
		}
		// The archive is a `.tar.xz`, and tar hands the `J` to an `xz` of the machine's. Every Debian
		// and Ubuntu has one, and a machine without it has to be told before a 150 MB download rather
		// than after it — installing it is root's act, so the row says the command.
		if _, err := exec.LookPath("xz"); err != nil {
			return "this machine has no xz to open the FFmpeg archive with — `sudo apt-get install -y xz-utils`", true
		}
	case toolcatalog.ChannelSystem:
		if _, _, ok := toolconfig.SystemInstaller(platform); !ok {
			return "this system has no package manager this service may use", true
		}
	case toolcatalog.ChannelDetect:
		// Detect-only: presence is the whole answer, and a missing one is a system package to
		// install rather than an install to offer — this panel never writes outside its prefix,
		// and a package manager is root's to run.
		if _, _, here := s.presentOutside(comp, recipe); !here {
			if recipe.Bin == "dot" && os.Getenv("GRAPHVIZ_DOT") != "" {
				return "PlantUML's configured Graphviz executable is missing. Restore " + os.Getenv("GRAPHVIZ_DOT") +
					" or update the renderer configuration.", true
			}
			return fmt.Sprintf("this machine has no %s — `%s`",
				recipe.Bin, detectInstallCommand(platform, recipe.Packages)), true
		}
	}
	return "", false
}

// detectInstallCommand is the line a detect-only row suggests for what it cannot install itself.
// Generic answers apt-get: an unknown system is likelier a Debian the release file did not place
// than anything else, and a wrong guess here names a command rather than running one.
func detectInstallCommand(platform string, packages []string) string {
	if platform == toolcatalog.PlatformAlpine {
		return "apk add " + strings.Join(packages, " ")
	}
	return "sudo apt-get install -y " + strings.Join(packages, " ")
}

// isPresent answers the question a dependency asks: is this on the machine, whoever put it there.
func (s *Service) isPresent(comp toolcatalog.Component, platform string) bool {
	recipe, ok := comp.RecipeFor(platform)
	if !ok {
		return false
	}
	entry, _ := s.ledger.Get(comp.ID)
	if recipe.Channel == toolcatalog.ChannelUVPython {
		_, version := python.Find(s.cfg, recipe, entry.Installed)
		return version != ""
	}
	if recipe.IsJDK() {
		_, version := jdk.Find(s.cfg, recipe, entry.Installed)
		return version != ""
	}
	if entry.Installed {
		return true
	}
	_, _, here := s.presentOutside(comp, recipe)
	return here
}

// presentOutside answers whether a runtime is on the machine without this service having put it
// there — a JDK the operator installed, the node the image ships. Only runtimes are looked for:
// an MCP server is only ever "present" if this panel installed it, since nothing else on the machine
// would put one where a turn could reach it. The middle answer is the first executable the runtime
// owes its dependents that this machine does not have.
func (s *Service) presentOutside(comp toolcatalog.Component, recipe toolcatalog.Recipe) (string, string, bool) {
	if recipe.Channel == toolcatalog.ChannelPiRelease {
		for _, in := range s.HarnessInstallations() {
			if in.Version == recipe.Version {
				return in.Version, "", true
			}
		}
		return "", "", false
	}
	if comp.Kind != toolcatalog.KindRuntime || recipe.Bin == "" {
		return "", "", false
	}
	return mcp.Present(s.cfg, recipe)
}

// Install runs the dependency closure of ids and registers every MCP server among them. It answers
// the job to poll, not the outcome: the work happens on a goroutine and takes minutes.
func (s *Service) Install(ids []string) (*ToolboxJobDto, error) {
	if strings.TrimSpace(s.cfg.Prefix) == "" {
		return nil, toolfaults.ErrToolboxDisabled
	}
	closure, err := s.installPlan(ids, "")
	if err != nil {
		return nil, err
	}
	platform := s.cfg.Platform()
	if err := s.cfg.EnsureLayout(); err != nil {
		return nil, err
	}

	job, err := s.runner.start("install", closure, func(log *jobLog) error {
		return s.doInstall(closure, platform, log)
	})
	if err != nil {
		return nil, err
	}
	return job.dto(), nil
}

// Install and update share dependency resolution and destination ownership checks.
func (s *Service) installPlan(ids []string, updateID string) ([]string, error) {
	closure, err := s.resolve(ids)
	if err != nil {
		return nil, err
	}
	platform := s.cfg.Platform()
	for _, id := range closure {
		comp, _ := s.catalog.Get(id)
		recipe, ok := comp.RecipeFor(platform)
		if !ok {
			return nil, fmt.Errorf("%w: %s", toolfaults.ErrNotHere, id)
		}
		if id == docker.ComponentID {
			if _, found := s.RuntimeBinary(id); found {
				return nil, fmt.Errorf("%w: the worker already has a Docker client; select Re-read in Extensions and Components to diagnose the engine", toolfaults.ErrNotHere)
			}
			if _, _, supported := toolconfig.SystemInstaller(platform); recipe.Channel != toolcatalog.ChannelSystem || !supported {
				return nil, fmt.Errorf("%w: install Docker Engine and its client on the Linux host as described in the owner guide", toolfaults.ErrNotHere)
			}
		}
		if recipe.IsJDK() {
			entry, _ := s.ledger.Get(id)
			home := jdk.Home(s.cfg, recipe)
			if !(id == updateID && recipe.Channel == toolcatalog.ChannelSystem) && !entry.Installed && jdk.Version(home, recipe.Version) != "" {
				return nil, fmt.Errorf("%w: JDK %s at %s is managed outside this toolbox", toolfaults.ErrNotHere, recipe.Version, home)
			}
		}
		if recipe.Channel == toolcatalog.ChannelUVPython {
			entry, _ := s.ledger.Get(id)
			target := filepath.Join(s.cfg.BinDir(), recipe.Bin)
			if _, err := os.Lstat(target); !entry.Installed && err == nil {
				return nil, fmt.Errorf("%w: %s already exists outside this installation's inventory", toolfaults.ErrNotHere, target)
			}
		}
		// A detect-only row has no Install button, but the endpoint is still reachable: asking
		// for one names the command instead of starting a job that could only fail.
		if recipe.Channel == toolcatalog.ChannelDetect {
			return nil, fmt.Errorf("%w: %s is reported by this panel but installed with `%s`",
				toolfaults.ErrNotHere, id, detectInstallCommand(platform, recipe.Packages))
		}
	}
	return closure, nil
}

// resolve turns what was asked into what will be done: the transitive closure, dependencies first,
// with anything already installed dropped. The asked-for ids stay in even when installed, so
// "install" on a row that is already there means "install it again", which is how a StateMissing
// row is repaired.
func (s *Service) resolve(ids []string) ([]string, error) {
	if len(ids) == 0 {
		return nil, fmt.Errorf("%w: no component named", toolfaults.ErrUnknownComponent)
	}
	for _, id := range ids {
		if _, ok := s.catalog.Get(id); !ok {
			return nil, fmt.Errorf("%w: %s; known: %s", toolfaults.ErrUnknownComponent, id, s.catalog.KnownIDs())
		}
	}
	closure, err := s.catalog.Closure(ids)
	if err != nil {
		return nil, err
	}
	asked := map[string]bool{}
	for _, id := range ids {
		asked[id] = true
	}
	platform := s.cfg.Platform()
	var todo []string
	for _, id := range closure {
		comp, _ := s.catalog.Get(id)
		if !asked[id] && s.isPresent(comp, platform) {
			continue
		}
		todo = append(todo, id)
	}
	return todo, nil
}

// doInstall is the job body: each component in dependency order, then its probe, then the ledger.
// The ledger is written per component rather than at the end, so a run that fails on the fifth of
// six leaves the four that worked recorded as installed — which is what they are.
func (s *Service) doInstall(closure []string, platform string, log *jobLog) error {
	in := &installer{cfg: s.cfg, log: log, client: s.releaseClient}
	for _, id := range closure {
		comp, _ := s.catalog.Get(id)
		recipe, _ := comp.RecipeFor(platform)
		log.printf("── %s (%s, %s) ──", comp.Title, comp.ID, recipe.Channel)

		previous, _ := s.ledger.Get(id)
		entry, err := in.installOrRepair(comp, recipe, previous)
		if err != nil {
			return fmt.Errorf("%s: %w", comp.ID, err)
		}
		if err := s.record(id, entry, log); err != nil {
			return err
		}
		if comp.Harness != "" {
			// The one thing a harness CLI's install can succeed at and still not deliver. The two
			// halves find a binary by different routes: this one looks in the prefix first, while
			// the hybridflow runner spawns a bare `claude` and lets the process PATH resolve it.
			// In the image they agree — the Dockerfile puts the prefix's bin on PATH — and on a
			// machine whose prefix is under ~/.local they do not, which reads as a green row and an
			// harness tab with nothing in it. Said in the log of the install that caused it, which is
			// the one place somebody is already looking.
			s.warnOffPath(comp, log)
		}
	}
	return nil
}

// warnOffPath reports when the worker's PATH selects a different harness executable.
func (s *Service) warnOffPath(comp toolcatalog.Component, log *jobLog) {
	recipe, ok := comp.RecipeFor(s.cfg.Platform())
	if !ok || recipe.Bin == "" || s.cfg.Target != "" || recipe.Channel == toolcatalog.ChannelPiRelease {
		return
	}
	dest := filepath.Join(s.cfg.BinDir(), recipe.Bin)
	if selected, err := exec.LookPath(recipe.Bin); err == nil && filepath.Clean(selected) == dest {
		return
	}
	log.printf("WARNING: %s is installed at %s. Put %s first on the worker's PATH and restart the worker to use it",
		recipe.Bin, dest, s.cfg.BinDir())
}

// record puts one component the driver has just installed into the ledger, and — for an MCP server
// — proves it starts before leaving it switched on. Separate from the loop above so a test can
// reach the part that matters without a real install behind it.
//
// An MCP server is registered by installing it, which is what the button says. It is probed first,
// so a server that will not start is a failed install here rather than a turn with quietly missing
// tools later. The entry has to be written *before* the probe, because the probe resolves its
// command out of it — so a probe that fails has to un-register what it just wrote, or the server it
// has proved does not start would be handed to every turn from then on.
//
// What the failure leaves behind is the point of the record: the files are on the machine and the
// ledger says so, *and* it says the handshake failed and why. The row then reads "installed, but it
// did not answer: …" instead of a green "installed", which is the whole difference between a person
// who knows to look and a person who does not.
func (s *Service) record(id string, entry inventory.Entry, log *jobLog) error {
	comp, _ := s.catalog.Get(id)

	// Installing a harness's CLI switches that harness on, for the reason installing a server
	// registers it: the button was pressed by somebody who wants the thing. It matters because the
	// switch and the install write the same field — without this, installing a CLI that had been
	// switched off would put the bytes back and leave the dropdown empty.
	if comp.Harness != "" {
		if previous, _ := s.ledger.Get(id); previous.Installed {
			if comp.Harness == "pi" {
				return s.recordPiInstallation(id, entry)
			}
			return s.ledger.RecordHarnessUpdate(id, entry)
		}
		entry.Enabled = true
	}

	if comp.Kind == toolcatalog.KindMCP {
		entry.Enabled = true
		entry.ProbedAt, entry.ProbeError = "", ""
		if err := s.ledger.Put(id, entry); err != nil {
			return err
		}
		server, resolved := s.ServerFor(comp)
		switch {
		case resolved && server.Type == equipment.MCPStdio:
			log.printf("starting %s to check it answers", comp.Server)
			result, err := mcp.ProbeServer(s.cfg, server.Command, server.Args, server.Env)
			if err != nil {
				entry.Enabled, entry.ProbedAt, entry.ProbeError = false, inventory.Stamp(), err.Error()
				if writeErr := s.ledger.Put(id, entry); writeErr != nil {
					return writeErr
				}
				log.printf("%s is installed but was not switched on: %v", comp.Server, err)
				return fmt.Errorf("%s: %w", comp.ID, err)
			}
			entry.Tools, entry.ToolBytes, entry.ProbedAt = result.Tools, result.ToolBytes, inventory.Stamp()
			log.printf("%s declares %d tools, %d bytes of definitions on every request",
				comp.Server, result.Tools, result.ToolBytes)

		// Installed, and there is nothing to start: an installed server that resolves to no command
		// is a driver that reported success over an empty result, and registering it would hand
		// every turn a name with no process behind it. Bundled and remote servers are the two that
		// legitimately have nothing of their own to run.
		case !resolved && entry.Installed:
			entry.Enabled = false
			if writeErr := s.ledger.Put(id, entry); writeErr != nil {
				return writeErr
			}
			return fmt.Errorf("%s: installed, but nothing to run it with", comp.ID)
		}
	}

	if err := s.ledger.Put(id, entry); err != nil {
		return err
	}
	log.printf("%s installed", comp.ID)
	return nil
}

// Uninstall removes what this service installed, refusing anything else. Two refusals, and both are
// the same principle: the ledger is the boundary of what this panel owns. Something it did not
// install is not its to remove, and something another installed component still needs is not either.
func (s *Service) Uninstall(ids []string) (*ToolboxJobDto, error) {
	for _, id := range ids {
		if comp, ok := s.catalog.Get(id); ok {
			if recipe, ok := comp.RecipeFor(s.cfg.Platform()); ok && recipe.Channel == toolcatalog.ChannelPiRelease {
				version := recipe.Version
				if entry, _ := s.ledger.Get(id); entry.Installed {
					version = entry.Version
				}
				if err := s.piRemovalRefusal(version); err != nil {
					return nil, err
				}
			}
		}
	}

	if strings.TrimSpace(s.cfg.Prefix) == "" {
		return nil, toolfaults.ErrToolboxDisabled
	}
	platform := s.cfg.Platform()
	for _, id := range ids {
		comp, ok := s.catalog.Get(id)
		if !ok {
			return nil, fmt.Errorf("%w: %s; known: %s", toolfaults.ErrUnknownComponent, id, s.catalog.KnownIDs())
		}
		recipe, ok := comp.RecipeFor(platform)
		if !ok {
			return nil, fmt.Errorf("%w: %s", toolfaults.ErrNotHere, id)
		}
		entry, recorded := s.ledger.Get(id)
		if recipe.Channel != toolcatalog.ChannelBundled && recipe.Channel != toolcatalog.ChannelRemote && (!recorded || !entry.Installed) {
			return nil, fmt.Errorf("%w: %s", toolfaults.ErrNotInstalled, id)
		}
		if id == docker.ComponentID {
			bin, _ := s.RuntimeBinary(id)
			if source := s.runtimeProvenance(context.Background(), bin, entry.Installed, recipe); source != nil && source.Origin == RuntimeImage {
				return nil, fmt.Errorf("%w: the Docker client is supplied by the KIAO image", toolfaults.ErrNotInstalled)
			}
		}
		for _, dependent := range s.catalog.Dependents(id) {
			if going(ids, dependent) {
				continue
			}
			if e, ok := s.ledger.Get(dependent); ok && e.Installed {
				return nil, fmt.Errorf("%w: %s is required by %s", toolfaults.ErrStillRequired, id, dependent)
			}
		}
	}

	// Dependents first, so removing uv and fetch together removes fetch with uv still there to do
	// it. The closure is dependencies-first, so it is walked backwards.
	ordered, err := s.catalog.Closure(ids)
	if err != nil {
		return nil, err
	}
	var plan []string
	for i := len(ordered) - 1; i >= 0; i-- {
		if going(ids, ordered[i]) {
			plan = append(plan, ordered[i])
		}
	}

	job, err := s.runner.start("uninstall", plan, func(log *jobLog) error {
		in := newInstaller(s.cfg, log)
		for _, id := range plan {
			comp, _ := s.catalog.Get(id)
			recipe, _ := comp.RecipeFor(platform)
			entry, _ := s.ledger.Get(id)
			log.printf("── removing %s (%s) ──", comp.Title, comp.ID)
			if err := in.uninstall(comp, recipe, entry); err != nil {
				return fmt.Errorf("%s: %w", comp.ID, err)
			}
			if recipe.Channel == toolcatalog.ChannelPiRelease && len(entry.PreviousPiVersions) != 0 {
				if err := s.restorePreviousPi(id, entry); err != nil {
					return err
				}
			} else if err := s.ledger.Remove(id); err != nil {
				return err
			}
			log.printf("%s removed", comp.ID)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return job.dto(), nil
}

func going(ids []string, id string) bool {
	for _, candidate := range ids {
		if candidate == id {
			return true
		}
	}
	return false
}

// SetRegistered switches a row on or off for turns, without touching what is on disk. On an MCP
// server it is the whole of what a bundled or remote row offers, and on an installed one it is how
// a server is kept but taken out of the bill every request pays.
//
// **On a harness's CLI it is the answer to a question uninstall cannot always give.** A `claude` or
// a `codex` that this panel did not install — one baked into the image, one the operator put on
// the machine themselves — is not the panel's to remove, and until this switch existed the row for
// it said "on this machine" and offered nothing at all. Withdrawing the harness is a different act
// from deleting the binary, and it is the one that is always available.
func (s *Service) SetRegistered(ids []string, enabled bool) error {
	platform := s.cfg.Platform()
	for _, id := range ids {
		comp, ok := s.catalog.Get(id)
		if !ok {
			return fmt.Errorf("%w: %s; known: %s", toolfaults.ErrUnknownComponent, id, s.catalog.KnownIDs())
		}
		if comp.Kind != toolcatalog.KindMCP && comp.Harness == "" {
			return fmt.Errorf("%w: %s is neither an MCP server nor a harness", toolfaults.ErrUnknownComponent, id)
		}
		if _, ok := comp.RecipeFor(platform); !ok {
			return fmt.Errorf("%w: %s", toolfaults.ErrNotHere, id)
		}
		// The switch is the other way into the failure the probe exists to catch. A row that says
		// "it did not answer" and a switch that turns it on anyway would be a panel arguing with
		// itself; installing again is what re-asks the question.
		if enabled {
			if entry, ok := s.ledger.Get(id); ok && entry.ProbeError != "" {
				return fmt.Errorf("%w: %s — %s", toolfaults.ErrNotAnswering, id, entry.ProbeError)
			}
		}
	}
	for _, id := range ids {
		if err := s.ledger.SetEnabled(id, enabled); err != nil {
			return err
		}
	}
	sorted := append([]string{}, ids...)
	sort.Strings(sorted)
	inventory.LogToolbox.Info("registration changed", "components", sorted, "registered", enabled)
	return nil
}

// Job answers one job by id, for the panel's poll.
func (s *Service) Job(id string) (*ToolboxJobDto, error) {
	j, ok := s.runner.get(id)
	if !ok {
		return nil, fmt.Errorf("%w: %s", toolfaults.ErrNoJob, id)
	}
	return j.dto(), nil
}
