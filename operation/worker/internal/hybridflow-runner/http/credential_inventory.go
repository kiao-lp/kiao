package runnerhttp

import (
	"context"
	"strings"
	"sync"
	"time"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/hybridflow-runner/bitbucket"
	"kiao/worker/internal/hybridflow-runner/boards"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
)

// Remember only credential IDs for an incomplete read. A subsequent successful
// read replaces the whole set, including when the last declaration was removed.
type credentialSource struct {
	mu   sync.Mutex
	last map[string]bool
}

type credentialRequests map[string][]credentials.Requester

func (requests credentialRequests) retain(id string) {
	if _, exists := requests[id]; !exists {
		requests[id] = nil
	}
}

func (source *credentialSource) collect(all, live credentialRequests, err error, discover bool) {
	if discover {
		source.mu.Lock()
		if err == nil || source.last == nil {
			source.last = make(map[string]bool, len(live))
		}
		// A partial board search can still confirm a live card.
		for id := range live {
			source.last[id] = true
		}
		// Retain the entry, never a stale attribution.
		for id := range source.last {
			all.retain(id)
		}
		source.mu.Unlock()
	}
	for id, requesters := range live {
		all[id] = append(all[id], requesters...)
	}
}

func (s *Service) channelCredentials() (credentialRequests, error) {
	if s.cfg.Containers == nil {
		return nil, nil
	}
	entries, err := s.cfg.Containers.ProfileEntries()
	if err != nil {
		return nil, err
	}
	requests := credentialRequests{}
	for _, entry := range entries {
		for _, grant := range entry.Profile.Channels {
			id := grant.Credential
			requester := credentials.Requester{Kind: "execution-profile", Name: entry.Profile.ID}
			switch grant.Transport {
			case bitbucket.StatusTransport:
				requester.Purpose = "Check Bitbucket status from a container."
				if id != credentials.Bitbucket {
					continue
				}
			case containerexec.ResponsesTransport:
				if id != containerexec.ResponsesCredential {
					continue
				}
			case containerexec.GitSSHTransport:
				switch grant.Method {
				case credentials.GitRead:
					requester.Purpose = "Fetch Git data over SSH from a container."
				case credentials.GitWrite:
					requester.Purpose = "Push Git changes over SSH from a container. Push permission is separate."
				}
				if !namedCredential(id, credentials.GitPrefix) {
					continue
				}
			case containerexec.GHCRPushTransport:
				if !namedCredential(id, credentials.GHCRPrefix) {
					continue
				}
			default:
				continue
			}
			requests[id] = append(requests[id], requester)
		}
	}
	return requests, nil
}

func namedCredential(id, prefix string) bool {
	name, ok := strings.CutPrefix(id, prefix)
	return ok && credentials.NamedID.MatchString(name)
}

func (s *Service) piCredentials() (credentialRequests, map[string]bool, error) {
	doc, err := s.harnesses.Profiles.ReadProfiles()
	if err != nil {
		return nil, nil, err
	}
	requests := credentialRequests{}
	tests := map[string]bool{}
	for _, profile := range doc.Profiles {
		for _, conn := range profile.Connections {
			id := piCredentialID(conn.SecretRef)
			if id == "" {
				continue
			}
			requests[id] = append(requests[id], credentials.Requester{Kind: "pi-profile", ID: profile.ID, Name: profile.Name})
			if len(conn.Models) > 0 {
				tests[id] = true
			}
		}
	}
	return requests, tests, nil
}

