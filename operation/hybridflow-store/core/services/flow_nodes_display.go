package services

import (
	"context"
	"strings"

	"kiao/hybridflow-store/core/entities"
)

func (t *FlowNodes) prepareDisplayPatch(ctx context.Context, previous *entities.FlowNode, targetType entities.FlowNodeType, patch *entities.FlowNodePatch) error {
	empty := ""
	if targetType.IsDisplay() {
		patch.Tags = nil
		patch.ScheduledAt, patch.Duration = nil, nil
		if patch.Type != nil && (previous.ScheduledAt != "" || previous.Duration != "") {
			patch.ScheduledAt, patch.Duration = &empty, &empty
		}
	}
	// Notes validate submitted Value fields before discarding them.
	if targetType == entities.FlowNodeNote || targetType == entities.FlowNodeValue {
		if patch.Value != nil {
			parsed, err := entities.ReadValueJSON(*patch.Value)
			if err != nil {
				return err
			}
			patch.Value = &parsed
		}
		if patch.ValueType != nil {
			trimmed := strings.TrimSpace(*patch.ValueType)
			if entities.ReadValueType(trimmed) != trimmed {
				return entities.Invalidf("value type %q is not \"json-schema\" or a value id", *patch.ValueType)
			}
			patch.ValueType = &trimmed
		}
	}
	var effectiveValueType string
	if targetType == entities.FlowNodeValue {
		if previous.Type == entities.FlowNodeValue {
			effectiveValueType = previous.ValueType
		}
		if patch.ValueType != nil {
			effectiveValueType = *patch.ValueType
		}
		changed := *previous
		changed.Type, changed.ValueType = targetType, effectiveValueType
		restoring := previous.Archived && patch.Archived != nil && !*patch.Archived
		if patch.ValueType != nil || restoring {
			if err := t.checkValueType(ctx, previous.BoardID, changed, nil); err != nil {
				return err
			}
		}
	}
	if patch.UISchema != nil {
		ui, err := entities.ReadUISchema(*patch.UISchema, effectiveValueType == entities.ValueTypeJSONSchema)
		if err != nil {
			return err
		}
		patch.UISchema = &ui
	}

	switch targetType {
	case entities.FlowNodeNote:
		patch.Value, patch.ValueType = nil, nil
		if patch.Title != nil || (patch.Type != nil && previous.Title != "") {
			patch.Title = &empty
		}
	case entities.FlowNodeValue:
		patch.Note = nil
	default:
		*patch = patch.WithoutDisplay()
	}
	// An explicit type assignment also clears stored fields the selected type does not use.
	if patch.Type != nil {
		if targetType != entities.FlowNodeNote && previous.Note != "" {
			patch.Note = &empty
		}
		if targetType != entities.FlowNodeValue && previous.Value != "" {
			patch.Value = &empty
		}
		if targetType != entities.FlowNodeValue && previous.ValueType != "" {
			patch.ValueType = &empty
		}
	}

	if previous.IsSchemaValue() && effectiveValueType != entities.ValueTypeJSONSchema {
		patch.UISchema = &empty
		if !previous.Archived {
			if err := t.checkNoValueTypeDependents(ctx, previous); err != nil {
				return err
			}
		}
	}
	return prepareRolePatch(previous.Type, targetType, patch)
}

func prepareRolePatch(previousType, targetType entities.FlowNodeType, patch *entities.FlowNodePatch) error {
	if targetType != entities.FlowNodeRole {
		patch.RoleID, patch.RoleKind, patch.People, patch.Description = nil, nil, nil, nil
		if patch.Type != nil && previousType == entities.FlowNodeRole {
			empty, people := "", []string{}
			var roleKind entities.RoleKind
			patch.RoleID, patch.RoleKind, patch.People, patch.Description = &empty, &roleKind, &people, &empty
		}
		return nil
	}
	if patch.RoleID != nil {
		id, err := entities.ReadRoleID(*patch.RoleID)
		if err != nil {
			return err
		}
		patch.RoleID = &id
	}
	if patch.RoleKind != nil {
		kind, err := entities.ReadRoleKind(*patch.RoleKind)
		if err != nil {
			return err
		}
		patch.RoleKind = &kind
	} else if previousType != entities.FlowNodeRole {
		kind := entities.RoleKindHuman
		patch.RoleKind = &kind
	}
	if patch.People != nil {
		people, err := entities.ReadRolePeople(*patch.People)
		if err != nil {
			return err
		}
		patch.People = &people
	}
	if patch.Description != nil {
		description := strings.TrimSpace(*patch.Description)
		patch.Description = &description
	}
	return nil
}

func (t *FlowNodes) checkValueType(ctx context.Context, boardID string, node entities.FlowNode, batch []entities.FlowNode) error {
	ref := node.ValueType
	if node.Type != entities.FlowNodeValue || ref == "" || ref == entities.ValueTypeJSONSchema {
		return nil
	}
	if ref == node.ID {
		return entities.Invalidf("a value cannot type itself")
	}
	var target *entities.FlowNode
	for i := range batch {
		if batch[i].ID == ref {
			target = &batch[i]
			break
		}
	}
	if target == nil {
		found, err := t.repo.FindFlowNode(ctx, ref)
		if err != nil {
			return err
		}
		if found.Archived {
			return entities.Invalidf("value type %s is archived", ref)
		}
		target = found
	}
	if target.BoardID != boardID {
		return entities.Invalidf("value type %s is on another board", ref)
	}
	if !target.IsSchemaValue() {
		return entities.Invalidf("value type %s is not a value typed as JSON Schema", ref)
	}
	return nil
}

func (t *FlowNodes) checkNoValueTypeDependents(ctx context.Context, node *entities.FlowNode) error {
	used, err := t.repo.FlowNodeSchemaUsed(ctx, node.ID)
	if err != nil {
		return err
	}
	if used {
		return entities.Invalidf("value %q types flow node inputs or outputs", node.Title)
	}
	used, err = t.repo.GroupValuesTypeUsed(ctx, node.ID)
	if err != nil {
		return err
	}
	if used {
		return entities.Invalidf("value %q types board or workflow values", node.Title)
	}

	nodes, err := t.repo.ListFlowNodes(ctx, node.BoardID)
	if err != nil {
		return err
	}
	for _, other := range nodes {
		if !other.Archived && other.ID != node.ID && other.Type == entities.FlowNodeValue && other.ValueType == node.ID {
			return entities.Invalidf("value %q types other values", node.Title)
		}
	}
	return nil
}
