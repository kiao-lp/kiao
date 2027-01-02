package faults

import "kiao/worker/internal/hybridflow-runner/harnesses/protocol"

// turnRefusal means nothing was spawned; the same refusal is emitted to conversation subscribers.
type TurnRefusal struct {
	Code    string
	Message string
	Package *protocol.PublicationPackage
}
