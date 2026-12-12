package httpbroker

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

//go:embed schemas/openapi-3.1.json
var openAPISchema []byte

//go:embed schemas/kiao-broker-v1.json
var policySchema []byte

var standards = sync.OnceValue(func() map[string]*jsonschema.Schema {
	c := jsonschema.NewCompiler()
	c.UseLoader(jsonschema.SchemeURLLoader{})
	c.DefaultDraft(jsonschema.Draft2020)
	compiled := map[string]*jsonschema.Schema{}
	for name, raw := range map[string][]byte{"openapi": openAPISchema, "manifest": policySchema} {
		loc := baseURI + name
		v, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
		if err != nil {
			panic(err)
		}
		if err = c.AddResource(loc, v); err != nil {
			panic(err)
		}
		compiled[name] = c.MustCompile(loc)
		if name == "openapi" {
			for _, kind := range []string{"path-item", "parameter", "response", "request-body", "security-scheme", "link"} {
				compiled[kind] = c.MustCompile(loc + "#/$defs/" + kind)
			}
		}
	}
	// The upstream schema leaves its "meta" dynamic anchor to the selected JSON Schema dialect.
	profile := map[string]any{
		"$ref": baseURI + "openapi",
		"$defs": map[string]any{"schema": map[string]any{
			"$dynamicAnchor": "meta", "$ref": "https://json-schema.org/draft/2020-12/schema",
		}},
	}
	if err := c.AddResource(baseURI+"contract-profile", profile); err != nil {
		panic(err)
	}
	compiled["openapi"] = c.MustCompile(baseURI + "contract-profile")
	return compiled
})

type Manifest struct {
	Integration string            `json:"integration"`
	Contracts   []string          `json:"contracts"`
	Operations  map[string]Policy `json:"operations"`
}

type Policy struct {
	Contract       string             `json:"contract"`
	ResourceSchema string             `json:"resourceSchema"`
	Bindings       map[string]Binding `json:"bindings"`
	Authentication struct {
		Exchange       string `json:"exchange,omitempty"`
		Scheme         string `json:"scheme,omitempty"`
		ConnectionType string `json:"connectionType"`
	} `json:"authentication"`
	Aggregate    *StatusAggregate      `json:"aggregate,omitempty"`
	Preflight    []ReadCheck           `json:"preflight,omitempty"`
	Pagination   *Pagination           `json:"pagination,omitempty"`
	Response     map[string]Projection `json:"response,omitempty"`
	Artifact     *Artifact             `json:"artifact,omitempty"`
	RequestBody  *NativeBody           `json:"requestBody,omitempty"`
	MaxRedirects int                   `json:"maxRedirects,omitempty"`
	Poll         *Poll                 `json:"poll,omitempty"`
}

type Artifact struct {
	MediaType          string `json:"mediaType"`
	MaxBytes           int64  `json:"maxBytes"`
	SHA256FromResource string `json:"sha256FromResource"`
}

type Pagination struct {
	Mode     string `json:"mode,omitempty"`
	Offset   string `json:"offset,omitempty"`
	Total    string `json:"total,omitempty"`
	Last     string `json:"last,omitempty"`
	Next     string `json:"next,omitempty"`
	Query    string `json:"query"`
	Items    string `json:"items"`
	MaxPages int    `json:"maxPages"`
}

type Binding struct {
	FromResource   *string         `json:"fromResource,omitempty"`
	FromParameters *string         `json:"fromParameters,omitempty"`
	Const          json.RawMessage `json:"const,omitempty"`
}

type RowCheck struct {
	Items    string `json:"items"`
	Field    string `json:"field"`
	Resource string `json:"resource"`
}

type Equality struct {
	Body     string `json:"body"`
	Resource string `json:"resource"`
}

type ConditionalEquality struct {
	Equality
	When *struct {
		Body  string `json:"body"`
		Value string `json:"value"`
	} `json:"when,omitempty"`
}

type TextSelection struct {
	Equality
	Format string `json:"format"`
}

type Projection struct {
	RequireText      []TextSelection       `json:"requireText,omitempty"`
	FilterRows       map[string]RowFilter  `json:"filterRows,omitempty"`
	Empty            bool                  `json:"empty,omitempty"`
	Bytes            *ByteResponse         `json:"bytes,omitempty"`
	FollowUp         string                `json:"followUp,omitempty"`
	RequireEachEqual []RowCheck            `json:"requireEachEqual,omitempty"`
	RequireEqual     []ConditionalEquality `json:"requireEqual,omitempty"`
	Select           map[string]string     `json:"select"`
	PublicSchema     string                `json:"publicSchema"`
}

