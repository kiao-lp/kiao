package playback

import (
	"fmt"

	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/turns"
)

type aiAttemptMode int

const (
	aiNewAttempt aiAttemptMode = iota
	// An interrupted task without a session still needs its original prompt and images.
	aiContinueTask
	aiContinueSession
)

type preparedAIAttempt struct {
	chat, claimedChat string
	taskTitle         string
	agent             PlayAgent
	promptNode        pkgBoards.FlowNode
	values            pkgBoards.NodeContext
	contract          *pkgBoards.OutputContract
	mode              aiAttemptMode
	fromChat          bool
	taskPrompt        string
}

type aiPreparationFailure struct {
	notice   string
	failNode bool
}

// previewAITaskReferences uses the task's assignments without staging them on a run.
func previewAITaskReferences(node pkgBoards.FlowNode, values pkgBoards.NodeContext) (string, error) {
	body, assignments, err := pkgBoards.WorkflowAssignments(node.Body)
	if err != nil {
		return "", err
	}
	node.Body = body
	values.Workflow, err = withTaskAssignments(values.Workflow, assignments)
	if err != nil {
		return "", err
	}
	_, folder, err := renderAITaskReferences(node, values, aiNewAttempt, false)
	return folder, err
}

func renderAITaskReferences(node pkgBoards.FlowNode, values pkgBoards.NodeContext, mode aiAttemptMode, fromChat bool) (prompt, folder string, err error) {
	if !fromChat && mode != aiContinueSession {
		prompt, err = values.Render(pkgBoards.FlowNodePrompt(node))
		if err != nil {
			return "", "", fmt.Errorf("could not resolve the task prompt: %w", err)
		}
	}
	if mode == aiNewAttempt && pkgBoards.HasContextReference(node.Settings.Folder) {
		folder, err = values.RenderField("task folder", node.Settings.Folder)
	}
	return prompt, folder, err
}

// prepareAIAttempt uses the initial task definition and output schema with the chat,
// workflow and input context returned by the claim. It may create or fork a chat.
func (r *ChainRunner) prepareAIAttempt(run *ChainRun, initialBoard *pkgBoards.BoardContent, initialNode pkgBoards.FlowNode, claimedBoard *pkgBoards.BoardContent, step chainStep, mode aiAttemptMode, agent PlayAgent) (preparedAIAttempt, *aiPreparationFailure) {
	claimedNode := claimedBoard.FlowNode(initialNode.ID)
	if claimedNode == nil {
		return preparedAIAttempt{}, &aiPreparationFailure{notice: "The flow node is no longer on the board; the play stops here."}
	}
	if initialNode.Settings.Runner != claimedNode.Settings.Runner || !claimedNode.Settings.MatchesRunner(r.cfg.CurrentRunnerID()) {
		return preparedAIAttempt{}, &aiPreparationFailure{notice: "The task runner changed during the claim.", failNode: true}
	}
	if initialNode.ContainerProfile != claimedNode.ContainerProfile {
		return preparedAIAttempt{}, &aiPreparationFailure{notice: "The task container profile changed before the claim.", failNode: true}
	}
	if !claimedNode.IsAI() || initialNode.Repeatable != claimedNode.Repeatable {
		return preparedAIAttempt{}, &aiPreparationFailure{notice: "The task type or repeatability changed before the claim.", failNode: true}
	}
	attempt := preparedAIAttempt{
		chat: step.chat, claimedChat: claimedNode.ResumeChat(), taskTitle: claimedBoard.DisplayTitle(claimedNode),
		agent: agent, promptNode: initialNode, mode: mode,
	}
	attempt.promptNode.Settings.Extra = claimedNode.Settings.Extra
	how := step.how
	continuing := mode != aiNewAttempt
	// The claim can detach a conversation if the flow node completed after the first read.
	if continuing && attempt.chat != attempt.claimedChat && !how.resume {
		return attempt, &aiPreparationFailure{notice: "The task's conversation changed before it could be resumed."}
	}
	var err error
	if !continuing && attempt.chat != "" && !how.handoff && attempt.chat != attempt.claimedChat {
		attempt.chat = attempt.claimedChat
		attempt.agent, err = r.resolveFlowNodeAgent(initialNode, attempt.chat)
		if err != nil {
			return attempt, &aiPreparationFailure{notice: err.Error()}
		}
	}

	attempt.contract, err = r.outputContract(initialNode, initialBoard)
	if err != nil {
		return attempt, &aiPreparationFailure{notice: "The output type could not be used: " + err.Error(), failNode: true}
	}
	attempt.values = step.nodeContext(claimedBoard, claimedNode)
	attempt.values.Workflow, err = r.prepareTaskWorkflow(run, &attempt.promptNode, attempt.values.Workflow, continuing)
	if err != nil {
		return attempt, &aiPreparationFailure{notice: err.Error(), failNode: true}
	}
	attempt.fromChat = how.suspended != nil && how.suspended.message != nil
	prompt, folder, err := renderAITaskReferences(attempt.promptNode, attempt.values, mode, attempt.fromChat)
	if err != nil {
		return attempt, &aiPreparationFailure{notice: err.Error()}
	}
	attempt.taskPrompt = prompt

	if !continuing {
		folderChat, err := r.chatForTaskFolder(&attempt.promptNode, folder, attempt.chat, how.handoff)
		if err != nil {
			return attempt, &aiPreparationFailure{notice: err.Error(), failNode: true}
		}
		if folderChat != attempt.chat {
			attempt.chat = folderChat
			attempt.agent, err = r.resolveFlowNodeAgent(attempt.promptNode, attempt.chat)
			if err != nil {
				return attempt, &aiPreparationFailure{notice: err.Error(), failNode: true}
			}
		}
		attempt.chat, err = r.conversationForFlowNode(run, attempt.promptNode, attempt.agent, attempt.chat, attempt.taskTitle)
		if err != nil {
			return attempt, &aiPreparationFailure{notice: fmt.Sprintf("A conversation could not be prepared for “%s”: %s", initialNode.Title, err.Error())}
		}
	}
	if meta, err := r.convs.Get(attempt.chat); err != nil || meta.ContainerProfile != claimedNode.ContainerProfile {
		return attempt, &aiPreparationFailure{notice: "The task and its conversation require different execution profiles.", failNode: true}
	}
	return attempt, nil
}

