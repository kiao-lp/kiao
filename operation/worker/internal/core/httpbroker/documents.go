// Package httpbroker imports declarative service contracts for the worker.
package httpbroker

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

const (
	manifestFile = "kiao-broker.json"
	maxFile      = 2 << 20
	maxDocuments = 128
	maxTotal     = 16 << 20
)

var filename = regexp.MustCompile(`^[a-zA-Z0-9._/-]+$`)

func digest(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }

func contractDigest(files map[string][]byte) string {
	var names []string
	for name, raw := range files {
		if len(files) == 1 {
			return digest(raw)
		}
		names = append(names, name)
	}
	slices.Sort(names)
	h := sha256.New()
	for _, name := range names {
		fmt.Fprintf(h, "%s  %s\n", digest(files[name]), name)
	}
	return fmt.Sprintf("%x", h.Sum(nil))
}

// Decode once, preserving JSON numbers and rejecting ambiguous object members.
func parseJSON(raw []byte) (any, error) {
	if !utf8.Valid(raw) {
		return nil, fmt.Errorf("invalid UTF-8")
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	value, err := readValue(d, 0)
	if err == nil {
		if _, end := d.Token(); end != io.EOF {
			err = fmt.Errorf("trailing JSON data")
		}
	}
	return value, err
}

func readValue(d *json.Decoder, depth int) (any, error) {
	if depth > 128 {
		return nil, fmt.Errorf("JSON nesting exceeds 128")
	}
	t, err := d.Token()
	if err != nil {
		return nil, err
	}
	switch t {
	case json.Delim('{'):
		m := map[string]any{}
		for d.More() {
			key, err := d.Token()
			if err != nil {
				return nil, err
			}
			name := key.(string)
			if _, exists := m[name]; exists {
				return nil, fmt.Errorf("duplicate JSON member %q", name)
			}
			m[name], err = readValue(d, depth+1)
			if err != nil {
				return nil, err
			}
		}
		_, err = d.Token()
		return m, err
	case json.Delim('['):
		a := []any{}
		for d.More() {
			v, err := readValue(d, depth+1)
			if err != nil {
				return nil, err
			}
			a = append(a, v)
		}
		_, err = d.Token()
		return a, err
	default:
		return t, nil
	}
}

func validDocument(name string) bool {
	return fs.ValidPath(name) && filename.MatchString(name) && path.Ext(name) == ".json" && name != manifestFile
}

func splitPointer(ptr string) ([]string, error) {
	if ptr == "" {
		return nil, nil
	}
	if !strings.HasPrefix(ptr, "/") {
		return nil, fmt.Errorf("expected JSON Pointer: %q", ptr)
	}
	parts := strings.Split(ptr[1:], "/")
	for i, part := range parts {
		for j := 0; j < len(part); j++ {
			if part[j] == '~' && (j+1 == len(part) || (part[j+1] != '0' && part[j+1] != '1')) {
				return nil, fmt.Errorf("invalid JSON Pointer escape in %q", ptr)
			}
		}
		parts[i] = strings.ReplaceAll(strings.ReplaceAll(part, "~1", "/"), "~0", "~")
	}
	return parts, nil
}

func escape(s string) string { return strings.ReplaceAll(strings.ReplaceAll(s, "~", "~0"), "/", "~1") }

type Node struct {
	File    string
	Pointer string
	Value   any
}

// Child retains the document and JSON Pointer for a member or array index.
func (n Node) Child(key string) Node {
	var v any
	switch obj := n.Value.(type) {
	case map[string]any:
		v = obj[key]
	case []any:
		i, err := strconv.Atoi(key)
		if err == nil && i >= 0 && i < len(obj) && strconv.Itoa(i) == key {
			v = obj[i]
		}
	}
	return Node{n.File, n.Pointer + "/" + escape(key), v}
}

func (n Node) object() map[string]any { m, _ := n.Value.(map[string]any); return m }
func (n Node) str(key string) string  { s, _ := n.object()[key].(string); return s }

// Documents retains the exact package-local base of every OpenAPI object and schema.
type Documents struct {
	raw      map[string][]byte
	parsed   map[string]any
	read     func(string) ([]byte, error)
	total    int
	compiler *jsonschema.Compiler
}

func newDocuments(read func(string) ([]byte, error)) *Documents {
	c := jsonschema.NewCompiler()
	c.DefaultDraft(jsonschema.Draft2020)
	c.UseLoader(jsonschema.SchemeURLLoader{})
	c.AssertFormat()
	return &Documents{raw: map[string][]byte{}, parsed: map[string]any{}, read: read, compiler: c}
}

const baseURI = "https://package.invalid/"

func (d *Documents) document(name string) (Node, error) {
	if !validDocument(name) {
		return Node{}, fmt.Errorf("invalid contract path %q", name)
	}
	if value, ok := d.parsed[name]; ok {
		return Node{name, "", value}, nil
	}
	if len(d.raw) >= maxDocuments {
		return Node{}, fmt.Errorf("too many contract documents")
	}
	raw, err := d.read(name)
	if err != nil {
		return Node{}, err
	}
	d.total += len(raw)
	if len(raw) > maxFile || d.total > maxTotal {
		return Node{}, fmt.Errorf("contract exceeds size limit")
	}
	value, err := parseJSON(raw)
	if err != nil {
		return Node{}, fmt.Errorf("%s: %w", name, err)
	}
	d.raw[name], d.parsed[name] = raw, value
	if err = d.compiler.AddResource(baseURI+name, value); err != nil {
		return Node{}, err
	}
	if err = d.scan(name, value); err != nil {
		return Node{}, fmt.Errorf("%s: %w", name, err)
	}
	return Node{name, "", value}, nil
}

// Resolve accepts package-relative JSON documents and RFC 6901 URI fragments.
func (d *Documents) Resolve(from, ref string) (Node, error) {
	name, fragment, _ := strings.Cut(ref, "#")
	if name != "" {
		if strings.HasPrefix(name, "/") || !filename.MatchString(name) || path.Ext(name) != ".json" {
			return Node{}, fmt.Errorf("non-local document reference %q", ref)
		}
		name = path.Join(path.Dir(from), name)
	} else {
		name = from
	}
	ptr, err := url.PathUnescape(fragment)
	if err != nil {
		return Node{}, err
	}
	parts, err := splitPointer(ptr)
	if err != nil {
		return Node{}, err
	}
	n, err := d.document(name)
	if err != nil {
		return Node{}, err
	}
	for _, key := range parts {
		n = n.Child(key)
	}
	if n.Value == nil {
		return Node{}, fmt.Errorf("unresolved reference %s#%s", name, ptr)
	}
	return n, nil
}

func (d *Documents) scan(file string, v any) error {
	switch value := v.(type) {
	case map[string]any:
		for key, child := range value {
			switch key {
			case "$ref", "operationRef":
				ref, ok := child.(string)
				if !ok || ref == "" {
					return fmt.Errorf("invalid %s", key)
				}
				if _, err := d.Resolve(file, ref); err != nil {
					return err
				}
			case "$id", "$dynamicRef", "$anchor", "$dynamicAnchor", "externalValue":
				return fmt.Errorf("%s is outside the local JSON Pointer profile", key)
			case "$schema", "jsonSchemaDialect":
				if child != "https://json-schema.org/draft/2020-12/schema" {
					return fmt.Errorf("unsupported schema dialect %v", child)
				}
			}
			if err := d.scan(file, child); err != nil {
				return err
			}
		}
	case []any:
		for _, child := range value {
			if err := d.scan(file, child); err != nil {
				return err
			}
		}
	}
	return nil
}

func (d *Documents) dereference(n Node) (Node, error) {
	seen := map[string]bool{}
	for n.str("$ref") != "" {
		key := n.File + "#" + n.Pointer
		if seen[key] {
			return Node{}, fmt.Errorf("cyclic object reference %s", key)
		}
		seen[key] = true
		var err error
		n, err = d.Resolve(n.File, n.str("$ref"))
		if err != nil {
			return Node{}, err
		}
	}
	return n, nil
}

func (d *Documents) CompileSchema(n Node) (*jsonschema.Schema, error) {
	return d.compiler.Compile(baseURI + n.File + (&url.URL{Fragment: n.Pointer}).String())
}