// Operation carries the standard objects with their source locations for relative references.
type Operation struct {
	ID, Method, Path, Contract                          string
	Definition, SecurityScheme, ResourceSchema, Servers Node
	Parameters                                          map[string]Node
	RequestBody                                         Node
	Responses                                           map[string]Node
	Policy                                              Policy
	Documents                                           *Documents
}

type contract struct {
	manifest   Manifest
	docs       *Documents
	operations map[string]*Operation
}

func loadContract(raw []byte, read func(string) ([]byte, error)) (*contract, error) {
	value, err := parseJSON(raw)
	if err != nil {
		return nil, err
	}
	if err = standards()["manifest"].Validate(value); err != nil {
		return nil, fmt.Errorf("manifest: %w", err)
	}
	c := &contract{docs: newDocuments(read), operations: map[string]*Operation{}}
	if err = json.Unmarshal(raw, &c.manifest); err != nil {
		return nil, err
	}
	for _, file := range c.manifest.Contracts {
		if err = c.index(file); err != nil {
			return nil, fmt.Errorf("%s: %w", file, err)
		}
	}
	if err = c.checkLinks(); err != nil {
		return nil, err
	}
	for id, policy := range c.manifest.Operations {
		op := c.operations[id]
		if op == nil || op.Contract != policy.Contract {
			return nil, fmt.Errorf("operation %q not found in %q", id, policy.Contract)
		}
		op.Policy = policy
		if err = c.validatePolicy(op); err != nil {
			return nil, fmt.Errorf("%s: %w", id, err)
		}
	}
	// The target policies and their schemas are available after the first pass.
	for id := range c.manifest.Operations {
		op := c.operations[id]
		if body := op.Policy.RequestBody; body != nil && body.XMLReport != nil {
			if err := c.checkReportLookup(op, body.XMLReport); err != nil {
				return nil, fmt.Errorf("%s: %w", id, err)
			}
		}
		if err = c.checkPreflight(op); err != nil {
			return nil, fmt.Errorf("%s: %w", id, err)
		}
	}
	// Schema locations from the manifest may introduce additional documents.
	// Once validation is complete no caller can open another Git object or file.
	c.docs.read = func(name string) ([]byte, error) {
		return nil, fmt.Errorf("document %q outside approved closure", name)
	}
	return c, nil
}

var methods = []string{"get", "put", "post", "delete", "options", "head", "patch", "trace"}
var placeholder = regexp.MustCompile(`\{([^{}]+)\}`)

func (c *contract) object(n Node, kind string) (Node, error) {
	target, err := c.docs.dereference(n)
	if err != nil {
		return Node{}, err
	}
	if err = standards()[kind].Validate(target.Value); err != nil {
		return Node{}, fmt.Errorf("%s#%s: expected %s: %w", target.File, target.Pointer, kind, err)
	}
	return target, nil
}

func (c *contract) index(file string) error {
	doc, err := c.docs.document(file)
	if err != nil {
		return err
	}
	if err = standards()["openapi"].Validate(doc.Value); err != nil {
		return err
	}
	if doc.Child("webhooks").Value != nil || doc.Child("components").Child("callbacks").Value != nil {
		return fmt.Errorf("webhooks and callbacks are outside the broker profile")
	}
	routes := map[string]bool{}
	for route := range doc.Child("paths").object() {
		if strings.HasPrefix(route, "x-") {
			continue
		}
		shape := placeholder.ReplaceAllString(route, "{}")
		if routes[shape] {
			return fmt.Errorf("ambiguous path template %s", route)
		}
		routes[shape] = true
		item := doc.Child("paths").Child(route)
		if item.str("$ref") != "" && len(item.object()) != 1 {
			return fmt.Errorf("ambiguous path item reference with siblings at %s", route)
		}
		item, err = c.object(item, "path-item")
		if err != nil {
			return err
		}
		common, err := c.parameters(item.Child("parameters"))
		if err != nil {
			return err
		}
		for _, method := range methods {
			def := item.Child(method)
			if def.Value == nil {
				continue
			}
			servers := def.Child("servers")
			if servers.Value == nil {
				servers = item.Child("servers")
			}
			if servers.Value == nil {
				servers = doc.Child("servers")
			}
			if err = c.indexOperation(file, route, method, def, servers, common); err != nil {
				return err
			}
		}
	}
	return nil
}

