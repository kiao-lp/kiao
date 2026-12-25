package services

import (
	"cmp"
	"context"
	"image"
	"math"
	"slices"

	"kiao/hybridflow-store/core/entities"
)

// Canvas coordinates exclude the Dashboard's viewport margin and zoom.
type GeometryScope struct {
	Cards           []string       `json:"cards,omitempty"`
	Workflow        string         `json:"workflow,omitempty"`
	MeasuredHeights map[string]int `json:"measuredHeights,omitempty"`
}

type GeometryRequest struct {
	GeometryScope
	Proposed      map[string]entities.Spot `json:"proposed,omitempty"`
	ProposedSizes map[string]entities.Size `json:"proposedSizes,omitempty"`
}

type CanvasRect struct {
	X int `json:"x"`
	Y int `json:"y"`
	W int `json:"w"`
	H int `json:"h"`
}

func canvasRect(r image.Rectangle) *CanvasRect {
	if r.Empty() {
		return nil
	}
	return &CanvasRect{r.Min.X, r.Min.Y, r.Dx(), r.Dy()}
}

type CardGeometry struct {
	ID           string         `json:"id"`
	Revision     int64          `json:"revision"`
	Spot         *entities.Spot `json:"spot"`
	W            int            `json:"w"`
	H            int            `json:"h"`
	MinW         int            `json:"minW"`
	MinH         int            `json:"minH"`
	HeightSource string         `json:"heightSource"`
}

func (c CardGeometry) box() image.Rectangle {
	if c.Spot == nil {
		return image.Rectangle{}
	}
	return image.Rect(c.Spot.X, c.Spot.Y, c.Spot.X+c.W, c.Spot.Y+c.H)
}

// Match Dashboard's cardSizeOf and nominalHeightOf, including legacy undersized cards.
func measureCard(n *entities.FlowNode, measured int) CardGeometry {
	width, nominal, minW, minH := 221, 108, 160, 64
	switch n.Type {
	case entities.FlowNodeNote:
		minW, minH = 120, 48
	case entities.FlowNodeValue:
		minW, minH = 140, 56
	case entities.FlowNodeRole:
		width, minW, minH = 160, 96, 92
	case entities.FlowNodeStart, entities.FlowNodeShutdown:
		width, nominal, minW, minH = 160, 116, 96, 96
	case entities.FlowNodeScheduler, entities.FlowNodeHarnessUsage, entities.FlowNodeBitbucketPRStatus, entities.FlowNodeBitbucketCommitStatus:
		width, nominal, minW, minH = 160, 116, 110, 110
	case entities.FlowNodeParallelGateway, entities.FlowNodeExclusiveGateway, entities.FlowNodeLimiter:
		width, nominal, minW, minH = 160, 134, 104, 112
	}
	card := CardGeometry{
		ID: n.ID, Revision: n.Revision, Spot: n.Spot, W: width, H: nominal,
		MinW: minW, MinH: minH, HeightSource: "estimated",
	}
	if measured > 0 {
		card.H, card.HeightSource = measured, "measured"
	}
	if n.Size != nil {
		if n.Size.W > 0 {
			card.W = max(minW, n.Size.W)
		}
		if n.Size.H > 0 {
			card.H, card.HeightSource = max(minH, n.Size.H), "stored"
		}
	}
	return card
}

type FrameGeometry struct {
	ID        string      `json:"id"`
	Title     string      `json:"title"`
	Rect      *CanvasRect `json:"rect"`
	Estimated bool        `json:"estimated"`
}

type Overlap struct {
	Kind         string      `json:"kind"` // card-card, frame-frame, or card-frame (card first)
	A            string      `json:"a"`
	B            string      `json:"b"`
	Scope        string      `json:"scope"` // internal or external
	Intersection *CanvasRect `json:"intersection"`
	Area         uint64      `json:"area"`
	Estimated    bool        `json:"estimated"`
}

type FreeSpace struct {
	Area      uint64  `json:"area"`
	Percent   float64 `json:"percent"`
	Estimated bool    `json:"estimated"`
}

type GeometryReport struct {
	Cards           []CardGeometry  `json:"cards"`
	Unplaced        []string        `json:"unplaced"`
	Bounds          *CanvasRect     `json:"bounds"`
	BoundsEstimated bool            `json:"boundsEstimated"`
	Frames          []FrameGeometry `json:"frames"`
	Overlaps        []Overlap       `json:"overlaps"`
	FreeSpace       FreeSpace       `json:"freeSpace"`
	// Includes external obstacles whose estimated heights can change the collision list.
	EstimatedCards []string `json:"estimatedCards"`
}

