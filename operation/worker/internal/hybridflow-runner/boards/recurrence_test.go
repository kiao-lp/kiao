package boards

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

func TestRecurringScheduleContract(t *testing.T) {
	data, err := os.ReadFile("../../../../../testdata/hybridflow/schedules.json")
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
	for _, tc := range cases {
		node := FlowNode{Type: FlowNodeTypeScheduler, At: tc.At}
		if _, ok := ParseRecurrence(tc.At); ok != tc.Valid || node.Runnable() != tc.Valid {
			t.Errorf("schedule %q: parse = %v, runnable = %v", tc.At, ok, node.Runnable())
		}
	}
}

func TestNextOccurrence(t *testing.T) {
	zone, err := time.LoadLocation("Europe/Paris")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ at, after, want string }{
		{"daily 09:00", "2028-01-01T08:59", "2028-01-01T09:00"},
		{"daily 09:00", "2028-01-01T09:00", "2028-01-02T09:00"},
		{"weekly Mon 08:15", "2026-12-28T08:16", "2027-01-04T08:15"},
		{"weekly Sun 09:30", "2026-12-30T08:00", "2027-01-03T09:30"},
		{"monthly 31 07:00", "2027-01-31T07:00", "2027-03-31T07:00"},
		{"monthly 29 07:00", "2028-02-01T10:00", "2028-02-29T07:00"},
		{"daily 09:00", "2026-03-28T09:00", "2026-03-29T09:00"},
		{"daily 02:30", "2026-03-28T22:00", "2026-03-30T02:30"},
		{"daily 02:30", "2026-10-24T21:00", "2026-10-25T02:30"},
	} {
		t.Run(tc.at+"/"+tc.after, func(t *testing.T) {
			after, err := time.ParseInLocation(scheduleLayout, tc.after, zone)
			rule, ok := ParseRecurrence(tc.at)
			if err != nil || !ok {
				t.Fatalf("bad test case: %v, %v", err, ok)
			}
			when := rule.Next(after)
			if when.Format(scheduleLayout) != tc.want || when.Location() != zone {
				t.Fatalf("next = %v, want %s", when, tc.want)
			}
			if again := rule.Next(when); again.YearDay() == when.YearDay() && again.Year() == when.Year() {
				t.Fatalf("fired twice on the same date: %v, %v", when, again)
			}
		})
	}
}
