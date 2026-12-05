package entities

import "encoding/json"

// ContextGroup is the configuration owned by a board or one of its workflows.
type ContextGroup struct {
	Description string
	Values      string
	ValuesType  string
	Folder      string
	Files       []string
}

type ContextGroupPatch struct {
	Description  *string
	ValuesType   *string
	Folder       *string
	Files        []string
	SetValues    map[string]json.RawMessage
	RemoveValues []string
}

func (p ContextGroupPatch) Empty() bool {
	return p.Description == nil && p.ValuesType == nil && p.Folder == nil && p.Files == nil && !p.ChangesValues()
}

func (p ContextGroupPatch) ChangesValues() bool {
	return len(p.SetValues) > 0 || len(p.RemoveValues) > 0
}

func (p ContextGroupPatch) Validate() error {
	for field, value := range p.SetValues {
		if err := validateWritableGroupField(field); err != nil {
			return err
		}
		if !json.Valid(value) {
			return Invalidf("invalid group value for %q", field)
		}
	}
	for _, field := range p.RemoveValues {
		if err := validateWritableGroupField(field); err != nil {
			return err
		}
	}
	return nil
}

func validateWritableGroupField(field string) error {
	if field == "id" || field == "name" {
		return Invalidf("group field %q is read-only", field)
	}
	return nil
}
