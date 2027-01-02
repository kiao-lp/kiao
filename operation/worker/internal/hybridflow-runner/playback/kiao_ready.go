package playback

import (
	"context"
	"errors"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/boards"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
)

var errSkipKiaoReady = errors.New("Kiao Ready is not active on this runner")

type KiaoReadySource interface {
	KiaoReadyEvents(context.Context) ([]boards.KiaoReadyEvent, error)
}

// PlayKiaoReady launches the events discovered at startup through the normal play loop.
func (r *ChainRunner) PlayKiaoReady(ctx context.Context, source KiaoReadySource) {
	events, err := source.KiaoReadyEvents(ctx)
	if err != nil {
		if ctx.Err() == nil {
			boards.LogChainRun.Warn("cannot discover Kiao Ready events", "error", err)
		}
		return
	}
	// No browser initiated this run. Keep the installation owner able to answer forms.
	owner := access.Identity{Source: "KIAO_READY"}
	for _, event := range events {
		if ctx.Err() != nil {
			return
		}
		req := runstate.PlayChainRunRequestDto{Handle: event.Board, FlowNodeID: event.ID, Name: "Kiao Ready"}
		if _, err := r.playRequest(owner, req, playHow{kiaoReady: true}); err != nil && !errors.Is(err, errSkipKiaoReady) {
			boards.LogChainRun.Warn("cannot start Kiao Ready", "board", event.Board, "flowNode", event.ID, "error", err)
		}
	}
}
