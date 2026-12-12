package runnerhttp

import (
	coreconfig "kiao/worker/internal/core/config"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/equipment"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	pkgConversations "kiao/worker/internal/hybridflow-runner/conversations"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	picli "kiao/worker/internal/hybridflow-runner/harnesses/pi"
	"path/filepath"
	"testing"
)

func piTestSetup(t *testing.T, binary string) (*runnerconfig.Config, *picli.PiProfiles, *pkgConversations.ConversationStore, pkgConversations.ConversationMeta) {
	t.Helper()
	root := t.TempDir()
	cfg := &runnerconfig.Config{Config: &coreconfig.Config{DCMSRoot: root, StatePath: filepath.Join(root, ".kiao-config"), AuthMode: "debug"}, BypassEnabled: true, MaxTurns: 4}
	vault, openErr := credentials.Open(root, filepath.Join(t.TempDir(), "vault"), "")
	if openErr != nil {
		t.Fatal(openErr)
	}
	cfg.Credentials = vault
	if binary == "" {
		var err error
		binary, err = filepath.Abs("../harnesses/pi/testdata/fake-pi.mjs")
		if err != nil {
			t.Fatal(err)
		}
	}
	profiles := picli.NewPiProfiles(cfg)
	doc := harnessapi.PiProfilesDocument{Version: 1, DefaultPiProfileID: "work", Installations: []equipment.HarnessInstallation{{ID: "reference", Harness: harnessapi.HarnessPi, Version: equipment.PiVersion, Path: binary, Protocol: equipment.PiRPCProtocol, External: true}}, Profiles: []harnessapi.PiProfile{{ID: "work", Name: "Work", InstallationID: "reference", DefaultModel: "openai/shared-model", DefaultEffort: "off", Connections: []harnessapi.PiConnection{{Provider: "openai", API: "openai-completions", BaseURL: "http://127.0.0.1:1/v1", Models: []harnessapi.PiModel{{ID: "shared-model", Reasoning: true, Input: []string{"text", "image"}, ContextWindow: 10000, MaxTokens: 1024}}}}}}}
	if err := profiles.WriteProfiles(doc); err != nil {
		t.Fatal(err)
	}
	store, err := pkgConversations.NewConversationStore(filepath.Join(cfg.StatePath, pkgConversations.ConversationsDirName))
	if err != nil {
		t.Fatal(err)
	}
	meta, err := store.Create(pkgConversations.ConversationMeta{Harness: harnessapi.HarnessPi, ProfileID: "work", Model: "openai/shared-model", Effort: "off", PermissionMode: runnerconfig.PermissionModeBypass, Thinking: true})
	if err != nil {
		t.Fatal(err)
	}
	return cfg, profiles, store, meta
}
