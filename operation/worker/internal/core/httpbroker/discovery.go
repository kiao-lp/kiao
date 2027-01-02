package httpbroker

import (
	"errors"
	"io/fs"
	"maps"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
	"kiao/worker/internal/core/credentials"
)

// ConnectionSpec contains only public setup information. Discovery neither
// imports the contract nor creates a receipt that could authorize execution.
type ConnectionSpec struct {
	Integration, Type, Scheme, Mode, TokenURL string
	Servers                                   []string
	variant                                   string
	origins                                   map[connectionOrigin]bool
}

func (s ConnectionSpec) key() string {
	return digest([]byte(strings.Join([]string{s.Type, s.Scheme, s.Mode, s.TokenURL}, "\x00")))
}

// Discover reads the same skill projections as the published agent catalogue.
// References are resolved exclusively inside that skill in the verified bundle.
func Discover(files map[string][]byte) ([]ConnectionSpec, error) {
	var specs []ConnectionSpec
	var problem error
	seen := map[string]bool{}
	for _, prefix := range []string{"deployment/.agents/skills/", "deployment/.claude/skills/"} {
		for path, raw := range files {
			relative, ok := strings.CutPrefix(path, prefix)
			if !ok {
				continue
			}
			skill, file, _ := strings.Cut(relative, "/")
			if file != manifestFile || seen[skill] {
				continue
			}
			seen[skill] = true
			root := prefix + skill + "/"
			if len(raw) > maxFile {
				problem = errors.New("oversized broker manifest")
				continue
			}
			contract, err := loadContract(raw, func(name string) ([]byte, error) {
				data, ok := files[root+name]
				if !ok {
					return nil, fs.ErrNotExist
				}
				return data, nil
			})
			if err != nil {
				problem = err
				continue
			}
			integration := displayName(contract.manifest.Integration, files[root+"agents/openai.yaml"])
			for id := range contract.manifest.Operations {
				op := contract.operations[id]
				if op.Policy.Authentication.Scheme == "" {
					continue
				}
				spec, err := op.connectionSpec(integration)
				if err != nil {
					problem = err
					continue
				}
				spec.origins = spec.originsFor(operationExample(contract.manifest.Integration, id))
				specs = append(specs, spec)
			}
		}
	}
	return mergeSpecs(specs), problem
}

func (op *Operation) connectionSpec(integration string) (ConnectionSpec, error) {
	auth := op.Policy.Authentication
	spec := ConnectionSpec{Integration: integration, Type: auth.ConnectionType, Scheme: auth.Scheme, Mode: auth.Exchange}
	if spec.Mode == "" {
		spec.Mode = strings.ToLower(op.SecurityScheme.str("scheme"))
	}
	if spec.Mode == "graph" {
		spec.TokenURL = op.SecurityScheme.Child("flows").Child("clientCredentials").str("tokenUrl")
		if !validGraphEndpoint(spec.TokenURL) {
			return ConnectionSpec{}, errors.New("invalid token endpoint")
		}
	}
	if !credentials.NamedID.MatchString(spec.Type) || !credentials.NamedID.MatchString(spec.Scheme) ||
		!op.permitsAuthentication(Connection{Mode: spec.Mode, TokenURL: spec.TokenURL}) {
		return ConnectionSpec{}, errors.New("unsupported broker authentication")
	}
	servers, _ := op.Servers.Value.([]any)
	for _, server := range servers {
		url := Node{Value: server}.str("url")
		if url == "/" {
			spec.Servers = nil
			return spec, nil
		}
		if _, ok := httpsEndpoint(url); ok && !strings.HasSuffix(url, "/") {
			spec.Servers = append(spec.Servers, url)
		}
	}
	if len(servers) > 0 && len(spec.Servers) == 0 {
		return ConnectionSpec{}, errors.New("no supported broker server URL")
	}
	return spec, nil
}

// Keep the spelling of the published service (for example SharePoint) when
// its display name agrees with the manifest's integration identifier.
func displayName(integration string, raw []byte) string {
	var meta struct {
		Interface struct {
			DisplayName string `yaml:"display_name"`
		}
	}
	if len(raw) > 0 && len(raw) <= 16<<10 && yaml.Unmarshal(raw, &meta) == nil {
		name, _, _ := strings.Cut(meta.Interface.DisplayName, " · ")
		if strings.EqualFold(strings.ReplaceAll(name, " ", "-"), integration) {
			return name
		}
	}
	return integration
}

// A service may expose several operations, contracts or authorized origins.
// An unspecified server or "/" lets the owner choose the site.
func mergeSpecs(specs []ConnectionSpec) []ConnectionSpec {
	byKey := map[string]ConnectionSpec{}
	for _, s := range specs {
		if s.origins == nil {
			s.origins = s.originsFor("")
		}
		key := s.key()
		if prev, ok := byKey[key]; ok {
			s.Integration = min(prev.Integration, s.Integration)
			maps.Copy(prev.origins, s.origins)
			s.origins = prev.origins
			if len(prev.Servers) == 0 || len(s.Servers) == 0 {
				s.Servers = nil
			} else {
				s.Servers = append(prev.Servers, s.Servers...)
			}
		} else {
			s.Servers = slices.Clone(s.Servers)
			s.origins = maps.Clone(s.origins)
		}
		byKey[key] = s
	}
	var result []ConnectionSpec
	for _, s := range byKey {
		slices.Sort(s.Servers)
		s.Servers = slices.Compact(s.Servers)
		result = append(result, s)
	}
	slices.SortFunc(result, func(a, b ConnectionSpec) int {
		if a.Integration != b.Integration {
			return strings.Compare(a.Integration, b.Integration)
		}
		return strings.Compare(a.key(), b.key())
	})
	return result
}
