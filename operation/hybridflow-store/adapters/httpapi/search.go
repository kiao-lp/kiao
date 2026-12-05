package httpapi

import (
	"net/http"
	"strconv"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/lib/httpx"
)

func (a *API) search(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query()
	q := entities.BoardSearch{Query: p.Get("q"), Kind: p.Get("kind"), Board: p.Get("board"), Type: p.Get("type"), Status: p.Get("status"), Tag: p.Get("tag"), Archived: p.Get("archived") == "1", Limit: 25}
	var err error
	if p.Has("limit") {
		q.Limit, err = strconv.Atoi(p.Get("limit"))
	}
	if err == nil && p.Has("offset") {
		q.Offset, err = strconv.Atoi(p.Get("offset"))
	}
	if err != nil || q.Limit < 1 || q.Limit > 100 || q.Offset < 0 {
		httpx.WriteError(w, r, entities.Invalidf("search requires limit 1..100 and a nonnegative offset"))
		return
	}
	switch q.Kind {
	case "", "board", "workflow", "card":
	default:
		httpx.WriteError(w, r, entities.Invalidf("kind must be board, workflow or card"))
		return
	}
	q.Limit++
	hits, err := a.boards.Search(r.Context(), q)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	out := map[string]any{"hits": hits}
	if len(hits) == q.Limit {
		out["hits"] = hits[:len(hits)-1]
		out["nextOffset"] = q.Offset + len(hits) - 1
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}
