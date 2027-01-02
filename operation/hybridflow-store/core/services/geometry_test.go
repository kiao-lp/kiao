package services

import (
	"encoding/json"
	"os"
	"testing"

	"kiao/hybridflow-store/core/entities"
)

func TestCardMinimumDimensions(t *testing.T) {
	data, err := os.ReadFile("../../../../testdata/hybridflow/card-minima.json")
	if err != nil {
		t.Fatal(err)
	}
	var minima map[entities.FlowNodeType]entities.Size
	if err := json.Unmarshal(data, &minima); err != nil {
		t.Fatal(err)
	}
	for kind := range minima {
		if err := kind.Validate(); err != nil {
			t.Errorf("card-minima.json: %v", err)
		}
	}
	for _, kind := range entities.SupportedFlowNodeTypes() {
		min, ok := minima[kind]
		if !ok {
			t.Errorf("card-minima.json: missing minimum dimensions for flow node type %q", kind)
			continue
		}
		card := measureCard(&entities.FlowNode{Type: kind, Size: &entities.Size{W: 1, H: 1}}, 0)
		if card.MinW != min.W || card.MinH != min.H || card.W != min.W || card.H != min.H {
			t.Errorf("%s: want minimum and effective dimensions %dx%d, got minimum %dx%d and effective %dx%d",
				kind, min.W, min.H, card.MinW, card.MinH, card.W, card.H)
		}
	}
}
