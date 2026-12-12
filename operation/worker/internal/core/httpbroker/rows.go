package httpbroker

import (
	"encoding/json"
	"fmt"
	"maps"
	"strings"
)

// All selected fields must match one grant tuple, including which side of an
// optional relationship is present. Separate tuples never authorize a new pair.
type RowFilter struct {
	Members      string            `json:"members,omitempty"`
	MemberFields map[string]string `json:"memberFields,omitempty"`
	Allow        string            `json:"allow"`
	Fields       map[string]string `json:"fields"`
}

func (c *contract) arrayItem(root Node, ptr string) (Node, error) {
	field, err := c.field(root, ptr)
	if err != nil {
		return Node{}, err
	}
	array, err := c.docs.dereference(field)
	if err != nil || array.str("type") != "array" {
		return Node{}, fmt.Errorf("expected array at %q", ptr)
	}
	return array.Child("items"), nil
}

func (c *contract) checkRowFilters(op *Operation, provider Node, p Projection) error {
	for name, filter := range p.FilterRows {
		ptr, found := p.Select[name]
		if !found {
			return fmt.Errorf("filterRows requires a selected array")
		}
		for otherName, other := range p.Select {
			if otherName != name && (other == ptr || strings.HasPrefix(ptr, other+"/") || strings.HasPrefix(other, ptr+"/")) {
				return fmt.Errorf("overlapping projection of filtered rows")
			}
		}
		row, err := c.arrayItem(provider, ptr)
		if err != nil {
			return err
		}
		tuple, err := c.arrayItem(op.ResourceSchema, filter.Allow)
		if err != nil {
			return err
		}
		check := func(n Node, fields map[string]string) error {
			for field, key := range fields {
				if _, err := c.field(n, field); err != nil {
					return err
				}
				if _, err := c.field(tuple, key); err != nil {
					return err
				}
			}
			return nil
		}
		if err := check(row, filter.Fields); err != nil {
			return err
		}
		if filter.Members != "" {
			item, err := c.arrayItem(row, filter.Members)
			if err != nil {
				return err
			}
			if err := check(item, filter.MemberFields); err != nil {
				return err
			}
		}
	}
	return nil
}

func tupleKey(value any, fields map[string]string, fromGrant bool) string {
	key := map[string]any{}
	for field, source := range fields {
		ptr := field
		if fromGrant {
			ptr = source
		}
		if v, ok := at(value, ptr); ok {
			if v == nil {
				return ""
			}
			key[field] = v
		}
	}
	if len(fields) > 0 && len(key) == 0 {
		return ""
	}
	b, _ := json.Marshal(key)
	return string(b)
}

func (f RowFilter) selectRows(value any, resource map[string]any) ([]any, error) {
	rows, ok := value.([]any)
	allowed, _ := at(resource, f.Allow)
	tuples, valid := allowed.([]any)
	if !ok || !valid || len(tuples) > 256 {
		return nil, denied
	}
	keys := map[string]map[string]bool{}
	for _, tuple := range tuples {
		row := tupleKey(tuple, f.Fields, true)
		member := tupleKey(tuple, f.MemberFields, true)
		if row == "" || member == "" {
			return nil, denied
		}
		if keys[row] == nil {
			keys[row] = map[string]bool{}
		}
		keys[row][member] = true
	}
	out := []any{}
	for _, row := range rows {
		accepted := keys[tupleKey(row, f.Fields, false)]
		if accepted == nil {
			continue
		}
		if f.Members != "" {
			value, _ := at(row, f.Members)
			members, ok := value.([]any)
			if !ok {
				return nil, upstream
			}
			var kept []any
			for _, member := range members {
				if accepted[tupleKey(member, f.MemberFields, false)] {
					kept = append(kept, member)
				}
			}
			if len(kept) == 0 {
				continue
			}
			parts, _ := splitPointer(f.Members)
			var err error
			row, err = replaceMembers(row, parts, kept)
			if err != nil {
				return nil, err
			}
		}
		out = append(out, row)
	}
	return out, nil
}

// Preserve the original provider document for independent policy checks.
func replaceMembers(row any, path []string, members []any) (any, error) {
	if len(path) == 0 {
		return members, nil
	}
	obj, ok := row.(map[string]any)
	if !ok {
		return nil, upstream
	}
	child, err := replaceMembers(obj[path[0]], path[1:], members)
	if err != nil {
		return nil, err
	}
	out := maps.Clone(obj)
	out[path[0]] = child
	return out, nil
}
