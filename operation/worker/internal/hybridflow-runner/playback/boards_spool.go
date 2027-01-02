package playback

import (
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
)

// CloseBoards stops recurring timers before closing the board store.
// The next worker process resumes them from their saved activations.
func (r *ChainRunner) CloseBoards() {
	if r == nil {
		return
	}
	r.Mu.Lock()
	r.closing = true
	var waits []chan struct{}
	for _, run := range r.Runs {
		if run.recurring {
			run.cancel()
			waits = append(waits, run.Done)
		}
	}
	r.Mu.Unlock()
	for _, done := range waits {
		<-done
	}
	if closer, ok := r.Boards.(interface{ Close() error }); ok {
		if err := closer.Close(); err != nil {
			pkgBoards.LogChainRun.Warn("cannot stop the board store", "error", err)
		}
	}
}
