package httpbroker

import (
	"bytes"
	"encoding/base64"
	"encoding/xml"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	xmlMedia       = "text/xml"
	binaryMedia    = "application/octet-stream"
	multipartMedia = "multipart/form-data"
)

type NativeBody struct {
	MediaType            string     `json:"mediaType"`
	MaxBytes             int        `json:"maxBytes"`
	Base64FromParameters string     `json:"base64urlFromParameters"`
	SHA256FromResource   string     `json:"sha256FromResource"`
	FilenameFromResource string     `json:"filenameFromResource,omitempty"`
	XMLReport            *XMLReport `json:"xmlReport,omitempty"`
	XMLRoots             []string   `json:"xmlRoots,omitempty"`
}

type ByteResponse struct {
	MediaType string `json:"mediaType"`
	MaxBytes  int    `json:"maxBytes"`
}

func mediaSchema(message Node, media string) Node {
	return message.Child("content").Child(media).Child("schema")
}

func (c *contract) checkNativeBody(op *Operation, p *NativeBody) error {
	if op.Method != "POST" && op.Method != "PUT" && op.Method != "PATCH" {
		return fmt.Errorf("native body requires a writing method")
	}
	if (p.MediaType == multipartMedia) != (p.FilenameFromResource != "") ||
		(p.MediaType == xmlMedia) != (len(p.XMLRoots) > 0) {
		return fmt.Errorf("multipart needs a filename and XML needs approved roots")
	}
	for _, ptr := range []string{p.SHA256FromResource, p.FilenameFromResource} {
		if ptr != "" {
			if _, err := c.field(op.ResourceSchema, ptr); err != nil {
				return err
			}
		}
	}
	schema := mediaSchema(op.RequestBody, p.MediaType)
	if schema.Value == nil {
		return fmt.Errorf("missing %s request schema", p.MediaType)
	}
	if _, err := c.docs.CompileSchema(schema); err != nil {
		return fmt.Errorf("missing or invalid %s request schema", p.MediaType)
	}
	shape, err := c.docs.dereference(schema)
	if err == nil && p.MediaType == multipartMedia {
		if shape.str("type") != "object" || len(shape.Child("properties").object()) != 1 {
			return fmt.Errorf("multipart requires one file part")
		}
		shape, err = c.docs.dereference(shape.Child("properties").Child("file"))
	}
	if err != nil || shape.str("type") != "string" || p.MediaType != xmlMedia && shape.str("format") != "binary" {
		return fmt.Errorf("incompatible %s request schema", p.MediaType)
	}
	return c.checkXMLReport(op, p)
}

func (p *NativeBody) grantValid(resource map[string]any) bool {
	v, _ := at(resource, p.SHA256FromResource)
	hash, _ := v.(string)
	if !sha256hex.MatchString(hash) {
		return false
	}
	if p.MediaType == multipartMedia {
		v, _ := at(resource, p.FilenameFromResource)
		name, _ := v.(string)
		return name != "" && len(name) <= 255 && name != "." && name != ".." &&
			!strings.ContainsAny(name, "/\\") && strings.IndexFunc(name, unicode.IsControl) < 0
	}
	return true
}

func (op *Operation) nativeBody(in call, g Grant) ([]byte, string, error) {
	p := op.Policy.RequestBody
	v, _ := at(in.parameters, p.Base64FromParameters)
	encoded, ok := v.(string)
	codec := base64.RawURLEncoding.Strict()
	if !ok || len(encoded) > codec.EncodedLen(p.MaxBytes) {
		return nil, "", invalid
	}
	if allowed, restricted := g.ParameterValues[p.Base64FromParameters]; restricted && !slices.ContainsFunc(allowed, func(v any) bool { return v == encoded }) {
		return nil, "", denied
	}
	raw, err := codec.DecodeString(encoded)
	if err != nil || len(raw) > p.MaxBytes || codec.EncodeToString(raw) != encoded {
		return nil, "", invalid
	}
	want, _ := at(in.resource, p.SHA256FromResource)
	if digest(raw) != want {
		return nil, "", denied
	}
	schema := mediaSchema(op.RequestBody, p.MediaType)
	if p.MediaType == multipartMedia {
		if !op.validates(schema, map[string]any{"file": string(raw)}) {
			return nil, "", invalid
		}
		name, _ := at(in.resource, p.FilenameFromResource)
		var out bytes.Buffer
		writer := multipart.NewWriter(&out)
		part, err := writer.CreateFormFile("file", name.(string))
		if err != nil {
			return nil, "", invalid
		}
		if _, err = part.Write(raw); err != nil || writer.Close() != nil || out.Len() > maxRequest {
			return nil, "", invalid
		}
		return out.Bytes(), writer.FormDataContentType(), nil
	}
	if !op.validates(schema, string(raw)) || p.MediaType == xmlMedia && !validXML(raw, p.XMLRoots) {
		return nil, "", invalid
	}
	if p.XMLReport != nil {
		if err := p.XMLReport.check(raw, in.resource); err != nil {
			return nil, "", err
		}
	}
	return raw, p.MediaType, nil
}

