package pi

import (
	"errors"
	"kiao/worker/internal/core/credentials"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"strings"
)

func (s *PiProfiles) secrets() ([]harnessapi.PiSecretOffer, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	doc, err := s.read()
	if err != nil {
		return nil, err
	}
	out := []harnessapi.PiSecretOffer{}
	if s.cfg.Credentials == nil {
		return out, nil
	}
	for _, id := range s.cfg.Credentials.IDs(credentials.PiPrefix) {
		name := strings.TrimPrefix(id, credentials.PiPrefix)
		ref := "private:" + name
		value, configured := s.secret(ref)
		if !configured {
			continue
		}
		offer := harnessapi.PiSecretOffer{ID: name, Reference: ref, Preview: "••••••••", UsedBy: []harnessapi.PiSecretUse{}}
		if len(value) > 8 {
			offer.Preview += value[len(value)-4:]
		}
		for _, profile := range doc.Profiles {
			for _, connection := range profile.Connections {
				if connection.SecretRef == ref {
					offer.UsedBy = append(offer.UsedBy, harnessapi.PiSecretUse{ProfileID: profile.ID, ProfileName: profile.Name, Provider: connection.Provider})
				}
			}
		}
		out = append(out, offer)
	}
	return out, nil
}

func (s *PiProfiles) putSecret(id, value string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cfg.Credentials == nil {
		return errors.New("credential store is unavailable")
	}
	if err := s.cfg.Credentials.Put(credentials.PiPrefix+id, credentials.Values{Secret: strings.TrimSpace(value)}); err != nil {
		return err
	}
	s.invalidateModels()
	return nil
}

func (s *PiProfiles) deleteSecret(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cfg.Credentials == nil {
		return errors.New("credential store is unavailable")
	}
	if err := s.cfg.Credentials.Put(credentials.PiPrefix+id, credentials.Values{}); err != nil {
		return err
	}
	s.invalidateModels()
	return nil
}

func (s *PiProfiles) invalidateModels() {
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	s.Cache = map[string][]harnessapi.PiModelOffer{}
}

func (s *PiProfiles) Secrets() ([]harnessapi.PiSecretOffer, error) { return s.secrets() }

func (s *PiProfiles) PutSecret(id, value string) error { return s.putSecret(id, value) }

func (s *PiProfiles) DeleteSecret(id string) error { return s.deleteSecret(id) }
