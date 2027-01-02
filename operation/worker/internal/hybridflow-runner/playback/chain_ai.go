package playback

import (
	"context"
	"fmt"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	harnessfaults "kiao/worker/internal/hybridflow-runner/harnesses/faults"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
	"kiao/worker/internal/hybridflow-runner/turns"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
	"strings"
)

// playAI claims the flow node, links its prepared chat and runs one attempt.
func (r *ChainRunner) playAI(ctx context.Context, run *ChainRun, initialBoard *pkgBoards.BoardContent, initialNode *pkgBoards.FlowNode, step chainStep) (PlayOneOutcome, *harnessfaults.TurnFault) {
	flowNodeID := initialNode.ID
	initialChat, how := step.chat, step.how
	mode := aiNewAttempt
	if how.resume || how.suspended != nil ||
		(!initialNode.Repeatable && initialNode.Status == pkgBoards.FlowNodeStatusInterrupted && initialChat != "") {
		meta, err := r.convs.Get(initialChat)
		if err != nil {
			r.say(run, runstate.NoticeError, "The task's conversation could not be resumed: "+err.Error())
			return PlayOneOutcome{Round: roundStop, Chat: initialChat}, nil
		}
		mode = aiContinueTask
		if how.resume || (meta.SessionID != "" && !meta.ForkPending) {
			mode = aiContinueSession
		}
		if previous := r.Hub.RunningTurn(initialChat); previous != nil {
			if drained := previous.InterruptedProcessDone(); drained != nil {
				select {
				case <-drained:
				case <-run.waking():
					return PlayOneOutcome{Round: roundStop, Chat: initialChat}, nil
				case <-ctx.Done():
					return PlayOneOutcome{Round: roundStop, Chat: initialChat}, nil
				}
			}
		}
	}

	// What the flow node's agent names, resolved before anything is marked: a flow node whose agent is gone
	// — or was never one — ends the chain unmarked, the way a chain reaching a flow node nobody can
	// play ends it, rather than as a turn that ran and failed.
	initialAgent, err := r.resolveFlowNodeAgent(*initialNode, initialChat)
	if err != nil {
		r.say(run, runstate.NoticeError, "“"+initialNode.Title+"” cannot be played: "+err.Error())
		return PlayOneOutcome{Round: roundStop, Chat: initialChat}, nil
	}
	if mode == aiNewAttempt {
		if _, err := previewAITaskReferences(*initialNode, step.nodeContext(initialBoard, initialNode)); err != nil {
			r.say(run, runstate.NoticeWarning, "“"+initialNode.Title+"” cannot be played: "+err.Error())
			return PlayOneOutcome{Round: roundStop, Chat: initialChat}, nil
		}
	}
	r.setState(run, flowNodeID, initialChat, ChainRunStatePlaying)
	// The flow node is the run's from here, and the board says so: a run is minutes to hours long,
	// and the spinner the board draws over the flow node is the view of whoever started it — a tab that was
	// closed, a second machine, tomorrow morning have nothing but the mark. It also settles what a
	// flowNode played again says, whatever the last play made of it: being worked on now, rather than
	// yesterday's error under a spinner.
	take := func() (*pkgBoards.BoardContent, error) { return r.startNode(run, *initialNode, false) }
	retryFailed := how.suspended != nil && how.suspended.status == pkgBoards.FlowNodeStatusError
	if retryFailed {
		take = func() (*pkgBoards.BoardContent, error) {
			return r.Boards.ResumeFailed(run.Handle, flowNodeID, run.Id, initialChat)
		}
	} else if how.resume {
		// The same play coming back to the same flow node: it is marked as being worked on again.
		take = func() (*pkgBoards.BoardContent, error) { return r.Boards.Reopen(run.Handle, flowNodeID, run.Id) }
	}
	// A conflict on a failed task can mean the task changed, so do not queue that retry.
	claimedBoard, err := r.claimFlowNode(ctx, run, step.input != nil && !how.resume && !retryFailed, take)
	if err != nil {
		if !r.stopping(run) && ctx.Err() == nil {
			r.say(run, runstate.NoticeError, "The board could not be written, so the play stops here: "+err.Error())
		}
		return PlayOneOutcome{Round: roundStop, Chat: initialChat}, nil
	}
	attempt, failure := r.prepareAIAttempt(run, initialBoard, *initialNode, claimedBoard, step, mode, initialAgent)
	if failure != nil {
		r.say(run, runstate.NoticeError, failure.notice)
		if failure.failNode {
			r.fail(run, flowNodeID)
		}
		return PlayOneOutcome{Round: roundStop, Chat: attempt.chat}, nil
	}

	chat := attempt.chat
	// Link the conversation after taking the flow node and before sending the prompt.
	if chat != attempt.claimedChat {
		if err := r.linkAIConversation(run, *initialNode, chat); err != nil {
			r.say(run, runstate.NoticeError, "The board could not be written, so the play stops here: "+err.Error())
			return PlayOneOutcome{Round: roundStop, Chat: chat}, nil
		}
	}
	if chat != initialChat {
		r.setState(run, flowNodeID, chat, ChainRunStatePlaying)
	}

	req, agent, promptKind := r.prepareAITurnRequest(run, attempt, how.suspended)
	out := PlayOneOutcome{Chat: chat, Title: initialNode.Title, Harness: agent.Harness}
	reply, refusal, stopped := r.turn(ctx, run, chat, req, how.suspended)
	if ctx.Err() != nil {
		// Stopped by a run replacing this one, which has already said what it is doing.
		return PlayOneOutcome{Round: roundStop, Chat: chat}, nil
	}

	// What came back may be no answer at all: a prompt this service refused, or an error the CLI wrote
	// where the answer would have gone — at the head of the reply, or at the foot of an hour of work.
	// Either way the flow node was not finished, so it is not marked done; the only question left is
	// whether waiting is worth anything.
	//
	// A turn somebody *stopped* is none of that, whatever it came back with — `API Error: Request was
	// aborted.` is how the CLI words an interruption — so it is not a fault at all: the flow node is
	// marked interrupted rather than done, because it was worked on but not finished, and the run
	// stops because somebody said so.
	result := inspectAITurn(reply, refusal, stopped, r.harnessLabel(out.Harness))
	r.LogTurn(run, flowNodeID, chat, ChainRunTurnOutcome{
		Prompt: promptKind, Harness: out.Harness, Model: agent.Model,
		Effort: req.Effort, Permission: req.PermissionMode,
		ExitCode: reply.ExitCode, Stopped: stopped, Refusal: refusal, Fault: result.fault,
	})
	// Only the original turn may fork. A stalled fork goes through finishAITurn.
	if !stopped && refusal == nil && reply.Stalled {
		return r.PlayBlockedFork(ctx, run, attempt.promptNode, out, agent, chat, attempt.contract, attempt.values.Workflow, attempt.taskTitle)
	}
	if attempt.fromChat && refusal != nil {
		// The composer can retry its message against the same suspended run.
		result.stopped, result.fault = true, nil
	}
	return r.finishAITurn(run, *initialNode, out, attempt.contract, result)
}

