package turns

import (
	"slices"

	"kiao/worker/internal/hybridflow-runner/harnesses"
)

type launchDriver func(harnesses.HarnessRun) (harnesses.HarnessDriver, error)

// A retry keeps the reservation, trace, callback token and transcript of the
// original turn. Only the final attempt may settle it.
func (h *Engine) consumeWithRecovery(job *Turn, driver harnesses.HarnessDriver, run harnesses.HarnessRun, launch launchDriver) {
	label := h.Harnesses.Label(job.HarnessName)
	quiet := harnesses.NewQuietTurn(h.StallTimeout, 0)
	defer quiet.Stop()
	for h.attemptStalled(job, driver, run, quiet, label) {
		if h.recoveryStopped(job) {
			return
		}
		if !quiet.BeginRetry() {
			failure := harnesses.StalledFailure(label)
			run.Trace.Note(failure.Message)
			h.Apply(job, failure)
			h.Apply(job, harnesses.StalledDone())
			return
		}

		run = job.retryInput(run)
		next, err := launch(run)
		if err != nil {
			if !h.recoveryStopped(job) {
				h.Apply(job, harnesses.HarnessEvent{Kind: harnesses.EventFailure, Message: label + " could not resume the stalled turn. " + err.Error()})
				h.Apply(job, harnesses.StalledDone())
			}
			return
		}
		job.Mu.Lock()
		stopped := job.stopping()
		if !stopped {
			job.Driver = next
		}
		job.Mu.Unlock()
		if stopped {
			next.Stop()
			for range next.Events() {
			}
			h.recoveryStopped(job)
			return
		}
		driver = next
		notice := harnesses.ResumeNotice(label)
		run.Trace.Note(notice.Message)
		h.Apply(job, notice)
		quiet.Reset()
	}
}

// Before the first session announcement, repeat the original launch, including
// any pending fork. Never resume the fork's parent directly.
func (job *Turn) retryInput(run harnesses.HarnessRun) harnesses.HarnessRun {
	job.Mu.Lock()
	defer job.Mu.Unlock()
	if job.SessionID != "" {
		run.SessionID, run.ForkSession, run.ResumeAt = job.SessionID, false, ""
		run.Prompt, run.Images = harnesses.BlockedResumePrompt, nil
		if run.Container != nil {
			resources := *run.Container
			resources.Resume = true
			run.Container = &resources
		}
	}
	job.Resumed, job.SawSession = run.SessionID != "", false
	job.FailureNotice = ""
	job.authRequired = false
	return run
}

// Read one driver through cleanup. Only a timeout claims its terminal event
// for recovery. All other completions settle the turn in the usual way.
func (h *Engine) attemptStalled(job *Turn, driver harnesses.HarnessDriver, run harnesses.HarnessRun, quiet *harnesses.QuietTurn, label string) bool {
	job.Mu.Lock()
	priorUsage, priorQueue := job.Usage, job.queue
	job.Mu.Unlock()
	apply := func(event harnesses.HarnessEvent) {
		// Usage and queue events replace the snapshot for this attempt.
		if event.Kind == harnesses.EventUsage && event.Usage != nil && priorUsage != nil {
			total := *event.Usage
			total.Add(*priorUsage)
			event.Usage = &total
		}
		if event.Kind == harnesses.EventQueue && len(priorQueue) != 0 {
			event.Queue = slices.Concat(priorQueue, event.Queue)
		}
		h.Apply(job, event)
	}

	events := driver.Events()
	for {
		var event harnesses.HarnessEvent
		var ok bool
		select {
		case event, ok = <-events:
		case <-run.Activity:
			quiet.Reset()
			continue
		case <-quiet.Notice.C:
			notice := quiet.NextNotice(label)
			job.Mu.Lock()
			waiting := job.stopping() || len(job.Pending) != 0
			job.Mu.Unlock()
			if !waiting {
				run.Trace.Note(notice)
				apply(harnesses.HarnessEvent{Kind: harnesses.EventNotice, Message: notice})
			}
			continue
		case <-quiet.Idle.C:
			// Give simultaneous completion or a request for user input priority over the timeout.
			select {
			case event, ok = <-events:
			default:
				if !job.claimStall() {
					quiet.Reset()
					continue
				}
				run.Trace.Note(label + " stopped after a silent turn")
				stopStalledDriver(driver, apply)
				return true
			}
		}
		if !ok {
			return false
		}
		apply(event)
		if event.Kind == harnesses.EventDone {
			for range events {
			}
			return false
		}
		quiet.Reset()
	}
}

// Refuse input until the replacement can receive it. An answer that has just
// removed the last pending ask also starts a fresh wait.
func (job *Turn) claimStall() bool {
	job.Mu.Lock()
	defer job.Mu.Unlock()
	if job.stopping() || len(job.Pending) != 0 || len(job.activity) != 0 {
		return false
	}
	job.Driver = nil
	return true
}

// Keep final accounting, queue changes and output. Discard failures and
// completion caused by our own cancellation. Stream closure confirms cleanup.
func stopStalledDriver(driver harnesses.HarnessDriver, apply func(harnesses.HarnessEvent)) {
	driver.Stop()
	for event := range driver.Events() {
		switch event.Kind {
		case harnesses.EventUsage, harnesses.EventQueue, harnesses.EventSession, harnesses.EventBlock, harnesses.EventToolResult:
			apply(event)
		}
	}
}

// Called under job.Mu. Shutdown and user stops take precedence over a retry.
func (job *Turn) stopping() bool {
	return job.stopRequested || job.IsDone || job.Superseded
}

// A stop between drivers has no terminal event to deliver deferred settlement.
func (h *Engine) recoveryStopped(job *Turn) bool {
	job.Mu.Lock()
	stopped, deferred := job.stopping(), job.stopRequested && !job.IsDone
	job.Mu.Unlock()
	if deferred {
		h.Apply(job, harnesses.HarnessEvent{Kind: harnesses.EventDone, ExitCode: -1})
	}
	return stopped
}
