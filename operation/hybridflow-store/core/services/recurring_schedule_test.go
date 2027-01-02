package services_test

import (
	"encoding/json"
	"os"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestRecurringScheduleContract(t *testing.T) {
	data, err := os.ReadFile("../../../../testdata/hybridflow/schedules.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		At    string
		Valid bool
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	_, nodes, b := board(t)
	ctx := t.Context()
	for _, tc := range cases {
		made, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{{
			Type: "scheduler", ScheduledAt: tc.At,
		}}, "owner")
		if (err == nil) != tc.Valid {
			t.Errorf("schedule %q: want valid %v, got %v", tc.At, tc.Valid, err)
		}
		if err == nil && (made[0].ScheduledAt != tc.At || made[0].Runnable() != nil) {
			t.Errorf("schedule did not round-trip: %+v", made[0])
		}
	}
}

func TestRecurringSchedulerHoldsClaimOnlyForMatchingOccurrences(t *testing.T) {
	_, nodes, b := board(t)
	ctx := t.Context()
	const at = "weekly Wed 15:00"
	made, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{{
		Type: "scheduler", ScheduledAt: at,
	}}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	id := made[0].ID
	if _, err := nodes.StartPlay(ctx, id, "run", "owner"); err != nil {
		t.Fatal(err)
	}
	for _, result := range []entities.PlayResult{
		{Status: entities.StatusError, RepeatAt: at},
		{Status: entities.StatusDone, RepeatAt: "daily 15:00"},
		{Status: entities.StatusDone, RepeatAt: "2027-01-15T15:00"},
		{Status: entities.StatusDone, RepeatAt: at, Workflow: &entities.WorkflowUpdate{}},
	} {
		if _, err := nodes.EndPlay(ctx, id, "run", "owner", result); err == nil {
			t.Errorf("accepted invalid occurrence %+v", result)
		}
	}
	result := entities.PlayResult{Status: entities.StatusDone, RepeatAt: at, Output: "123"}
	first, err := nodes.EndPlay(ctx, id, "run", "owner", result)
	if err != nil || first.RunID != "run" || first.Output != "123" {
		t.Fatalf("first occurrence: %+v, %v", first, err)
	}
	if _, err := nodes.StartPlay(ctx, id, "other", "owner"); err == nil {
		t.Fatal("second runner took the scheduler")
	}
	second, err := nodes.EndPlay(ctx, id, "run", "owner", result)
	if err != nil || second.Completion <= first.Completion {
		t.Fatalf("second occurrence: %+v, %v", second, err)
	}
	if _, err := nodes.EndPlay(ctx, id, "run", "owner", entities.PlayResult{Status: entities.StatusReady}); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.EndPlay(ctx, id, "run", "owner", result); err == nil {
		t.Fatal("accepted a late occurrence after Stop")
	}
}
