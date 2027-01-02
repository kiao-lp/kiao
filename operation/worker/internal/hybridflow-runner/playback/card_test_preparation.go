package playback

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"maps"
	"strings"
	"time"

	"cel.dev/cel-go/cel"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/conversations"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
)

type preparedCardTest struct {
	attempt     CardTestAttempt
	node        boards.FlowNode
	values      boards.NodeContext
	folder      config.ResolvedFolder
	meta        conversations.ConversationMeta
	images      []harnessapi.PromptFile
	contract    *boards.OutputContract
	schema      *boards.OutputContract
	exact       *boards.OutputContract
	conditions  []cel.Program
	variables   map[string]any
	timeout     time.Duration
	err         error
	environment []string
	secrets     []string
}

func (r *ChainRunner) prepareCardTest(board *boards.BoardContent, node boards.FlowNode, def boards.CardTestDefinition) preparedCardTest {
	return r.prepareCardTestWithAgent(board, node, def, nil, nil)
}

func (r *ChainRunner) prepareCardTestWithAgent(board *boards.BoardContent, node boards.FlowNode, def boards.CardTestDefinition, agent *PlayAgent, agentErr error) preparedCardTest {
	p := preparedCardTest{node: node, timeout: 30 * time.Minute}
	p.attempt = CardTestAttempt{CardRevision: node.Revision, Definition: def, Source: node.Script,
		Configuration: CardTestConfiguration{RunnerID: r.cfg.CurrentRunnerID(), ContainerProfile: node.ContainerProfile}}
	if node.IsAI() {
		p.attempt.Source = boards.FlowNodePrompt(node)
	} else {
		p.attempt.Configuration.ScriptType = protocol.OrDefault(node.ScriptType, "system")
		p.timeout = time.Duration(node.TimeoutSeconds) * time.Second
		if p.timeout <= 0 {
			p.timeout = 5 * time.Minute
		}
	}
	p.values = board.NodeContext(&node)
	p.values.Input = def.Input
	overlayTestValues(&p.values, def.Variables)
	p.attempt.Configuration.TimeoutSeconds = int(p.timeout / time.Second)
	def.Name, def.Description, def.ContainerProfile = "", "", nil
	p.attempt.CaseFingerprint = cardTestFingerprint(struct {
		Definition boards.CardTestDefinition
		Context    cardTestContext
	}{def, contextForCardTest(p.values)})
	p.err = r.resolveCardTest(board, &p, agent, agentErr)
	effectiveContext := contextForCardTest(p.values)
	if encoded, _ := json.Marshal(effectiveContext); len(encoded) <= 64<<10 {
		p.attempt.Context = &effectiveContext
	} else {
		p.attempt.ContextOmitted = true
	}
	if p.err == nil {
		p.err = p.prepareAssertions()
	}
	p.attempt.Fingerprint = p.fingerprint()
	return p
}

func overlayTestValues(values *boards.NodeContext, variables map[string]json.RawMessage) {
	if len(variables) == 0 {
		return
	}
	if values.Workflow != nil {
		workflow := *values.Workflow
		workflow.Values = maps.Clone(workflow.Values)
		workflow.MergeValues(variables)
		values.Workflow = &workflow
		return
	}
	if values.Board != nil {
		board := *values.Board
		board.Values = make(map[string]json.RawMessage, len(board.Values)+len(variables))
		maps.Copy(board.Values, values.Board.Values)
		maps.Copy(board.Values, variables)
		values.Board = &board
	}
}

type cardTestContext struct {
	Board    map[string]json.RawMessage `json:"board,omitempty"`
	Workflow map[string]json.RawMessage `json:"workflow,omitempty"`
	Roles    map[string]string          `json:"roles,omitempty"`
}

func contextForCardTest(values boards.NodeContext) cardTestContext {
	result := cardTestContext{Roles: values.Roles}
	if values.Board != nil {
		result.Board = values.Board.Values
	}
	if values.Workflow != nil {
		result.Workflow = values.Workflow.Values
	}
	return result
}

