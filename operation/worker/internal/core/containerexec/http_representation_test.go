package containerexec

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/httpbroker"
)

func wireDigest(data []byte) string {
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func wirePayload(data []byte) wireObject {
	return wireObject{"payload": base64.RawURLEncoding.EncodeToString(data)}
}

func TestHTTPEmptyAcknowledgement(t *testing.T) {
	for _, status := range []int{200, 201, 204} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			var writes atomic.Int32
			f := newWireFixture(t, "jira", func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "POST" || r.URL.Path != "/issue/QA-1/transitions" || r.Header.Get("Authorization") != "Bearer "+wireBearer {
					t.Error("incorrect mutation")
				}
				writes.Add(1)
				w.Header().Set("Set-Cookie", "owner-cookie")
				w.WriteHeader(status)
			})
			resource := wireObject{"key": "QA-1"}
			id := "jira.issue.transition"
			op, p := f.operation("POST", "/issue/{key}/transitions", id, resource)
			op["parameters"] = []any{wireParam("path", "key")}
			p["bindings"] = wireObject{"path.key": wireObject{"fromResource": "/key"}}
			code := fmt.Sprint(status)
			op["responses"] = wireObject{code: wireObject{"description": "Transition applied"}}
			p["response"] = wireObject{code: wireObject{"empty": true}}
			f.approve()
			client := f.channel()
			f.invoke(client, id, wireObject{"key": "OTHER-1"}, nil, 403)
			if got := f.invoke(client, id, resource, nil, status); len(got) != 0 || writes.Load() != 1 {
				t.Fatal("expected one applied transition and zero response bytes")
			}
		})
	}
}

func declareUpload(op, policy wireObject, media string, schema wireObject, maxBytes int) wireObject {
	op["requestBody"] = wireObject{"required": true, "content": content(media, schema)}
	body := wireObject{"mediaType": media, "base64urlFromParameters": "/payload", "sha256FromResource": "/sha256", "maxBytes": maxBytes}
	policy["requestBody"] = body
	return body
}

