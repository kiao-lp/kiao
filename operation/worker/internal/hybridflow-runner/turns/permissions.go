package turns

import (
	"kiao/worker/internal/core/access"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/conversations"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
	"time"
)

// ClaudeAutoAllowDelay applies only to manualLive permissions.
// The server owns the countdown so it runs without a browser; decideAt tells clients the deadline.
// The seconds live in `.kiao-config/conversations.json` under `manualLiveCountdownSeconds`,
// seeded with this default when missing; see manual_live.go.
const ClaudeAutoAllowDelay = 10 * time.Second

// pendingPermission retains a HarnessAsk and its replay frame until answered or withdrawn.
type pendingPermission struct {
	requestID string
	// input must remain verbatim: the harness runs updatedInput against the tool's schema,
	// so the truncated display summary cannot be returned here.
	input any
	// message is retained for sync replay while the ask is pending.
	Message map[string]any
	// The Manual Live timer is stopped when the request leaves the pending set.
	timer *time.Timer
}

func (h *Engine) ApplyAsk(job *Turn, ask *harnessapi.HarnessAsk) {
	if ask == nil || ask.ID == "" {
		return
	}

	if job.PermissionMode == runnerconfig.PermissionModeBypass {
		harnessapi.LogClaudeWS.Info("permission auto-allowed in bypass mode",
			"conversation", job.ConversationID, "turn", job.TurnID, "request", ask.ID, "tool", ask.Tool)
		job.recordAsk(conversations.ConversationAsk{
			ID: ask.ID, Tool: ask.Tool, DisplayName: ask.DisplayName,
			Description: ask.Description, Input: ask.InputSummary,
			Outcome: conversations.AskOutcomeAllow, DecidedBy: "bypass", At: protocol.NowConversationTime(),
		})
		h.answerAsk(job, ask.ID, harnessapi.AskDecision{Allow: true, Input: ask.Input})
		return
	}

	perm := &pendingPermission{
		requestID: ask.ID, input: ask.Input,
		Message: map[string]any{"type": "permission_request", "requestId": ask.ID, "toolName": ask.Tool},
	}
	if ask.DisplayName != "" {
		perm.Message["displayName"] = ask.DisplayName
	}
	if ask.Description != "" {
		perm.Message["description"] = ask.Description
	}
	if ask.InputSummary != "" {
		perm.Message["input"] = ask.InputSummary
	}
	if ask.ToolUseID != "" {
		perm.Message["toolUseId"] = ask.ToolUseID
	}

	// The server's manualLive deadline travels on the frame so all tabs share one countdown.
	live := job.PermissionMode == runnerconfig.PermissionModeManualLive
	if live {
		perm.Message["decideAt"] = time.Now().Add(h.AutoAllowDelay).UnixMilli()
	}

	job.Mu.Lock()
	job.Pending = append(job.Pending, perm)
	if live {
		perm.timer = time.AfterFunc(h.AutoAllowDelay, func() { h.autoAllow(job, ask.ID) })
	}
	job.Mu.Unlock()

	harnessapi.LogClaudeWS.Info("permission requested",
		"user", job.Owner, "conversation", job.ConversationID, "turn", job.TurnID,
		"request", ask.ID, "tool", ask.Tool,
		"subscribers", h.SubscriberCount(job.ConversationID))
	// Clone: emit mutates maps and sync reuses the retained one.
	h.Emit(job, turnevents.CloneFrame(perm.Message))
}

func (h *Engine) HandlePermissionDecision(c *turnevents.Client, id access.Identity, msg Command) {
	conversationID := msg.ConversationID
	if msg.Behavior != "allow" && msg.Behavior != "deny" {
		harnessapi.LogClaudeWS.Warn("unknown permission behavior", "user", id.User, "socket", socketID(c),
			"conversation", conversationID, "request", msg.RequestID, "behavior", msg.Behavior)
		return
	}
	job, perm := h.pendingAsk(c, id, msg)
	if job == nil {
		return
	}

	decision := harnessapi.AskDecision{
		Allow: msg.Behavior == "allow",
		Input: perm.input,
	}
	if !decision.Allow {
		decision.Message = protocol.OrDefault(msg.Message, "The user denied this tool call.")
	}
	harnessapi.LogClaudeWS.Info("permission decided",
		"decided_by", id.User, "conversation", conversationID, "turn", job.TurnID,
		"request", msg.RequestID, "tool", perm.Message["toolName"], "behavior", msg.Behavior)
	outcome := conversations.AskOutcomeDeny
	if decision.Allow {
		outcome = conversations.AskOutcomeAllow
	}
	job.recordAsk(askFromPerm(perm, outcome, protocol.OrDefault(id.User, "user")))
	h.answerAsk(job, perm.requestID, decision)
	h.notifyPermissionResolved(job, perm.requestID, msg.Behavior)
}

