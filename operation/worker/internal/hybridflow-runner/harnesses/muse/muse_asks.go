package muse

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"

	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	pkgProtocol "kiao/worker/internal/hybridflow-runner/harnesses/protocol"
)

// museAsks owns pending requests and decision command IDs. mu serializes relay
// updates with Answer; it is released before RPC or event delivery. Published
// HarnessAsk values are immutable so the consumer can read them without this lock.
type museAsks struct {
	mu      sync.Mutex
	pending map[string]*MuseAsk
}

// MuseAsk retains the stage and the choices needed to answer a pending approval.
type MuseAsk struct {
	Ask *harnessapi.HarnessAsk
	// approvalID and requirement are the approval this ask decides: the id, and the
	// currentRequirementId verbatim — the multi-stage race guard a decision has to echo.
	ApprovalID  string
	Requirement any
	Choices     []MuseChoice
	// answered is set once the hub has answered; decidedBy holds the command ids the answers went
	// out under. A settlement decided by one of those is the answer landing, and anything else —
	// the judge, a timeout, another client — is a withdrawal.
	Answered  bool
	DecidedBy map[string]bool
}

// museChoice is one way an approval may be decided, as the host offered it.
type MuseChoice struct {
	ChoiceID        string
	Decision        string
	Scope           string
	acceptsFeedback bool
}

// museApprovalAnswer allows or denies one tool call. The choice is always the call's own: an allow
// answers the once-scoped approval, never the session-scoped one — "don't ask again this session"
// is broader than any card the hub shows, and answering it on the user's behalf would silence asks
// the user has not seen yet.
func museApprovalAnswer(ask *MuseAsk, decision harnessapi.AskDecision) (museAnswer, error) {
	choice := MuseChoiceFor(ask.Choices, decision.Allow)
	if choice == nil {
		outcome := "allowed"
		if !decision.Allow {
			outcome = "denied"
		}
		return museAnswer{}, fmt.Errorf("Muse offered no way for that call to be %s", outcome)
	}
	commandID := MspCommandID()
	params := map[string]any{
		"commandId":  commandID,
		"approvalId": ask.ApprovalID, "choiceId": choice.ChoiceID,
		"requirementId": ask.Requirement,
	}
	if !decision.Allow && choice.acceptsFeedback && strings.TrimSpace(decision.Message) != "" {
		params["feedback"] = decision.Message
	}
	return museAnswer{method: "approval/decide", params: params, failure: "decision"}, nil
}

// museChoiceFor is the choice an allow or a deny takes: the once-scoped one of that outcome,
// falling back to any choice of it. A scope the vocabulary has moved past is still a scope the
// host offered, so anything beats nothing — except a policy amendment, which rewrites the rules
// rather than deciding the call and is never taken on the user's behalf.
func MuseChoiceFor(choices []MuseChoice, allow bool) *MuseChoice {
	want := "denied"
	if allow {
		want = "approved"
	}
	var fallback *MuseChoice
	for i := range choices {
		choice := &choices[i]
		if choice.Decision != want {
			continue
		}
		if choice.Scope == "once" {
			return choice
		}
		if fallback == nil {
			fallback = choice
		}
	}
	return fallback
}

// parked reports whether the turn is waiting on something only a person can answer: an ask
// the hub has not decided yet. A decided one is the host's to settle, and a settled one is gone —
// neither holds the idle wait.
func (a *museAsks) parked() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, ask := range a.pending {
		if !ask.Answered {
			return true
		}
	}
	return false
}

// unseen counts the pending asks nobody was shown: the ones the hub does not hold. An
// entry naming no id cannot match anything held and counts as unseen — the conservative
// side, since an unmatched settlement is a wait and a matched one nobody saw is a stall.
func (a *museAsks) unseen(parked []sessionAsk) int {
	a.mu.Lock()
	defer a.mu.Unlock()
	unseen := 0
	for _, ask := range parked {
		if ask.id == "" {
			unseen++
			continue
		}
		if _, ok := a.pending[ask.id]; !ok {
			unseen++
		}
	}
	return unseen
}

const MuseAskApprovalPrefix = "apv-"

// approvalAsked turns one approval request into an ask. The tool input travels twice, as on the
// Claude side: verbatim for the allow to echo, and rendered for the person deciding.
func (d *MuseDriver) approvalAsked(params map[string]any) (harnessapi.HarnessEvent, bool) {
	if !d.host.ownsTurn(params) {
		return harnessapi.HarnessEvent{}, false
	}
	approvalID := pkgProtocol.AsString(params["approvalId"])
	if approvalID == "" {
		harnessapi.LogClaudeWS.Warn("muse approval without an id",
			"conversation", d.Run.Conversation, "turn", d.Run.Turn)
		return harnessapi.HarnessEvent{}, false
	}
	input := museRawArgs(params)
	subject, _ := params["subject"].(map[string]any)
	ask := &harnessapi.HarnessAsk{
		ID:           MuseAskApprovalPrefix + approvalID,
		Tool:         pkgProtocol.OrDefault(pkgProtocol.AsString(params["toolName"]), "tool"),
		Description:  pkgProtocol.CutRunes(MuseSubjectLine(subject), 200),
		ToolUseID:    pkgProtocol.AsString(params["itemId"]),
		Input:        input,
		InputSummary: pkgProtocol.PermissionInputSummary(input),
	}
	d.asks.put(&MuseAsk{
		Ask:         ask,
		ApprovalID:  approvalID,
		Requirement: params["currentRequirementId"],
		Choices:     museChoices(params),
	})
	return harnessapi.HarnessEvent{Kind: harnessapi.EventAsk, Ask: ask}, true
}

