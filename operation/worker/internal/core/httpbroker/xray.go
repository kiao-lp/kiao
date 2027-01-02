package httpbroker

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"regexp"
	"slices"
	"strings"
)

// The closed XML profiles recognize only effect-bearing forms whose meaning is
// known. Unknown metadata cannot silently become a link, label or issue update.
type XMLReport struct {
	Lookup string `json:"lookupOperation"`
	Format string `json:"format"`
	Scope  string `json:"scopeFromResource"`
}

type xmlElement struct {
	children string
	attrs    string
}

type reportFormat struct {
	roots, testcase, reference, property string
	elements                             map[string]xmlElement
}

var reportFormats = map[string]reportFormat{
	"junit": {"testsuite testsuites", "testcase", "property", "test_key", map[string]xmlElement{
		"testsuites": {"testsuite", "name tests failures errors skipped time"},
		"testsuite":  {"testcase", "name id tests failures errors skipped time timestamp hostname"},
		"testcase":   {"properties failure error skipped", "name classname time"},
		"properties": {"property", ""}, "property": {"", "name value"},
		"failure": {"", "type message"}, "error": {"", "type message"}, "skipped": {"", "message"},
	}},
	"nunit": {"test-run test-results", "test-case", "property", "Test", map[string]xmlElement{
		"test-run":     {"test-suite", "id name testcasecount result total passed failed skipped duration"},
		"test-results": {"test-suite", "name total errors failures not-run ignored skipped invalid date time"},
		"test-suite":   {"test-suite results test-case", "id name fullname type result testcasecount total duration"},
		"results":      {"test-case test-suite", ""}, "test-case": {"properties failure", "id name fullname classname methodname result duration executed success time asserts"},
		"properties": {"property", ""}, "property": {"", "name value"}, "failure": {"message stack-trace", ""},
		"message": {}, "stack-trace": {},
	}},
	"xunit": {"assemblies assembly", "test", "trait", "test", map[string]xmlElement{
		"assemblies": {"assembly", "timestamp"}, "assembly": {"collection", "name total passed failed skipped time run-date run-time"},
		"collection": {"test", "name total passed failed skipped time"},
		"test":       {"traits failure", "name type method time result"}, "traits": {"trait", ""}, "trait": {"", "name value"},
		"failure": {"message stack-trace", "exception-type"}, "message": {}, "stack-trace": {},
	}},
	"testng": {"testng-results", "test-method", "attribute", "test", map[string]xmlElement{
		"testng-results": {"suite", "total passed failed skipped ignored"},
		"suite":          {"test", "name duration-ms started-at finished-at"}, "test": {"class", "name duration-ms started-at finished-at"},
		"class": {"test-method", "name"}, "test-method": {"attributes", "name status signature duration-ms started-at finished-at"},
		"attributes": {"attribute", ""}, "attribute": {"", "name"},
	}},
	"robot": {"robot", "test", "tag", "", map[string]xmlElement{
		"robot": {"suite", "generator generated schemaversion"}, "suite": {"suite test status", "id name source"},
		"test": {"tag tags status", "id name line"}, "tags": {"tag", ""}, "tag": {},
		"status": {"", "status start end elapsed starttime endtime"},
	}},
}

var projectKey = regexp.MustCompile(`^[A-Z][A-Z0-9_]*$`)
var issueKey = regexp.MustCompile(`^([A-Z][A-Z0-9_]*)-[1-9][0-9]*$`)

func inWords(words, value string) bool {
	return slices.Contains(strings.Fields(words), value)
}

func inProject(key, project string) bool {
	m := issueKey.FindStringSubmatch(key)
	return m != nil && m[1] == project
}

func (c *contract) checkXMLReport(op *Operation, p *NativeBody) error {
	spec := p.XMLReport
	if spec == nil {
		if p.MediaType == xmlMedia && (op.Policy.Authentication.Exchange == "xray" || c.manifest.Integration == "xray" || strings.Contains(op.Path, "/import/execution/")) {
			return fmt.Errorf("Xray XML imports require xmlReport")
		}
		return nil
	}
	format := reportFormats[spec.Format]
	if p.MediaType != xmlMedia || op.Method != "POST" || !strings.HasSuffix(op.Path, "/import/execution/"+spec.Format) {
		return fmt.Errorf("XML report format must match its fixed import endpoint")
	}
	if len(op.Policy.Response) != 1 || op.Policy.Response["200"].PublicSchema == "" {
		return fmt.Errorf("XML report requires a projected execution result")
	}
	for _, root := range p.XMLRoots {
		if !inWords(format.roots, root) {
			return fmt.Errorf("incompatible report root")
		}
	}
	for _, name := range []string{"project", "execution", "plan", "tests", "implicitCases", "createExecution"} {
		if _, err := c.field(op.ResourceSchema, spec.Scope+"/"+name); err != nil {
			return err
		}
	}
	for _, param := range op.Parameters {
		if param.str("in") == "query" && !inWords("projectKey testExecKey testPlanKey testEnvironments", param.str("name")) {
			return fmt.Errorf("unsupported XML import query %q", param.str("name"))
		}
	}
	for query, name := range map[string]string{"projectKey": "project", "testExecKey": "execution", "testPlanKey": "plan"} {
		b := op.Policy.Bindings["query."+query]
		if b.FromResource == nil || *b.FromResource != spec.Scope+"/"+name {
			return fmt.Errorf("query.%s must bind the report scope", query)
		}
	}
	return nil
}

type reportScope struct {
	project, execution, plan string
	tests, implicit          map[string]bool
}