// autoAllow runs even without subscribers. Taking the ask atomically makes a concurrent
// human decision and the countdown mutually exclusive.
func (h *Engine) autoAllow(job *Turn, requestID string) {
	perm := job.takeAsk(requestID)
	if perm == nil {
		return
	}
	harnessapi.LogClaudeWS.Info("permission allowed by the countdown",
		"conversation", job.ConversationID, "turn", job.TurnID, "request", requestID,
		"tool", perm.Message["toolName"], "after", h.AutoAllowDelay)
	job.recordAsk(askFromPerm(perm, conversations.AskOutcomeAllow, "countdown"))
	h.answerAsk(job, requestID, harnessapi.AskDecision{Allow: true, Input: perm.input})
	h.notifyPermissionResolved(job, requestID, "allow")
}

// pendingAsk checks ownership and atomically removes a permission.
func (h *Engine) pendingAsk(c *turnevents.Client, id access.Identity, msg Command) (*Turn, *pendingPermission) {
	conversationID := msg.ConversationID
	job := h.GetJob(conversationID)
	if job == nil {
		harnessapi.LogClaudeWS.Warn("answer for a conversation with no turn",
			"user", id.User, "socket", socketID(c), "conversation", conversationID)
		return nil, nil
	}
	if !h.mayAct(conversationID, id) {
		harnessapi.LogClaudeWS.Warn("answer refused: not the turn's owner",
			"user", id.User, "socket", socketID(c), "conversation", conversationID, "owner", job.Owner)
		h.EmitFor(conversationID, "", turnevents.ErrorFrame(conversationID, turnevents.ErrCodeNotPermitted,
			"This turn was started by another user."))
		return nil, nil
	}
	perm := job.takeAsk(msg.RequestID)
	if perm == nil {
		harnessapi.LogClaudeWS.Warn("answer for unknown request",
			"user", id.User, "conversation", conversationID, "request", msg.RequestID)
		return nil, nil
	}
	return job, perm
}

// Answer errors are logged: a harness that stopped listening has already ended its turn.
func (h *Engine) answerAsk(job *Turn, requestID string, decision harnessapi.AskDecision) {
	driver := job.Harness()
	if driver == nil {
		harnessapi.LogClaudeWS.Warn("no harness to answer",
			"conversation", job.ConversationID, "request", requestID)
		return
	}
	if err := driver.Answer(requestID, decision); err != nil {
		harnessapi.LogClaudeWS.Warn("answering the harness failed",
			"conversation", job.ConversationID, "request", requestID, "error", err)
	}
}

func (h *Engine) CancelPermission(job *Turn, requestID string) {
	if requestID == "" {
		return
	}
	if perm := job.takeAsk(requestID); perm != nil {
		harnessapi.LogClaudeWS.Info("permission request withdrawn",
			"conversation", job.ConversationID, "request", requestID)
		job.recordAsk(askFromPerm(perm, conversations.AskOutcomeCancelled, "harness"))
		h.notifyPermissionResolved(job, requestID, "cancelled")
	}
}

// recordAsk retains settled asks for the transcript.
func (job *Turn) recordAsk(ask conversations.ConversationAsk) {
	if ask.At == "" {
		ask.At = protocol.NowConversationTime()
	}
	job.Mu.Lock()
	job.AskHistory = append(job.AskHistory, ask)
	job.Mu.Unlock()
}

func askFromPerm(perm *pendingPermission, outcome, decidedBy string) conversations.ConversationAsk {
	return conversations.ConversationAsk{
		ID:          perm.requestID,
		Tool:        protocol.OrDefault(protocol.AsString(perm.Message["toolName"]), "tool"),
		DisplayName: protocol.AsString(perm.Message["displayName"]),
		Description: protocol.AsString(perm.Message["description"]),
		Input:       protocol.AsString(perm.Message["input"]),
		Outcome:     outcome,
		DecidedBy:   decidedBy,
		At:          protocol.NowConversationTime(),
	}
}

// Notify all subscribers so other tabs also remove the resolved ask.
func (h *Engine) notifyPermissionResolved(job *Turn, requestID, outcome string) {
	h.Emit(job, map[string]any{
		"type": "permission_resolved", "requestId": requestID, "outcome": outcome,
	})
}

func (job *Turn) takeAsk(requestID string) *pendingPermission {
	job.Mu.Lock()
	defer job.Mu.Unlock()
	for i, perm := range job.Pending {
		if perm.requestID == requestID {
			job.Pending = append(job.Pending[:i], job.Pending[i+1:]...)
			job.activity.Signal()
			// Removal prevents double answers; stopping the timer releases its reference to the job.
			if perm.timer != nil {
				perm.timer.Stop()
			}
			return perm
		}
	}
	return nil
}
