package playback

import (
	"context"
	"net/http"

	httpkit "kiao/worker/internal/core/http"
)

type CardTestComparisonSelection struct {
	CampaignID string `json:"campaignId"`
	VariantID  string `json:"variantId"`
}

type CardTestComparisonRequest struct {
	Baseline  CardTestComparisonSelection `json:"baseline"`
	Candidate CardTestComparisonSelection `json:"candidate"`
	Verdict   string                      `json:"verdict,omitempty"`
}

type CardTestComparison struct {
	Verdict string                   `json:"verdict"`
	Tests   []CardTestCaseComparison `json:"tests"`
}

type CardTestCaseComparison struct {
	ID              string              `json:"id"`
	Name            string              `json:"name"`
	Baseline        *CardTestStatistics `json:"baseline,omitempty"`
	Candidate       *CardTestStatistics `json:"candidate,omitempty"`
	CaseChanged     bool                `json:"caseChanged,omitempty"`
	Regression      bool                `json:"regression"`
	DurationDeltaMS *float64            `json:"durationDeltaMs,omitempty"`
	CostDeltaUSD    *float64            `json:"costDeltaUSD,omitempty"`
}

type CardTestStatistics struct {
	Planned         int             `json:"planned"`
	Passed          int             `json:"passed"`
	Failed          int             `json:"failed"`
	Errors          int             `json:"errors"`
	Unreviewed      int             `json:"unreviewed"`
	Pending         int             `json:"pending"`
	PassRate        *float64        `json:"passRate,omitempty"`
	ErrorRate       *float64        `json:"errorRate,omitempty"`
	OutputSamples   int             `json:"outputSamples"`
	DistinctOutputs int             `json:"distinctOutputs"`
	DurationMS      cardTestMeasure `json:"durationMs"`
	CostUSD         cardTestMeasure `json:"costUSD"`
}

type cardTestMeasure struct {
	Samples int     `json:"samples"`
	Mean    float64 `json:"mean"`
	Min     float64 `json:"min"`
	Max     float64 `json:"max"`
}

func (m *cardTestMeasure) add(value float64) {
	if m.Samples == 0 {
		m.Min, m.Max = value, value
	} else {
		m.Min, m.Max = min(m.Min, value), max(m.Max, value)
	}
	m.Samples++
	m.Mean += (value - m.Mean) / float64(m.Samples)
}

func (r *ChainRunner) CompareCardTests(ctx context.Context, actor, handle, node string, req CardTestComparisonRequest) (CardTestComparison, error) {
	if req.Baseline.CampaignID == "" || req.Candidate.CampaignID == "" {
		return CardTestComparison{}, &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: "Choose a campaign for each configuration."}
	}
	if req.Verdict == "" {
		req.Verdict = "automatic"
	}
	if req.Verdict != "automatic" && req.Verdict != "manual" && req.Verdict != "evaluator" {
		return CardTestComparison{}, &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: "Choose automatic, manual or evaluator verdicts."}
	}
	if _, _, err := r.cardTestNode(handle, node); err != nil {
		return CardTestComparison{}, err
	}
	left, err := r.readCardTestCampaign(ctx, actor, node, req.Baseline.CampaignID)
	if err != nil {
		return CardTestComparison{}, err
	}
	right := left
	if req.Candidate.CampaignID != req.Baseline.CampaignID {
		right, err = r.readCardTestCampaign(ctx, actor, node, req.Candidate.CampaignID)
		if err != nil {
			return CardTestComparison{}, err
		}
	}
	if !hasTestVariant(left, req.Baseline.VariantID) || !hasTestVariant(right, req.Candidate.VariantID) {
		return CardTestComparison{}, &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: "Choose a configuration from each campaign."}
	}
	return compareCardTestVariants(left, req.Baseline.VariantID, right, req.Candidate.VariantID, req.Verdict), nil
}

func hasTestVariant(detail CardTestCampaignDetail, id string) bool {
	for _, variant := range detail.Variants {
		if variant.ID == id {
			return true
		}
	}
	return false
}

