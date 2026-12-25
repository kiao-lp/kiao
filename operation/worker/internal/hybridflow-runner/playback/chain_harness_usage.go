package playback

import (
	"context"
	"errors"
	"fmt"
	"time"

	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/harnesses"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
)

func (r *ChainRunner) waitForHarnessUsage(ctx context.Context, run *ChainRun, node pkgBoards.FlowNode, chat string) error {
	condition := node.HarnessUsage
	if !condition.Valid() {
		return errors.New("Harness usage needs a harness, a limit, a comparison and a percentage.")
	}
	r.LogNote(run, node.ID, chat, runstate.NoticeInfo, fmt.Sprintf("Waiting for %s usage over %d minutes %s %d%%",
		condition.Harness, condition.WindowMinutes, condition.Operator, *condition.Percent))

	ticker := time.NewTicker(r.UsageInterval)
	defer ticker.Stop()
	for ctx.Err() == nil && !r.stopping(run) {
		var port harnesses.HarnessUsage
		if r.Hub != nil {
			port, _ = r.Hub.HarnessRegistry().DriverFor(condition.Harness).(harnesses.HarnessUsage)
		}
		if port == nil {
			return fmt.Errorf("Usage is unavailable for %s on this runner. Choose an available harness with usage limits.", condition.Harness)
		}
		percent, ok := readUsageWindow(ctx, port, condition.WindowMinutes)
		if ctx.Err() != nil || r.stopping(run) {
			return ctx.Err()
		}
		if !ok {
			r.LogNote(run, node.ID, chat, runstate.NoticeWarning, "The selected usage limit is unavailable. Retrying at the next check.")
		} else if (condition.Operator == ">=" && percent >= *condition.Percent) ||
			(condition.Operator == "<=" && percent <= *condition.Percent) {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
	}
	return ctx.Err()
}

// The quota port has its own timeout. Stop can release the claim while a read finishes.
func readUsageWindow(ctx context.Context, port harnesses.HarnessUsage, minutes int) (int, bool) {
	result := make(chan harnesses.HarnessUsageDto, 1)
	go func() {
		usage, err := port.Usage()
		if err != nil {
			usage = harnesses.HarnessUsageDto{}
		}
		result <- usage
	}()
	select {
	case <-ctx.Done():
	case usage := <-result:
		now := time.Now().Unix()
		for _, w := range usage.Windows {
			if w.WindowMinutes == minutes && w.PercentUsed >= 0 && w.PercentUsed <= 100 &&
				(w.ResetAtEpochSeconds == 0 || w.ResetAtEpochSeconds > now) {
				return w.PercentUsed, true
			}
		}
	}
	return 0, false
}