func (s *Service) credentialInventory() func(context.Context, credentials.Snapshot, bool) credentials.Inventory {
	var cards, channels, pi credentialSource
	return func(ctx context.Context, snapshot credentials.Snapshot, discover bool) credentials.Inventory {
		var result credentials.Inventory
		requests := credentialRequests{}
		profileRequests, profileErr := s.channelCredentials()
		channels.collect(requests, profileRequests, profileErr, discover)
		if profileErr != nil {
			result.Warnings = append(result.Warnings, "Could not check execution profiles. Check the profiles and refresh connections.")
		}
		var piRequests credentialRequests
		var tests map[string]bool
		piEnabled := s.harnesses.IsEnabled(harnessapi.HarnessPi)
		var piErr error
		if piEnabled {
			piRequests, tests, piErr = s.piCredentials()
			pi.collect(requests, piRequests, piErr, discover)
			if piErr != nil {
				result.Warnings = append(result.Warnings, "Could not check Pi profiles. Check the profiles and refresh connections.")
			}
		}
		boardUnknown := s.hybridflowStore.HasBoards()
		var gitErr error
		if discover {
			gitCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
			keys, err := snapshot.HostGitKeys(gitCtx, s.cfg.Credentials.Location().Root)
			cancel()
			gitErr = err
			if err != nil {
				result.Warnings = append(result.Warnings, "Could not check Git remotes. Check the repository and refresh connections.")
			}
			for _, id := range keys {
				requests[id] = append(requests[id], credentials.Requester{Kind: "git", Name: "Git on the worker",
					Purpose: "Git may try this key for an SSH remote of the current project."})
			}

			lookup, cancel := context.WithTimeout(ctx, 5*time.Second)
			found, err := s.hybridflowStore.BitbucketEventTypes(lookup)
			cancel()
			boardUnknown = err != nil
			cardRequests := credentialRequests{}
			for _, kind := range found {
				name := "Bitbucket pull request status"
				if kind == boards.FlowNodeTypeBitbucketCommitStatus {
					name = "Bitbucket commit status"
				}
				cardRequests[credentials.Bitbucket] = append(cardRequests[credentials.Bitbucket], credentials.Requester{Kind: "bitbucket-card", Name: name})
			}
			cards.collect(requests, cardRequests, err, discover)
			if err != nil {
				result.Warnings = append(result.Warnings, "Could not check Bitbucket cards. Check the Hybridflow connection and refresh connections.")
			}
		}

		// Enumerate only families owned by this component. Project scopes,
		// harness sessions and broker records have their own providers.
		for _, id := range snapshot.IDs("") {
			if strings.HasPrefix(id, credentials.GitPrefix) || strings.HasPrefix(id, credentials.GHCRPrefix) ||
				piEnabled && (strings.HasPrefix(id, credentials.PiPrefix) || strings.HasPrefix(id, credentials.PiEnvPrefix)) ||
				id == credentials.Confluence {
				requests.retain(id)
			}
		}
		add := func(id string, requesters []credentials.Requester, available bool) {
			r := credentialDefinition(id)
			if r.ID == "" {
				return
			}
			if tests[id] {
				r.Test = "pi-connection"
			}
			git := strings.HasPrefix(id, credentials.GitPrefix)
			if profileErr != nil && (git || strings.HasPrefix(id, credentials.GHCRPrefix) || id == credentials.Bitbucket || id == containerexec.ResponsesCredential) {
				r.UnavailableSources = append(r.UnavailableSources, "execution profiles")
			}
			if git && (!discover || gitErr != nil) && snapshot.Values(id).HostKey == "" {
				r.UnavailableSources = append(r.UnavailableSources, "Git remotes")
			}
			if piErr != nil && (strings.HasPrefix(id, credentials.PiPrefix) || strings.HasPrefix(id, credentials.PiEnvPrefix)) {
				r.UnavailableSources = append(r.UnavailableSources, "Pi profiles")
			}
			if id == credentials.Bitbucket && boardUnknown {
				r.UnavailableSources = append(r.UnavailableSources, "Bitbucket cards")
			}
			r.Requesters = credentials.UniqueRequesters(requesters)
			switch {
			case len(r.Requesters) > 0:
				r.Demand = credentials.Declared
			case len(r.UnavailableSources) > 0:
				r.Demand = credentials.Unknown
			default:
				r.Demand = credentials.Undeclared
			}
			if available {
				result.Available = append(result.Available, r)
			} else {
				result.Entries = append(result.Entries, r)
			}
		}
		for _, id := range []string{credentials.Bitbucket, containerexec.ResponsesCredential} {
			if _, exists := requests[id]; !exists {
				add(id, nil, snapshot.Values(id) == (credentials.Values{}))
			}
		}
		for id, requesters := range requests {
			add(id, requesters, false)
		}
		return result
	}
}

func credentialDefinition(id string) credentials.Requirement {
	user := credentials.Field{Name: "user", Label: "Account email", Pattern: `^[^@\s]+@[^@\s]+$`, Message: "Enter a valid account email."}
	switch {
	case id == credentials.Bitbucket:
		user.Optional = true
		return credentials.Requirement{
			ID: id, Name: "Atlassian · Bitbucket",
			Fields: []credentials.Field{user, credentials.Token("Token")}, Test: "bitbucket-access",
			Description: "Lets KIAO read Bitbucket Cloud pull request and commit build status for workflows.",
		}
	case id == containerexec.ResponsesCredential:
		return credentials.Requirement{
			ID: id, Name: "Container Codex · OpenAI project API key",
			Fields:      []credentials.Field{credentials.Token("Project API key")},
			Description: "Lets the worker call the OpenAI Responses API on behalf of Codex running in a container. Usage is billed to this OpenAI project.",
		}
	case id == credentials.Confluence:
		return credentials.Requirement{
			ID: id, Name: "Atlassian · Confluence",
			Fields: []credentials.Field{user, {Name: "url", Label: "Site URL"}, credentials.Token("Token")}, Test: "confluence-access",
			Description: "Stores your Confluence Cloud site URL, email and API token for the connection test.",
		}
	case namedCredential(id, credentials.GitPrefix):
		return credentials.GitKey(strings.TrimPrefix(id, credentials.GitPrefix))
	case namedCredential(id, credentials.GHCRPrefix):
		return credentials.GHCRKey(strings.TrimPrefix(id, credentials.GHCRPrefix))
	case namedCredential(id, credentials.PiPrefix):
		return credentials.PiKey(strings.TrimPrefix(id, credentials.PiPrefix))
	case strings.HasPrefix(id, credentials.PiEnvPrefix):
		name := strings.TrimPrefix(id, credentials.PiEnvPrefix)
		if credentials.EnvName.MatchString(name) {
			r := credentials.PiKey(name)
			r.ID, r.Name = id, r.Name+" (environment)"
			return r
		}
	}
	return credentials.Requirement{}
}
