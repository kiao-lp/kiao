package runnerhttp

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"time"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
	faults "kiao/worker/internal/core/errors"
	httpkit "kiao/worker/internal/core/http"
	"kiao/worker/internal/core/logging"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
)

func (s *Service) prepareCredentialHome(name string) error {
	if s.cfg != nil && s.cfg.Native != nil && s.cfg.Native.HasHome(runnerconfig.HarnessCredential(name)) {
		if err := s.cfg.Native.EnsureHome(runnerconfig.HarnessCredential(name)); err != nil {
			logging.LogMain.Warn("could not restore harness credential directory", "harness", name, "error", err)
			return faults.Invalid("The worker could not restore the session directory from the Credential Store.")
		}
	}
	return nil
}

func (s *Service) prepareLogin(w http.ResponseWriter, r *http.Request, name string) bool {
	if err := s.prepareCredentialHome(name); err != nil {
		httpkit.WriteError(w, r, &httpkit.HTTPError{Status: http.StatusServiceUnavailable, Msg: err.Error()})
		return false
	}
	return true
}

func (s *Service) captureLogin(w http.ResponseWriter, r *http.Request, name string) bool {
	if s.cfg != nil && s.cfg.Native != nil && s.cfg.Native.HasHome(runnerconfig.HarnessCredential(name)) {
		if err := s.cfg.Native.Capture(name); err != nil {
			httpkit.WriteError(w, r, err)
			return false
		}
	}
	return true
}

func serviceRequirement(id, name, description, test string) credentials.Requirement {
	token := credentials.Token("Token")
	// Locally hosted services can use debug authentication without a bearer.
	token.Optional = os.Getenv("KIAO_AGENTIC_RESOURCE_MANAGER_AUTH_MODE") == "debug" && id == credentials.ResourceManager || os.Getenv("KIAO_HYBRIDFLOW_STORE_AUTH_MODE") == "debug" && id == credentials.Hybridflow
	return credentials.Requirement{ID: id, Name: name, Description: description, Fields: []credentials.Field{{Name: "url", Label: "URL"}, token}, Test: test}
}