func TestHTTPXMLByteTransport(t *testing.T) {
	roots := map[string]string{"junit": "testsuite", "nunit": "test-run", "xunit": "assemblies", "testng": "testng-results", "robot": "robot"}
	reports := map[string][]byte{}
	for format, root := range roots {
		reports[format] = []byte(fmt.Sprintf("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n<%s xmlns=\"urn:report\" name=\"é\">&#65;</%s>\r\n", root, root))
	}
	var imports atomic.Int32
	f := newWireFixture(t, "reports", func(w http.ResponseWriter, r *http.Request) {
		format := strings.TrimPrefix(r.URL.Path, "/reports/")
		got, err := io.ReadAll(r.Body)
		if err != nil || r.Method != "POST" || r.Header.Get("Content-Type") != "text/xml" || r.URL.RawQuery != "projectKey=QA" ||
			reports[format] == nil || !bytes.Equal(got, reports[format]) {
			t.Error("XML request differs from the approved report")
		}
		imports.Add(1)
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"value":"QA-31","private":"issuer-only"}`)
	})
	for format, root := range roots {
		op, p := f.operation("POST", "/reports/"+format, "reports.import_"+format,
			wireObject{"project": "QA", "sha256": wireDigest(reports[format])})
		op["parameters"] = []any{wireParam("query", "projectKey")}
		p["bindings"] = wireObject{"query.projectKey": wireObject{"fromResource": "/project"}}
		body := declareUpload(op, p, "text/xml", wireObject{"type": "string", "maxLength": 32768}, 256)
		body["xmlRoots"] = []string{root}
	}
	id := "reports.import_junit"
	invalidReports := [][]byte{[]byte("<robot/>"), []byte("<testsuite>"), []byte("<testsuite/><testsuite/>"), []byte("<!DOCTYPE testsuite><testsuite/>"), bytes.Repeat([]byte{'x'}, 257)}
	for _, raw := range invalidReports {
		f.grants = append(f.grants, httpbroker.Grant{OperationID: id, Connection: "reports", Resource: wireObject{"project": "QA", "sha256": wireDigest(raw)}})
	}
	f.approve()
	client := f.channel()
	for format := range roots {
		t.Run(format, func(t *testing.T) {
			resource := wireObject{"project": "QA", "sha256": wireDigest(reports[format])}
			got := f.invoke(client, "reports.import_"+format, resource, wirePayload(reports[format]), 200)
			if string(got) != `{"value":"QA-31"}` {
				t.Fatal("unexpected import projection")
			}
		})
	}
	for _, raw := range invalidReports {
		f.invoke(client, id, wireObject{"project": "QA", "sha256": wireDigest(raw)}, wirePayload(raw), 400)
	}
	resource := wireObject{"project": "QA", "sha256": wireDigest(reports["junit"])}
	f.invoke(client, id, resource, wirePayload([]byte("<testsuite/>")), 403)
	f.invoke(client, id, resource, wireObject{"payload": "non-canonical=="}, 400)
	if imports.Load() != 5 {
		t.Fatal("expected one provider import per format")
	}
}

func TestHTTPMultipartAndBinaryRequests(t *testing.T) {
	file := []byte{0xff, 0xff, 0, 0x0d, 0x0a, 0xc3, 0xa9}
	binarySchema := wireObject{"type": "string", "format": "binary"}
	for _, service := range []string{"jira", "sharepoint"} {
		t.Run(service, func(t *testing.T) {
			var writes atomic.Int32
			f := newWireFixture(t, service, func(w http.ResponseWriter, r *http.Request) {
				var got []byte
				var err error
				if service == "jira" {
					if r.Method != "POST" || r.Header.Get("X-Atlassian-Token") != "no-check" || r.URL.Path != "/rest/api/3/issue/QA-1/attachments" {
						t.Error("incorrect Jira headers or destination")
					}
					reader, err := r.MultipartReader()
					if err != nil {
						t.Error(err)
						return
					}
					part, err := reader.NextPart()
					if err != nil {
						t.Error(err)
						return
					}
					if part.FormName() != "file" || part.FileName() != "résumé 1.bin" || part.Header.Get("Content-Type") != "application/octet-stream" {
						t.Error("incorrect multipart metadata")
					}
					got, err = io.ReadAll(part)
					if err != nil {
						t.Error(err)
						return
					}
					if _, end := reader.NextPart(); end != io.EOF {
						t.Error("unexpected additional part")
					}
				} else {
					if r.Method != "PUT" || r.Header.Get("Content-Type") != "application/octet-stream" || r.Header.Get("If-Match") != "\"v3\"" ||
						r.URL.Path != "/v1.0/drives/drive/items/file/content" {
						t.Error("incorrect Graph request")
					}
					got, err = io.ReadAll(r.Body)
				}
				if err != nil || !bytes.Equal(got, file) {
					t.Error("uploaded bytes changed")
				}
				writes.Add(1)
				w.Header().Set("Content-Type", "application/json")
				io.WriteString(w, `{"value":"saved"}`)
			})
			res := wireObject{"sha256": wireDigest(file)}
			var id string
			if service == "jira" {
				id = "jira.attachment.upload"
				res["filename"] = "résumé 1.bin"
				op, p := f.operation("POST", "/rest/api/3/issue/QA-1/attachments", id, res)
				op["parameters"] = []any{wireParam("header", "X-Atlassian-Token")}
				p["bindings"] = wireObject{"header.X-Atlassian-Token": wireObject{"const": "no-check"}}
				body := declareUpload(op, p, "multipart/form-data", wireObject{"type": "object", "properties": wireObject{"file": binarySchema}, "required": []string{"file"}}, 64)
				body["filenameFromResource"] = "/filename"
			} else {
				id = "sharepoint.file.replace"
				res["etag"] = "\"v3\""
				op, p := f.operation("PUT", "/v1.0/drives/drive/items/file/content", id, res)
				op["parameters"] = []any{wireParam("header", "If-Match")}
				p["bindings"] = wireObject{"header.If-Match": wireObject{"fromResource": "/etag"}}
				declareUpload(op, p, "application/octet-stream", binarySchema, 64)
			}
			f.approve()
			client := f.channel()
			if string(f.invoke(client, id, res, wirePayload(file), 200)) != `{"value":"saved"}` {
				t.Fatal("unexpected result")
			}
			f.invoke(client, id, res, wirePayload([]byte{1}), 403)
			f.invoke(client, id, res, wirePayload(make([]byte, 65)), 400)
			if writes.Load() != 1 {
				t.Fatal("unapproved bytes reached provider")
			}
		})
	}
}