// museRawArgs is an approval's tool input: the verbatim argument JSON parsed where it parses, and
// the raw string where it does not — the same forgiving reading a toolCall item's args get.
func museRawArgs(params map[string]any) any {
	raw, _ := params["rawArgs"].(string)
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var parsed any
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return raw
	}
	return parsed
}

// museSubjectLine is what the host says the approval is about, in one line: the command for a
// shell call, the path for a file access, the endpoint for a network call. It is the sentence the
// card is read by, so it names the target rather than the kind.
func MuseSubjectLine(subject map[string]any) string {
	switch pkgProtocol.AsString(subject["kind"]) {
	case "shell", "process":
		return pkgProtocol.OrDefault(pkgProtocol.AsString(subject["command"]), pkgProtocol.AsString(subject["kind"]))
	case "fileAccess":
		path := pkgProtocol.AsString(subject["path"])
		if access := pkgProtocol.AsString(subject["access"]); access != "" && path != "" {
			return access + " " + path
		}
		return pkgProtocol.OrDefault(path, "file access")
	case "network":
		host := pkgProtocol.AsString(subject["host"])
		if protocol := pkgProtocol.AsString(subject["protocol"]); protocol != "" && host != "" {
			return protocol + "://" + host
		}
		return pkgProtocol.OrDefault(host, "network access")
	case "tool":
		return pkgProtocol.OrDefault(pkgProtocol.AsString(subject["toolName"]), "tool call")
	default:
		if target := pkgProtocol.AsString(subject["target"]); target != "" {
			return target
		}
		return pkgProtocol.AsString(subject["kind"])
	}
}

// museChoices reads the ways an approval may be decided. A choice without an id is dropped — there
// would be nothing to send back — and an ask left with none still parks the turn: the card shows
// the call, and answering it says the host offered no way through.
func museChoices(params map[string]any) []MuseChoice {
	raw, _ := params["availableChoices"].([]any)
	choices := make([]MuseChoice, 0, len(raw))
	for _, entry := range raw {
		offered, _ := entry.(map[string]any)
		id := pkgProtocol.AsString(offered["choiceId"])
		if id == "" {
			continue
		}
		accepts, _ := offered["acceptsFeedback"].(bool)
		choices = append(choices, MuseChoice{
			ChoiceID:        id,
			Decision:        pkgProtocol.AsString(offered["decision"]),
			Scope:           pkgProtocol.AsString(offered["scope"]),
			acceptsFeedback: accepts,
		})
	}
	return choices
}

// settleApproval withdraws an ask the host settled without the hub: the judge approved it, a
// timeout denied it, another client decided it. A settlement of the hub's own decision is the
// answer landing, and is stepped over — the card is already gone.
func (a *museAsks) settleApproval(params map[string]any) (harnessapi.HarnessEvent, bool) {
	approvalID := pkgProtocol.AsString(params["approvalId"])
	if approvalID == "" {
		return harnessapi.HarnessEvent{}, false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	ask, ok := a.pending[MuseAskApprovalPrefix+approvalID]
	if !ok {
		return harnessapi.HarnessEvent{}, false
	}
	if decided := pkgProtocol.AsString(params["decidedByCommandId"]); decided != "" && ask.DecidedBy[decided] {
		return harnessapi.HarnessEvent{}, false
	}
	delete(a.pending, ask.Ask.ID)
	return harnessapi.HarnessEvent{Kind: harnessapi.EventWithdraw, AskID: ask.Ask.ID}, true
}

// updateApproval refreshes a pending approval: a further stage named a new requirement, and the
// next decision echoes that one rather than the one the ask opened with. An ask the hub has
// already answered is re-emitted rather than only refreshed — the card went down with the answer,
// and the turn is about to park again with nothing on screen.
func (a *museAsks) updateApproval(params map[string]any) (harnessapi.HarnessEvent, bool) {
	approvalID := pkgProtocol.AsString(params["approvalId"])
	if approvalID == "" {
		return harnessapi.HarnessEvent{}, false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	ask, ok := a.pending[MuseAskApprovalPrefix+approvalID]
	if !ok {
		return harnessapi.HarnessEvent{}, false
	}
	ask.Requirement = params["currentRequirementId"]
	ask.Choices = museChoices(params)
	if subject, ok := params["subject"].(map[string]any); ok {
		updated := *ask.Ask
		updated.Description = pkgProtocol.CutRunes(MuseSubjectLine(subject), 200)
		ask.Ask = &updated
	}
	if !ask.Answered {
		return harnessapi.HarnessEvent{}, false
	}
	ask.Answered = false
	return harnessapi.HarnessEvent{Kind: harnessapi.EventAsk, Ask: ask.Ask}, true
}

// museAnswer is a detached command, ready for I/O after the store lock is released.
type museAnswer struct {
	method  string
	params  map[string]any
	failure string
}

func (a *museAsks) contains(id string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	_, ok := a.pending[id]
	return ok
}

func (a *museAsks) put(ask *MuseAsk) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.pending == nil {
		a.pending = map[string]*MuseAsk{}
	}
	a.pending[ask.Ask.ID] = ask
}

// prepare captures the current stage and records the decision before sending it.
// An immediate settlement can therefore recognize our command, and a stage update
// after preparation reopens the card without changing the command in flight.
func (a *museAsks) prepare(id string, decision harnessapi.AskDecision) (museAnswer, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	ask, ok := a.pending[id]
	if !ok {
		return museAnswer{}, errors.New("Muse is waiting for nothing by that name")
	}
	answer, err := museApprovalAnswer(ask, decision)
	if err != nil {
		return museAnswer{}, err
	}
	ask.Answered = true
	if ask.DecidedBy == nil {
		ask.DecidedBy = map[string]bool{}
	}
	ask.DecidedBy[answer.params["commandId"].(string)] = true
	return answer, nil
}
