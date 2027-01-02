package protocol

// PublicationPackage identifies the exact package the resource manager can prepare.
type PublicationPackage struct {
	AgentID string `json:"agentId"`
	Commit  string `json:"commit"`
	Label   string `json:"label"`
}
