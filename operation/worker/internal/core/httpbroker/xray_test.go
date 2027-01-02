package httpbroker

import (
	"encoding/json"
	"fmt"
	"maps"
	"strings"
	"testing"
)

func TestXMLReportShapesAndMixedEffects(t *testing.T) {
	res := map[string]any{"scope": map[string]any{"project": "QA", "tests": []any{"QA-17"}, "implicitCases": []any{}, "createExecution": true}}
	for _, tc := range []struct{ format, root, body string }{
		{"junit", "testsuite", `<testcase name="one"><properties><property name="test_key" value="QA-17"/></properties></testcase>`},
		{"nunit", "test-results", `<test-suite><results><test-case name="one"><properties><property name="Test" value="QA-17"/></properties></test-case></results></test-suite>`},
		{"xunit", "assembly", `<collection><test name="one"><traits><trait name="test" value="QA-17"/></traits></test></collection>`},
	} {
		t.Run(tc.format, func(t *testing.T) {
			doc := func(cases string) []byte { return []byte(fmt.Sprintf("<%s>%s</%s>", tc.root, cases, tc.root)) }
			p := XMLReport{Format: tc.format, Scope: "/scope"}
			if err := p.check(doc(tc.body), res); err != nil {
				t.Fatal(err)
			}
			if err := p.check(doc(tc.body+strings.ReplaceAll(tc.body, "QA-17", "OTHER-1")), res); err != denied {
				t.Fatal("unchecked second case")
			}
		})
	}
}

func TestReportLookupIsReadOnly(t *testing.T) {
	const lookup = "xray.verify"
	operation := func() *Operation {
		query, _ := json.Marshal(reportLookupQuery)
		ptr := "/jql"
		return &Operation{Method: "POST", Path: "/api/v2/graphql", Policy: Policy{
			Bindings: map[string]Binding{"body#/operationName": {Const: json.RawMessage(`"VerifyReportIssue"`)}, "body#/query": {Const: query}, "body#/variables/jql": {FromResource: &ptr}},
			Response: map[string]Projection{"200": {Select: maps.Clone(lookupFields)}},
		}}
	}
	for _, tc := range []struct {
		name string
		edit func(*Operation)
	}{
		{"free-query", func(op *Operation) { p := "/query"; op.Policy.Bindings["body#/query"] = Binding{FromParameters: &p} }},
		{"another-document", func(op *Operation) {
			op.Policy.Bindings["body#/query"] = Binding{Const: json.RawMessage(`"query Different { getTests(limit: 1) { total } }"`)}
		}},
		{"different-route", func(op *Operation) { op.Path = "/other" }},
		{"different-connection-type", func(op *Operation) { op.Policy.Authentication.ConnectionType = "other" }},
		{"hidden-errors", func(op *Operation) { delete(op.Policy.Response["200"].Select, "errors") }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			op := operation()
			source := &Operation{}
			c := contract{manifest: Manifest{Operations: map[string]Policy{lookup: op.Policy}}, operations: map[string]*Operation{lookup: op}}
			report := &XMLReport{Lookup: lookup}
			if err := c.checkReportLookup(source, report); err != nil {
				t.Fatal(err)
			}
			tc.edit(op)
			if c.checkReportLookup(source, report) == nil {
				t.Fatal("unexpected private lookup accepted")
			}
		})
	}
}
