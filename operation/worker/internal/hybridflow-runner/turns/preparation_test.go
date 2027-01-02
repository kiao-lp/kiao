package turns

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"kiao/worker/internal/core/access"
	coreconfig "kiao/worker/internal/core/config"
	"kiao/worker/internal/core/equipment"
	"kiao/worker/internal/hybridflow-runner/boards"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/conversations"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

type preparationHarness struct{}

func TestTurnTaskReferencesFollowCurrentLinks(t *testing.T) {
	origin := boards.TaskReference{Board: "old-board", FlowNodeID: "source"}
	current := []boards.TaskReference{{Board: "new-board", FlowNodeID: "moved"}, {Board: "shared", FlowNodeID: "successor"}}
	var lookupErr error
	links := current
	engine := &Engine{ConversationTasks: func(_ context.Context, id string) ([]boards.TaskReference, error) {
		if id != "chat" {
			t.Fatalf("looked up conversation %q", id)
		}
		return links, lookupErr
	}}
	meta := conversations.ConversationMeta{ID: "chat"}
	if got := engine.tasksForTurn(meta, TurnRequest{}); !slices.Equal(got, current) {
		t.Fatalf("migrated conversation links = %+v", got)
	}
	meta.Task = &origin
	if got := engine.tasksForTurn(meta, TurnRequest{}); !slices.Equal(got, current) {
		t.Fatalf("moved conversation links = %+v", got)
	}
	links = nil
	if got := engine.tasksForTurn(meta, TurnRequest{}); len(got) != 0 {
		t.Fatalf("unlinked conversation still points to %+v", got)
	}
	lookupErr = errors.New("store unavailable")
	if got := engine.tasksForTurn(meta, TurnRequest{}); !slices.Equal(got, []boards.TaskReference{origin}) {
		t.Fatalf("offline conversation reference = %+v", got)
	}
	run := TurnRequest{Board: current[1].Board, FlowNodeID: current[1].FlowNodeID}
	if got := engine.tasksForTurn(meta, run); !slices.Equal(got, current[1:]) {
		t.Fatalf("playback reference = %+v", got)
	}
}

func (preparationHarness) Driver() harnessapi.HarnessDriver {
	panic("preparation requested a driver")
}

func TestPrepareTurnSettingPrecedence(t *testing.T) {
	harness := preparationHarness{}
	engine := &Engine{
		cfg: &runnerconfig.Config{BypassEnabled: true},
		Harnesses: &harnessapi.HarnessRegistry{Entries: []harnessapi.HarnessEntry{
			{Name: harnessapi.HarnessClaude, Harness: harness, Allowed: true, Model: "claude-default", Effort: "low"},
		}},
	}
	thinkingOff := false
	for _, test := range []struct {
		name                string
		request             TurnRequest
		meta                conversations.ConversationMeta
		model, effort, mode string
		thinking            bool
	}{
		{
			name:  "harness and deployment defaults",
			model: "claude-default", effort: "low", mode: runnerconfig.PermissionModeBypass,
		},
		{
			name:  "conversation over defaults",
			meta:  conversations.ConversationMeta{Model: "conversation-model", Effort: "medium", PermissionMode: "manual", Thinking: true},
			model: "conversation-model", effort: "medium", mode: "manual", thinking: true,
		},
		{
			name:    "request over conversation",
			meta:    conversations.ConversationMeta{Model: "conversation-model", Effort: "medium", PermissionMode: "manual", Thinking: true},
			request: TurnRequest{Model: "request-model", Effort: "high", PermissionMode: "manualLive", thinking: &thinkingOff},
			model:   "request-model", effort: "high", mode: "manualLive",
		},
		{
			name:    "bound publication model and request effort",
			meta:    conversations.ConversationMeta{Model: "conversation-model", Effort: "medium", AgentVersion: &boards.ManagedAgentVersion{ResolvedModel: "bound-model", Model: "published-model", Effort: "low"}},
			request: TurnRequest{Model: "request-model", Effort: "high"},
			model:   "bound-model", effort: "high", mode: runnerconfig.PermissionModeBypass,
		},
		{
			name:  "publication model and conversation effort",
			meta:  conversations.ConversationMeta{Effort: "medium", AgentVersion: &boards.ManagedAgentVersion{Model: "published-model", Effort: "low"}},
			model: "published-model", effort: "medium", mode: runnerconfig.PermissionModeBypass,
		},
		{
			name:    "conversation model and publication effort",
			meta:    conversations.ConversationMeta{Model: "conversation-model", AgentVersion: &boards.ManagedAgentVersion{Effort: "high"}},
			request: TurnRequest{Model: "request-model"},
			model:   "conversation-model", effort: "high", mode: runnerconfig.PermissionModeBypass,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			meta := test.meta
			meta.Harness = harnessapi.HarnessClaude
			got, refusal := engine.prepareTurn(access.Identity{}, meta, runnerconfig.ResolvedFolder{}, test.request, nil)
			if refusal != nil {
				t.Fatal(refusal)
			}
			if got.model != test.model || got.effort != test.effort || got.permissionMode != test.mode || got.thinking != test.thinking {
				t.Errorf("model=%q effort=%q mode=%q thinking=%t, want %q %q %q %t", got.model, got.effort, got.permissionMode, got.thinking,
					test.model, test.effort, test.mode, test.thinking)
			}
			if got.harness != harness || got.harnessName != meta.Harness || got.pi != nil || got.nativeImages != nil {
				t.Error("expected the conversation harness without a Pi profile or native images")
			}
		})
	}
}