// prepareAITurnRequest reads the selected chat's publication after the board link
// succeeds. Only then can the attempt consume a message supplied by the composer.
func (r *ChainRunner) prepareAITurnRequest(run *ChainRun, attempt preparedAIAttempt, suspended *suspendedTurn) (turns.TurnRequest, PlayAgent, string) {
	agent := attempt.agent
	if meta, err := r.convs.Get(attempt.chat); err == nil && meta.AgentVersion != nil {
		agent = publishedPlayAgent(meta.AgentVersion)
		agent.Model, agent.profileID = meta.AgentVersion.ConversationModel(meta.Model), meta.ProfileID
	}

	req := turns.TurnRequest{
		ConversationID: attempt.chat,
		Model:          agent.Model,
		Effort:         attempt.promptNode.Settings.Effort,
		PermissionMode: attempt.promptNode.Settings.Permission,
	}
	promptKind := ChainRunPromptFlowNode
	workflow := attempt.values.Workflow
	switch {
	case attempt.fromChat:
		req = *suspended.message
		suspended.message = nil
		promptKind = chainRunPromptAttach
	case attempt.mode == aiContinueSession:
		req.Prompt = attempt.contract.Prompt(workflow.Prompt(ChainRunResumePrompt))
		promptKind = chainRunPromptResume
	default:
		req.Prompt = attempt.contract.Prompt(workflow.Prompt(attempt.taskPrompt))
		// Rendering the task prompt already validated the description's references.
		attempt.promptNode.Body, _ = attempt.values.Render(attempt.promptNode.Body)
		req.Images = r.ImagesOf(run, attempt.promptNode)
	}
	if suspended != nil && suspended.awaitMessage {
		promptKind = chainRunPromptAttach
	}
	req.Instructions, req.ManagedAgent, req.AgentRef = agent.Instructions, agent.Name, agent.Id
	req.RunID, req.FlowNodeID, req.Board = run.Id, attempt.promptNode.ID, run.Handle
	req.HybridflowRequirement = attempt.promptNode.Settings.Extra[pkgBoards.RequireHybridflowSetting]
	return req, agent, promptKind
}
