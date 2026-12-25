package containerexec

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/httpbroker"
)

func TestHTTPXrayXMLImports(t *testing.T) {
	for _, format := range []struct{ name, root, document, reference, implicit string }{
		{"junit", "testsuites", `<testsuites><testsuite name="Suite"><testcase classname="Spec" name="check">%s</testcase></testsuite></testsuites>`, `<properties><property name="test_key" value="QA-17"/></properties>`, "Spec.check"},
		{"nunit", "test-run", `<test-run><test-suite name="Suite"><test-case classname="Spec" methodname="check" name="check" result="Passed">%s</test-case></test-suite></test-run>`, `<properties><property name="Test" value="QA-17"/></properties>`, "Spec.check"},
		{"xunit", "assemblies", `<assemblies><assembly name="Tests"><collection name="Suite"><test type="Spec" method="check" name="check" result="Pass">%s</test></collection></assembly></assemblies>`, `<traits><trait name="test" value="QA-17"/></traits>`, "Spec.check"},
		{"testng", "testng-results", `<testng-results><suite name="Suite"><test name="Tests"><class name="Spec"><test-method name="check" status="PASS">%s</test-method></class></test></suite></testng-results>`, `<attributes><attribute name="test"><![CDATA[QA-17]]></attribute></attributes>`, "Spec.check"},
		{"robot", "robot", `<robot><suite name="Suite"><test name="check">%s<status status="PASS"/></test></suite></robot>`, `<tag>QA-17</tag>`, "Suite.check"},
	} {
		t.Run(format.name, func(t *testing.T) {
			var posts, lookups atomic.Int32
			var lookupMode atomic.Value
			lookupMode.Store("")
			var expected, returned atomic.Value
			expected.Store("")
			returned.Store("QA-31")
			route := "/api/v2/import/execution/" + format.name
			id := "xray.results.import_" + format.name
			f := newWireFixture(t, "xray", func(w http.ResponseWriter, r *http.Request) {
				body, _ := io.ReadAll(r.Body)
				if r.URL.Path == "/api/v2/graphql" {
					lookups.Add(1)
					var payload struct {
						Operation string `json:"operationName"`
						Variables struct {
							JQL string `json:"jql"`
						} `json:"variables"`
					}
					if json.Unmarshal(body, &payload) != nil || payload.Operation != "VerifyReportIssue" || r.Method != "POST" {
						t.Error("invalid private lookup")
					}
					key := strings.TrimPrefix(payload.Variables.JQL, "key = ")
					kind := map[string]string{"QA-31": "getTestExecutions", "QA-22": "getTestPlans", "QA-17": "getTests"}[key]
					project := "QA"
					if key == "QA-17" && lookupMode.Load() == "wrong-type" {
						kind = "getTestPlans"
					}
					if key == "QA-22" && lookupMode.Load() == "foreign-project" {
						project = "OPS"
					}
					parts := wireObject{}
					for _, field := range []string{"getTests", "getTestExecutions", "getTestPlans"} {
						rows := []any{}
						if field == kind {
							rows = append(rows, wireObject{"jira": wireObject{"key": key, "project": wireObject{"key": project}}})
						}
						parts[field] = wireObject{"total": len(rows), "results": rows}
					}
					reply := wireObject{"data": parts}
					if lookupMode.Load() == "partial" {
						reply["errors"] = []wireObject{{"message": "private-lookup-error"}}
					}
					w.Header().Set("Content-Type", "application/json")
					json.NewEncoder(w).Encode(reply)
					return
				}
				q := r.URL.Query()
				if string(body) != expected.Load() || r.Method != "POST" || r.URL.Path != route || q.Get("projectKey") != "QA" || q.Get("testPlanKey") != "QA-22" ||
					r.Header.Get("Content-Type") != "text/xml" {
					t.Error("report bytes or destination changed")
				}
				if exec := q.Get("testExecKey"); exec != "QA-31" && !(exec == "" && returned.Load() == "QA-44") {
					t.Error("wrong execution")
				}
				posts.Add(1)
				w.Header().Set("Content-Type", "application/json")
				json.NewEncoder(w).Encode(wireObject{"testExecIssue": wireObject{"key": returned.Load()}})
			})
			makeXML := func(ref string) []byte {
				return []byte("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n" + strings.Replace(format.document, "%s", ref, 1) + "\r\n")
			}
			makeScope := func() wireObject {
				return wireObject{"project": "QA", "execution": "QA-31", "plan": "QA-22", "tests": []string{"QA-17"}, "implicitCases": []string{}, "createExecution": false}
			}
			raw := makeXML(format.reference)
			granted := func(b []byte, scope wireObject) wireObject {
				return wireObject{"scope": scope, "sha256": wireDigest(b)}
			}
			res := granted(raw, makeScope())
			op, p := f.operation("POST", route, id, res)
			for query, key := range map[string]string{"projectKey": "project", "testExecKey": "execution", "testPlanKey": "plan"} {
				param := wireParam("query", query)
				param["required"] = query == "projectKey"
				params, _ := op["parameters"].([]any)
				op["parameters"] = append(params, param)
				p["bindings"].(wireObject)["query."+query] = wireObject{"fromResource": "/scope/" + key}
			}
			body := declareUpload(op, p, "text/xml", stringField(), 8192)
			body["xmlRoots"] = []string{format.root}
			body["xmlReport"] = wireObject{"format": format.name, "scopeFromResource": "/scope", "lookupOperation": "xray.verifyReportIssue"}
			str := stringField()
			jsonProjection(op, p, objectFields(wireObject{"testExecIssue": objectFields(wireObject{"key": str}, "key")}, "testExecIssue"), "Public", wireObject{"value": "/testExecIssue/key"})
			type sample struct {
				name     string
				body     []byte
				resource wireObject
				status   int
				result   string
			}
			var samples []sample
			add := func(name string, data []byte, scope wireObject, status int, result string) {
				resource := granted(data, scope)
				f.grants = append(f.grants, httpbroker.Grant{OperationID: id, Connection: "xray", Resource: resource})
				samples = append(samples, sample{name, data, resource, status, result})
			}
			for _, foreign := range []string{"DEV-17", "QA-18"} {
				add("ungranted-"+foreign, makeXML(strings.ReplaceAll(format.reference, "QA-17", foreign)), makeScope(), 403, "QA-31")
			}
			add("implicit-creation-denied", makeXML(""), makeScope(), 403, "QA-31")
			add("unclassified-effect", makeXML(format.reference+"<requirements>DEV-9</requirements>"), makeScope(), 403, "QA-31")
			add("duplicate-reference", makeXML(format.reference+format.reference), makeScope(), 403, "QA-31")
			scope := makeScope()
			scope["plan"] = "DEV-22"
			add("foreign-plan", raw, scope, 403, "QA-31")
			scope = makeScope()
			scope["execution"] = "DEV-31"
			add("foreign-execution", raw, scope, 403, "QA-31")
			scope = makeScope()
			delete(scope, "execution")
			add("execution-creation-denied", raw, scope, 403, "QA-31")
			scope = makeScope()
			scope["implicitCases"] = []string{format.implicit}
			add("implicit-case-upsert", makeXML(""), scope, 200, "QA-31")
			scope = makeScope()
			delete(scope, "execution")
			scope["createExecution"] = true
			add("create-execution", raw, scope, 200, "QA-44")
			scopeSchema := objectFields(wireObject{"project": str, "execution": str, "plan": str, "tests": arrayOf(str), "implicitCases": arrayOf(str), "createExecution": wireObject{"type": "boolean"}}, "project", "tests", "implicitCases", "createExecution")
			lookupSchemas := declareReportLookup(t, f)
			lookupSchemas["Resource"] = objectFields(wireObject{"sha256": str, "scope": scopeSchema}, "sha256", "scope")
			f.approve(lookupSchemas)
			client := f.channel()
			expected.Store(string(raw))
			if got := f.invoke(client, id, res, wirePayload(raw), 200); !bytes.Equal(got, []byte(`{"value":"QA-31"}`)) {
				t.Fatal("wrong execution")
			}
			if lookups.Load() != 3 {
				t.Fatal("missing verification of execution, plan or test")
			}
			for _, fail := range []string{"wrong-type", "foreign-project", "partial"} {
				lookupMode.Store(fail)
				before := posts.Load()
				want := 403
				if fail == "partial" {
					want = 502
				}
				f.invoke(client, id, res, wirePayload(raw), want)
				if posts.Load() != before {
					t.Fatal("import dispatched after invalid lookup")
				}
			}
			lookupMode.Store("")
			returned.Store("DEV-31")
			f.invoke(client, id, res, wirePayload(raw), 502)
			returned.Store("QA-32")
			f.invoke(client, id, res, wirePayload(raw), 502)
			for _, s := range samples {
				t.Run(s.name, func(t *testing.T) {
					expected.Store(string(s.body))
					returned.Store(s.result)
					before := posts.Load()
					f.invoke(client, id, s.resource, wirePayload(s.body), s.status)
					delta := posts.Load() - before
					if s.status == 403 && delta != 0 || s.status == 200 && delta != 1 {
						t.Fatalf("observed %d POSTs for status %d", delta, s.status)
					}
				})
			}
		})
	}
}

