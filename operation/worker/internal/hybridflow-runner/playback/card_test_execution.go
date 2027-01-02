package playback

import (
	"context"
	"fmt"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/conversations"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	harnessfaults "kiao/worker/internal/hybridflow-runner/harnesses/faults"
	"kiao/worker/internal/hybridflow-runner/turns"
)

func (r *ChainRunner) executeScriptTest(ctx context.Context, p *preparedCardTest) error {
	node, a := p.node, &p.attempt
	stdout, stderr := scriptStream{secrets: p.secrets}, scriptStream{secrets: p.secrets}
	code, err := r.executeScript(ctx, node, a.Configuration.ContainerRevision, nil, p.folder.AbsolutePath, p.environment, &stdout, &stderr)
	stdout.emit(nil, true)
	stderr.emit(nil, true)
	a.Stdout, a.Stderr = stdout.text(), stderr.text()
	a.StdoutTruncated, a.StderrTruncated = stdout.truncated(), stderr.truncated()
	if err != nil {
		details := []byte(err.Error())
		maskScriptOutput(details, p.secrets, true)
		return fmt.Errorf("%s", details)
	}
	a.ExitCode = &code
	p.readOutput(a.Stdout, a.StdoutTruncated)
	return nil
}

func (r *ChainRunner) executeAITest(ctx context.Context, owner access.Identity, p *preparedCardTest) error {
	a := &p.attempt
	reply, chat, drifted, err := r.runCardTestTurn(ctx, owner, p.meta, &a.Configuration, a.RenderedPrompt, p.images)
	a.ConversationID, a.Reply, a.ReplyTruncated, a.CostUSD = chat, reply.Text, reply.Truncated, reply.CostUSD
	if drifted {
		a.Fingerprint = ""
	}
	if err != nil {
		return err
	}
	a.Status, err = boards.TaskCompletionStatus(reply.FinalText)
	if err != nil {
		a.Differences = append(a.Differences, err.Error())
	}
	p.readOutput(reply.ExportText(), reply.Truncated)
	return nil
}

func (r *ChainRunner) runCardTestTurn(ctx context.Context, owner access.Identity, meta conversations.ConversationMeta,
	cfg *CardTestConfiguration, prompt string, images []harnessapi.PromptFile) (reply harnessfaults.TurnReply, chat string, drifted bool, err error) {
	if err := ctx.Err(); err != nil {
		return reply, "", false, err
	}
	meta.Owner = owner.User
	created, err := r.convs.Create(meta)
	if err != nil {
		return reply, "", false, err
	}
	chat = created.ID
	owner.CardTest = true
	job, refusal := r.Hub.ExecuteTurn(owner, turns.TurnRequest{
		ConversationID: chat, Prompt: prompt, Model: cfg.Model, Effort: cfg.Effort,
		PermissionMode: cfg.Permission, AgentRef: cfg.AgentID, Images: images,
		HybridflowRequirement: cfg.HybridflowRequirement,
	})
	if refusal != nil {
		return reply, chat, false, fmt.Errorf("%s", refusal.Message)
	}
	select {
	case <-job.Settled:
	case <-ctx.Done():
		r.Hub.StopTurn(chat, owner.User)
		return reply, chat, false, ctx.Err()
	}
	reply = r.lastReply(chat, job.TurnID)
	if failure := job.LastFailure(); failure != "" {
		reply.Failure = failure
	}
	if released := job.ProcessDone(); released != nil {
		select {
		case <-released:
		case <-ctx.Done():
			return reply, chat, false, ctx.Err()
		}
	}
	if cfg.Model != reply.Model && reply.Model != "" {
		cfg.Model, drifted = reply.Model, true
	}
	if cfg.Effort != reply.Effort && reply.Effort != "" {
		cfg.Effort, drifted = reply.Effort, true
	}
	if execution := job.ProfileExecution(); execution != nil &&
		(cfg.ProfileRevision != execution.ProfileRevision || cfg.HarnessVersion != execution.Version) {
		cfg.ProfileRevision, cfg.HarnessVersion, drifted = execution.ProfileRevision, execution.Version, true
	}
	interrupted, failure := job.Outcome()
	switch {
	case failure != "":
		err = fmt.Errorf("%s", failure)
	case interrupted:
		err = fmt.Errorf("the AI test turn was interrupted")
	case reply.FormError != "":
		err = fmt.Errorf("%s", reply.FormError)
	case reply.FormRequested:
		err = fmt.Errorf("the assistant requested a form. Use a test prompt that can finish in one turn")
	default:
		if fault := harnessfaults.ReplyFault(reply, r.harnessLabel(cfg.Harness)); fault != nil {
			err = fmt.Errorf("%s", fault.Summary)
		}
	}
	return reply, chat, drifted, err
}