type GeometryComparison struct {
	Before GeometryReport  `json:"before"`
	After  *GeometryReport `json:"after,omitempty"`
}

type boardGeometry struct {
	board    *entities.BoardContents
	cards    map[string]CardGeometry
	selected map[string]bool
	workflow string
}

func (b *Boards) geometryScope(ctx context.Context, handle string, scope GeometryScope) (*boardGeometry, error) {
	board, err := b.Contents(ctx, handle)
	if err != nil {
		return nil, err
	}
	if scope.Workflow != "" && scope.Cards != nil {
		return nil, entities.Invalidf("choose either a workflow or a card list")
	}
	if scope.Workflow != "" && !slices.ContainsFunc(board.Workflows, func(w entities.Workflow) bool { return w.ID == scope.Workflow }) {
		return nil, entities.NotFoundf("workflow %s", scope.Workflow)
	}
	g := &boardGeometry{board, map[string]CardGeometry{}, map[string]bool{}, scope.Workflow}
	for i := range board.FlowNodes {
		n := &board.FlowNodes[i]
		if n.Archived {
			continue
		}
		g.cards[n.ID] = measureCard(n, scope.MeasuredHeights[n.ID])
		if scope.Cards == nil && (scope.Workflow == "" || n.WorkflowID == scope.Workflow) {
			g.selected[n.ID] = true
		}
	}
	for _, id := range scope.Cards {
		if _, ok := g.cards[id]; !ok {
			return nil, entities.Invalidf("Incompatible selection — card is missing or archived (%s)", id)
		}
		if g.selected[id] {
			return nil, entities.Invalidf("Incompatible selection — duplicate card (%s)", id)
		}
		g.selected[id] = true
	}
	for id, h := range scope.MeasuredHeights {
		if _, ok := g.cards[id]; !ok || h < 1 || h > math.MaxInt32 {
			return nil, entities.Invalidf("invalid rendered height for card %s", id)
		}
	}
	return g, nil
}

func validPoint(p entities.Spot) bool {
	return p.X >= 0 && p.Y >= 0 && p.X <= math.MaxInt32 && p.Y <= math.MaxInt32
}

func (b *Boards) Geometry(ctx context.Context, handle string, req GeometryRequest) (*GeometryComparison, error) {
	g, err := b.geometryScope(ctx, handle, req.GeometryScope)
	if err != nil {
		return nil, err
	}
	result := &GeometryComparison{Before: g.report(nil)}
	if req.Proposed == nil && req.ProposedSizes == nil {
		return result, nil
	}
	for id, p := range req.Proposed {
		if !g.selected[id] || !validPoint(p) {
			return nil, entities.Invalidf("invalid proposed position or unselected card %s", id)
		}
	}
	if err := g.previewSizes(req.ProposedSizes); err != nil {
		return nil, err
	}
	after := g.report(req.Proposed)
	result.After = &after
	return result, nil
}

func (g *boardGeometry) previewSizes(sizes map[string]entities.Size) error {
	if len(sizes) == 0 {
		return nil
	}
	for id, size := range sizes {
		if !g.selected[id] {
			return entities.Invalidf("proposed size for unselected card %s", id)
		}
		if err := size.ValidateForCard(id); err != nil {
			return err
		}
	}
	for i := range g.board.FlowNodes {
		size, ok := sizes[g.board.FlowNodes[i].ID]
		if !ok {
			continue
		}
		n := g.board.FlowNodes[i]
		before := g.cards[n.ID]
		n.Size = &size
		after := measureCard(&n, 0)
		// A new width can reflow text or a diagram and invalidate its measured height.
		if size.H > 0 {
			after.HeightSource = "proposed"
		} else if before.HeightSource == "measured" && after.W == before.W {
			after.H, after.HeightSource = before.H, "measured"
		}
		g.cards[n.ID] = after
	}
	return nil
}

type geometryElement struct {
	id, kind, workflow  string
	box                 image.Rectangle
	selected, estimated bool
}

