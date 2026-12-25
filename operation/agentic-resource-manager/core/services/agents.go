package services

import (
	"context"
	"strings"

	"kiao/agentic-resource-manager/core/entities"
	"kiao/agentic-resource-manager/core/ports"
)

// Agents manages source definitions and Git publications through its repository port.
type Agents struct {
	repo  ports.AgentRepository
	clock ports.Clock
	ids   ports.IDs
}

func NewAgents(repo ports.AgentRepository, clock ports.Clock, ids ports.IDs) *Agents {
	return &Agents{repo: repo, clock: clock, ids: ids}
}

type NewAgentRequest struct {
	Repository   string             `json:"repository"`
	ImportOnly   bool               `json:"importOnly"`
	Name         string             `json:"name"`
	Harnesses    []entities.Harness `json:"harnesses"`
	Description  string             `json:"description"`
	Instructions string             `json:"instructions"`
}

func (a *Agents) InspectRepository(ctx context.Context, repository string) (*entities.Agent, error) {
	repository = strings.TrimSpace(repository)
	if repository == "" {
		return nil, entities.Invalidf("enter a Git repository URL or path")
	}
	return a.repo.InspectRepository(ctx, repository)
}

// Create imports an agent or initializes a draft in a Git repository.
func (a *Agents) Create(ctx context.Context, req NewAgentRequest, actor string) (*entities.Agent, error) {
	repository := strings.TrimSpace(req.Repository)
	if req.ImportOnly {
		if repository == "" {
			return nil, entities.Invalidf("a Git repository is required to import an agent")
		}
		return a.repo.ImportAgent(ctx, repository, nil)
	}
	if repository != "" {
		return a.repo.ImportAgent(ctx, repository, func(project string) (*entities.Agent, error) {
			if strings.TrimSpace(req.Name) == "" {
				req.Name = project
			}
			return a.newDraft(req)
		})
	}
	agent, err := a.newDraft(req)
	if err != nil {
		return nil, err
	}
	if err = a.repo.CreateAgent(ctx, agent, actor); err != nil {
		return nil, err
	}
	return agent, nil
}

func (a *Agents) newDraft(req NewAgentRequest) (*entities.Agent, error) {
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return nil, entities.Invalidf("an agent has a name")
	}
	harnesses := req.Harnesses
	if harnesses == nil {
		harnesses = entities.SupportedHarnesses()
	}
	harnesses, err := entities.NormalizeHarnesses(harnesses)
	if err != nil {
		return nil, err
	}
	now := a.clock.Now()
	return &entities.Agent{
		ID: a.ids.NewID(), Name: name, Harnesses: harnesses,
		Instructions: strings.TrimSpace(req.Instructions), Description: strings.TrimSpace(req.Description),
		CreatedAt: now, UpdatedAt: now, Revision: 1,
	}, nil
}

func (a *Agents) List(ctx context.Context) ([]entities.Agent, error) {
	return a.repo.ListAgents(ctx)
}

func (a *Agents) Publish(ctx context.Context, id string, expected *int64, actor, confirmation string, bump entities.ReleaseBump) (*entities.Agent, error) {
	return a.repo.PublishAgent(ctx, id, expected, a.clock.Now(), actor, confirmation, bump)
}

func (a *Agents) Versions(ctx context.Context, id string) ([]entities.AgentVersion, error) {
	return a.repo.AgentVersions(ctx, id)
}

// Remote reports incoming Git commits and release tags.
func (a *Agents) Remote(ctx context.Context, id string) (*entities.AgentRemote, error) {
	return a.repo.Remote(ctx, id)
}

// Pull fast-forwards the working tree and imports incoming release tags.
func (a *Agents) Pull(ctx context.Context, id string) (*entities.Agent, error) {
	return a.repo.PullAgent(ctx, id)
}

// Find is one agent, by id.
func (a *Agents) Find(ctx context.Context, id string) (*entities.Agent, error) {
	return a.repo.FindAgent(ctx, id)
}

// Patch validates edited fields before writing the working tree.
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
	if patch.Harnesses != nil {
		harnesses, err := entities.NormalizeHarnesses(patch.Harnesses)
		if err != nil {
			return nil, err
		}
		patch.Harnesses = harnesses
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

// Delete removes the local repository; task references live with their tasks.
func (a *Agents) Delete(ctx context.Context, id, confirmation, actor string) error {
	return a.repo.DeleteAgent(ctx, id, confirmation, actor)
}

func (a *Agents) DeletionStatus(ctx context.Context, id string) (*entities.DeletionStatus, error) {
	return a.repo.DeletionStatus(ctx, id)
}