func compareCardTestVariants(left CardTestCampaignDetail, baseline string, right CardTestCampaignDetail, candidate, verdict string) CardTestComparison {
	result := CardTestComparison{Verdict: verdict, Tests: make([]CardTestCaseComparison, 0, len(left.Tests)+len(right.Tests))}
	rightTests := make(map[string]CardTestCase, len(right.Tests))
	for _, test := range right.Tests {
		rightTests[test.ID] = test
	}
	for _, test := range left.Tests {
		base, baseCase := summarizeCardTest(left, baseline, test.ID, verdict)
		row := CardTestCaseComparison{ID: test.ID, Name: test.Name, Baseline: &base}
		if current, ok := rightTests[test.ID]; ok {
			stats, candidateCase := summarizeCardTest(right, candidate, test.ID, verdict)
			row.Candidate, row.Name = &stats, current.Name
			row.CaseChanged = baseCase != "" && candidateCase != "" && baseCase != candidateCase
			row.Regression = !row.CaseChanged && (rateFell(base.PassRate, stats.PassRate) || rateFell(stats.ErrorRate, base.ErrorRate))
			row.DurationDeltaMS = measureDelta(base.DurationMS, stats.DurationMS)
			row.CostDeltaUSD = measureDelta(base.CostUSD, stats.CostUSD)
			delete(rightTests, test.ID)
		}
		result.Tests = append(result.Tests, row)
	}
	for _, test := range right.Tests {
		if _, ok := rightTests[test.ID]; ok {
			stats, _ := summarizeCardTest(right, candidate, test.ID, verdict)
			result.Tests = append(result.Tests, CardTestCaseComparison{ID: test.ID, Name: test.Name, Candidate: &stats})
		}
	}
	return result
}

func rateFell(before, after *float64) bool {
	return before != nil && after != nil && *after < *before
}

func measureDelta(before, after cardTestMeasure) *float64 {
	if before.Samples == 0 || after.Samples == 0 {
		return nil
	}
	return new(after.Mean - before.Mean)
}

func summarizeCardTest(detail CardTestCampaignDetail, variant, test, verdict string) (CardTestStatistics, string) {
	stats := CardTestStatistics{Planned: detail.Repetitions}
	outputs := make(map[string]bool)
	var caseFingerprint string
	for _, attempt := range detail.Attempts {
		if attempt.VariantID != variant || attempt.TestID != test || attempt.State == "running" {
			continue
		}
		if caseFingerprint == "" {
			caseFingerprint = attempt.CaseFingerprint
		}
		switch comparisonVerdict(attempt, verdict) {
		case "passed":
			stats.Passed++
		case "failed":
			stats.Failed++
		case "error":
			stats.Errors++
		default:
			stats.Unreviewed++
		}
		if attempt.DurationMS != nil {
			stats.DurationMS.add(float64(*attempt.DurationMS))
		}
		if attempt.CostUSD != nil {
			stats.CostUSD.add(*attempt.CostUSD)
		}
		if attempt.ResponseFingerprint != "" {
			stats.OutputSamples++
			outputs[attempt.ResponseFingerprint] = true
		}
	}
	stats.DistinctOutputs = len(outputs)
	judged := stats.Passed + stats.Failed
	finished := judged + stats.Errors + stats.Unreviewed
	stats.Pending = max(0, stats.Planned-finished)
	if judged > 0 {
		stats.PassRate = new(float64(stats.Passed) / float64(judged))
	}
	if finished > 0 {
		stats.ErrorRate = new(float64(stats.Errors) / float64(finished))
	}
	return stats, caseFingerprint
}

func comparisonVerdict(attempt CardTestAttemptSummary, source string) string {
	if attempt.State == "error" {
		return "error"
	}
	switch source {
	case "manual":
		return attempt.ManualVerdict
	case "evaluator":
		if attempt.EvaluationState == "passed" || attempt.EvaluationState == "failed" {
			return attempt.EvaluationState
		}
		return ""
	default:
		return attempt.State
	}
}
