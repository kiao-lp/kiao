package services

import (
	"cmp"
	"context"
	"fmt"
	"image"
	"math"
	"slices"
	"strings"

	"kiao/hybridflow-store/core/entities"
)

type LayoutRequest struct {
	GeometryScope
	Mode      string         `json:"mode,omitempty"`
	Origin    *entities.Spot `json:"origin,omitempty"`
	Columns   *int           `json:"columns,omitempty"`
	ColumnGap *int           `json:"columnGap,omitempty"`
	RowGap    *int           `json:"rowGap,omitempty"`
}

type PositionChange struct {
	ID      string        `json:"id"`
	IfMatch int64         `json:"ifMatch"`
	Spot    entities.Spot `json:"spot"`
}

type LayoutPlan struct {
	Moves     []PositionChange `json:"moves"`
	Geometry  GeometryReport   `json:"geometry"`
	Estimated bool             `json:"estimated"`
}

func (g *boardGeometry) chain() ([]string, error) {
	var ids []string
	names := map[string]string{}
	next, prev := map[string][]string{}, map[string][]string{}
	for _, n := range g.board.FlowNodes {
		if !g.selected[n.ID] {
			continue
		}
		ids = append(ids, n.ID)
		names[n.ID] = n.Title
		for _, target := range n.Successors() {
			if g.selected[target] && !slices.Contains(next[n.ID], target) {
				next[n.ID] = append(next[n.ID], target)
				prev[target] = append(prev[target], n.ID)
			}
		}
	}
	incompatible := func(reason string, affected []string) error {
		labels := make([]string, len(affected))
		for i, id := range affected {
			labels[i] = id
			if names[id] != "" {
				labels[i] = fmt.Sprintf("%s (%s)", names[id], id)
			}
		}
		return entities.Invalidf("Incompatible selection — %s. %s", reason, strings.Join(labels, ", "))
	}
	if len(ids) < 2 {
		return nil, incompatible("select at least two cards", ids)
	}
	var roots []string
	for _, id := range ids {
		if len(next[id]) > 1 {
			return nil, incompatible("branching links", append([]string{id}, next[id]...))
		}
		if len(prev[id]) > 1 {
			return nil, incompatible("converging links", append([]string{id}, prev[id]...))
		}
		if len(prev[id]) == 0 {
			roots = append(roots, id)
		}
	}
	var order []string
	visited := map[string]bool{}
	walk := func(id string) {
		for !visited[id] {
			visited[id] = true
			order = append(order, id)
			if len(next[id]) == 0 {
				break
			}
			id = next[id][0]
		}
	}
	for _, root := range roots {
		walk(root)
	}
	if len(order) != len(ids) {
		for _, id := range ids {
			if !visited[id] {
				start := len(order)
				walk(id)
				return nil, incompatible("cycle", order[start:])
			}
		}
	}
	if len(roots) != 1 {
		return nil, incompatible("disconnected chains", order)
	}
	return order, nil
}

func (b *Boards) PlanLayout(ctx context.Context, handle string, req LayoutRequest) (*LayoutPlan, error) {
	if req.Mode != "" && req.Mode != "serpentine" {
		return nil, entities.Invalidf("unknown layout mode %q", req.Mode)
	}
	g, err := b.geometryScope(ctx, handle, req.GeometryScope)
	if err != nil {
		return nil, err
	}
	order, err := g.chain()
	if err != nil {
		return nil, err
	}
	columns, columnGap, rowGap := int(math.Ceil(math.Sqrt(float64(len(order))))), 72, 56
	if req.Columns != nil {
		columns = min(*req.Columns, len(order))
	}
	if req.ColumnGap != nil {
		columnGap = *req.ColumnGap
	}
	if req.RowGap != nil {
		rowGap = *req.RowGap
	}
	if columns < 1 || columnGap < 0 || rowGap < 0 || columnGap > math.MaxInt32 || rowGap > math.MaxInt32 {
		return nil, entities.Invalidf("layout needs positive columns and nonnegative 32-bit gaps")
	}
	var bounds image.Rectangle
	for _, id := range order {
		bounds = bounds.Union(g.cards[id].box())
	}
	origin := entities.Spot{X: max(0, bounds.Min.X), Y: max(0, bounds.Min.Y)}
	if req.Origin != nil {
		origin = *req.Origin
	}
	if !validPoint(origin) {
		return nil, entities.Invalidf("invalid layout origin")
	}

	columnOf := func(i int) int {
		if i/columns%2 == 0 {
			return columns - 1 - i%columns
		}
		return i % columns
	}
	widths := make([]int, columns)
	heights := make([]int, (len(order)+columns-1)/columns)
	for i, id := range order {
		c, col, row := g.cards[id], columnOf(i), i/columns
		widths[col] = max(widths[col], c.W)
		heights[row] = max(heights[row], c.H)
	}
	starts := func(sizes []int, start, gap int) []int {
		at := make([]int, len(sizes))
		for i, size := range sizes {
			at[i], start = start, start+size+gap
		}
		return at
	}
	x, y := starts(widths, origin.X, columnGap), starts(heights, origin.Y, rowGap)
	spots := make(map[string]entities.Spot, len(order))
	for i, id := range order {
		c, col, row := g.cards[id], columnOf(i), i/columns
		spots[id] = entities.Spot{X: x[col] + (widths[col]-c.W)/2, Y: y[row] + (heights[row]-c.H)/2}
	}
	drop := g.clearance(spots)
	plan := &LayoutPlan{Moves: []PositionChange{}}
	for _, id := range order {
		p, c := spots[id], g.cards[id]
		p.Y += drop
		if !validPoint(p) {
			return nil, entities.Invalidf("layout exceeds canvas coordinates at card %s", id)
		}
		spots[id] = p
		if c.Spot == nil || p != *c.Spot {
			plan.Moves = append(plan.Moves, PositionChange{id, c.Revision, p})
		}
	}
	plan.Geometry = g.report(spots)
	plan.Estimated = len(plan.Geometry.EstimatedCards) != 0
	return plan, nil
}

// Each horizontally overlapping pair forbids an open interval of vertical offsets.
// The first offset outside their union permits edge contact, even in a one-pixel gap.
func (g *boardGeometry) clearance(spots map[string]entities.Spot) int {
	type interval struct{ from, to int }
	var forbidden []interval
	for id, obstacle := range g.cards {
		if g.selected[id] || obstacle.Spot == nil {
			continue
		}
		box := obstacle.box()
		for member, p := range spots {
			card := g.cards[member]
			if p.X < box.Max.X && box.Min.X < p.X+card.W && box.Max.Y > p.Y {
				forbidden = append(forbidden, interval{box.Min.Y - p.Y - card.H, box.Max.Y - p.Y})
			}
		}
	}
	slices.SortFunc(forbidden, func(a, b interval) int { return cmp.Compare(a.from, b.from) })
	drop := 0
	for _, span := range forbidden {
		if span.from >= drop {
			break
		}
		drop = max(drop, span.to)
	}
	return drop
}
