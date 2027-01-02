package playback

import "testing"

func TestCardTestComparisonSeparatesVerdictsErrorsAndUnknownMeasurements(t *testing.T) {
	const id = "example"
	header := CardTestCampaign{CardTestCampaignPlan: CardTestCampaignPlan{
		Repetitions: 3, Tests: []CardTestCase{{ID: id, Name: "Example"}},
	}}
	baseline := CardTestCampaignDetail{CardTestCampaign: header, Attempts: []CardTestAttemptSummary{
		{TestID: id, VariantID: "card", State: "passed", ManualVerdict: "failed", EvaluationState: "passed",
			CaseFingerprint: "fixture", ResponseFingerprint: "x", DurationMS: new(int64(100)), CostUSD: new(0.0)},
		{TestID: id, VariantID: "card", State: "passed", EvaluationState: "failed", ResponseFingerprint: "y", DurationMS: new(int64(300))},
	}}
	candidate := CardTestCampaignDetail{CardTestCampaign: header, Attempts: []CardTestAttemptSummary{
		{TestID: id, VariantID: "card", State: "passed", EvaluationState: "unavailable",
			CaseFingerprint: "fixture", ResponseFingerprint: "x", DurationMS: new(int64(400)), CostUSD: new(0.002)},
		{TestID: id, VariantID: "card", State: "failed", ResponseFingerprint: "x", DurationMS: new(int64(200))},
		{TestID: id, VariantID: "card", State: "error"},
	}}
	result := compareCardTestVariants(baseline, "card", candidate, "card", "automatic").Tests[0]
	if !result.Regression || *result.Baseline.PassRate != 1 || *result.Candidate.PassRate != 0.5 ||
		result.Candidate.Errors != 1 || result.Baseline.Pending != 1 {
		t.Fatalf("comparison of automatic verdicts: %+v / %+v", result.Baseline, result.Candidate)
	}
	if result.Baseline.DistinctOutputs != 2 || result.Candidate.DistinctOutputs != 1 ||
		*result.DurationDeltaMS != 100 || result.Baseline.CostUSD.Samples != 1 || *result.CostDeltaUSD != 0.002 {
		t.Fatalf("comparison of measured results: %+v", result)
	}

	evaluator := compareCardTestVariants(baseline, "card", candidate, "card", "evaluator").Tests[0]
	if evaluator.Candidate.PassRate != nil || evaluator.Candidate.Errors != 1 || evaluator.Candidate.Unreviewed != 2 {
		t.Fatalf("unavailable evaluator became a verdict: %+v", evaluator.Candidate)
	}
	manual := compareCardTestVariants(baseline, "card", candidate, "card", "manual").Tests[0]
	if manual.Baseline.Failed != 1 || manual.Baseline.Unreviewed != 1 || manual.Candidate.PassRate != nil {
		t.Fatalf("comparison of manual verdicts: %+v / %+v", manual.Baseline, manual.Candidate)
	}
	candidate.Attempts[0].CaseFingerprint = "changed"
	changed := compareCardTestVariants(baseline, "card", candidate, "card", "automatic").Tests[0]
	if !changed.CaseChanged || changed.Regression {
		t.Fatalf("changed test should be called out separately: %+v", changed)
	}
}
