package memory

import (
	"cmp"
	"context"
	"slices"
	"strings"

	"kiao/hybridflow-store/core/entities"
)

func (f *Store) Search(_ context.Context, q entities.BoardSearch) ([]entities.SearchHit, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	hits := []entities.SearchHit{}
	add := func(hit entities.SearchHit, text string) {
		if (q.Kind == "" || q.Kind == hit.Kind) && (q.Type == "" || q.Type == hit.Type) &&
			(q.Status == "" || q.Status == hit.Status) && (q.Archived || !hit.Archived) &&
			(q.Tag == "" || hit.Kind == "card") &&
			(q.Query == hit.ID || strings.Contains(strings.ToLower(text), strings.ToLower(q.Query))) {
			hits = append(hits, hit)
		}
	}
	for _, b := range f.boards {
		if q.Board != "" && q.Board != b.Slug && q.Board != b.ID {
			continue
		}
		add(entities.SearchHit{Kind: "board", ID: b.ID, Name: b.Name, Description: b.Description, Board: b.Slug, Archived: b.Archived()}, b.Name+" "+b.Slug+" "+b.Description)
		for _, w := range f.workflows {
			if w.BoardID == b.ID {
				add(entities.SearchHit{Kind: "workflow", ID: w.ID, Name: w.Name, Description: w.Description, Board: b.Slug, Archived: b.Archived()}, w.Name+" "+w.Description)
			}
		}
		for _, n := range f.flowNodes {
			if n.BoardID != b.ID || (q.Tag != "" && !slices.ContainsFunc(n.Tags, func(t string) bool { return strings.EqualFold(t, q.Tag) })) {
				continue
			}
			body := ""
			if n.Task != nil {
				body = n.Task.Body
			}
			add(entities.SearchHit{Kind: "card", ID: n.ID, Name: n.Title, Board: b.Slug, Type: string(n.Type), Status: string(n.Status), Workflow: n.WorkflowID, Enabled: n.Enabled, Archived: b.Archived() || n.Archived}, strings.Join([]string{n.Title, body, n.Note, n.RoleID, n.Description}, " "))
		}
	}
	slices.SortFunc(hits, func(a, b entities.SearchHit) int {
		return cmp.Or(cmp.Compare(a.Board, b.Board), cmp.Compare(a.Kind, b.Kind), cmp.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)), cmp.Compare(a.ID, b.ID))
	})
	start := min(q.Offset, len(hits))
	return hits[start : start+min(q.Limit, len(hits)-start)], nil
}
