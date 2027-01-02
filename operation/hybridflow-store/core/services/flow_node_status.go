package services

import "kiao/hybridflow-store/core/entities"

func configureNodeStatus(node *entities.FlowNode, kind entities.FlowNodeType, patch *entities.FlowNodePatch) error {
	configured := node.Type.ConfigurableRepeatability() && node.Repeatable
	if patch.Repeatable != nil {
		if !kind.ConfigurableRepeatability() {
			return entities.Invalidf("repeatability is fixed for %s", kind)
		}
		configured = *patch.Repeatable
	}
	repeatable := kind.Repeatable(configured)
	if repeatable != node.Repeatable {
		if node.RunID != "" && kind == node.Type {
			return entities.Conflictf("repeatability cannot change during a play")
		}
		patch.Repeatable = &repeatable
	}
	if node.ExecutionChat != "" && (kind != node.Type || repeatable != node.Repeatable) {
		patch.ExecutionChat = new("")
	}
	if patch.Status == nil {
		if kind != node.Type && !kind.AllowsStatus(node.Status) {
			patch.Status = new(entities.StatusReady)
		}
		return nil
	}
	if !kind.AllowsStatus(*patch.Status) {
		return entities.Invalidf("status %q is unavailable for %s", *patch.Status, kind)
	}
	// Manual submission supplies its output and completion together.
	if kind.IsManualTask() && repeatable && *patch.Status == entities.StatusDone && patch.Output != nil {
		patch.Status = new(entities.StatusReady)
		patch.RecordCompletion = true
	}
	return nil
}
