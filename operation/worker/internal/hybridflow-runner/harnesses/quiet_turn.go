package harnesses

import (
	"fmt"
	"time"
)

// NativeStallRecovery lets a harness poll and replace a turn in its existing host.
// All other harnesses resume through a fresh driver in the turn engine.
type NativeStallRecovery interface {
	HandlesStalledTurns() bool
}

// ConfigureStallRecovery selects a single owner for the timers, including
// when the native driver runs in an isolated helper.
func (run *HarnessRun) ConfigureStallRecovery(h Harness, enabled bool) {
	run.RetryStalledTurns = enabled && !run.Compact
	run.Activity = nil
	native, ok := h.(NativeStallRecovery)
	if run.RetryStalledTurns && !(ok && native.HandlesStalledTurns()) {
		run.Activity = make(Activity, 1)
	}
}

// Activity coalesces progress that produces no public event, such as streaming deltas.
type Activity chan struct{}

func (a Activity) Signal() {
	select {
	case a <- struct{}{}:
	default:
	}
}

const BlockedResumePrompt = "you were blocked and I had to stop you. Please resume."

// TerminalStalled is the playback signal for a turn that exhausted its recovery.
const TerminalStalled = "stall_recovery_exhausted"

// QuietTurn owns the two clocks and one retry budget for a logical turn.
// The driver or engine that consumes its timers also resets them.
type QuietTurn struct {
	Idle, Notice              *time.Timer
	idle, firstNotice, repeat time.Duration
	last                      time.Time
	retried                   bool
}

func NewQuietTurn(idle, notice time.Duration) *QuietTurn {
	if idle <= 0 {
		idle = 8 * time.Minute
	}
	repeat := notice
	if notice <= 0 {
		notice, repeat = 2*time.Minute, time.Minute
	}
	return &QuietTurn{
		Idle: time.NewTimer(idle), Notice: time.NewTimer(notice),
		idle: idle, firstNotice: notice, repeat: repeat, last: time.Now(),
	}
}

func (q *QuietTurn) Stop() {
	q.Idle.Stop()
	q.Notice.Stop()
}

func (q *QuietTurn) Reset() {
	q.last = time.Now()
	q.Idle.Reset(q.idle)
	q.Notice.Reset(q.firstNotice)
}

func (q *QuietTurn) NextNotice(label string) string {
	q.Notice.Reset(q.repeat)
	message := fmt.Sprintf("%s has been quiet for %s. The turn is still running.", label, time.Since(q.last).Truncate(time.Second))
	if q.retried {
		message += " (retry 1)"
	}
	return message
}

func (q *QuietTurn) BeginRetry() bool {
	if q.retried {
		return false
	}
	q.retried = true
	return true
}

func ResumeNotice(label string) HarnessEvent {
	return HarnessEvent{Kind: EventNotice, Message: label + " stalled and is resuming the turn. (retry 1)"}
}

func StalledFailure(label string) HarnessEvent {
	return HarnessEvent{Kind: EventFailure, Message: label + " was blocked twice without ending the turn."}
}

func StalledDone() HarnessEvent {
	return HarnessEvent{Kind: EventDone, ExitCode: 1, Terminal: TerminalStalled}
}
