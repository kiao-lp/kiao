package httpbroker

import (
	"context"
	_ "embed"
	"fmt"
	"maps"
	"slices"
	"strings"
)

// Xray exposes issue types through separate GraphQL fields. This fixed read
// uses one approved route and one variable assembled from a validated Jira key.
//
//go:embed schemas/xray-verify-report-issue.graphql
var reportLookupQuery string

var lookupFields = map[string]string{"tests": "/data/getTests", "executions": "/data/getTestExecutions", "plans": "/data/getTestPlans", "errors": "/errors"}

func (c *contract) checkReportLookup(source *Operation, report *XMLReport) error {
	op := c.operations[report.Lookup]
	if _, ok := c.manifest.Operations[report.Lookup]; !ok || op.Method != "POST" || (op.Path != "/api/v2/graphql" && op.Path != "/graphql") ||
		op.Policy.Authentication != source.Policy.Authentication || len(op.Parameters) != 0 || op.Policy.RequestBody != nil ||
		len(op.Policy.Preflight) != 0 || op.Policy.Aggregate != nil || len(op.Policy.Response) != 1 || !maps.Equal(op.Policy.Response["200"].Select, lookupFields) {
		return fmt.Errorf("xmlReport requires a named Xray issue lookup on the same connection")
	}
	b := op.Policy.Bindings
	q, _ := parseJSON(b["body#/query"].Const)
	query, _ := q.(string)
	name, _ := parseJSON(b["body#/operationName"].Const)
	variable := b["body#/variables/jql"].FromResource
	if len(b) != 3 || strings.TrimSpace(query) != strings.TrimSpace(reportLookupQuery) || name != "VerifyReportIssue" || variable == nil || *variable != "/jql" {
		return fmt.Errorf("Xray issue lookup requires the fixed VerifyReportIssue query and resource jql")
	}
	// Filtering a lookup could hide a GraphQL error or change its cardinality.
	if len(op.Policy.Response["200"].FilterRows) != 0 {
		return fmt.Errorf("unexpected filtering of Xray issue lookup")
	}
	return nil
}

func (s *Session) verifyReportIssues(ctx context.Context, grant Grant, spec *XMLReport, budget *callBudget) error {
	scope, ok := spec.scope(grant.Resource)
	if !ok {
		return denied
	}
	verify := func(key, kind string) error {
		resource := map[string]any{"jql": "key = " + key}
		read := Grant{Approval: grant.Approval, Connection: grant.Connection, OperationID: spec.Lookup, Resource: resource}
		out, err := s.exchangeOperation(ctx, read, call{resource: resource, parameters: map[string]any{}}, budget)
		if err != nil {
			return err
		}
		value, err := parseJSON(out.body)
		if _, hasErrors := at(value, "/errors"); err != nil || hasErrors {
			return upstream
		}
		part, _ := at(value, "/"+kind)
		total, ok := pageInteger(part, "/total")
		v, _ := at(part, "/results")
		rows, list := v.([]any)
		if !ok || total != 1 || !list || len(rows) != 1 {
			return denied
		}
		issue, _ := at(rows[0], "/jira/key")
		project, _ := at(rows[0], "/jira/project/key")
		if issue != key || project != scope.project {
			return denied
		}
		return nil
	}
	if scope.execution != "" {
		if err := verify(scope.execution, "executions"); err != nil {
			return err
		}
	}
	if scope.plan != "" {
		if err := verify(scope.plan, "plans"); err != nil {
			return err
		}
	}
	for _, key := range slices.Sorted(maps.Keys(scope.tests)) {
		if err := verify(key, "tests"); err != nil {
			return err
		}
	}
	return nil
}