func (s *Service) CredentialCatalog() *credentials.Catalog {
	store := s.cfg.Credentials
	c := &credentials.Catalog{Store: store, Apply: map[string]func(credentials.Values) error{}, Procedures: map[string]credentials.Procedure{}}
	c.NamedKeyTemplates = func() []credentials.Requirement {
		if s.harnesses.IsEnabled(harnessapi.HarnessPi) {
			return []credentials.Requirement{credentials.PiKey("")}
		}
		return nil
	}
	check := func(id string, fn func(context.Context, string, credentials.Values) error) {
		c.Procedures[id] = credentials.Procedure{ID: id, Kind: "test", Run: fn}
	}
	for id, path := range map[string]string{"hybridflow-access": "/boards", "resource-manager-access": "/agents"} {
		check(id, func(ctx context.Context, _ string, v credentials.Values) error {
			return probe(ctx, v, strings.TrimRight(v.URL, "/")+path, strings.TrimPrefix(path, "/"))
		})
	}
	check("git-read", store.TestGit)
	check("bitbucket-access", func(ctx context.Context, _ string, v credentials.Values) error {
		site := "https://api.bitbucket.org/2.0/user"
		cfg, err := s.cfg.ReadAtlassian()
		if err != nil {
			return err
		}
		if cfg.Bitbucket.Workspace != "" && cfg.Bitbucket.Repository != "" {
			site = "https://api.bitbucket.org/2.0/repositories/" + url.PathEscape(cfg.Bitbucket.Workspace) + "/" + url.PathEscape(cfg.Bitbucket.Repository)
		}
		return probe(ctx, v, site, "uuid")
	})
	check("confluence-access", func(ctx context.Context, _ string, v credentials.Values) error {
		return probe(ctx, v, strings.TrimSuffix(strings.TrimRight(v.URL, "/"), "/wiki")+"/wiki/rest/api/user/current", "accountId")
	})
	check("pi-connection", s.testPiKey)
	c.Providers = append(c.Providers, func() []credentials.Requirement {
		user := credentials.Field{Name: "user", Label: "Account email", Optional: true, Pattern: `^[^@\s]+@[^@\s]+$`, Message: "Enter a valid account email."}
		reqs := []credentials.Requirement{
			serviceRequirement(credentials.Hybridflow, "Hybridflow Credentials",
				"Connects KIAO to the service that stores Hybridflow boards and tasks.", "hybridflow-access"),
			serviceRequirement(credentials.ResourceManager, "Agentic resource manager",
				"Connects KIAO to the service that manages agent repositories and delivers published agent packages.", "resource-manager-access"),
			{
				ID: containerexec.ResponsesCredential, Name: "Container Codex · OpenAI project API key",
				Fields:      []credentials.Field{credentials.Token("Project API key")},
				Description: "Lets the worker call the OpenAI Responses API on behalf of Codex running in a container. Usage is billed to this OpenAI project.",
			},
			{
				ID: credentials.Bitbucket, Name: "Atlassian · Bitbucket",
				Fields: []credentials.Field{user, credentials.Token("Token")}, Test: "bitbucket-access",
				Description: "Lets KIAO read Bitbucket Cloud pull request and commit build status for workflows.",
			},
		}
		user.Optional = false
		reqs = append(reqs, credentials.Requirement{
			ID: credentials.Confluence, Name: "Atlassian · Confluence",
			Fields: []credentials.Field{user, {Name: "url", Label: "Site URL"}, credentials.Token("Token")}, Test: "confluence-access",
			Description: "Stores your Confluence Cloud site URL, email and API token for the connection test.",
		})
		ids := store.IDs(credentials.GitPrefix)
		if len(ids) == 0 {
			ids = []string{credentials.GitPrefix + "default"}
		}
		for _, id := range ids {
			reqs = append(reqs, credentials.GitKey(strings.TrimPrefix(id, credentials.GitPrefix)))
		}
		for _, id := range store.IDs(credentials.GHCRPrefix) {
			reqs = append(reqs, credentials.GHCRKey(strings.TrimPrefix(id, credentials.GHCRPrefix)))
		}
		return reqs
	}, s.piRequirements)

	for _, entry := range s.harnesses.Entries {
		if entry.Name == harnessapi.HarnessPi {
			continue
		}
		name := entry.Name
		id := runnerconfig.HarnessCredential(name)
		login := "login-" + name
		kind := "device"
		if name == "claude" {
			kind = "code"
		}
		proc := credentials.Procedure{ID: login, Kind: kind, Harness: name}
		if offer := harnessapi.LoginOfferFor(entry.Harness); offer != nil {
			proc.Methods = offer.Methods
		}
		c.Procedures[login] = proc
		check("test-"+name, func(ctx context.Context, _ string, v credentials.Values) error {
			if err := s.prepareCredentialHome(name); err != nil {
				return err
			}
			if name == "codex" {
				var native struct {
					Key string `json:"OPENAI_API_KEY"`
				}
				if json.Unmarshal([]byte(v.Secret), &native) != nil {
					native.Key = v.Secret
				}
				if native.Key != "" {
					return probe(ctx, credentials.Values{Secret: native.Key}, "https://api.openai.com/v1/models", "data")
				}
			}
			driver, ok := entry.Harness.(interface{ TestCredential(context.Context) error })
			if !ok || driver.TestCredential(ctx) != nil {
				return faults.Invalid("The harness could not authenticate with these credentials.")
			}
			return nil
		})
		if s.cfg.Native != nil {
			c.Apply[id] = func(v credentials.Values) error { return s.cfg.Native.Apply(id, v) }
		}
		c.Providers = append(c.Providers, func() []credentials.Requirement {
			if !slices.ContainsFunc(s.harnesses.Offered(), func(e harnessapi.HarnessEntry) bool { return e.Name == name }) {
				return nil
			}
			enabled := s.cfg.ClaudeLoginEnabled
			if offer := harnessapi.LoginOfferFor(entry.Harness); offer != nil {
				enabled = offer.Enabled
			}
			acquire := ""
			if enabled {
				acquire = login
			}
			label := "API key"
			title := entry.Label + " credentials"
			description := "Authenticates the " + entry.Label + " CLI on the worker for conversations and board tasks."
			switch name {
			case harnessapi.HarnessClaude:
				label = "Token"
				description = "Authenticates Claude Code on the worker for conversations and board tasks."
			case harnessapi.HarnessCodex:
				title = "Codex · Worker host sign-in"
				description = "Signs in Codex for conversations and board tasks run on the worker. Use a ChatGPT account or an OpenAI API key."
			case harnessapi.HarnessVibe:
				return []credentials.Requirement{{
					ID: id, Name: entry.Label, Fields: []credentials.Field{}, Acquire: acquire, Test: "test-" + name,
					Description:   "Mistral Vibe uses your browser sign-in for conversations and board tasks.",
					SecretPresent: runnerconfig.HasVibeSession,
				}}
			}
			return []credentials.Requirement{{
				ID: id, Name: title, Description: description,
				Fields: []credentials.Field{credentials.Token(label)}, Acquire: acquire, Test: "test-" + name,
			}}
		})
	}
	return c
}