func (g *boardGeometry) report(proposed map[string]entities.Spot) GeometryReport {
	r := GeometryReport{Cards: []CardGeometry{}, Frames: []FrameGeometry{}, Unplaced: []string{}, EstimatedCards: []string{}}
	var envelope image.Rectangle
	var members []image.Rectangle
	var elements []geometryElement
	groups := map[string]geometryElement{}
	for _, n := range g.board.FlowNodes {
		c, ok := g.cards[n.ID]
		if !ok {
			continue
		}
		if p, ok := proposed[n.ID]; ok {
			c.Spot = &p
		}
		box, selected, estimated := c.box(), g.selected[n.ID], c.HeightSource == "estimated"
		if estimated && (selected || !box.Empty()) {
			r.EstimatedCards = append(r.EstimatedCards, n.ID)
		}
		if selected {
			r.Cards = append(r.Cards, c)
			if box.Empty() {
				r.Unplaced = append(r.Unplaced, n.ID)
			} else {
				members = append(members, box)
				envelope = envelope.Union(box)
				r.BoundsEstimated = r.BoundsEstimated || estimated
			}
		}
		if !box.Empty() {
			elements = append(elements, geometryElement{n.ID, "card", n.WorkflowID, box, selected, estimated})
		}
		if id := n.WorkflowID; id != "" {
			f := groups[id]
			f.id, f.kind = id, "frame"
			f.box = f.box.Union(box)
			f.selected = f.selected || selected
			f.estimated = f.estimated || (estimated && !box.Empty())
			groups[id] = f
		}
	}
	for _, w := range g.board.Workflows {
		f := groups[w.ID]
		if !f.box.Empty() {
			// The title occupies the 32 px top margin. The sides and bottom use 16 px.
			f.box.Min = f.box.Min.Sub(image.Pt(16, 32))
			f.box.Max = f.box.Max.Add(image.Pt(16, 16))
			elements = append(elements, f)
		}
		if f.selected || g.workflow == w.ID {
			r.Frames = append(r.Frames, FrameGeometry{w.ID, w.Name, canvasRect(f.box), f.estimated})
		}
	}
	r.Overlaps = scopedOverlaps(elements)
	r.Bounds = canvasRect(envelope)
	if total := area(envelope); total != 0 {
		free := total - unionArea(members)
		r.FreeSpace = FreeSpace{free, math.Round(float64(free)/float64(total)*1000) / 10, r.BoundsEstimated}
	}
	return r
}

func scopedOverlaps(elements []geometryElement) []Overlap {
	overlaps := []Overlap{}
	for i, selected := range elements {
		if !selected.selected {
			continue
		}
		for j, other := range elements {
			if other.selected && j <= i {
				continue
			}
			hit := selected.box.Intersect(other.box)
			if hit.Empty() {
				continue
			}
			a, b := selected, other
			if a.kind == "frame" && b.kind == "card" {
				a, b = b, a
			}
			if a.kind == "card" && b.kind == "frame" && a.workflow == b.id {
				continue
			}
			scope := "external"
			if other.selected {
				scope = "internal"
			}
			overlaps = append(overlaps, Overlap{
				Kind: a.kind + "-" + b.kind, A: a.id, B: b.id, Scope: scope,
				Intersection: canvasRect(hit), Area: area(hit), Estimated: a.estimated || b.estimated,
			})
		}
	}
	return overlaps
}

func area(r image.Rectangle) uint64 { return uint64(r.Dx()) * uint64(r.Dy()) }

// Between successive vertical card edges, coverage is the union of the active Y intervals.
func unionArea(boxes []image.Rectangle) uint64 {
	var edges []int
	for _, b := range boxes {
		edges = append(edges, b.Min.X, b.Max.X)
	}
	slices.Sort(edges)
	edges = slices.Compact(edges)
	var total uint64
	for i := 1; i < len(edges); i++ {
		left, right := edges[i-1], edges[i]
		var spans []image.Rectangle
		for _, b := range boxes {
			if b.Min.X <= left && b.Max.X >= right {
				spans = append(spans, b)
			}
		}
		slices.SortFunc(spans, func(a, b image.Rectangle) int { return cmp.Compare(a.Min.Y, b.Min.Y) })
		end, covered := math.MinInt, 0
		for _, b := range spans {
			covered += max(0, b.Max.Y-max(end, b.Min.Y))
			end = max(end, b.Max.Y)
		}
		total += uint64(right-left) * uint64(covered)
	}
	return total
}