type preparationProfiles struct {
	harnessapi.ProfileManager
	imageInput  bool
	validateErr error
}

func (p *preparationProfiles) ResolveProfile(id, model, effort string) (*harnessapi.PiResolvedProfile, error) {
	return &harnessapi.PiResolvedProfile{
		Profile:  harnessapi.PiProfile{ID: "work", InstallationID: "pi-local", MCPServers: []string{"missing"}},
		Provider: "openai", ModelID: "vision", Effort: "off",
	}, nil
}

func (p *preparationProfiles) ValidateTurn(_ *harnessapi.PiResolvedProfile, _ bool) error {
	return p.validateErr
}

func (p *preparationProfiles) ModelsFor(_ harnessapi.PiProfile, _ equipment.HarnessInstallation, _ bool) ([]harnessapi.PiModelOffer, error) {
	return []harnessapi.PiModelOffer{{
		HarnessOption: harnessapi.HarnessOption{Value: "openai/vision"},
		Capabilities:  harnessapi.HarnessCapabilities{ImageInput: p.imageInput},
	}}, nil
}

type preparationMCPHarness struct{ preparationHarness }

func (preparationMCPHarness) RenderMCP([]equipment.MCPServer) (string, error) {
	panic("preparation rendered the launch configuration")
}

type preparationMCPRegistry struct {
	servers []equipment.MCPServer
}

func (r preparationMCPRegistry) MCPBindings() ([]equipment.MCPServer, []equipment.MCPDiagnostic) {
	return r.servers, []equipment.MCPDiagnostic{
		{Server: "excluded", Stage: "runtime", Message: "Excluded by the profile."},
		{Server: ".mcp.json", Stage: "config", Message: "Invalid MCP configuration."},
	}
}

func (preparationMCPRegistry) HarnessOffered(string) bool { return true }

func TestPrepareTurnPiImagesAndMCP(t *testing.T) {
	dir := t.TempDir()
	image := filepath.Join(dir, "image.png")
	if err := os.WriteFile(image, []byte("image"), 0600); err != nil {
		t.Fatal(err)
	}
	profiles := &preparationProfiles{imageInput: true}
	registry := preparationMCPRegistry{servers: []equipment.MCPServer{
		{Name: "excluded", Command: filepath.Join(dir, "excluded")},
		{Name: "missing", Command: filepath.Join(dir, "missing")},
	}}
	engine := &Engine{
		cfg: &runnerconfig.Config{},
		Harnesses: &harnessapi.HarnessRegistry{Profiles: profiles, Entries: []harnessapi.HarnessEntry{
			{Name: harnessapi.HarnessPi, Harness: preparationMCPHarness{}, Allowed: true},
		}},
		Registry: registry,
	}
	meta := conversations.ConversationMeta{ID: "conversation", Harness: harnessapi.HarnessPi}
	folder := runnerconfig.ResolvedFolder{AbsolutePath: dir}
	req := TurnRequest{Instructions: "Standing instructions.", Images: []harnessapi.PromptFile{{Path: image, MediaType: "image/png"}}}
	attachments := []conversations.ClaudeAttachment{
		{Path: filepath.Join(dir, "text.txt"), MediaType: "text/plain"},
		{Path: image, MediaType: "image/jpeg"},
	}
	got, refusal := engine.prepareTurn(access.Identity{}, meta, folder, req, attachments)
	if refusal != nil {
		t.Fatal(refusal)
	}
	if got.pi == nil || got.profileID != "work" || got.model != "openai/vision" || got.effort != "off" {
		t.Error("expected the resolved Pi profile, model and effort")
	}
	wantImages := []harnessapi.HarnessImage{
		{Type: "image", MimeType: "image/png", Data: "aW1hZ2U="},
		{Type: "image", MimeType: "image/jpeg", Data: "aW1hZ2U="},
	}
	if !slices.Equal(got.nativeImages, wantImages) {
		t.Errorf("native images = %+v, want linked image then image attachment", got.nativeImages)
	}
	if got.renderer == nil || got.servers == nil || len(got.servers) != 0 || len(got.mcpFailures) != 2 ||
		got.mcpFailures[0].Server != ".mcp.json" || got.mcpFailures[1].Server != "missing" || got.mcpFailures[1].Stage != "launch" {
		t.Errorf("checked servers = %v, diagnostics = %+v", got.servers, got.mcpFailures)
	}
	if registry.servers[0].Name != "excluded" || registry.servers[1].Name != "missing" {
		t.Error("Pi filtering changed the registry bindings")
	}
	if got.instructions != req.Instructions || !strings.HasPrefix(got.runInstructions, req.Instructions) ||
		!strings.Contains(got.runInstructions, `"missing" (launch)`) || strings.Contains(got.runInstructions, "excluded") {
		t.Errorf("stored instructions = %q, run instructions = %q", got.instructions, got.runInstructions)
	}

	profiles.imageInput = false
	got, refusal = engine.prepareTurn(access.Identity{}, meta, folder, req, attachments)
	if got != nil || refusal == nil || refusal.Code != turnevents.ErrCodeBadAttachment || refusal.Message != "This model does not support image input" {
		t.Fatalf("unsupported image input = %v, %v", got, refusal)
	}
	profiles.imageInput = true
	req.Images[0].Path = filepath.Join(dir, "missing.png")
	got, refusal = engine.prepareTurn(access.Identity{}, meta, folder, req, attachments)
	if got != nil || refusal == nil || refusal.Code != turnevents.ErrCodeBadAttachment || refusal.Message != "An image could not be read" {
		t.Fatalf("unreadable image = %v, %v", got, refusal)
	}
	profiles.validateErr = errors.New("Pi settings are invalid")
	got, refusal = engine.prepareTurn(access.Identity{}, meta, folder, req, attachments)
	if got != nil || refusal == nil || refusal.Code != "profile_unavailable" || refusal.Message != profiles.validateErr.Error() {
		t.Fatalf("invalid Pi profile = %v, %v", got, refusal)
	}
}

