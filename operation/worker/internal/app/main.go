package app

import (
	"context"
	"errors"
	"fmt"
	"kiao/credentialstore"
	"kiao/gitidentity"
	"kiao/worker/internal/core/access"
	coreconfig "kiao/worker/internal/core/config"
	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/filesystem"
	"kiao/worker/internal/core/httpbroker"
	"kiao/worker/internal/core/logging"
	"kiao/worker/internal/core/mcp"
	"kiao/worker/internal/core/process"
	"kiao/worker/internal/files"
	fileconfig "kiao/worker/internal/files/configuration"
	"kiao/worker/internal/files/migrations"
	"kiao/worker/internal/files/scope"
	runner "kiao/worker/internal/hybridflow-runner"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	imagecli "kiao/worker/internal/hybridflow-runner/harnesses/isolated/native"
	"kiao/worker/internal/hybridflow-runner/skills"
	"kiao/worker/internal/toolbox"
	"kiao/worker/internal/toolbox/cli"
	toolconfig "kiao/worker/internal/toolbox/config"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

func Run() {
	if imagecli.RunHelper() || containerexec.RunCodexHelper() || containerexec.RunGitHelper() || credentials.RunGitHook() {
		return
	}
	if process.RunHarnessProcessSupervisor() || containerexec.RunGuard() {
		return
	}
	if mcp.RunStdioRelay() {
		return
	}
	// Build-time preinstallation needs no store, port or deployment configuration.
	if len(os.Args) > 1 && os.Args[1] == "toolbox" {
		os.Exit(cli.RunCLI(os.Args[2:]))
	}

	// Each service family extends the shared deployment settings.
	shared := coreconfig.LoadConfig()
	if len(os.Args) > 1 && os.Args[1] == "http-broker" {
		if err := runHTTPBroker(shared.DCMSRoot, os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "prepare-state" {
		logging.LogToStderr()
		if err := prepareState(shared, os.Args[2:]); err != nil {
			logging.LogMain.Error("cannot prepare worker state", "error", err)
			os.Exit(1)
		}
		return
	}
	fileCfg := fileconfig.LoadConfig(shared)
	if len(os.Args) == 2 && os.Args[1] == "migrate-files" {
		if err := migrateFilesOnly(fileCfg); err != nil {
			logging.LogMain.Error("file migration command failed", "error", err)
			os.Exit(1)
		}
		return
	}
	hybridflowRunnerCfg := runnerconfig.LoadConfig(shared)
	if len(os.Args) == 2 && os.Args[1] == "import-service-credentials" {
		store, err := openCredentialStore(shared.DCMSRoot)
		if err == nil {
			hybridflowRunnerCfg.Credentials = store
			err = hybridflowRunnerCfg.ImportServiceCredentials()
		}
		if err != nil {
			logging.LogMain.Error("could not import service credentials", "error", err)
			os.Exit(1)
		}
		return
	}
	toolCfg := toolconfig.LoadConfig(shared)

	problems := append(fileCfg.Validate(), hybridflowRunnerCfg.Validate()...)
	if problems = append(problems, toolCfg.Validate()...); len(problems) > 0 {
		for _, p := range problems {
			logging.LogMain.Error("invalid configuration", "problem", p)
		}
		os.Exit(1)
	}
	stateLock, err := filesystem.LockWorkerState(shared.DCMSRoot, shared.StatePath, filesystem.AllowLegacyState)
	if err != nil {
		logging.LogMain.Error("state directory failure; aborting startup", "error", err)
		os.Exit(1)
	}
	defer stateLock.Close()
	shared.StatePath = filepath.Dir(stateLock.Name())
	logging.InitLogFile()

	// A runner without an explicit id keeps its identity in the store's state directory.
	if hybridflowRunnerCfg.RunnerID == "" {
		id, err := runnerconfig.RunnerIDFromState(shared.StatePath)
		if err != nil {
			logging.LogMain.Error("runner configuration failure; aborting startup", "error", err)
			os.Exit(1)
		}
		hybridflowRunnerCfg.RunnerID = id
	}
	logging.LogMain.Info("kiao-worker starting")
	logResolvedConfig(fileCfg, hybridflowRunnerCfg, toolCfg)

	credentialStore, err := openCredentialStore(shared.DCMSRoot)
	if err != nil {
		logging.LogMain.Error("could not open the credential store", "error", err)
		os.Exit(1)
	}
	hybridflowRunnerCfg.Credentials = credentialStore
	native, err := hybridflowRunnerCfg.StartNativeCredentials()
	if err != nil {
		logging.LogMain.Error("could not prepare harness credentials", "error", err)
		os.Exit(1)
	}
	defer native.Close()
	shared.PrivatePaths = []string{credentialStore.Directory(), credentialStore.LegacyDirectory(), native.Directory()}

	if err := gitidentity.Install(shared.StatePath); err != nil {
		logging.LogMain.Error("cannot configure Git subprocesses; aborting startup", "error", err)
		os.Exit(1)
	}

	skills.RetireLegacyCopies(shared.DCMSRoot)

	// The store's exclusions from automatic document passes — seeded with defaults on a
	// store that has none, and absorbing a legacy migration-ignore on a store written by the
	// previous layout. Before the migration runner, which is one of the passes it bounds.
	scope.EnsureStoreDeclaration(fileCfg)
	// Logged on every start, not only when a migration is pending: the link fixer is bounded by the
	// same declaration and runs on every rename and every delete, and so are search and the scope a
	// delete reports. What the passes will not touch, and where a search will not look, is the one
	// thing an operator has no other way of checking.
	scope.LogStoreDeclaration(fileCfg)
	// The catalogue the review of an upload highlights against — credentials, classification
	// markings, personal data. Seeded on a store that has never been configured, because a gate
	// nobody has written JSON for is a gate that never fires.
	fileconfig.EnsureImportGateMatchers(fileCfg)
	// Delivered PDF themes follow the build; store-specific themes keep their own filenames.
	fileconfig.SyncPdfThemes(fileCfg)

	// Adopt legacy conversations and Dashboard configuration under the state lock,
	// before migrations and service readers (see state_legacy.go).
	if moved := adoptLegacyState(shared); moved > 0 {
		logging.LogMain.Info("adopted state from the previous layout",
			"entries", moved, "state_path", shared.StatePath)
	}

	// A store that last ran before the Dashboard rename still carries its configuration
	// documents under their old names. They are renamed here, under the same lock and before
	// the migration runner and every reader (see state_legacy.go).
	if renamed := adoptRenamedStateDocs(shared.StatePath); renamed > 0 {
		logging.LogMain.Info("renamed state files to their current names",
			"entries", renamed, "state_path", shared.StatePath)
	}

	// Apply pending file-store migrations before accepting traffic, so the service never serves
	// on a half-migrated store. Migration failures abort startup by default.
	if err := migrations.RunMigrations(fileCfg); err != nil {
		logging.LogMain.Error("migration failure; aborting startup", "error", err)
		os.Exit(1)
	}

	// The document store: browsing, searching, Git, link repair, actions, configuration documents.
	fileSvc, err := files.Start(fileCfg)
	if err != nil {
		logging.LogMain.Error("file service failure; aborting startup", "error", err)
		os.Exit(1)
	}

	// The outfitting of the machine: what is installed on it so that a turn can use it, and which
	// MCP servers a turn is handed. It is built before the hybridflow runner because it is what
	// answers that question — and it is given what the staged kiao-mcp bundle offers, because that
	// bundle's path is the *other* library's configuration. The two never import each other; this
	// is the one place that knows both, which is what it is for.
	bundled, err := runnerconfig.BundledMCPServers(hybridflowRunnerCfg)
	if err != nil {
		logging.LogMain.Error("MCP bundle failure; aborting startup", "error", err)
		os.Exit(1)
	}
	toolSvc, err := toolbox.Start(toolCfg, bundled, runnerconfig.ConfiguredMCPServers(hybridflowRunnerCfg))
	if err != nil {
		logging.LogMain.Error("toolbox failure; aborting startup", "error", err)
		os.Exit(1)
	}

	brokerRegistry, err := httpbroker.OpenRegistry(credentialStore.Location())
	if err != nil {
		logging.LogMain.Warn("HTTP broker registry unavailable", "error", err)
	}
	hybridflowRunnerCfg.Containers = &containerexec.Executor{
		HTTPBroker: &httpbroker.Broker{Registry: brokerRegistry, Store: credentialStore},
		Root:       shared.DCMSRoot, StatePath: shared.StatePath, PrivatePaths: append(native.PrivatePaths(), shared.PrivatePaths...),
		ControlPath: toolCfg.ExecutionControlPath, HostControlPath: toolCfg.DockerHostControlPath,
		Workspace: toolSvc.ContainerWorkspace,
		Transports: map[string]containerexec.Transport{
			"http-status":                    containerexec.HTTPStatus{Store: credentialStore},
			containerexec.GitSSHTransport:    containerexec.GitSSH{Store: credentialStore},
			containerexec.GHCRPushTransport:  containerexec.GHCRPush{Store: credentialStore},
			containerexec.ResponsesTransport: containerexec.Responses{Store: credentialStore},
		},
	}

	// The runner manages conversations and turns and reaches hybridflow-store over HTTP.
	hybridflowRunnerSvc, err := runner.Start(hybridflowRunnerCfg, toolSvc)
	if err != nil {
		logging.LogMain.Error("hybridflow-runner failure; aborting startup", "error", err)
		os.Exit(1)
	}
	// Where ffmpeg is, for the save that cuts a video's segments into files of their own. The
	// toolbox knows, and is asked at every save, so that installing ffmpeg from the configuration
	// panel works on the next click.
	fileSvc.UseFFmpeg(func() (string, bool) { return toolSvc.RuntimeBinary("ffmpeg") })

	// Adopt the saved runner identity before the next heartbeat or Play.
	fileSvc.OnRunnerConfigSaved(hybridflowRunnerSvc.SyncRunnerIdentity)

	// The one place a credential other than a Keycloak JWT is accepted: the turns this very process
	// spawns, calling back in through their MCP servers.
	authenticator := access.NewAuthenticator(shared)
	if tokens := hybridflowRunnerSvc.TurnTokens(); tokens != nil {
		authenticator.AcceptTurnTokens(tokens)
	}

	if err := credentialStore.InstallGit(shared.StatePath); err != nil {
		logging.LogMain.Error("could not configure Git credentials", "error", err)
		os.Exit(1)
	}
	srv := &Server{credentials: hybridflowRunnerSvc.CredentialCatalog(), auth: authenticator, files: fileSvc, hybridflowRunner: hybridflowRunnerSvc, toolbox: toolSvc}

	httpServer := &http.Server{
		Addr:    ":" + shared.Port,
		Handler: srv.handler(),
		// Bound slow-header attacks and idle keep-alives. Deliberately no ReadTimeout or
		// WriteTimeout: those would abort large file up/downloads and the long-lived
		// /ws/hybridflow-runner WebSocket, which are legitimate here.
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	listener, err := net.Listen("tcp", httpServer.Addr)
	if err != nil {
		logging.LogMain.Error("server error", "error", err)
		os.Exit(1)
	}
	workerContext, cancelWorker := context.WithCancel(context.Background())
	defer cancelWorker()

	// Graceful shutdown: on SIGINT/SIGTERM (systemd stop), stop accepting connections, kill any
	// active turns, and drain in-flight requests within the grace period.
	shutdownDone := make(chan struct{})
	go func() {
		sig := make(chan os.Signal, 1)
		signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
		s := <-sig
		logging.LogMain.Info("shutting down", "signal", s.String())
		cancelWorker()
		srv.hybridflowRunner.Shutdown()
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(ctx); err != nil {
			logging.LogMain.Error("graceful shutdown error", "error", err)
		}
		close(shutdownDone)
	}()

	logging.LogMain.Info("listening", "addr", httpServer.Addr)
	srv.hybridflowRunner.WorkerReady(workerContext)
	if err := httpServer.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
		logging.LogMain.Error("server error", "error", err)
		os.Exit(1)
	}
	<-shutdownDone
	logging.LogMain.Info("stopped")
}

func runHTTPBroker(root string, args []string) error {
	location, err := credentialstore.Locate(root, os.Getenv(credentialstore.AccountPathEnv), os.Getenv(credentialstore.LegacyPathEnv))
	if err != nil {
		return err
	}
	registry, err := httpbroker.OpenRegistry(location)
	if err != nil {
		return err
	}
	if len(args) > 0 && (args[0] == "connection-set" || args[0] == "connection-revoke") {
		if len(args) != 2 {
			return errors.New("usage: worker http-broker connection-set|connection-revoke NAME")
		}
		store, err := openCredentialStore(root)
		if err != nil {
			return err
		}
		if args[0] == "connection-revoke" {
			return httpbroker.ConfigureConnection(store, args[1], nil)
		}
		return httpbroker.ConfigureConnection(store, args[1], os.Stdin)
	}
	return httpbroker.RunCLI(registry, args, os.Stdout)
}

func openCredentialStore(root string) (*credentials.Store, error) {
	return credentials.Open(root, os.Getenv(credentialstore.AccountPathEnv), os.Getenv(credentialstore.LegacyPathEnv))
}

// Assemblies call this before starting anything that uses the worker state directory.
func prepareState(cfg *coreconfig.Config, args []string) error {
	location := filesystem.AllowLegacyState
	switch strings.Join(args, " ") {
	case "":
	case "--external":
		location = filesystem.RequireExternalState
	case "--mounted":
		location = filesystem.RequireMountedState
	default:
		return errors.New("usage: worker prepare-state [--external | --mounted]")
	}
	lock, err := filesystem.LockWorkerState(cfg.DCMSRoot, cfg.StatePath, location)
	if err != nil {
		return err
	}
	defer lock.Close()
	if location == filesystem.RequireMountedState {
		fmt.Println(filepath.Dir(lock.Name()))
	}
	return nil
}

// The maintenance command uses the serving process's state lock without starting services.
func migrateFilesOnly(cfg *fileconfig.Config) error {
	if !cfg.MigrationsEnabled || (cfg.MigrationsPath == "" && cfg.MigrationsSources == "") {
		return fmt.Errorf("migrate-files requires enabled, configured migration sources")
	}
	if problems := cfg.Validate(); len(problems) > 0 {
		return fmt.Errorf("invalid migration configuration: %s", strings.Join(problems, "; "))
	}
	lock, err := filesystem.LockWorkerState(cfg.DCMSRoot, cfg.StatePath, filesystem.AllowLegacyState)
	if err != nil {
		return err
	}
	defer lock.Close()
	cfg.StatePath = filepath.Dir(lock.Name())
	logging.InitLogFile()
	if err := gitidentity.Install(cfg.StatePath); err != nil {
		return err
	}
	return migrations.RunMigrations(cfg)
}

// logResolvedConfig emits the effective configuration at startup, in one line, whichever half owns
// a setting. No Config holds a secret (issuer/JWKS are public URLs, the Claude credentials entry is
// a file path, not the token), so every field is logged verbatim to make a deployment's actual
// settings auditable.
func logResolvedConfig(cfg *fileconfig.Config, hybridflowRunnerCfg *runnerconfig.Config, toolCfg *toolconfig.Config) {
	logging.LogMain.Info("configuration",
		"port", cfg.Port,
		"root_path", cfg.DCMSRoot,
		"state_path", cfg.StatePath,
		"auth_mode", cfg.AuthMode,
		"issuer_uri", cfg.IssuerURI,
		"jwk_set_uri", cfg.JwkSetURI,
		"git_user_name", cfg.GitUserName,
		"git_user_email", cfg.GitUserEmail,
		"link_fix_extensions", strings.Join(cfg.LinkFixExtensions, ","),
		"link_fix_workers", cfg.LinkFixWorkers,
		"migrations_path", cfg.MigrationsPath,
		"migrations_sources", cfg.MigrationsSources,
		"migrations_enabled", cfg.MigrationsEnabled,
		"migrations_fail_on_error", cfg.MigrationsFailOnErr,
		"node_binary", cfg.NodeBinary,
		"migrations_timeout", cfg.MigrationsTimeout,
		"hybridflow_runner_id", hybridflowRunnerCfg.RunnerID,
		"claude_credentials_path", hybridflowRunnerCfg.ClaudeCredentialsPath,
		"claude_login_enabled", hybridflowRunnerCfg.ClaudeLoginEnabled,
		"codex_login_enabled", hybridflowRunnerCfg.CodexLoginEnabled,
		"hybridflow_max_turns", hybridflowRunnerCfg.MaxTurns,
		"claude_setting_sources", hybridflowRunnerCfg.ClaudeSettingSources,
		"actions_path", cfg.ActionsPath,
		"shutdown_command", hybridflowRunnerCfg.ShutdownCommand,
		"mcp_path", hybridflowRunnerCfg.MCPPath,
		"mcp_servers", hybridflowRunnerCfg.MCPServers,
		"toolbox_path", toolCfg.Prefix,
		"toolbox_catalog_path", toolCfg.CatalogDir,
		"max_upload_bytes", cfg.MaxUploadBytes,
	)
}
