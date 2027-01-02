package pi

import (
	"encoding/json"
	"kiao/worker/internal/core/equipment"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestPiProfilesRejectUnsupportedInstallations(t *testing.T) {
	for _, scenario := range []struct{ version, protocol string }{
		{"1.2.0", "pi-rpc-1.3"},
		{"1.3.0", "pi-rpc-1.3"},
		{"1.3.0", equipment.PiRPCProtocol},
		{"1.5.2", "pi-rpc-1.5"},
		{"1.5.2", equipment.PiRPCProtocol},
		{"1.10.0", equipment.PiRPCProtocol},
		{equipment.PiVersion, "pi-rpc-1.5"},
		{equipment.PiVersion, "pi-rpc-1.3"},
		{"latest", equipment.PiRPCProtocol},
	} {
		t.Run(scenario.version+"/"+scenario.protocol, func(t *testing.T) {
			_, profiles, _, _ := piTestSetup(t, "")
			before := mustRead(t, profiles.path())
			doc, err := profiles.ReadProfiles()
			if err != nil {
				t.Fatal(err)
			}
			doc.Installations[0].Version = scenario.version
			doc.Installations[0].Protocol = scenario.protocol
			if err := profiles.WriteProfiles(doc); err == nil || !strings.Contains(err.Error(), equipment.PiVersion) {
				t.Fatalf("unsupported installation was not refused: %v", err)
			}
			if after := mustRead(t, profiles.path()); after != before {
				t.Fatal("refused installation changed the stored profiles")
			}
			if installations := profiles.Installations(doc); len(installations) != 0 {
				t.Fatalf("unsupported installations offered: %+v", installations)
			}
		})
	}
}

func TestPiProfileKeepsItsVersionUntilTheNewInstallationIsSelected(t *testing.T) {
	cfg, profiles, _, _ := piTestSetup(t, "")
	doc, err := profiles.ReadProfiles()
	if err != nil {
		t.Fatal(err)
	}
	base := doc.Installations[0]
	base.ID, base.External = "pi-"+equipment.PiVersion, false
	update := base
	update.ID, update.Version = "pi-1.10.0", "1.10.0"
	cfg.PiInstallations = func() []equipment.HarnessInstallation {
		return []equipment.HarnessInstallation{update, base}
	}
	doc.Installations = nil
	for _, selected := range []equipment.HarnessInstallation{base, update} {
		doc.Profiles[0].InstallationID = selected.ID
		if err := profiles.WriteProfiles(doc); err != nil {
			t.Fatal(err)
		}
		resolved, err := profiles.ResolveProfile("work", "", "")
		if err != nil || resolved.Installation != selected {
			t.Fatalf("wanted %s, got %+v, %v", selected.ID, resolved, err)
		}
	}
	for _, version := range []string{"1.6.9", "1.10.0-rc.1", "2.0.0", "latest"} {
		update.Version = version
		if piCompatible(update) {
			t.Errorf("accepted unsupported managed version %q", version)
		}
	}
}

func TestPiProfileUpgradeRequiresSelectingTheQualifiedInstallation(t *testing.T) {
	cfg, profiles, _, _ := piTestSetup(t, "")
	doc, err := profiles.ReadProfiles()
	if err != nil {
		t.Fatal(err)
	}
	doc.Profiles[0].Tools = []string{"read"}
	doc.Profiles[0].MCPServers = []string{}
	doc.Profiles[0].Connections[0].Models[0].ThinkingLevelMap = map[string]any{"minimal": nil, "max": "max"}
	upgradePiProfile(t, cfg, profiles, doc)
}

func upgradePiProfile(t *testing.T, cfg *runnerconfig.Config, profiles *PiProfiles, doc harnessapi.PiProfilesDocument) {
	t.Helper()
	installation := doc.Installations[0]
	installation.ID, installation.External = "pi-"+installation.Version, false
	cfg.PiInstallations = func() []equipment.HarnessInstallation { return []equipment.HarnessInstallation{installation} }
	// A persisted 1.5.2 document can also contain an unrelated external installation.
	doc.Installations[0].Version, doc.Installations[0].Protocol = "1.5.2", "pi-rpc-1.5"
	doc.Profiles[0].InstallationID = "pi-1.5.2"
	doc.Profiles[0].Revision = 7
	before, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(profiles.path(), before, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := profiles.ResolveProfile("work", "", ""); err == nil || !strings.Contains(err.Error(), "pi-1.5.2") {
		t.Fatalf("profile silently switched installation: %v", err)
	}
	edit, err := profiles.ReadProfiles()
	if err != nil {
		t.Fatal(err)
	}
	edit.Profiles[0].InstallationID = installation.ID
	if err := profiles.WriteProfiles(edit); err != nil {
		t.Fatal(err)
	}
	resolved, err := profiles.ResolveProfile("", "", "")
	if err != nil || resolved.Installation != installation {
		t.Fatalf("default profile did not resolve to the selected installation: %+v %v", resolved, err)
	}
	doc.Profiles[0].InstallationID = installation.ID
	doc.Profiles[0].Revision++
	after, err := profiles.ReadProfiles()
	if err != nil || !reflect.DeepEqual(after, doc) {
		t.Fatalf("profile settings changed during upgrade: %+v %v", after, err)
	}
}

func TestPiLegacyExternalProfileRequiresRedeclarationEvenWithAMatchingToolboxID(t *testing.T) {
	cfg, profiles, _, _ := piTestSetup(t, "")
	doc, err := profiles.ReadProfiles()
	if err != nil {
		t.Fatal(err)
	}
	qualified := doc.Installations[0]
	doc.Installations[0].Version, doc.Installations[0].Protocol = "1.5.2", "pi-rpc-1.5"
	legacy, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(profiles.path(), legacy, 0o600); err != nil {
		t.Fatal(err)
	}
	bundled := qualified
	bundled.External = false
	cfg.PiInstallations = func() []equipment.HarnessInstallation { return []equipment.HarnessInstallation{bundled} }
	if _, err := profiles.ResolveProfile("", "", ""); err == nil || !strings.Contains(err.Error(), "redeclare") {
		t.Fatalf("legacy profile resolved to a different installation: %v", err)
	}
	cfg.PiInstallations = nil
	doc.Installations[0] = qualified
	if err := profiles.WriteProfiles(doc); err != nil {
		t.Fatal(err)
	}
	resolved, err := profiles.ResolveProfile("", "", "")
	if err != nil || resolved.Installation != qualified || !reflect.DeepEqual(resolved.Profile, doc.Profiles[0]) {
		t.Fatalf("external profile changed after redeclaration: %+v %v", resolved, err)
	}
}

func TestPiRejectsAnExternalExecutableWithAnOlderVersion(t *testing.T) {
	binary := filepath.Join(t.TempDir(), "old-pi")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nprintf '1.5.2\\n'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	cfg, profiles, _, meta := piTestSetup(t, binary)
	driver := NewPiHarness(cfg, profiles).Driver()
	if err := driver.Spawn(piTestRun(cfg, meta, "test")); err == nil || !strings.Contains(err.Error(), "version differs") {
		t.Fatalf("an older external executable started: %v", err)
	}
}

func TestPiThinkingLevelMapIsDeclaredToPi(t *testing.T) {
	_, profiles, _, _ := piTestSetup(t, "")
	doc, err := profiles.ReadProfiles()
	if err != nil {
		t.Fatal(err)
	}
	doc.Profiles[0].Connections[0].Models[0].ThinkingLevelMap = map[string]any{"minimal": nil, "low": "low", "medium": nil, "high": "high", "max": "max"}
	if err := profiles.WriteProfiles(doc); err != nil {
		t.Fatal(err)
	}
	resolved, err := profiles.ResolveProfile("work", "", "")
	if err != nil {
		t.Fatal(err)
	}
	dir, _, _, err := materializePi(resolved, t.TempDir(), "")
	if err != nil {
		t.Fatal(err)
	}
	var written struct {
		Providers map[string]struct{ Models []harnessapi.PiModel } `json:"providers"`
	}
	if err := json.Unmarshal([]byte(mustRead(t, filepath.Join(dir, "models.json"))), &written); err != nil {
		t.Fatal(err)
	}
	levels := written.Providers["openai"].Models[0].ThinkingLevelMap
	value, present := levels["minimal"]
	if len(levels) != 5 || !present || value != nil || levels["max"] != "max" || levels["high"] != "high" {
		t.Fatalf("thinking levels missing from Pi's models.json: %v", levels)
	}
}

func TestPiThinkingLevelMapRejectsUnsupportedDeclarations(t *testing.T) {
	for _, levels := range []map[string]any{
		{"ultra": "ultra"},
		{"max": 3},
		{"max": true},
	} {
		_, profiles, _, _ := piTestSetup(t, "")
		doc, err := profiles.ReadProfiles()
		if err != nil {
			t.Fatal(err)
		}
		doc.Profiles[0].Connections[0].Models[0].ThinkingLevelMap = levels
		if err := profiles.WriteProfiles(doc); err == nil || !strings.Contains(err.Error(), "thinkingLevelMap") {
			t.Fatalf("accepted %v: %v", levels, err)
		}
	}
}
