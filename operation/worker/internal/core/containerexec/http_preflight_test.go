package containerexec

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
)

func stringField() wireObject { return wireObject{"type": "string"} }
func objectFields(fields wireObject, required ...string) wireObject {
	schema := wireObject{"type": "object", "properties": fields, "additionalProperties": false}
	if len(required) > 0 {
		schema["required"] = required
	}
	return schema
}
func arrayOf(item wireObject) wireObject { return wireObject{"type": "array", "items": item} }

func jsonProjection(op, policy, provider wireObject, public string, selectFields wireObject) wireObject {
	op["responses"] = wireObject{"200": wireObject{"description": "Checked result", "content": content("application/json", provider)}}
	projection := wireObject{"publicSchema": "openapi.json#/components/schemas/" + public, "select": selectFields}
	policy["response"] = wireObject{"200": projection}
	return projection
}

func bindPath(op, p wireObject, fields ...string) {
	for _, name := range fields {
		params, _ := op["parameters"].([]any)
		op["parameters"] = append(params, wireParam("path", name))
		p["bindings"].(wireObject)["path."+name] = wireObject{"fromResource": "/" + name}
	}
}

func equalField(body, resource string) wireObject {
	return wireObject{"body": body, "resource": resource}
}

func TestHTTPGraphPreflight(t *testing.T) {
	const siteRoute = "/v1.0/sites/{site}"
	const pageRoute = siteRoute + "/pages/{page}/microsoft.graph.sitePage"
	const fileRoute = "/v1.0/drives/{drive}/items/{item}"
	const partRoute = pageRoute + "/webParts/{part}"
	const pagePath = "/v1.0/sites/eng/pages/p1/microsoft.graph.sitePage"
	const filePath = "/v1.0/drives/d1/items/i1"
	const partPath = pagePath + "/webParts/w1"
	const tag = `"v1"`
	fileBytes := []byte{0, 7, 0xff, 13, 10}
	var mode atomic.Value
	mode.Store("")
	var sends, effects atomic.Int32
	var trace []string
	var f *wireFixture
	f = newWireFixture(t, "graph", func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path
		trace = append(trace, r.Method+" "+path)
		w.Header().Set("Content-Type", "application/json")
		version := tag
		if mode.Load() == "stale" {
			version = `"v2"`
		}
		if r.Method == "GET" {
			switch path {
			case "/v1.0/sites/eng":
				id := "eng"
				if mode.Load() == "other-site" {
					id = "finance"
				}
				json.NewEncoder(w).Encode(wireObject{"id": id})
			case "/v1.0/sites/eng/drive":
				id := "d1"
				if mode.Load() == "other-drive" {
					id = "d9"
				}
				json.NewEncoder(w).Encode(wireObject{"id": id})
			case pagePath:
				id, kind := "p1", "#microsoft.graph.sitePage"
				if mode.Load() == "other-page" {
					id = "p9"
				}
				if mode.Load() == "other-page-type" {
					kind = "#microsoft.graph.baseItem"
				}
				json.NewEncoder(w).Encode(wireObject{"id": id, "@odata.type": kind, "eTag": version})
			case partPath:
				id, kind := "w1", "#microsoft.graph.textWebPart"
				if mode.Load() == "other-part" {
					id = "w9"
				}
				if mode.Load() == "standard-part" {
					kind = "#microsoft.graph.standardWebPart"
				}
				json.NewEncoder(w).Encode(wireObject{"id": id, "@odata.type": kind})
			case filePath:
				if mode.Load() == "rotation" {
					f.credential("new-private-wire-token")
				}
				item := wireObject{"id": "i1", "eTag": version, "parentReference": wireObject{"driveId": "d1"}, "file": wireObject{}}
				if mode.Load() == "folder" {
					delete(item, "file")
					item["folder"] = wireObject{}
				}
				if mode.Load() == "other-item" {
					item["id"] = "i9"
				}
				if mode.Load() == "other-parent-drive" {
					item["parentReference"] = wireObject{"driveId": "d9"}
				}
				json.NewEncoder(w).Encode(item)
			case filePath + "/content":
				sends.Add(1)
				w.Header().Set("Content-Type", "application/octet-stream")
				w.Write(fileBytes)
			default:
				t.Errorf("unexpected GET %s", path)
				w.WriteHeader(404)
			}
			return
		}
		sends.Add(1)
		data, _ := io.ReadAll(r.Body)
		switch path {
		case filePath + "/content":
			if r.Method != "PUT" || r.Header.Get("If-Match") != tag || !bytes.Equal(data, fileBytes) {
				t.Error("unbound conditional PUT")
			}
			if mode.Load() == "race-at-provider" {
				w.WriteHeader(412)
				return
			}
		case partPath:
			if r.Method != "PATCH" || string(data) != `{"innerHtml":"reviewed"}` {
				t.Error("incorrect text patch")
			}
		case pagePath:
			if r.Method != "PATCH" || string(data) != `{"title":"reviewed"}` {
				t.Error("incorrect page patch")
			}
		case pagePath + "/publish":
			if r.Method != "POST" || len(data) != 0 {
				t.Error("incorrect publish")
			}
			effects.Add(1)
			w.WriteHeader(204)
			return
		default:
			t.Errorf("unexpected mutation %s", path)
		}
		effects.Add(1)
		io.WriteString(w, `{"value":"updated"}`)
	})
	resource := wireObject{"site": "eng", "drive": "d1", "item": "i1", "page": "p1", "part": "w1", "etag": tag, "sha256": wireDigest(fileBytes)}
	str := stringField()
	checked := func(id, route string, fields []string, schema, selectFields wireObject, public string, eq ...wireObject) {
		op, p := f.operation("GET", route, id, resource)
		bindPath(op, p, fields...)
		pr := jsonProjection(op, p, schema, public, selectFields)
		pr["requireEqual"] = eq
	}
	idSchema := objectFields(wireObject{"id": str}, "id")
	checked("graph.site", siteRoute, []string{"site"}, idSchema, wireObject{"value": "/id"}, "Public", equalField("/id", "/site"))
	checked("graph.drive", siteRoute+"/drive", []string{"site"}, idSchema, wireObject{"value": "/id"}, "Public", equalField("/id", "/drive"))
	checked("graph.page", pageRoute, []string{"site", "page"}, objectFields(wireObject{"id": str, "@odata.type": wireObject{"const": "#microsoft.graph.sitePage"}, "eTag": str}, "id", "@odata.type", "eTag"), wireObject{"etag": "/eTag"}, "Version", equalField("/id", "/page"))
	checked("graph.part", partRoute, []string{"site", "page", "part"}, objectFields(wireObject{"id": str, "@odata.type": wireObject{"const": "#microsoft.graph.textWebPart"}}, "id", "@odata.type"), wireObject{"value": "/id"}, "Public", equalField("/id", "/part"))
	checked("graph.file", fileRoute, []string{"drive", "item"}, objectFields(wireObject{"id": str, "eTag": str, "file": wireObject{"type": "object"}, "parentReference": objectFields(wireObject{"driveId": str}, "driveId")}, "id", "file", "eTag", "parentReference"), wireObject{"etag": "/eTag"}, "Version", equalField("/id", "/item"), equalField("/parentReference/driveId", "/drive"))
	f.grants = nil // Only the enclosing operations are callable from the socket.
	guard := func(id string) wireObject { return wireObject{"operationId": "graph." + id} }
	version := func(id string) wireObject { v := guard(id); v["version"] = equalField("/etag", "/etag"); return v }
	for _, action := range []string{"page.edit", "part.edit", "page.publish", "file.download", "file.replace"} {
		var op, p wireObject
		switch action {
		case "page.edit", "part.edit":
			route := pageRoute
			fields := []string{"site", "page"}
			key := "title"
			checks := []wireObject{guard("site")}
			if action == "part.edit" {
				route = partRoute
				fields = append(fields, "part")
				key = "innerHtml"
				checks = append(checks, guard("part"))
			}
			op, p = f.operation("PATCH", route, action, resource)
			bindPath(op, p, fields...)
			op["requestBody"] = wireObject{"required": true, "content": content("application/json", objectFields(wireObject{key: str}, key))}
			p["bindings"].(wireObject)["body#/"+key] = wireObject{"const": "reviewed"}
			p["preflight"] = append(checks, version("page"))
		case "page.publish":
			op, p = f.operation("POST", pageRoute+"/publish", action, resource)
			bindPath(op, p, "site", "page")
			op["responses"] = wireObject{"204": wireObject{"description": "Submitted"}}
			p["response"] = wireObject{"204": wireObject{"empty": true}}
			p["preflight"] = []wireObject{guard("site"), version("page")}
		case "file.replace", "file.download":
			method := "PUT"
			if action == "file.download" {
				method = "GET"
			}
			op, p = f.operation(method, fileRoute+"/content", action, resource)
			bindPath(op, p, "drive", "item")
			p["preflight"] = []wireObject{guard("site"), guard("drive"), version("file")}
			binary := wireObject{"type": "string", "format": "binary"}
			if method == "GET" {
				op["responses"] = wireObject{"200": wireObject{"description": "File", "content": content("application/octet-stream", binary)}}
				p["response"] = wireObject{"200": wireObject{"bytes": wireObject{"mediaType": "application/octet-stream", "maxBytes": 32}}}
			} else {
				declareUpload(op, p, "application/octet-stream", binary, 32)
				op["parameters"] = append(op["parameters"].([]any), wireParam("header", "If-Match"))
				p["bindings"].(wireObject)["header.If-Match"] = wireObject{"fromResource": "/etag"}
			}
		}
	}
	f.approve(wireObject{"Version": objectFields(wireObject{"etag": str}, "etag")})
	client := f.channel()
	f.invoke(client, "graph.page", resource, nil, 403)
	if len(trace) != 0 {
		t.Fatal("private check accessible from socket")
	}
	for _, row := range []struct {
		action   string
		failures []string
		gets     int
	}{
		{"page.edit", []string{"other-site", "other-page", "other-page-type", "stale"}, 2},
		{"page.publish", []string{"other-site", "other-page", "stale"}, 2},
		{"part.edit", []string{"other-site", "other-page", "other-part", "standard-part", "stale"}, 3},
		{"file.download", []string{"other-site", "other-drive", "other-item", "other-parent-drive", "folder", "stale"}, 3},
		{"file.replace", []string{"other-site", "other-drive", "other-item", "other-parent-drive", "folder", "stale", "race-at-provider", "rotation"}, 3},
	} {
		t.Run(row.action, func(t *testing.T) {
			var params wireObject
			if row.action == "file.replace" {
				params = wirePayload(fileBytes)
			}
			for _, scenario := range row.failures {
				mode.Store(scenario)
				before, e := sends.Load(), effects.Load()
				status := 502
				if scenario == "rotation" {
					status = 403
				}
				if scenario == "stale" || scenario == "race-at-provider" {
					status = 412
				}
				f.invoke(client, row.action, resource, params, status)
				expected := before
				if scenario == "race-at-provider" {
					expected++
				}
				if sends.Load() != expected || effects.Load() != e {
					t.Fatalf("%s dispatched or changed state", scenario)
				}
			}
			mode.Store("")
			trace = nil
			status := 200
			if row.action == "page.publish" {
				status = 204
			}
			out := f.invoke(client, row.action, resource, params, status)
			if len(trace) != row.gets+1 || slices.ContainsFunc(trace[:row.gets], func(s string) bool { return !strings.HasPrefix(s, "GET ") }) {
				t.Fatalf("unexpected check order %v", trace)
			}
			if row.action == "file.download" && !bytes.Equal(out, fileBytes) {
				t.Fatal("file changed")
			}
		})
	}
}