func (r *ChainRunner) linkAIConversation(run *ChainRun, node pkgBoards.FlowNode, chat string) error {
	claim := ""
	if node.Repeatable {
		claim = run.Id
	}
	return r.mark(run, func() (*pkgBoards.BoardContent, error) {
		return r.Boards.Chat(run.Handle, node.ID, chat, claim)
	})
}

func (r *ChainRunner) resolveFlowNodeAgent(flowNode pkgBoards.FlowNode, chat string) (PlayAgent, error) {
	flowNode.Chat = chat
	resolved, err := r.ResolveAgent(flowNode)
	if err != nil || resolved.Harness != harnessapi.HarnessPi || flowNode.ContainerProfile != "" || r.Hub == nil || chat != "" {
		return resolved, err
	}
	target, err := r.Hub.HarnessRegistry().Profiles.ResolveProfile(resolved.profileID, resolved.Model, flowNode.Settings.Effort)
	if err != nil {
		return PlayAgent{}, err
	}
	resolved.profileID, resolved.Model = target.Profile.ID, target.Provider+"/"+target.ModelID
	return resolved, nil
}

func (r *ChainRunner) conversationForFlowNode(run *ChainRun, flowNode pkgBoards.FlowNode, resolved PlayAgent, chat, title string) (string, error) {
	if chat == "" {
		return r.ConversationFor(run, flowNode, resolved, title)
	}

	source, err := r.convs.Get(chat)
	if err != nil {
		return "", err
	}
	if source.ContainerProfile != flowNode.ContainerProfile {
		return r.ConversationFor(run, flowNode, resolved, title)
	}
	if resolved.Snapshot == nil {
		return chat, nil
	}
	if source.AgentVersion == nil || source.AgentVersion.AgentID != resolved.Snapshot.AgentID ||
		source.Harness != resolved.Harness || (resolved.profileID != "" && source.ProfileID != resolved.profileID) ||
		(flowNode.Settings.Harness != "" && flowNode.Settings.Model != "" && source.AgentVersion.ConversationModel(source.Model) != resolved.Model) ||
		(source.AgentVersion.Commit == "" && resolved.Snapshot.Commit != "") {
		return r.forkChat(run, chat, flowNode.ID, title, resolved)
	}
	return chat, nil
}