func (p *XMLReport) scope(resource map[string]any) (reportScope, bool) {
	value, _ := at(resource, p.Scope)
	scope, _ := value.(map[string]any)
	project, _ := scope["project"].(string)
	execution, hasExecution := scope["execution"].(string)
	allowCreate, ok := scope["createExecution"].(bool)
	if !ok || !projectKey.MatchString(project) || (hasExecution && !inProject(execution, project)) || (!hasExecution && !allowCreate) {
		return reportScope{}, false
	}
	if _, found := scope["execution"]; found && !hasExecution {
		return reportScope{}, false
	}
	if value, found := scope["plan"]; found {
		key, _ := value.(string)
		if !inProject(key, project) {
			return reportScope{}, false
		}
	}
	plan, _ := scope["plan"].(string)
	r := reportScope{project, execution, plan, map[string]bool{}, map[string]bool{}}
	for name, dest := range map[string]map[string]bool{"tests": r.tests, "implicitCases": r.implicit} {
		values, ok := scope[name].([]any)
		if !ok || len(values) > 32 {
			return reportScope{}, false
		}
		for _, v := range values {
			id, ok := v.(string)
			if !ok || id == "" || (name == "tests" && !inProject(id, project)) {
				return reportScope{}, false
			}
			dest[id] = true
		}
	}
	return r, true
}

type reportNode struct {
	name     string
	attrs    map[string]string
	text     strings.Builder
	children map[string]bool
}

func (p *XMLReport) check(raw []byte, resource map[string]any) error {
	scope, ok := p.scope(resource)
	if !ok {
		return denied
	}
	f := reportFormats[p.Format]
	d := xml.NewDecoder(bytes.NewReader(bytes.TrimPrefix(raw, []byte{0xef, 0xbb, 0xbf})))
	var stack []*reportNode
	var key string
	cases := 0
	for {
		token, err := d.Token()
		if err == io.EOF && len(stack) == 0 && cases > 0 {
			return nil
		}
		if err != nil {
			return invalid
		}
		switch v := token.(type) {
		case xml.StartElement:
			name := v.Name.Local
			spec, known := f.elements[name]
			if v.Name.Space != "" || !known || len(stack) >= 128 {
				return denied
			}
			if len(stack) == 0 {
				if !inWords(f.roots, name) {
					return denied
				}
			} else {
				parent := stack[len(stack)-1]
				if !inWords(f.elements[parent.name].children, name) {
					return denied
				}
				if parent.name == f.testcase && parent.children[name] {
					return denied
				}
				parent.children[name] = true
			}
			n := &reportNode{name: name, attrs: map[string]string{}, children: map[string]bool{}}
			for _, a := range v.Attr {
				k := a.Name.Local
				if _, dup := n.attrs[k]; dup || a.Name.Space != "" || !inWords(spec.attrs, k) {
					return denied
				}
				n.attrs[k] = a.Value
			}
			if name == f.testcase {
				key = ""
			}
			stack = append(stack, n)
		case xml.CharData:
			if len(stack) > 0 {
				stack[len(stack)-1].text.Write([]byte(v))
			}
		case xml.EndElement:
			n := stack[len(stack)-1]
			text := strings.TrimSpace(n.text.String())
			switch n.name {
			case f.reference:
				if key != "" || (f.property != "" && n.attrs["name"] != f.property) {
					return denied
				}
				key = n.attrs["value"]
				if p.Format == "testng" || p.Format == "robot" {
					if p.Format == "robot" && n.text.String() != text {
						return denied
					}
					key = text
				} else if text != "" {
					return denied
				}
				if !scope.tests[key] {
					return denied
				}
			case f.testcase:
				if n.attrs["name"] == "" || text != "" {
					return denied
				}
				if key == "" && !scope.implicit[p.identity(stack)] {
					return denied
				}
				cases++
			case "failure", "error", "message", "stack-trace", "skipped", "status":
				// Diagnostic text has no reference or creation semantics in these profiles.
			default:
				if text != "" {
					return denied
				}
			}
			stack = stack[:len(stack)-1]
		case xml.Directive:
			return invalid
		case xml.ProcInst:
			if v.Target != "xml" || len(stack) != 0 {
				return denied
			}
		}
	}
}

// Grant names for possible create-or-update effects. The digest also pins suite
// context, framework metadata and the precise content of every case.
func (p *XMLReport) identity(stack []*reportNode) string {
	n := stack[len(stack)-1]
	switch p.Format {
	case "junit":
		return strings.TrimPrefix(n.attrs["classname"]+"."+n.attrs["name"], ".")
	case "nunit":
		if n.attrs["methodname"] != "" {
			return n.attrs["classname"] + "." + n.attrs["methodname"]
		}
	case "xunit":
		if n.attrs["method"] != "" {
			return n.attrs["type"] + "." + n.attrs["method"]
		}
	case "testng":
		return stack[len(stack)-2].attrs["name"] + "." + n.attrs["name"]
	case "robot":
		var names []string
		for _, parent := range stack {
			if parent.name == "suite" || parent.name == "test" {
				names = append(names, parent.attrs["name"])
			}
		}
		return strings.Join(names, ".")
	}
	return n.attrs["name"]
}

func (p *XMLReport) checkResult(data any, resource map[string]any) bool {
	scope, ok := p.scope(resource)
	if !ok {
		return false
	}
	returned := ""
	for _, ptr := range []string{"/key", "/testExecIssue/key"} {
		v, exists := at(data, ptr)
		if !exists {
			continue
		}
		key, _ := v.(string)
		if !inProject(key, scope.project) || (scope.execution != "" && key != scope.execution) || (returned != "" && returned != key) {
			return false
		}
		returned = key
	}
	return returned != ""
}
