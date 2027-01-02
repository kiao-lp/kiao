package entities

// CallOptions references the event by its global ID so a workflow can move between boards.
type CallOptions struct {
	StartID string `json:"startId,omitempty"`
	Value   string `json:"value,omitempty"`
	Wait    bool   `json:"wait,omitempty"`
}

func (c *CallOptions) Validate(kind FlowNodeType) error {
	if c == nil {
		return nil
	}
	if kind != FlowNodeCall {
		return Invalidf("call options belong on a Call task")
	}
	if c.StartID != "" && !ValidID(c.StartID) {
		return Invalidf("choose a start event by ID")
	}
	switch c.Value {
	case "", "none", "description", "input":
		return nil
	default:
		return Invalidf("choose none, description or input for the value passed to the start event")
	}
}
