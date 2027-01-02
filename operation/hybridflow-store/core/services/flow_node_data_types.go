package services

import (
	"context"
	"strings"

	"kiao/hybridflow-store/core/entities"
)

func dataTypes(kind entities.FlowNodeType, input, output string) (string, string, error) {
	input, output = strings.TrimSpace(input), strings.TrimSpace(output)
	if !kind.AcceptsPredecessor() {
		input = ""
	}
	if !kind.Chains() {
		output = ""
	}
	if kind.PassesInput() {
		if input != "" && output != "" && input != output {
			return "", "", entities.Invalidf("choose the same input and output type for %s", kind)
		}
		if input == "" {
			input = output
		}
		output = input
	}
	return input, output, nil
}

// A patch can clear either side of a shared selection. Only newly selected or
// restored references need to resolve, so a missing schema never prevents unrelated edits.
func (t *FlowNodes) prepareDataTypePatch(ctx context.Context, node *entities.FlowNode, kind entities.FlowNodeType, patch *entities.FlowNodePatch) error {
	restoring := node.Archived && patch.Archived != nil && !*patch.Archived
	selecting := patch.InputType != nil || patch.OutputType != nil
	if !selecting && kind == node.Type && !restoring {
		return nil
	}
	input, output := node.InputType, node.OutputType
	// An edit replaces the shared selection, including when it clears one side.
	// A conversion from two distinct schemas has no single selection to inherit.
	if kind.PassesInput() && (selecting || input != "" && output != "" && input != output) {
		input, output = "", ""
	}
	if patch.InputType != nil {
		input = *patch.InputType
	}
	if patch.OutputType != nil {
		output = *patch.OutputType
	}
	input, output, err := dataTypes(kind, input, output)
	if err != nil {
		return err
	}
	if input != node.InputType || patch.InputType != nil {
		patch.InputType = &input
	}
	if output != node.OutputType || patch.OutputType != nil {
		patch.OutputType = &output
		patch.ClearOutput = kind.IsTask() && output != node.OutputType
	}
	var checkInput, checkOutput string
	if restoring || patch.InputType != nil {
		checkInput = input
	}
	if restoring || patch.OutputType != nil {
		checkOutput = output
	}
	return t.checkDataTypes(ctx, checkInput, checkOutput, nil)
}

func (t *FlowNodes) checkDataTypes(ctx context.Context, input, output string, batch []entities.FlowNode) error {
	if input != "" {
		if err := t.checkDataType(ctx, "input", input, batch); err != nil {
			return err
		}
	}
	if output != "" && output != input {
		return t.checkDataType(ctx, "output", output, batch)
	}
	return nil
}

func (t *FlowNodes) checkDataType(ctx context.Context, direction, id string, batch []entities.FlowNode) error {
	if !entities.ValidID(id) {
		return entities.Invalidf("%s type must name a JSON Schema value", direction)
	}
	for _, candidate := range batch {
		if candidate.ID == id {
			// A full backup can carry a dormant reference to its own archived schema.
			if !candidate.IsSchemaValue() {
				return entities.Invalidf("%s type must name a JSON Schema value", direction)
			}
			return nil
		}
	}
	_, err := t.SchemaValue(ctx, id)
	return err
}
