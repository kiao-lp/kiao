package services

import (
	"context"
	"image"
	"math"

	"kiao/hybridflow-store/core/entities"
)

// Leave enough space for the two workflow frames and their labels.
const workflowPasteGap = 48

func (t *FlowNodes) placePastedWorkflow(ctx context.Context, boardID string, nodes []entities.FlowNode, at *entities.Spot) error {
	destination, err := t.repo.ListFlowNodes(ctx, boardID)
	if err != nil {
		return err
	}
	return placeWorkflow(nodes, workflowObstacles(destination), at)
}

func placeWorkflow(nodes []entities.FlowNode, occupied []image.Rectangle, at *entities.Spot) error {
	var bounds image.Rectangle
	for _, node := range nodes {
		if spot := node.Spot; spot != nil &&
			(spot.X < math.MinInt32 || spot.Y < math.MinInt32 || spot.X > math.MaxInt32 || spot.Y > math.MaxInt32) {
			return entities.Invalidf("a workflow member's position is out of range")
		}
		if size := node.Size; size != nil && (size.W > math.MaxInt32 || size.H > math.MaxInt32) {
			return entities.Invalidf("a workflow member's size is out of range")
		}
		bounds = bounds.Union(measureCard(&node, 0).box())
	}
	for i := range nodes {
		if nodes[i].Spot != nil {
			continue
		}
		spot := &entities.Spot{X: bounds.Min.X, Y: bounds.Max.Y + workflowPasteGap}
		if bounds.Empty() {
			spot.Y = 0
		}
		nodes[i].Spot = spot
		bounds = bounds.Union(measureCard(&nodes[i], 0).box())
	}

	var below int
	for _, box := range occupied {
		below = max(below, box.Max.Y+workflowPasteGap)
	}
	anchor := image.Pt(0, below)
	if at != nil {
		if at.X > math.MaxInt32 || at.Y > math.MaxInt32 {
			return entities.Invalidf("workflow paste position is out of range")
		}
		anchor = image.Pt(max(0, at.X), max(0, at.Y))
		proposed := bounds.Sub(bounds.Min).Add(anchor).Inset(-workflowPasteGap)
		for _, box := range occupied {
			if proposed.Overlaps(box) {
				anchor.Y = below
				break
			}
		}
	}
	if far := bounds.Sub(bounds.Min).Add(anchor).Max; far.X > math.MaxInt32 || far.Y > math.MaxInt32 {
		return entities.Invalidf("the workflow's destination position is out of range")
	}
	for i := range nodes {
		spot := nodes[i].Spot
		nodes[i].Spot = &entities.Spot{X: anchor.X + (spot.X - bounds.Min.X), Y: anchor.Y + (spot.Y - bounds.Min.Y)}
	}
	return nil
}

func workflowObstacles(nodes []entities.FlowNode) []image.Rectangle {
	var boxes []image.Rectangle
	groups := map[string]image.Rectangle{}
	for i := range nodes {
		node := &nodes[i]
		if node.Archived {
			continue
		}
		box := measureCard(node, 0).box()
		if box.Empty() {
			continue
		}
		if node.WorkflowID == "" {
			boxes = append(boxes, box)
		} else {
			groups[node.WorkflowID] = groups[node.WorkflowID].Union(box)
		}
	}
	for _, box := range groups {
		boxes = append(boxes, box)
	}
	return boxes
}
