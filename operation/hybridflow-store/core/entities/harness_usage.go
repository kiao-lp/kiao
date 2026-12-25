package entities

import "strings"

// A condition is edited as a unit so a new harness cannot inherit another harness's window.
// Drafts can omit any field. A missing threshold is distinct from zero.
type HarnessUsageCondition struct {
	Harness       string `json:"harness,omitempty"`
	WindowMinutes int    `json:"windowMinutes,omitempty"`
	Operator      string `json:"operator,omitempty"`
	Percent       *int   `json:"percent,omitempty"`
}

func (c *HarnessUsageCondition) Validate() error {
	if c == nil {
		return nil
	}
	if strings.TrimSpace(c.Harness) != c.Harness {
		return Invalidf("choose a harness without surrounding whitespace")
	}
	if c.WindowMinutes < 0 || (c.WindowMinutes > 0 && c.Harness == "") {
		return Invalidf("choose a harness and a positive usage window")
	}
	if c.Operator != "" && c.Operator != ">=" && c.Operator != "<=" {
		return Invalidf("the usage comparison must be >= or <=")
	}
	if c.Percent != nil && (*c.Percent < 0 || *c.Percent > 100) {
		return Invalidf("usage percentage must be between 0 and 100")
	}
	return nil
}

func (c *HarnessUsageCondition) Complete() bool {
	return c != nil && c.Harness != "" && c.WindowMinutes > 0 && c.Operator != "" && c.Percent != nil && c.Validate() == nil
}
