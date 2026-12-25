package httpapi_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"

	"kiao/hybridflow-store/adapters/httpapi"
	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func geometryCall(t *testing.T, api http.Handler, method, path string, body any, status int) []byte {
	t.Helper()
	data, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	w := call(t, api, method, path, string(data))
	if w.Code != status {
		t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body)
	}
	return w.Body.Bytes()
}

func TestGeometryMeasuresUnionFramesAndProposedPositions(t *testing.T) {
	api, _ := serve(t)
	const path = "/boards/geometry"
	geometryCall(t, api, "POST", "/boards", map[string]string{"name": "Geometry"}, 201)
	group := func(name string) string {
		var w httpapi.WorkflowDto
		if err := json.Unmarshal(geometryCall(t, api, "POST", path+"/workflows", map[string]string{"name": name}, 201), &w); err != nil {
			t.Fatal(err)
		}
		return w.ID
	}
	one, two := group("One"), group("Two")
	a, b, c, d := "00000000-0000-4000-8000-000000000101", "00000000-0000-4000-8000-000000000102", "00000000-0000-4000-8000-000000000103", "00000000-0000-4000-8000-000000000104"
	card := func(id, workflow string, x, y int, height int) map[string]any {
		return map[string]any{"id": id, "title": id, "type": "human", "workflow": workflow, "spot": entities.Spot{X: x, Y: y}, "size": map[string]int{"w": 200, "h": height}}
	}
	geometryCall(t, api, "POST", path+"/flow-nodes", map[string]any{"flowNodes": []any{
		card(a, one, 0, 0, 100), card(b, one, 100, 50, 0), card(c, two, 295, 45, 80), map[string]string{"id": d, "type": "note", "note": "Unplaced"},
	}}, 201)
	compare := func(req map[string]any) services.GeometryComparison {
		t.Helper()
		var report services.GeometryComparison
		if err := json.Unmarshal(geometryCall(t, api, "POST", path+"/geometry", req, 200), &report); err != nil {
			t.Fatal(err)
		}
		return report
	}
	r := compare(map[string]any{"workflow": one, "measuredHeights": map[string]int{b: 100}, "proposed": map[string]entities.Spot{b: {X: 200, Y: 0}}})
	if r.Before.FreeSpace.Area != 10000 || r.Before.FreeSpace.Percent != 22.2 || r.Before.FreeSpace.Estimated ||
		*r.Before.Bounds != (services.CanvasRect{X: 0, Y: 0, W: 300, H: 150}) || *r.Before.Frames[0].Rect != (services.CanvasRect{X: -16, Y: -32, W: 332, H: 198}) {
		t.Fatalf("workflow report: %+v", r.Before)
	}
	kinds := map[string]bool{}
	for _, o := range r.Before.Overlaps {
		kinds[o.Kind] = true
		if o.Kind == "card-card" && o.Scope == "internal" && (o.Area != 5000 || *o.Intersection != (services.CanvasRect{X: 100, Y: 50, W: 100, H: 50})) {
			t.Fatalf("intersection: %+v", o)
		}
	}
	if !kinds["frame-frame"] || !kinds["card-frame"] || !kinds["card-card"] || len(r.Before.Overlaps) != 5 {
		t.Fatalf("overlaps: %+v", r.Before.Overlaps)
	}
	for _, o := range r.After.Overlaps {
		if o.Scope == "internal" && o.Kind == "card-card" {
			t.Fatalf("touching edges: %+v", o)
		}
	}
	if r.After.FreeSpace.Area != 0 {
		t.Fatalf("adjacent cards: %+v", r.After.FreeSpace)
	}
	stored := compare(map[string]any{})
	if !slices.Contains(stored.Before.Unplaced, d) || !stored.Before.FreeSpace.Estimated || !slices.Contains(stored.Before.EstimatedCards, b) {
		t.Fatalf("unplaced or estimated: %+v", stored)
	}
	for _, card := range stored.Before.Cards {
		if card.ID == b && (*card.Spot != (entities.Spot{X: 100, Y: 50}) || card.HeightSource != "estimated") {
			t.Fatalf("preview persisted: %+v", card)
		}
	}
	// Three overlapping rectangles cover a 300 x 150 envelope only once.
	triple := compare(map[string]any{"cards": []string{a, b, c}, "measuredHeights": map[string]int{b: 100}, "proposed": map[string]entities.Spot{c: {X: 50, Y: 20}}})
	if triple.After.FreeSpace.Area != 8500 {
		t.Fatalf("three-card union: %+v", triple.After.FreeSpace)
	}

	// Reflow at a new width invalidates a natural-height measurement. A fixed preview
	// takes the same minimum as Dashboard and retains the original revision for apply.
	sizes := map[string]map[string]int{a: {"w": 160, "h": 48}, b: {"w": 190}}
	preview := compare(map[string]any{"workflow": one, "measuredHeights": map[string]int{b: 100}, "proposedSizes": sizes,
		"proposed": map[string]entities.Spot{b: {X: 160, Y: 0}}})
	cards := map[string]services.CardGeometry{}
	for _, c := range preview.After.Cards {
		cards[c.ID] = c
	}
	if c := cards[a]; c.W != 160 || c.H != c.MinH || c.MinH != 64 || c.MinW != 160 || c.HeightSource != "proposed" || c.Revision != 1 {
		t.Fatalf("fixed size preview: %+v", c)
	}
	if c := cards[b]; c.W != 190 || c.HeightSource != "estimated" || !preview.After.BoundsEstimated || preview.After.Bounds.W != 350 {
		t.Fatalf("reflowed preview: %+v", preview.After)
	}
	sizes = map[string]map[string]int{a: {"w": 200, "h": 0}, b: {"w": 200}}
	auto := compare(map[string]any{"workflow": one, "measuredHeights": map[string]int{a: 100, b: 80}, "proposedSizes": sizes})
	for _, c := range auto.After.Cards {
		if c.ID == a && c.HeightSource != "estimated" || c.ID == b && (c.HeightSource != "measured" || c.H != 80) {
			t.Fatalf("natural height preview: %+v", c)
		}
	}
	if !reflect.DeepEqual(stored.Before, compare(map[string]any{}).Before) {
		t.Fatal("size preview changed the board")
	}
	for _, bad := range []map[string]map[string]int{{c: {"w": 200}}, {a: {"w": 0}}, {a: {"w": 200, "h": -1}}} {
		geometryCall(t, api, "POST", path+"/geometry", map[string]any{"workflow": one, "proposedSizes": bad}, 400)
	}
}

