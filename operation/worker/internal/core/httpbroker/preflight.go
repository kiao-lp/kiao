package httpbroker

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"
)

// A read runs under the enclosing grant. Its name and resource selector are
// package policy. The caller cannot invoke it separately without a GET grant.
type ReadCheck struct {
	OperationID string    `json:"operationId"`
	Resource    string    `json:"resource,omitempty"`
	Each        string    `json:"eachResource,omitempty"`
	Version     *Equality `json:"version,omitempty"`
}

func (c *contract) checkPreflight(op *Operation) error {
	for _, check := range op.Policy.Preflight {
		read := c.operations[check.OperationID]
		if _, ok := c.manifest.Operations[check.OperationID]; !ok || read.Method != http.MethodGet ||
			read.Policy.Authentication != op.Policy.Authentication || read.RequestBody.Value != nil ||
			len(read.Policy.Preflight) != 0 || read.Policy.MaxRedirects != 0 || read.Policy.Poll != nil || read.Policy.Aggregate != nil ||
			len(read.Policy.Response) != 1 || read.Policy.Response["200"].PublicSchema == "" {
			return fmt.Errorf("preflight requires a named, non-recursive JSON GET on the same connection")
		}
		for _, b := range read.Policy.Bindings {
			if b.FromParameters != nil {
				return fmt.Errorf("preflight GET accepts only resource fields or constants")
			}
		}
		ptr := check.Resource
		if check.Each != "" {
			ptr = check.Each
		}
		n, err := c.field(op.ResourceSchema, ptr)
		if err != nil {
			return err
		}
		n, err = c.docs.dereference(n)
		if err == nil && check.Each != "" {
			if n.str("type") != "array" {
				return fmt.Errorf("eachResource requires an array")
			}
			n, err = c.docs.dereference(n.Child("items"))
		}
		if err != nil || n.str("type") != "object" {
			return fmt.Errorf("preflight resource must be an object")
		}
		if v := check.Version; v != nil {
			public, err := c.closedSchema(read.Policy.Response["200"].PublicSchema)
			if err != nil {
				return err
			}
			if _, err = c.field(public, v.Body); err != nil {
				return err
			}
			if _, err = c.field(op.ResourceSchema, v.Resource); err != nil {
				return err
			}
			for name, param := range op.Parameters {
				if param.str("in") == "header" && strings.EqualFold(param.str("name"), "If-Match") {
					b := op.Policy.Bindings[name]
					if b.FromResource == nil || *b.FromResource != v.Resource || param.object()["required"] != true {
						return fmt.Errorf("If-Match must bind the checked resource version")
					}
				}
			}
		}
	}
	return nil
}

var entityTag = regexp.MustCompile(`^(W/)?"[\x21\x23-\x7e]*"$`)

func validVersion(value any) bool {
	switch v := value.(type) {
	case string:
		return v != "" && v != "*"
	case json.Number:
		_, err := v.Int64()
		return err == nil
	}
	return false
}

func (s *Session) preflight(ctx context.Context, grant Grant, checks []ReadCheck, budget *callBudget, header http.Header) error {
	for _, check := range checks {
		values := []any{grant.Resource}
		if check.Each != "" {
			value, _ := at(grant.Resource, check.Each)
			rows, ok := value.([]any)
			if !ok || len(rows) > 32 || (check.Version != nil && len(rows) == 0) {
				return denied
			}
			values = rows
		} else if check.Resource != "" {
			value, _ := at(grant.Resource, check.Resource)
			values = []any{value}
		}
		for _, value := range values {
			resource, ok := value.(map[string]any)
			if !ok {
				return denied
			}
			read := Grant{Approval: grant.Approval, Connection: grant.Connection, OperationID: check.OperationID, Resource: resource}
			out, err := s.exchangeOperation(ctx, read, call{resource: resource, parameters: map[string]any{}}, budget)
			if err != nil {
				return err
			}
			if out.status != http.StatusOK {
				return denied
			}
			if v := check.Version; v != nil {
				data, err := parseJSON(out.body)
				got, exists := at(data, v.Body)
				want, found := at(grant.Resource, v.Resource)
				if tag := header.Get("If-Match"); tag != "" && (!entityTag.MatchString(tag) || !sameJSON(tag, want)) {
					return precondition
				}
				if err != nil || !exists || !found || !validVersion(want) || !sameJSON(got, want) {
					return precondition
				}
			}
		}
	}
	return nil
}
