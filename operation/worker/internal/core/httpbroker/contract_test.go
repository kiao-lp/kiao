package httpbroker

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRejectedContractData(t *testing.T) {
	root := "testdata/courtier-jira"
	for _, tc := range []struct{ name, file, old, new string }{
		{"duplicate-member", manifestFile, `"schemaVersion": 1`, `"schemaVersion": 0,"schemaVersion": 1`},
		{"ambiguous-operation", "openapi.json", `"get": {`, `"post":{"operationId":"jira.issue.get","responses":{"204":{"description":"done"}}},"get": {`},
		{"unbound-operation", manifestFile, `"jira.issue.get":`, `"jira.issue.update":`},
		{"wrong-contract", manifestFile, `"contract": "openapi.json"`, `"contract":"other.json"`},
		{"provider-shape", "openapi.json", `"in": "path"`, `"in":"session"`},
		{"unknown-scheme", manifestFile, `"scheme": "jiraBasic"`, `"scheme":"missing"`},
		{"undeclared-scheme", "openapi.json", `"jiraBasic": []`, `"other": []`},
		{"no-path-input", "openapi.json", `"name": "issueKey"`, `"name":"other"`},
		{"unbound-parameter", manifestFile, `"query.fields"`, `"query.other"`},
		{"invalid-constant", manifestFile, `"summary,status"`, `12`},
		{"missing-resource", manifestFile, `"fromResource": "/key"`, `"fromResource":"/other"`},
		{"invalid-resource-pointer", manifestFile, `"fromResource": "/key"`, `"fromResource":"/~3"`},
		{"unknown-status", manifestFile, `"200":`, `"201":`},
		{"mixed-representations", manifestFile, `"select": {`, `"empty":true,"select":{`},
		{"redirect-without-location", manifestFile, `"bindings": {`, `"maxRedirects":1,"bindings":{`},
		{"too-many-redirects", manifestFile, `"bindings": {`, `"maxRedirects":5,"bindings":{`},
		{"preflight-free-url", manifestFile, `"bindings": {`, `"preflight":[{"url":"https://example.invalid"}],"bindings":{`},
		{"preflight-missing-id", manifestFile, `"bindings": {`, `"preflight":[{"operationId":"unknown"}],"bindings":{`},
		{"preflight-cycle", manifestFile, `"bindings": {`, `"preflight":[{"operationId":"jira.issue.get"}],"bindings":{`},
		{"pagination-mode", manifestFile, `"bindings": {`, `"pagination":{"mode":"route","next":"/link","query":"url","maxPages":1,"items":"rows"},"bindings":{`},
		{"xml-format", manifestFile, `"bindings": {`, `"requestBody":{"mediaType":"text/xml","maxBytes":16,"base64urlFromParameters":"/file","sha256FromResource":"/key","xmlRoots":["suite"],"xmlReport":{"format":"custom","scopeFromResource":"/key"}},"bindings":{`},
		{"unpaired-poll", manifestFile, `"bindings": {`, `"poll":{"fromOperation":"absent","pathParameter":"issueKey"},"bindings":{`},
		{"body-on-read", manifestFile, `"bindings": {`, `"requestBody":{"mediaType":"text/xml","maxBytes":16,"base64urlFromParameters":"/file","sha256FromResource":"/key","xmlRoots":["suite"]},"bindings":{`},
		{"nested-projection", manifestFile, `"/fields/status/name"`, `"/fields/undeclared/name"`},
		{"public-field", manifestFile, `"summary": "/fields/summary"`, `"other":"/fields/summary"`},
		{"invalid-schema-keyword", "openapi.json", `"maxLength": 255`, `"maxLength": "255"`},
		{"missing-linked-operation", "openapi.json", `"200": {`, `"200": {"links":{"missing":{"operationId":"no.operation"}},`},
		{"invalid-linked-target", "openapi.json", `"200": {`, `"200": {"links":{"missing":{"operationRef":"#/info"}},`},
		{"unknown-schema", manifestFile, `schemas/PublicIssue`, `schemas/Absent`},
		{"missing-local-file", "openapi.json", `#/components/schemas/ProviderIssue`, `missing.json`},
		{"network", "openapi.json", `#/components/schemas/ProviderIssue`, `https://example.invalid/s.json`},
		{"escape", "openapi.json", `#/components/schemas/ProviderIssue`, `../external.json`},
		{"outside-manifest", manifestFile, `openapi.json#/components/schemas/IssueResource`, `/outside.json`},
		{"procedural-field", manifestFile, `"bindings": {`, `"command":"example", "bindings": {`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			load := func(name string) ([]byte, error) {
				raw, err := os.ReadFile(filepath.Join(root, name))
				if err == nil && name == tc.file {
					if !bytes.Contains(raw, []byte(tc.old)) {
						t.Fatal("fixture changed")
					}
					raw = bytes.Replace(raw, []byte(tc.old), []byte(tc.new), 1)
				}
				return raw, err
			}
			raw, err := load(manifestFile)
			if err != nil {
				t.Fatal(err)
			}
			_, err = loadContract(raw, load)
			refused(t, err, tc.name)
		})
	}
}

func TestNamedOperationsAcrossDocuments(t *testing.T) {
	root := "testdata/courtier-jira"
	raw := read(t, filepath.Join(root, manifestFile))
	raw = bytes.Replace(raw, []byte(`"contracts": [`), []byte(`"contracts":["other.json",`), 1)
	spec := read(t, filepath.Join(root, "openapi.json"))
	sameID := true
	load := func(name string) ([]byte, error) {
		if name == "other.json" && !sameID {
			return bytes.ReplaceAll(spec, []byte("jira.issue.get"), []byte("jira.issue.other")), nil
		}
		return spec, nil
	}
	_, err := loadContract(raw, load)
	if err == nil || !strings.Contains(err.Error(), "ambiguous operationId") {
		t.Fatalf("duplicate across files: %v", err)
	}
	sameID = false
	if _, err = loadContract(raw, load); err != nil {
		t.Fatal(err)
	}
}

func TestRequestBodyBindingsAndAnonymousOperation(t *testing.T) {
	root := "testdata/courtier-jira"
	spec := read(t, filepath.Join(root, "openapi.json"))
	spec = bytes.Replace(spec, []byte(`"get": {`), []byte(`"patch":{
        "requestBody":{"required":true,"content":{"application/json":{"schema":{
            "type":"object","properties":{"summary":{"type":"string"}},"required":["summary"],"additionalProperties":false
        }}}},`), 1)
	spec = bytes.Replace(spec, []byte(`"jiraBasic": []`), nil, 1)
	policy := read(t, filepath.Join(root, manifestFile))
	policy = bytes.Replace(policy, []byte(`"scheme": "jiraBasic",`), nil, 1)
	load := func(name string) ([]byte, error) { return spec, nil }
	_, err := loadContract(policy, load)
	refused(t, err, "required body missing")
	policy = bytes.Replace(policy, []byte(`"bindings": {`), []byte(`"bindings": {"body#/summary":{"fromParameters":"/summary"},`), 1)
	c, err := loadContract(policy, load)
	if err != nil {
		t.Fatal(err)
	}
	if c.operations["jira.issue.get"].RequestBody.Value == nil || c.operations["jira.issue.get"].SecurityScheme.Value != nil {
		t.Fatal("expected body and anonymous security")
	}
	policy = bytes.Replace(policy, []byte(`"bindings": {`), []byte(`"bindings": {"body#":{"fromParameters":""},`), 1)
	_, err = loadContract(policy, load)
	refused(t, err, "overlapping body targets")
}