func TestSerpentineHTTPPlanAndAtomicApply(t *testing.T) {
	api, _ := serve(t)
	const path = "/boards/chain"
	geometryCall(t, api, "POST", "/boards", map[string]string{"name": "Chain"}, 201)
	var nodes []map[string]any
	id := func(i int) string { return fmt.Sprintf("00000000-0000-4000-8000-%012d", 100+i) }
	ids := []string{}
	for i := 1; i <= 8; i++ {
		n := map[string]any{"id": id(i), "title": fmt.Sprint(i), "type": "human", "size": map[string]int{"w": 200, "h": 100}, "onSuccess": map[string]string{"flowNode": id(i + 1)}}
		nodes = append(nodes, n)
		ids = append(ids, id(i))
	}
	// One external successor, one obstacle just below it, and one archived obstacle.
	for i, y := range []int{0, 101, 202} {
		nodes = append(nodes, map[string]any{"id": id(9 + i), "type": "human", "title": "Obstacle", "spot": entities.Spot{X: 544, Y: y}, "size": map[string]int{"w": 200, "h": 100}, "archived": i == 2})
	}
	geometryCall(t, api, "POST", path+"/flow-nodes", map[string]any{"flowNodes": nodes}, 201)
	slices.Reverse(ids)
	plan := func(scope map[string]any) services.LayoutPlan {
		t.Helper()
		var p services.LayoutPlan
		if err := json.Unmarshal(geometryCall(t, api, "POST", path+"/layout/plan", scope, 200), &p); err != nil {
			t.Fatal(err)
		}
		return p
	}
	scope := map[string]any{"cards": ids}
	p := plan(scope)
	expected := []entities.Spot{{X: 544, Y: 201}, {X: 272, Y: 201}, {X: 0, Y: 201}, {X: 0, Y: 357}, {X: 272, Y: 357}, {X: 544, Y: 357}, {X: 544, Y: 513}, {X: 272, Y: 513}}
	if len(p.Moves) != 8 || p.Estimated {
		t.Fatalf("plan: %+v", p)
	}
	for i, m := range p.Moves {
		if m.ID != id(i+1) || m.Spot != expected[i] || m.IfMatch != 1 {
			t.Fatalf("step %d: %+v", i, m)
		}
	}
	bad := slices.Clone(p.Moves)
	bad[7].IfMatch++
	geometryCall(t, api, "PATCH", path+"/layout", map[string]any{"moves": bad}, 409)
	if !reflect.DeepEqual(plan(scope).Moves, p.Moves) {
		t.Fatal("partial write after stale revision")
	}
	geometryCall(t, api, "PATCH", path+"/layout", map[string]any{"moves": p.Moves}, 200)
	second := plan(scope)
	if len(second.Moves) != 0 {
		t.Fatal("second layout moved cards")
	}
	noOp := geometryCall(t, api, "PATCH", path+"/layout", map[string]any{"moves": second.Moves}, 200)
	if strings.TrimSpace(string(noOp)) != `{"placed":0}` {
		t.Fatalf("empty apply: %s", noOp)
	}
	geometryCall(t, api, "PATCH", path+"/layout", map[string]any{}, 400)
	request := map[string]any{"cards": ids, "origin": entities.Spot{X: 40, Y: 30}, "columns": 1, "columnGap": 0, "rowGap": 7}
	custom := plan(request)
	if custom.Moves[1].Spot != (entities.Spot{X: 40, Y: 137}) {
		t.Fatalf("custom grid: %+v", custom)
	}
}