func TestHTTPGraphNamedDrive(t *testing.T) {
	const id = "graph.file.download"
	var moved atomic.Bool
	var files atomic.Int32
	f := newWireFixture(t, "graph", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/sites/engineering/drives":
			if r.URL.Query().Get("$skiptoken") == "" {
				io.WriteString(w, `{"value":[{"id":"another-library"}],"@odata.nextLink":"?%24skiptoken=next-drive-page"}`)
				return
			}
			drive := "archive"
			if moved.Load() {
				drive = "another-site-library"
			}
			json.NewEncoder(w).Encode(wireObject{"value": []wireObject{{"id": drive}}})
		case "/drives/archive/items/file/content":
			files.Add(1)
			w.Header().Set("Content-Type", "application/octet-stream")
			io.WriteString(w, "file bytes")
		default:
			t.Error("foreign drive or file route")
		}
	})
	// One grant entry supplies both the membership test and the drive in the file route.
	res := wireObject{"site": "engineering", "drives": []string{"archive"}, "item": "file"}
	str := stringField()
	drive := objectFields(wireObject{"id": str}, "id")
	op, p := f.operation("GET", "/sites/{site}/drives", "graph.siteDrives", res)
	bindPath(op, p, "site")
	query := wireParam("query", "$skiptoken")
	query["required"] = false
	op["parameters"] = append(op["parameters"].([]any), query)
	pr := jsonProjection(op, p, objectFields(wireObject{"value": arrayOf(drive), "@odata.nextLink": str}, "value"), "Drives", wireObject{"drives": "/value"})
	pr["filterRows"] = wireObject{"drives": wireObject{"allow": "/drives", "fields": wireObject{"/id": ""}}}
	p["pagination"] = wireObject{"items": "drives", "query": "$skiptoken", "next": "/@odata.nextLink", "maxPages": 2}
	f.grants = nil
	op, p = f.operation("GET", "/drives/{drive}/items/{item}/content", id, res)
	bindPath(op, p, "item")
	op["parameters"] = append(op["parameters"].([]any), wireParam("path", "drive"))
	p["bindings"].(wireObject)["path.drive"] = wireObject{"fromResource": "/drives/0"}
	p["preflight"] = []wireObject{{"operationId": "graph.siteDrives"}}
	op["responses"] = wireObject{"200": wireObject{"description": "File bytes", "content": content("application/octet-stream", wireObject{"type": "string", "format": "binary"})}}
	p["response"] = wireObject{"200": wireObject{"bytes": wireObject{"mediaType": "application/octet-stream", "maxBytes": 64}}}
	oneDrive := arrayOf(str)
	oneDrive["minItems"] = 1
	oneDrive["maxItems"] = 1
	matched := arrayOf(drive)
	matched["minItems"] = 1
	matched["maxItems"] = 1
	f.approve(wireObject{"Resource": objectFields(wireObject{"site": str, "drives": oneDrive, "item": str}, "site", "drives", "item"), "Drives": objectFields(wireObject{"drives": matched}, "drives")})
	client := f.channel()
	if b := f.invoke(client, id, res, nil, 200); string(b) != "file bytes" {
		t.Fatal("wrong file")
	}
	moved.Store(true)
	f.invoke(client, id, res, nil, 502)
	if files.Load() != 1 {
		t.Fatal("file read after drive moved")
	}
}