func probe(ctx context.Context, v credentials.Values, endpoint, resultField string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return faults.Invalid("Check the service URL.")
	}
	req.Header.Set("Accept", "application/json")
	if v.User != "" {
		req.SetBasicAuth(v.User, v.Secret)
	} else if v.Secret != "" {
		req.Header.Set("Authorization", "Bearer "+v.Secret)
	}
	client := http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return faults.Invalid("Could not reach the service. Check the URL and connection.")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return faults.Invalid(fmt.Sprintf("The service returned HTTP %d. Check the URL, credential and permissions.", resp.StatusCode))
	}
	var body map[string]json.RawMessage
	if json.NewDecoder(http.MaxBytesReader(nil, resp.Body, 16<<20)).Decode(&body) != nil || len(body[resultField]) == 0 {
		return faults.Invalid("The service did not return an API response. Check the URL.")
	}
	switch resultField {
	case "uuid", "accountId":
		var id string
		if json.Unmarshal(body[resultField], &id) != nil || id == "" {
			return faults.Invalid("The service did not confirm the authenticated account.")
		}
	default:
		if body[resultField][0] != '[' {
			return faults.Invalid("The service did not return the requested list.")
		}
	}
	return nil
}

func piCredentialID(ref string) string {
	kind, name, _ := strings.Cut(ref, ":")
	switch kind {
	case "private":
		return credentials.PiPrefix + name
	case "env":
		return credentials.PiEnvPrefix + name
	}
	return ""
}

func (s *Service) piRequirements() []credentials.Requirement {
	if !s.harnesses.IsEnabled(harnessapi.HarnessPi) {
		return nil
	}
	keys := map[string]credentials.Requirement{}
	for _, id := range s.cfg.Credentials.IDs(credentials.PiPrefix) {
		keys[id] = credentials.PiKey(strings.TrimPrefix(id, credentials.PiPrefix))
	}
	doc, _ := s.harnesses.Profiles.ReadProfiles()
	for _, p := range doc.Profiles {
		for _, conn := range p.Connections {
			id := piCredentialID(conn.SecretRef)
			if id == "" {
				continue
			}
			_, name, _ := strings.Cut(conn.SecretRef, ":")
			r := credentials.PiKey(name)
			r.ID = id
			if strings.HasPrefix(id, credentials.PiEnvPrefix) {
				r.Name += " (environment)"
			}
			if len(conn.Models) > 0 {
				r.Test = "pi-connection"
			} else if old := keys[id]; old.Test != "" {
				r.Test = old.Test
			}
			keys[id] = r
		}
	}
	var result []credentials.Requirement
	for _, r := range keys {
		result = append(result, r)
	}
	return result
}

func (s *Service) testPiKey(_ context.Context, id string, _ credentials.Values) error {
	doc, err := s.harnesses.Profiles.ReadProfiles()
	if err != nil {
		return err
	}
	for _, p := range doc.Profiles {
		for _, conn := range p.Connections {
			if piCredentialID(conn.SecretRef) == id && len(conn.Models) > 0 {
				if err := s.harnesses.Profiles.CheckConnection(p.ID, conn.Provider+"/"+conn.Models[0].ID); err != nil {
					return faults.Invalid("The Pi connection test failed. Check the profile and provider credentials.")
				}
				return nil
			}
		}
	}
	return faults.Invalid("Add this key to a Pi profile with a model before testing it.")
}