// A blocked fork already carries the transcript and partial work.
const ChainRunBlockedForkPrompt = "After two blockages, I forked this conversation. Please take it over and go through to the end of what was requested."

// PlayBlockedFork recovers a twice-blocked turn in a forked conversation.
// A second double blockage in that fork is a failure; it cannot fork recursively.
func (r *ChainRunner) PlayBlockedFork(ctx context.Context, run *ChainRun, flowNode pkgBoards.FlowNode, out PlayOneOutcome, resolved PlayAgent, chat string, contract *pkgBoards.OutputContract, workflow *pkgBoards.Workflow, title string) (PlayOneOutcome, *harnessfaults.TurnFault) {
	r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” stalled twice. Retrying the task in a fork of the conversation.", flowNode.Title))
	forked, err := r.forkChat(run, chat, flowNode.ID, title)
	if err != nil {
		r.say(run, runstate.NoticeError, "The conversation could not be forked, so the play stops here: "+err.Error())
		r.fail(run, flowNode.ID)
		return PlayOneOutcome{Round: roundStop, Chat: chat}, nil
	}
	r.LogNote(run, flowNode.ID, forked, "", "chat forked "+chat+" -> "+forked)
	// The flow node points at the fork from here: ten minutes of a resumed turn is ten minutes of
	// somebody wanting to open what it is doing.
	if err := r.linkAIConversation(run, flowNode, forked); err != nil {
		r.say(run, runstate.NoticeError, "The board could not be written, so the play stops here: "+err.Error())
		return PlayOneOutcome{Round: roundStop, Chat: forked}, nil
	}
	out.Chat = forked
	r.setState(run, flowNode.ID, forked, ChainRunStatePlaying)
	reply, refusal, stopped := r.turn(ctx, run, forked, turns.TurnRequest{
		ConversationID: forked,
		Prompt:         contract.Prompt(workflow.Prompt(ChainRunBlockedForkPrompt)),
		Model:          resolved.Model,
		Effort:         flowNode.Settings.Effort,
		PermissionMode: flowNode.Settings.Permission,
		Instructions:   resolved.Instructions,
		ManagedAgent:   resolved.Name,
		AgentRef:       resolved.Id,
		RunID:          run.Id,
		FlowNodeID:     flowNode.ID,
		Board:          run.Handle,

		HybridflowRequirement: flowNode.Settings.Extra[pkgBoards.RequireHybridflowSetting],
	}, nil)
	if ctx.Err() != nil {
		// Stopped by a run replacing this one, which has already said what it is doing.
		return PlayOneOutcome{Round: roundStop, Chat: forked}, nil
	}
	result := inspectAITurn(reply, refusal, stopped, r.harnessLabel(out.Harness))
	r.LogTurn(run, flowNode.ID, forked, ChainRunTurnOutcome{
		Prompt: chainRunPromptBlockedFork, Harness: out.Harness, Model: resolved.Model,
		Effort: flowNode.Settings.Effort, Permission: flowNode.Settings.Permission,
		ExitCode: reply.ExitCode, Stopped: stopped, Refusal: refusal, Fault: result.fault,
	})
	return r.finishAITurn(run, flowNode, out, contract, result)
}

// ImagesOf resolves flow node images from the DCMS root. Missing or excess images
// raise notices without stopping the flow node.
func (r *ChainRunner) ImagesOf(run *ChainRun, flowNode pkgBoards.FlowNode) []harnessapi.PromptFile {
	images, missing, dropped := pkgBoards.FlowNodeImages(r.cfg.DCMSRoot, flowNode.Body)
	if len(missing) == 1 {
		r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” links an image the store does not hold, so the turn was "+
			"not given it: %s", flowNode.Title, missing[0]))
	} else if len(missing) > 1 {
		r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” links %d images the store does not hold, so the turn was "+
			"not given them: %s", flowNode.Title, len(missing), strings.Join(missing, ", ")))
	}
	if dropped > 0 {
		r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” links %d images; the turn was given the first %d.",
			flowNode.Title, len(images)+dropped, pkgBoards.MaxFlowNodeImages))
	}
	return images
}

// aiTurnResult keeps interruption ahead of fault interpretation, including aborted API replies.
type aiTurnResult struct {
	reply   harnessfaults.TurnReply
	refusal *harnessfaults.TurnRefusal
	stopped bool
	fault   *harnessfaults.TurnFault
}