// Inspect the approved document without reserializing the bytes sent to the provider.
func validXML(raw []byte, roots []string) bool {
	if !utf8.Valid(raw) {
		return false
	}
	d := xml.NewDecoder(bytes.NewReader(bytes.TrimPrefix(raw, []byte{0xef, 0xbb, 0xbf})))
	depth, seen := 0, false
	for {
		token, err := d.Token()
		if err != nil {
			return err == io.EOF && seen && depth == 0
		}
		switch v := token.(type) {
		case xml.StartElement:
			if depth >= 128 || depth == 0 && (seen || !slices.Contains(roots, v.Name.Local)) {
				return false
			}
			seen = true
			depth++
		case xml.EndElement:
			depth--
		case xml.CharData:
			if depth == 0 && len(bytes.TrimSpace(v)) != 0 {
				return false
			}
		case xml.Directive:
			return false
		}
	}
}

func (c *contract) checkWireResponse(op *Operation, status string, p Projection) error {
	response := op.Responses[status]
	if response.Value == nil || status[0] != '2' || op.Policy.Pagination != nil {
		return fmt.Errorf("wire response needs a declared non-paged success")
	}
	if p.Bytes == nil {
		if len(response.Child("content").object()) != 0 {
			return fmt.Errorf("empty response %s declares content", status)
		}
		return nil
	}
	if status != "200" || op.Method != "GET" {
		return fmt.Errorf("byte response requires a GET with status 200")
	}
	schema := mediaSchema(response, p.Bytes.MediaType)
	shape, err := c.docs.dereference(schema)
	if err != nil || shape.str("type") != "string" || p.Bytes.MediaType == binaryMedia && shape.str("format") != "binary" {
		return fmt.Errorf("missing %s response schema", p.Bytes.MediaType)
	}
	_, err = c.docs.CompileSchema(schema)
	return err
}

func readEmpty(resp *http.Response) error {
	defer resp.Body.Close()
	if _, err := readLimited(resp.Body, 0); err != nil {
		return upstream
	}
	return nil
}

func (s *Session) wireResult(p Projection, resp *http.Response, base *url.URL, op *Operation, g Grant, rev uint64, private []string) (*publicResponse, error) {
	if p.Bytes != nil {
		return op.readBytes(resp, p.Bytes, private)
	}
	if p.FollowUp != "" {
		return s.accepted(resp, base, op, g, rev, private)
	}
	if err := readEmpty(resp); err != nil {
		return nil, err
	}
	return &publicResponse{status: resp.StatusCode, empty: true}, nil
}

func (op *Operation) readBytes(resp *http.Response, p *ByteResponse, secrets []string) (*publicResponse, error) {
	defer resp.Body.Close()
	media, params, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if err != nil || len(resp.Header.Values("Content-Type")) != 1 || media != p.MediaType || len(params) != 0 && !(media != binaryMedia && len(params) == 1 && strings.EqualFold(params["charset"], "utf-8")) ||
		!identityEncoding(resp) ||
		resp.Header.Get("Content-Range") != "" || resp.ContentLength > int64(p.MaxBytes) {
		return nil, upstream
	}
	raw, err := readLimited(resp.Body, int64(p.MaxBytes))
	if err != nil || resp.ContentLength >= 0 && resp.ContentLength != int64(len(raw)) || media != binaryMedia && !utf8.Valid(raw) {
		return nil, upstream
	}
	content := string(raw)
	if containsSecret(content, secrets) || !op.validates(mediaSchema(op.Responses["200"], media), content) {
		return nil, upstream
	}
	return &publicResponse{status: http.StatusOK, body: raw, mediaType: media}, nil
}

func identityEncoding(resp *http.Response) bool {
	values := resp.Header.Values("Content-Encoding")
	return !resp.Uncompressed && (len(values) == 0 || len(values) == 1 && strings.EqualFold(values[0], "identity"))
}
