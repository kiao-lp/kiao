package boards

import "strings"

type HarnessUsageCondition struct {
	Harness       string `json:"harness,omitempty"`
	WindowMinutes int    `json:"windowMinutes,omitempty"`
	Operator      string `json:"operator,omitempty"`
	Percent       *int   `json:"percent,omitempty"`
}

func (c HarnessUsageCondition) Valid() bool {
	return c.Harness != "" && strings.TrimSpace(c.Harness) == c.Harness && c.WindowMinutes > 0 &&
		(c.Operator == ">=" || c.Operator == "<=") && c.Percent != nil && *c.Percent >= 0 && *c.Percent <= 100
}