func inspectAITurn(reply harnessfaults.TurnReply, refusal *harnessfaults.TurnRefusal, stopped bool, label string) aiTurnResult {
	result := aiTurnResult{reply: reply, refusal: refusal, stopped: stopped}
	if !stopped {
		if refusal != nil {
			result.fault = harnessfaults.RefusalFault(refusal.Code)
		} else {
			result.fault = harnessfaults.ReplyFault(reply, label)
		}
	}
	return result
}

// finishAITurn applies the same retry, failure, output and interruption rules to every AI attempt.
func (r *ChainRunner) finishAITurn(run *ChainRun, flowNode pkgBoards.FlowNode, out PlayOneOutcome, contract *pkgBoards.OutputContract, result aiTurnResult) (PlayOneOutcome, *harnessfaults.TurnFault) {
	chat := out.Chat
	reply, refusal, stopped, fault := result.reply, result.refusal, result.stopped, result.fault

	if fault != nil && fault.Retry {
		out.Round = roundAgain
		return out, fault
	}
	if refusal != nil && !stopped {
		// No turn ran, so the flow node has not been worked on. Whatever follows it would meet the same
		// refusal.
		r.sayNotice(run, runstate.HarnessChainRunNoticeDto{Level: runstate.NoticeError, Code: refusal.Code, Package: refusal.Package,
			Text: fmt.Sprintf("%s did not take “%s”: %s", r.harnessLabel(out.Harness), flowNode.Title, refusal.Message)})
		// For a refused Hybridflow check, let roundStop release the claim so Play can retry the task.
		if refusal.Code != turnevents.ErrCodeHybridflowMCPUnavailable && refusal.Code != turnevents.ErrCodeHybridflowStoreUnavailable {
			r.fail(run, flowNode.ID)
		}
		return PlayOneOutcome{Round: roundStop, Chat: chat}, nil
	}
	if fault != nil {
		// A turn ran and ended in an error nothing but the user can clear.
		r.say(run, runstate.NoticeError, fmt.Sprintf("“%s” failed. %s. See the conversation for details.",
			flowNode.Title, capitalise(fault.Summary)))
		r.fail(run, flowNode.ID)
		return PlayOneOutcome{Round: roundStop, Chat: chat}, nil
	}

	completion := pkgBoards.PlayResult{Status: pkgBoards.FlowNodeStatusInterrupted}
	if !stopped && reply.FormError != "" {
		r.say(run, runstate.NoticeError, reply.FormError)
		r.fail(run, flowNode.ID)
		return PlayOneOutcome{Round: roundStop, Chat: chat}, nil
	}
	// A form is a completed turn with an unfinished task. Reuse the interrupted
	// claim and suspended run so neither task outputs nor successors run yet.
	if !stopped && !reply.FormRequested {
		status, err := pkgBoards.TaskCompletionStatus(reply.FinalText)
		if err != nil {
			r.say(run, runstate.NoticeError, fmt.Sprintf("The reply for “%s” has an invalid status directive (%s).", flowNode.Title, err))
			r.fail(run, flowNode.ID)
			return PlayOneOutcome{Round: roundStop, Chat: chat}, nil
		}
		completion.Status = status
	}
	if completion.Status == pkgBoards.FlowNodeStatusDone {
		exportText := reply.ExportText()
		var err error
		completion.Output, err = contract.Extract(exportText)
		if err != nil {
			r.say(run, runstate.NoticeError, "Structured output could not be exported: "+err.Error())
			r.fail(run, flowNode.ID)
			return PlayOneOutcome{Round: roundStop, Chat: chat}, nil
		}
		completion.Workflow, err = r.exportWorkflow(run, exportText)
		if err != nil {
			r.say(run, runstate.NoticeError, "Workflow values could not be exported: "+err.Error())
			r.fail(run, flowNode.ID)
			return PlayOneOutcome{Round: roundStop, Chat: chat}, nil
		}
	}
	if err := r.finishTask(run, flowNode.ID, completion); err != nil {
		r.say(run, runstate.NoticeError, "The board could not be written, so the play stops here: "+err.Error())
		return PlayOneOutcome{Round: roundStop, Chat: chat}, nil
	}
	if stopped || reply.FormRequested {
		out.Round = roundSuspend
		return out, nil
	}
	if completion.Status != pkgBoards.FlowNodeStatusDone {
		level := runstate.NoticeWarning
		if completion.Status == pkgBoards.FlowNodeStatusError {
			level = runstate.NoticeError
		}
		r.say(run, level, fmt.Sprintf("The agent marked “%s” as %s.", flowNode.Title, completion.Status))
		out.Round = roundStop
		return out, nil
	}
	out.Round = RoundOn
	out.output = completion.Output
	return out, nil
}
