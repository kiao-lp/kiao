package entities

// SearchHit identifies one authoring object without transferring its configuration or transcript.
type SearchHit struct {
	Kind        string `json:"kind"`
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Board       string `json:"board"`
	Workflow    string `json:"workflow,omitempty"`
	Type        string `json:"type,omitempty"`
	Status      string `json:"status,omitempty"`
	Enabled     bool   `json:"enabled,omitempty"`
	Archived    bool   `json:"archived,omitempty"`
}

type BoardSearch struct {
	Query, Kind, Board, Type, Status, Tag string
	Archived                              bool
	Limit, Offset                         int
}
