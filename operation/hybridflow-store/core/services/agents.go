package services

import (
	"context"
	"strings"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/ports"
)

// Agents is the managed-agents half of the core: the named definitions of what plays a flow node.
//
// What it does **not** do is run a turn, or even know which of the five harnesses a host drives:
// the registry of harnesses is worker's, and an agent naming a harness this host has never
// heard of is refused there, at the click, where the message can name the flow node's own words. This
// half keeps the definitions — which is what a runner needs to be able to lose its process without
// losing.
type Agents struct {
	repo  ports.AgentRepository
	clock ports.Clock
	ids   ports.IDs
}

func NewAgents(repo ports.AgentRepository, clock ports.Clock, ids ports.IDs) *Agents {
	return &Agents{repo: repo, clock: clock, ids: ids}
}

// NewAgentRequest is one agent to be filed. The name and the harness are what make it one; the
// model, selection description and instructions may be empty.
type NewAgentRequest struct {
	Name         string
	Harness      string
	Model        string
	Effort       string
	ProfileID    string
	Description  string
	Instructions string
}

// Create files an agent. The id is minted here: nothing draws an agent before it exists, so unlike
// a flow node's it is never the client's to choose.
func (a *Agents) Create(ctx context.Context, req NewAgentRequest, actor string) (*entities.Agent, error) {
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return nil, entities.Invalidf("an agent has a name")
	}
	harness, ok := entities.ReadHarness(req.Harness)
	if !ok {
		return nil, entities.Invalidf("unsupported harness %q. Choose claude, codex, muse, pi or vibe.", strings.TrimSpace(req.Harness))
	}
	now := a.clock.Now()
	agent := &entities.Agent{
		ID: a.ids.NewID(), Name: name, Harness: harness,
		Model: strings.TrimSpace(req.Model), Effort: strings.TrimSpace(req.Effort), Instructions: strings.TrimSpace(req.Instructions),
		ProfileID:   strings.TrimSpace(req.ProfileID),
		Description: strings.TrimSpace(req.Description),
		CreatedAt:   now, UpdatedAt: now, Revision: 1,
	}
	if err := a.repo.CreateAgent(ctx, agent, actor); err != nil {
		return nil, err
	}
	return agent, nil
}

// List hides archives unless explicitly requested.
func (a *Agents) List(ctx context.Context, includeArchived ...bool) ([]entities.Agent, error) {
	agents, err := a.repo.ListAgents(ctx)
	if err != nil || (len(includeArchived) > 0 && includeArchived[0]) {
		return agents, err
	}
	active := []entities.Agent{}
	for _, agent := range agents {
		if !agent.Archived {
			active = append(active, agent)
		}
	}
	return active, nil
}

func (a *Agents) Publish(ctx context.Context, id string, expected *int64, actor string) (*entities.Agent, error) {
	return a.repo.PublishAgent(ctx, id, expected, a.clock.Now(), actor)
}

func (a *Agents) Versions(ctx context.Context, id string) ([]entities.AgentVersion, error) {
	if _, err := a.repo.FindAgent(ctx, id); err != nil {
		return nil, err
	}
	return a.repo.AgentVersions(ctx, id)
}

// Find is one agent, by id.
func (a *Agents) Find(ctx context.Context, id string) (*entities.Agent, error) {
	return a.repo.FindAgent(ctx, id)
}

// Patch changes the fields the patch names. A name emptied, or a harness this build has never
// heard of, is refused rather than written: an agent must stay a thing a flow node can name.
func (a *Agents) Patch(ctx context.Context, id string, patch entities.AgentPatch, expected *int64, actor string) (*entities.Agent, error) {
	if patch.Empty() {
		return nil, entities.Invalidf("the patch changes nothing")
	}
	if patch.Name != nil {
		name := strings.TrimSpace(*patch.Name)
		if name == "" {
			return nil, entities.Invalidf("an agent keeps a name")
		}
		patch.Name = &name
	}
	// The harness is validated here rather than where the patch was read, so there is one place
	// that says what the harnesses are: a patch carrying a word this build has never heard of is
	// refused, not normalized into something it never said.
	if patch.Harness != nil {
		harness, ok := entities.ReadHarness(string(*patch.Harness))
		if !ok {
			return nil, entities.Invalidf("unsupported harness %q. Choose claude, codex, muse, pi or vibe.", strings.TrimSpace(string(*patch.Harness)))
		}
		patch.Harness = &harness
	}
	if patch.Model != nil {
		model := strings.TrimSpace(*patch.Model)
		patch.Model = &model
	}
	if patch.Effort != nil {
		value := strings.TrimSpace(*patch.Effort)
		patch.Effort = &value
	}
	if patch.ProfileID != nil {
		profile := strings.TrimSpace(*patch.ProfileID)
		patch.ProfileID = &profile
	}
	if patch.Instructions != nil {
		instructions := strings.TrimSpace(*patch.Instructions)
		patch.Instructions = &instructions
	}
	if patch.Description != nil {
		description := strings.TrimSpace(*patch.Description)
		patch.Description = &description
	}
	return a.repo.PatchAgent(ctx, id, patch, expected, actor)
}

// Delete removes only agents without publications, preserving flow node references.
func (a *Agents) Delete(ctx context.Context, id string, actor string) error {
	return a.repo.DeleteAgent(ctx, id, actor)
}
