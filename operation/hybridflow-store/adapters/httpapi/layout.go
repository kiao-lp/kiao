package httpapi

import (
	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
	"kiao/hybridflow-store/lib/httpx"
	"net/http"
)

type placementDto struct {
	ID      string   `json:"id"`
	IfMatch int64    `json:"ifMatch"`
	Spot    *SpotDto `json:"spot"`
	Size    *SizeDto `json:"size,omitempty"`
}

func (a *API) placeCards(w http.ResponseWriter, r *http.Request) {
	req, err := decode[struct {
		Moves []placementDto `json:"moves"`
	}](r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var moves []entities.CardPlacement
	if req.Moves != nil {
		moves = make([]entities.CardPlacement, 0, len(req.Moves))
	}
	for _, m := range req.Moves {
		if m.Spot == nil {
			httpx.WriteError(w, r, entities.Invalidf("card %s needs a spot", m.ID))
			return
		}
		var size *entities.Size
		if m.Size != nil {
			size = &entities.Size{W: m.Size.W, H: m.Size.H}
		}
		moves = append(moves, entities.CardPlacement{ID: m.ID, Revision: m.IfMatch, Spot: *spotOf(m.Spot), Size: size})
	}
	if err := a.boards.PlaceCards(r.Context(), r.PathValue("handle"), moves, actorOf(r)); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]int{"placed": len(moves)})
}

func (a *API) geometry(w http.ResponseWriter, r *http.Request) {
	req, err := decode[services.GeometryRequest](r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	result, err := a.boards.Geometry(r.Context(), r.PathValue("handle"), req)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, result)
}

func (a *API) planLayout(w http.ResponseWriter, r *http.Request) {
	req, err := decode[services.LayoutRequest](r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	result, err := a.boards.PlanLayout(r.Context(), r.PathValue("handle"), req)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, result)
}
