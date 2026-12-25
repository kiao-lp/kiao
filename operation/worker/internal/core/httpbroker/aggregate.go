package httpbroker

import (
	"fmt"
	"slices"
)

// Order runs from highest to lowest precedence. A complete collection with no
// known state produces the empty string, as does a masked state with unknowns.
type StatusAggregate struct {
	Items         string   `json:"items"`
	Field         string   `json:"field"`
	Order         []string `json:"order"`
	MaskOnUnknown []string `json:"maskOnUnknown,omitempty"`
	Result        string   `json:"result"`
	PublicSchema  string   `json:"publicSchema"`
}

func (c *contract) checkAggregate(op *Operation) error {
	a := op.Policy.Aggregate
	if a == nil {
		return nil
	}
	p := op.Policy.Response["200"]
	if op.Method != "GET" || len(op.Policy.Response) != 1 || p.PublicSchema == "" || (op.Policy.Pagination != nil && a.Items != op.Policy.Pagination.Items) {
		return fmt.Errorf("status aggregation requires a projected GET collection")
	}
	for _, state := range a.MaskOnUnknown {
		if !slices.Contains(a.Order, state) {
			return fmt.Errorf("unknown state in maskOnUnknown")
		}
	}
	rows, err := c.closedSchema(p.PublicSchema)
	if err != nil {
		return err
	}
	item, err := c.arrayItem(rows, "/"+escape(a.Items))
	if err != nil {
		return err
	}
	field, err := c.field(item, a.Field)
	if err != nil {
		return err
	}
	field, err = c.docs.dereference(field)
	if err != nil || field.str("type") != "string" {
		return fmt.Errorf("status field must be a string")
	}
	out, err := c.closedSchema(a.PublicSchema)
	if err != nil {
		return err
	}
	_, err = c.field(out, "/"+escape(a.Result))
	return err
}

func (a StatusAggregate) reduce(op *Operation, collection map[string]any, private []string) (any, error) {
	rows, ok := collection[a.Items].([]any)
	if !ok {
		return nil, upstream
	}
	best := len(a.Order)
	unknown := false
	for _, row := range rows {
		v, _ := at(row, a.Field)
		state, ok := v.(string)
		if !ok {
			return nil, upstream
		}
		rank := slices.Index(a.Order, state)
		if rank < 0 {
			unknown = true
		} else if rank < best {
			best = rank
		}
	}
	state := ""
	if best < len(a.Order) && !(unknown && slices.Contains(a.MaskOnUnknown, a.Order[best])) {
		state = a.Order[best]
	}
	result := map[string]any{a.Result: state}
	public, err := op.Documents.Resolve(manifestFile, a.PublicSchema)
	if err != nil || !op.validates(public, result) || containsSecret(state, private) {
		return nil, upstream
	}
	return result, nil
}