func TestSerpentineRejectsIncompatibleSelections(t *testing.T) {
	for _, tc := range []struct {
		cause    string
		edges    [][]int
		involved []int
	}{
		{"branching links", [][]int{{1, 2}, {}, {}}, []int{0, 1, 2}},
		{"converging links", [][]int{{2}, {2}, {}}, []int{0, 1, 2}},
		{"cycle", [][]int{{1}, {0}}, []int{0, 1}},
		{"disconnected chains", [][]int{{1}, {}, {}}, []int{0, 2}},
		{"select at least two cards", [][]int{{}}, []int{0}},
	} {
		t.Run(tc.cause, func(t *testing.T) {
			api, _ := serve(t)
			path := "/boards/invalid"
			geometryCall(t, api, "POST", "/boards", map[string]string{"name": "Invalid"}, 201)
			id := func(i int) string { return fmt.Sprintf("00000000-0000-4000-8000-%012d", 100+i) }
			var nodes []map[string]any
			for i, links := range tc.edges {
				next := []string{}
				for _, j := range links {
					next = append(next, id(j))
				}
				nodes = append(nodes, map[string]any{"id": id(i), "type": "gateway", "title": fmt.Sprint(i), "onSuccess": map[string]any{"flowNodes": next}})
			}
			geometryCall(t, api, "POST", path+"/flow-nodes", map[string]any{"flowNodes": nodes}, 201)
			err := string(geometryCall(t, api, "POST", path+"/layout/plan", map[string]any{}, 400))
			if !strings.Contains(err, "Incompatible selection") || !strings.Contains(err, tc.cause) {
				t.Fatal(err)
			}
			for _, i := range tc.involved {
				if !strings.Contains(err, id(i)) {
					t.Fatal(err)
				}
			}
		})
	}
}

func TestSerpentineCentresMixedSizesOnPartlyPlacedPath(t *testing.T) {
	api, _ := serve(t)
	const path = "/boards/mixed"
	geometryCall(t, api, "POST", "/boards", map[string]string{"name": "Mixed"}, 201)
	ids := []string{}
	for i := range 4 {
		ids = append(ids, fmt.Sprintf("00000000-0000-4000-8000-%012d", 100+i))
	}
	nodes := []map[string]any{}
	for i, size := range []httpapi.SizeDto{{W: 160, H: 70}, {W: 201}, {W: 245, H: 75}, {W: 181, H: 120}} {
		n := map[string]any{"id": ids[i], "type": "human", "title": fmt.Sprint(i), "size": size}
		if i < 3 {
			n["onSuccess"] = map[string]string{"flowNode": ids[i+1]}
		}
		if i == 2 {
			n["spot"] = entities.Spot{X: 30, Y: 40}
		}
		nodes = append(nodes, n)
	}
	geometryCall(t, api, "POST", path+"/flow-nodes", map[string]any{"flowNodes": nodes}, 201)
	scope := map[string]any{"measuredHeights": map[string]int{ids[1]: 101}}
	plan := func() services.LayoutPlan {
		var p services.LayoutPlan
		if err := json.Unmarshal(geometryCall(t, api, "POST", path+"/layout/plan", scope, 200), &p); err != nil {
			t.Fatal(err)
		}
		return p
	}
	p := plan()
	want := []entities.Spot{{X: 357, Y: 55}, {X: 52, Y: 40}, {X: 30, Y: 219}, {X: 347, Y: 197}}
	if p.Estimated || len(p.Moves) != len(want) {
		t.Fatalf("plan: %+v", p)
	}
	for i, m := range p.Moves {
		if m.Spot != want[i] {
			t.Fatalf("step %d: %+v, want %+v", i, m.Spot, want[i])
		}
	}
	geometryCall(t, api, "PATCH", path+"/layout", map[string]any{"moves": p.Moves}, 200)
	if second := plan(); len(second.Moves) != 0 {
		t.Fatalf("shifted origin: %+v", second)
	}
}