func (r *ChainRunner) resolveCardTest(board *boards.BoardContent, p *preparedCardTest, agent *PlayAgent, agentErr error) error {
	var err error
	p.contract, err = r.outputContract(p.node, board)
	if err != nil {
		return fmt.Errorf("could not load the card output schema: %w", err)
	}
	cfg := &p.attempt.Configuration
	cfg.OutputSchema = p.contract.Schema()
	if p.node.IsAI() {
		return r.resolveAITest(p, agent, agentErr)
	}
	if p.node.WorkingFolder == "" {
		p.folder, err = r.cfg.ResolveFolder("")
	} else {
		p.folder, err = r.resolveTaskFolder(p.node.WorkingFolder, p.values)
	}
	cfg.Folder = p.folder.StorePath
	if err == nil && cfg.ContainerProfile != "" {
		cfg.ContainerRevision, err = r.cfg.Containers.Revision(cfg.ContainerProfile)
	}
	if err != nil {
		return err
	}
	p.environment, p.secrets, err = resolveScriptEnvironment(p.node.Environment, p.values, r.cfg.Credentials)
	p.secrets = scriptOutputSecrets(p.secrets, true)
	for _, variable := range p.environment {
		name, value, _ := strings.Cut(variable, "=")
		safe := []byte(value)
		maskScriptOutput(safe, p.secrets, true)
		cfg.Environment = append(cfg.Environment, name+"="+string(safe))
	}
	return err
}

func (r *ChainRunner) resolveAITest(p *preparedCardTest, picked *PlayAgent, agentErr error) error {
	if r.Hub == nil || r.Hub.HarnessRegistry() == nil || r.convs == nil {
		return fmt.Errorf("this worker has no AI execution service")
	}
	node, cfg := p.node, &p.attempt.Configuration
	body, assignments, err := boards.WorkflowAssignments(node.Body)
	if err != nil {
		return err
	}
	node.Body = body
	p.values.Workflow, err = withTaskAssignments(p.values.Workflow, assignments)
	if err != nil {
		return err
	}
	overlayTestValues(&p.values, p.attempt.Definition.Variables)
	prompt, folder, err := renderAITaskReferences(node, p.values, aiNewAttempt, false)
	if err != nil {
		return err
	}
	if strings.TrimSpace(prompt) == "" {
		return fmt.Errorf("write a prompt or a title before running the test")
	}
	p.attempt.RenderedPrompt = p.contract.Prompt(prompt)
	if boards.HasContextReference(node.Settings.Folder) {
		p.folder, err = r.resolveRenderedTaskFolder(folder)
	} else {
		p.folder, err = r.cfg.ResolveFolder(node.Settings.FolderPath())
	}
	if err != nil {
		return err
	}
	cfg.Folder = p.folder.StorePath
	if agentErr != nil {
		return agentErr
	}
	if picked == nil {
		agent, err := r.resolveFlowNodeAgent(node, "")
		if err != nil {
			return err
		}
		picked = &agent
	}
	cfg.Permission = protocol.OrDefault(node.Settings.Permission, r.cfg.DefaultPermissionMode())
	cfg.HybridflowRequirement = node.Settings.Extra[boards.RequireHybridflowSetting]
	p.meta, err = r.resolveCardTestAI(*picked, cfg, p.folder, node.Settings.Effort, "Test · "+p.attempt.Definition.Name)
	if err != nil {
		return err
	}
	renderedBody, _ := p.values.Render(body)
	p.images, _, _ = boards.FlowNodeImages(r.cfg.DCMSRoot, renderedBody)
	return nil
}