func declareReportLookup(t *testing.T, f *wireFixture) wireObject {
	t.Helper()
	query, err := os.ReadFile("../httpbroker/schemas/xray-verify-report-issue.graphql")
	if err != nil {
		t.Fatal(err)
	}
	str := stringField()
	op, p := f.operation("POST", "/api/v2/graphql", "xray.verifyReportIssue", wireObject{})
	f.grants = f.grants[:len(f.grants)-1]
	p["resourceSchema"] = "openapi.json#/components/schemas/LookupResource"
	op["requestBody"] = wireObject{"required": true, "content": content("application/json", objectFields(wireObject{
		"query": str, "operationName": str, "variables": objectFields(wireObject{"jql": str}, "jql")}, "query", "operationName", "variables"))}
	p["bindings"] = wireObject{"body#/query": wireObject{"const": string(query)}, "body#/operationName": wireObject{"const": "VerifyReportIssue"}, "body#/variables/jql": wireObject{"fromResource": "/jql"}}
	issue := objectFields(wireObject{"jira": objectFields(wireObject{"key": str, "project": objectFields(wireObject{"key": str}, "key")}, "key", "project")}, "jira")
	group := objectFields(wireObject{"total": wireObject{"type": "integer"}, "results": arrayOf(issue)}, "total", "results")
	errors := arrayOf(wireObject{"type": "object"})
	data := objectFields(wireObject{"getTests": group, "getTestExecutions": group, "getTestPlans": group}, "getTests", "getTestExecutions", "getTestPlans")
	jsonProjection(op, p, objectFields(wireObject{"errors": errors, "data": data}, "data"), "Lookup", wireObject{"errors": "/errors", "tests": "/data/getTests", "executions": "/data/getTestExecutions", "plans": "/data/getTestPlans"})
	return wireObject{"LookupResource": objectFields(wireObject{"jql": str}, "jql"),
		"Lookup": objectFields(wireObject{"tests": group, "executions": group, "plans": group, "errors": errors}, "tests", "executions", "plans")}
}