func (c *contract) indexOperation(file, route, method string, def, servers Node, common map[string]Node) error {
	id := def.str("operationId")
	if id == "" || c.operations[id] != nil {
		return fmt.Errorf("missing or ambiguous operationId %q", id)
	}
	if def.Child("callbacks").Value != nil {
		return fmt.Errorf("callbacks outside broker profile: %s", id)
	}
	params, err := c.parameters(def.Child("parameters"))
	if err != nil {
		return err
	}
	effective := maps.Clone(common)
	maps.Copy(effective, params)
	if err = checkPathParams(route, effective); err != nil {
		return err
	}
	op := &Operation{
		ID: id, Path: route, Method: strings.ToUpper(method), Definition: def, Servers: servers,
		Parameters: effective, Contract: file, Documents: c.docs, Responses: map[string]Node{},
	}
	if body := def.Child("requestBody"); body.Value != nil {
		op.RequestBody, err = c.object(body, "request-body")
		if err != nil {
			return err
		}
	}
	for status := range def.Child("responses").object() {
		if strings.HasPrefix(status, "x-") {
			continue
		}
		response, err := c.object(def.Child("responses").Child(status), "response")
		if err != nil {
			return err
		}
		op.Responses[status] = response
	}
	c.operations[id] = op
	return nil
}

// OpenAPI links may refer forward to another named operation in the package.
func (c *contract) checkLinks() error {
	for _, op := range c.operations {
		for _, response := range op.Responses {
			links := response.Child("links")
			for name := range links.object() {
				link, err := c.object(links.Child(name), "link")
				if err != nil {
					return err
				}
				if ref := link.str("operationRef"); ref != "" {
					target, err := c.docs.Resolve(link.File, ref)
					if err != nil {
						return err
					}
					linked := c.operations[target.str("operationId")]
					if linked == nil || linked.Definition.File != target.File || linked.Definition.Pointer != target.Pointer {
						return fmt.Errorf("unresolved operationRef %q", ref)
					}
				} else if c.operations[link.str("operationId")] == nil {
					return fmt.Errorf("unresolved link operationId %q", link.str("operationId"))
				}
			}
		}
	}
	return nil
}

func checkPathParams(route string, params map[string]Node) error {
	rest := placeholder.ReplaceAllString(route, "")
	if strings.ContainsAny(rest, "{}?#\\") || strings.HasPrefix(route, "//") {
		return fmt.Errorf("invalid path template %q", route)
	}
	pathParams := map[string]bool{}
	for _, m := range placeholder.FindAllStringSubmatch(route, -1) {
		key := "path." + m[1]
		pathParams[key] = true
		if p := params[key]; p.object()["required"] != true {
			return fmt.Errorf("missing required %s in %s", key, route)
		}
	}
	for k := range params {
		if strings.HasPrefix(k, "path.") && !pathParams[k] {
			return fmt.Errorf("parameter %q missing from path %q", k, route)
		}
	}
	return nil
}

func (c *contract) parameters(list Node) (map[string]Node, error) {
	params := map[string]Node{}
	a, _ := list.Value.([]any)
	for i := range a {
		p, err := c.object(list.Child(strconv.Itoa(i)), "parameter")
		if err != nil {
			return nil, err
		}
		name := p.str("in") + "." + p.str("name")
		if _, ok := params[name]; ok {
			return nil, fmt.Errorf("duplicate parameter %q", name)
		}
		params[name] = p
	}
	return params, nil
}

// field follows a data pointer through explicitly described object properties and array items.
func (c *contract) field(n Node, ptr string) (Node, error) {
	parts, err := splitPointer(ptr)
	if err != nil {
		return Node{}, err
	}
	for _, key := range parts {
		n, err = c.docs.dereference(n)
		if err != nil {
			return Node{}, err
		}
		if n.str("type") == "array" {
			index, err := strconv.Atoi(key)
			if err != nil || index < 0 || strconv.Itoa(index) != key {
				return Node{}, fmt.Errorf("invalid array index in %q", ptr)
			}
			n = n.Child("items")
		} else {
			n = n.Child("properties").Child(key)
		}
		if n.Value == nil {
			return Node{}, fmt.Errorf("undeclared schema field at %q", ptr)
		}
	}
	return n, nil
}