func (r *ChainRunner) resolveCardTestAI(agent PlayAgent, cfg *CardTestConfiguration, folder config.ResolvedFolder, effort, title string) (conversations.ConversationMeta, error) {
	cfg.AgentID, cfg.AgentName, cfg.Harness, cfg.Model = agent.Id, agent.Name, agent.Harness, agent.Model
	if agent.Snapshot != nil {
		cfg.AgentCommit, cfg.AgentVersion = agent.Snapshot.Commit, string(agent.Snapshot.Version)
	}
	var err error
	cfg.ContainerRevision, err = r.cfg.ContainerRevision(agent.Harness, cfg.ContainerProfile)
	if err != nil {
		return conversations.ConversationMeta{}, err
	}
	harnesses := r.Hub.HarnessRegistry()
	settings, err := harnesses.ResolveExecutionSettings(agent.Harness, harnessapi.ExecutionSettings{
		ContainerProfile: cfg.ContainerProfile, ProfileID: agent.profileID, Model: agent.Model, Effort: effort,
		CaptureDefaults: agent.Snapshot != nil && len(agent.Snapshot.Harnesses) > 0,
	})
	if err != nil {
		return conversations.ConversationMeta{}, err
	}
	cfg.Model, cfg.Effort, cfg.ProfileID = settings.Model, settings.Effort, settings.ProfileID
	if agent.Harness == harnessapi.HarnessPi && cfg.ContainerProfile == "" {
		pi, err := harnesses.Profiles.ResolveProfile(settings.ProfileID, settings.Model, settings.Effort)
		if err != nil {
			return conversations.ConversationMeta{}, err
		}
		cfg.ProfileRevision, cfg.HarnessVersion = pi.Profile.Revision, pi.Installation.Version
	}
	return conversations.ConversationMeta{
		Title: title, Archived: true, Folder: folder.StorePath,
		ContainerProfile: cfg.ContainerProfile, ContainerRevision: cfg.ContainerRevision,
		ContainerWorkspace: folder.ContainerWorkspace(cfg.ContainerProfile),
		Harness:            cfg.Harness, Model: cfg.Model, Effort: cfg.Effort, ProfileID: cfg.ProfileID, PermissionMode: cfg.Permission, Thinking: true,
		AgentVersion: boards.ConfiguredAgentVersion(agent.Snapshot, cfg.Model, cfg.ProfileID, cfg.Effort),
	}, nil
}

func (r *ChainRunner) cardTestVariantAgent(ctx context.Context, node boards.FlowNode, baseline PlayAgent, baselineErr error, variant CardTestVariantRequest) (*PlayAgent, error) {
	agent := baseline
	if variant.AgentCommit != "" {
		catalogue, ok := r.Agents.(interface {
			AgentVersions(context.Context, string) ([]boards.ManagedAgentVersion, error)
		})
		if !ok || strings.TrimSpace(node.Settings.Agent) == "" {
			return nil, fmt.Errorf("agent publication history is unavailable for this card")
		}
		versions, err := catalogue.AgentVersions(ctx, strings.TrimSpace(node.Settings.Agent))
		if err != nil {
			return nil, err
		}
		found := false
		for _, version := range versions {
			if version.Commit != variant.AgentCommit {
				continue
			}
			selected, err := version.SelectHarness(node.Settings.Harness, node.Settings.ProfileID)
			if err != nil {
				return nil, err
			}
			agent, found = publishedPlayAgent(selected), true
			if node.Settings.Harness != "" && node.Settings.Model != "" {
				agent.Model = node.Settings.Model
			}
			break
		}
		if !found {
			return nil, fmt.Errorf("the card agent has no publication with commit %q", variant.AgentCommit)
		}
	} else if baselineErr != nil {
		return nil, baselineErr
	}
	if variant.Model != "" {
		agent.Model = variant.Model
	}
	return &agent, nil
}

func (p *preparedCardTest) fingerprint() string {
	def := p.attempt.Definition
	def.Name, def.Description = "", ""
	// Preserve the V1 fingerprint across the addition of display-only evidence fields.
	cfg := p.attempt.Configuration
	cfg.AgentName, cfg.TimeoutSeconds, cfg.Environment = "", 0, nil
	return cardTestFingerprint(struct {
		Definition                   boards.CardTestDefinition
		Type, Source, Prompt, Error  string
		Settings                     boards.FlowNodeSettings
		Configuration                CardTestConfiguration
		FolderExpression, OutputType string
		Environment                  map[string]string
		Values                       boards.NodeContext
		Instructions                 string
		Timeout                      time.Duration
	}{
		Definition: def, Type: p.node.Type, Source: p.attempt.Source, Prompt: p.attempt.RenderedPrompt,
		Error: fmt.Sprint(p.err), Settings: p.node.Settings, Configuration: cfg,
		FolderExpression: p.node.WorkingFolder, OutputType: p.node.OutputType, Environment: p.node.Environment,
		Values: p.values, Timeout: p.timeout,
		Instructions: instructionsOf(p.meta.AgentVersion),
	})
}

func cardTestFingerprint(value any) string {
	encoded, _ := json.Marshal(value)
	return fmt.Sprintf("%x", sha256.Sum256(encoded))
}

func instructionsOf(agent *boards.ManagedAgentVersion) string {
	if agent == nil {
		return ""
	}
	return agent.Instructions
}
