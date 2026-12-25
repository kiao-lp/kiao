package httpbroker

import (
	"strings"

	"kiao/worker/internal/core/credentials"
)

// The binding key is shared by several integrations and sites. Keep each
// declaration paired with its own site even when the setup form accepts more.
type connectionOrigin struct {
	integration, site, agentID, agentName, example string
}

func (s ConnectionSpec) originsFor(example string) map[connectionOrigin]bool {
	sites := s.Servers
	if len(sites) == 0 {
		sites = []string{""}
	}
	origins := make(map[connectionOrigin]bool, len(sites))
	for _, site := range sites {
		origins[connectionOrigin{integration: s.integrationName(), site: site, example: example}] = true
	}
	return origins
}

// ForAgent leaves cached package descriptors independent of the current listing.
func (s ConnectionSpec) ForAgent(id, name string) ConnectionSpec {
	origins := s.origins
	if origins == nil {
		origins = s.originsFor("")
	}
	s.origins = make(map[connectionOrigin]bool, len(origins))
	for origin := range origins {
		origin.agentID, origin.agentName = id, name
		s.origins[origin] = true
	}
	return s
}

func (s ConnectionSpec) requesters(site string) []credentials.Requester {
	// Each agent appears once per integration, regardless of the number of
	// authenticated operations or projections in its publication.
	examples := map[credentials.Requester]string{}
	for origin := range s.origins {
		if site != "" && origin.site != "" && site != origin.site {
			continue
		}
		r := credentials.Requester{Kind: "agent", Name: origin.agentName, ID: origin.agentID, Integration: origin.integration}
		if prev := examples[r]; prev == "" || origin.example != "" && origin.example < prev {
			examples[r] = origin.example
		}
	}
	var result []credentials.Requester
	for r, example := range examples {
		r.Purpose = example
		result = append(result, r)
	}
	return credentials.UniqueRequesters(result)
}

// Only quote a use when the verified integration declares that authenticated
// operation. Contract text, paths, parameters and examples stay private.
func operationExample(integration, id string) string {
	if !strings.HasPrefix(id, strings.ReplaceAll(integration, "-", "_")+".") {
		return ""
	}
	return operationExamples[id]
}

var operationExamples = map[string]string{
	"asana.task.get":                          "Read tasks.",
	"azure_key_vault.release.prepare":         "Prepare release credentials.",
	"azure_speech.speech.synthesize":          "Convert text to speech.",
	"bitbucket.pr.get":                        "Read pull request details.",
	"confluence.page.get":                     "Read pages.",
	"duckduckgo.search":                       "Search the web.",
	"fetch.document.read":                     "Retrieve a document.",
	"ghcr.image.push":                         "Publish a container image.",
	"git_ssh.read":                            "Read a Git repository over SSH.",
	"github.issue.get":                        "Read issues.",
	"google_downloads.go_archive.read":        "Download a Go archive.",
	"google_speech.speech.synthesize":         "Convert text to speech.",
	"jira.issue.get":                          "Read issues.",
	"markitdown.document.read_for_conversion": "Retrieve a document for conversion.",
	"openai_responses.turn.stream":            "Stream a model response.",
	"papers.search_papers":                    "Search research papers.",
	"playwright.page.render":                  "Render a web page.",
	"sharepoint.file.download":                "Download files.",
	"vps_deploy.database.backup":              "Back up a database.",
	"xray.execution.get":                      "Read test execution details.",
}