func (c *contract) closedSchema(ref string) (Node, error) {
	n, err := c.docs.Resolve(manifestFile, ref)
	if err != nil {
		return Node{}, err
	}
	if _, err = c.docs.CompileSchema(n); err != nil {
		return Node{}, err
	}
	shape, err := c.docs.dereference(n)
	if err != nil {
		return Node{}, err
	}
	if shape.str("type") != "object" || shape.object()["additionalProperties"] != false {
		return Node{}, fmt.Errorf("%s must describe a closed object", ref)
	}
	return n, nil
}

func jsonBody(n Node) Node { return n.Child("content").Child("application/json").Child("schema") }

func (c *contract) validatePolicy(op *Operation) error {
	p := op.Policy
	resource, err := c.closedSchema(p.ResourceSchema)
	if err != nil {
		return err
	}
	op.ResourceSchema = resource
	doc, err := c.docs.document(p.Contract)
	if err != nil {
		return err
	}
	scheme := p.Authentication.Scheme
	if scheme != "" {
		op.SecurityScheme, err = c.object(doc.Child("components").Child("securitySchemes").Child(scheme), "security-scheme")
		if err != nil {
			return err
		}
	}
	security := op.Definition.Child("security")
	if security.Value == nil {
		security = doc.Child("security")
	}
	if !permitsScheme(security, scheme) {
		return fmt.Errorf("security requirement does not authorize scheme %q on its own", scheme)
	}
	if err = c.checkExchangePolicy(op); err != nil {
		return err
	}
	if err = c.checkBindings(op); err != nil {
		return err
	}
	if err := c.checkAggregate(op); err != nil {
		return err
	}
	if artifact := p.Artifact; artifact != nil {
		body := op.Responses["200"].Child("content").Child(artifact.MediaType).Child("schema")
		if op.Method != "GET" || p.Pagination != nil || artifact.MediaType == "application/json" ||
			body.str("type") != "string" || body.str("format") != "binary" {
			return fmt.Errorf("artifact requires a non-paged GET and a declared 200 binary response")
		}
		field, err := c.field(resource, artifact.SHA256FromResource)
		if err != nil {
			return err
		}
		field, err = c.docs.dereference(field)
		if err != nil || field.str("type") != "string" {
			return fmt.Errorf("artifact digest must name a resource string")
		}
		return nil
	}
	if page := p.Pagination; page != nil && op.Parameters["query."+page.Query].Value == nil {
		return fmt.Errorf("missing pagination query parameter")
	}
	for status, projection := range p.Response {
		if projection.Empty || projection.Bytes != nil || projection.FollowUp != "" {
			err = c.checkWireResponse(op, status, projection)
		} else {
			err = c.checkProjection(op, status, projection)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

func (c *contract) checkBindings(op *Operation) error {
	var err error
	bodyTargets := map[string]bool{}
	for target, b := range op.Policy.Bindings {
		var schema Node
		if ptr, body := strings.CutPrefix(target, "body#"); body {
			if op.Policy.RequestBody != nil {
				return fmt.Errorf("native and JSON body bindings cannot be combined")
			}
			bodyTargets[ptr] = true
			schema, err = c.field(jsonBody(op.RequestBody), ptr)
			if err != nil {
				return err
			}
		} else {
			param := op.Parameters[target]
			if param.str("in") == "header" && strings.EqualFold(param.str("name"), "X-Atlassian-Token") {
				value, _ := parseJSON(b.Const)
				if p := op.Policy.RequestBody; p == nil || p.MediaType != multipartMedia || value != "no-check" {
					return fmt.Errorf("X-Atlassian-Token requires the multipart constant no-check")
				}
			}
			schema = param.Child("schema")
		}
		if schema.Value == nil {
			return fmt.Errorf("unknown binding target or missing schema %q", target)
		}
		compiled, err := c.docs.CompileSchema(schema)
		if err != nil {
			return err
		}
		if b.Const != nil {
			v, err := parseJSON(b.Const)
			if err != nil {
				return err
			}
			if err = compiled.Validate(v); err != nil {
				return fmt.Errorf("constant for %s: %w", target, err)
			}
		}
		if b.FromResource != nil {
			if _, err = c.field(op.ResourceSchema, *b.FromResource); err != nil {
				return err
			}
		}
	}
	for key := range op.Parameters {
		if poll := op.Policy.Poll; poll != nil && key == "path."+poll.PathParameter {
			if _, bound := op.Policy.Bindings[key]; bound {
				return fmt.Errorf("the worker binds the polling path parameter")
			}
			continue
		}
		if page := op.Policy.Pagination; page != nil && key == "query."+page.Query {
			n := op.Parameters[key]
			if _, bound := op.Policy.Bindings[key]; bound || op.Method != "GET" || !page.validParameter(n) {
				return fmt.Errorf("pagination requires a dedicated query parameter of the declared type")
			}
			continue
		}
		if _, ok := op.Policy.Bindings[key]; !ok {
			return fmt.Errorf("unbound parameter %q", key)
		}
	}
	if op.RequestBody.object()["required"] == true && len(bodyTargets) == 0 && op.Policy.RequestBody == nil {
		return fmt.Errorf("required request body has no binding")
	}
	for ptr := range bodyTargets {
		for ancestor := ptr; ancestor != ""; {
			ancestor = ancestor[:strings.LastIndexByte(ancestor, '/')]
			if bodyTargets[ancestor] {
				return fmt.Errorf("overlapping body bindings at %q and %q", ancestor, ptr)
			}
		}
	}
	return nil
}

func (c *contract) checkProjection(op *Operation, status string, projection Projection) error {
	var err error
	response := op.Responses[status]
	if response.Value == nil {
		return fmt.Errorf("undeclared response status %s", status)
	}
	provider := jsonBody(response)
	if provider.Value == nil {
		return fmt.Errorf("response %s needs an application/json schema", status)
	}
	if _, err = c.docs.CompileSchema(provider); err != nil {
		return err
	}
	public, err := c.closedSchema(projection.PublicSchema)
	if err != nil {
		return err
	}
	for key, ptr := range projection.Select {
		if _, err = c.field(public, "/"+escape(key)); err != nil {
			return err
		}
		if _, err = c.field(provider, ptr); err != nil {
			return err
		}
	}
	shape, err := c.docs.dereference(public)
	if err != nil {
		return err
	}
	required, _ := shape.object()["required"].([]any)
	for _, key := range required {
		if _, ok := projection.Select[key.(string)]; !ok {
			return fmt.Errorf("missing projection for %q", key)
		}
	}
	if page := op.Policy.Pagination; page != nil {
		for _, ptr := range []string{page.Next, page.Offset, page.Total, page.Last} {
			if ptr != "" {
				if _, err = c.field(provider, ptr); err != nil {
					return err
				}
			}
		}
		if _, ok := projection.Select[page.Items]; !ok {
			return fmt.Errorf("pagination needs selected provider rows")
		}
		items, err := c.field(public, "/"+escape(page.Items))
		if err != nil {
			return err
		}
		shape, err := c.docs.dereference(items)
		if err != nil || shape.str("type") != "array" {
			return fmt.Errorf("pagination requires a public array")
		}
	}
	if err := c.checkRowFilters(op, provider, projection); err != nil {
		return err
	}
	for _, check := range projection.RequireEachEqual {
		items, err := c.field(provider, check.Items)
		if err != nil {
			return err
		}
		shape, err := c.docs.dereference(items)
		if err != nil || shape.str("type") != "array" {
			return fmt.Errorf("row check requires an array")
		}
		if _, err = c.field(shape.Child("items"), check.Field); err != nil {
			return err
		}
		if _, err = c.field(op.ResourceSchema, check.Resource); err != nil {
			return err
		}
	}
	var checks []Equality
	for _, test := range projection.RequireText {
		checks = append(checks, test.Equality)
	}
	for _, eq := range projection.RequireEqual {
		if eq.When != nil {
			if _, err := c.field(provider, eq.When.Body); err != nil {
				return err
			}
		}
		checks = append(checks, eq.Equality)
	}
	for _, eq := range checks {
		if _, err = c.field(provider, eq.Body); err != nil {
			return err
		}
		if _, err = c.field(op.ResourceSchema, eq.Resource); err != nil {
			return err
		}
	}
	return nil
}

func permitsScheme(n Node, scheme string) bool {
	alternatives, _ := n.Value.([]any)
	if scheme == "" && len(alternatives) == 0 {
		return true
	}
	return slices.ContainsFunc(alternatives, func(v any) bool {
		req, _ := v.(map[string]any)
		if scheme == "" {
			return len(req) == 0
		}
		_, ok := req[scheme]
		return ok && len(req) == 1
	})
}