func TestPrepareTurnRestoresSelectedAgentInstructions(t *testing.T) {
	state := t.TempDir()
	t.Cleanup(func() {
		// Installed execution packages are read-only.
		_ = filepath.WalkDir(state, func(path string, entry os.DirEntry, err error) error {
			if err == nil && entry.IsDir() {
				return os.Chmod(path, 0700)
			}
			return err
		})
	})
	lock := []byte("lockfile_version: 4\n")
	version := boards.ManagedAgentVersion{
		AgentID: "review", Commit: strings.Repeat("a", 40), Instructions: "Original persona",
		LockDigest: fmt.Sprintf("%x", sha256.Sum256(lock)),
	}
	bundle := boards.AgentPackage{Format: "apm-deployment-v1", Project: "deployment", Commit: version.Commit,
		Files: map[string][]byte{
			"deployment/apm.lock.yaml":                                              lock,
			"deployment/.apm/instructions/style.instructions.md":                    []byte("Original style"),
			"deployment/apm_modules/shared/apm.yml":                                 []byte("name: shared"),
			"deployment/apm_modules/shared/.apm/instructions/guide.instructions.md": []byte("Developer guidance"),
			"deployment/apm_modules/shared/.apm/agents/base.agent.md":               []byte("Other persona"),
			"deployment/.agents/skills/software-design/SKILL.md":                    []byte("---\ndescription: Design\n---\nSkill body"),
		}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/agents/review/packages/"+bundle.Commit {
			t.Errorf("unexpected lookup %s", r.URL)
		}
		_ = json.NewEncoder(w).Encode(bundle)
	}))
	defer server.Close()
	engine := &Engine{
		cfg: &runnerconfig.Config{AgenticURL: server.URL, Config: &coreconfig.Config{StatePath: state}},
		Harnesses: &harnessapi.HarnessRegistry{Entries: []harnessapi.HarnessEntry{
			{Name: harnessapi.HarnessClaude, Harness: preparationHarness{}, Allowed: true},
		}},
	}
	store, err := conversations.NewConversationStore(filepath.Join(state, conversations.ConversationsDirName))
	if err != nil {
		t.Fatal(err)
	}
	meta, err := store.Create(conversations.ConversationMeta{AgentVersion: &version, Harness: harnessapi.HarnessClaude})
	if err != nil {
		t.Fatal(err)
	}
	prepare := func(meta conversations.ConversationMeta) string {
		t.Helper()
		turn, refusal := engine.prepareTurn(access.Identity{}, meta, runnerconfig.ResolvedFolder{}, TurnRequest{Instructions: "Latest persona"}, nil)
		if refusal != nil {
			t.Fatal(refusal)
		}
		return turn.runInstructions
	}
	first := prepare(meta)
	for _, marker := range []string{"Original persona", "Original style", "Developer guidance", "Skill software-design:"} {
		if strings.Count(first, marker) != 1 {
			t.Fatalf("expected %q once in %s", marker, first)
		}
	}
	for _, marker := range []string{"Other persona", "Latest persona", "Skill body"} {
		if strings.Contains(first, marker) {
			t.Fatalf("unexpected %q in %s", marker, first)
		}
	}
	server.Close()
	version.Instructions = "Latest persona"
	version.Commit = strings.Repeat("b", 40)
	restarted, err := conversations.NewConversationStore(store.Dir)
	if err != nil {
		t.Fatal(err)
	}
	resumed, err := restarted.Get(meta.ID)
	if err != nil {
		t.Fatal(err)
	}
	resumed.SessionID = "existing-session"
	if got := prepare(resumed); got != first {
		t.Fatalf("resumed instructions changed: %s", got)
	}
}
