package containerexec

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"slices"
	"strings"

	"kiao/worker/internal/core/filesystem"
)

var (
	ErrProfileExists   = errors.New("a profile with this ID already exists")
	ErrProfileNotFound = errors.New("this profile no longer exists")
	ErrProfileChanged  = errors.New("this profile changed on the worker")
)

type ProfileEntry struct {
	Profile  Profile `json:"profile"`
	Revision string  `json:"revision"`
}

func (e *Executor) ProfileEntries() ([]ProfileEntry, error) {
	profiles, err := e.profiles()
	if err != nil {
		return nil, err
	}
	slices.SortFunc(profiles, func(a, b Profile) int { return strings.Compare(a.ID, b.ID) })
	entries := make([]ProfileEntry, 0, len(profiles))
	for _, p := range profiles {
		entries = append(entries, ProfileEntry{p.withoutRetiredHarnesses(), p.revision()})
	}
	return entries, nil
}

// SaveProfile creates a profile when expected is nil and replaces the matching revision otherwise.
func (e *Executor) SaveProfile(p Profile, expected *string) (ProfileEntry, error) {
	if e == nil {
		return ProfileEntry{}, ErrProfilesUnavailable
	}
	if err := e.validateProfile(p); err != nil {
		return ProfileEntry{}, err
	}
	if err := e.changeProfile(p.ID, expected, &p); err != nil {
		return ProfileEntry{}, err
	}
	return ProfileEntry{p, p.revision()}, nil
}

func (e *Executor) DeleteProfile(id, expected string) error {
	return e.changeProfile(id, &expected, nil)
}

func (e *Executor) changeProfile(id string, expected *string, replacement *Profile) error {
	if e == nil {
		return ErrProfilesUnavailable
	}
	// One worker owns the state directory. Serializing mutations within it lets readers
	// keep using the file directly, with atomic replacement exposing a complete policy.
	e.profileMu.Lock()
	defer e.profileMu.Unlock()
	profiles, err := e.profiles()
	if err != nil {
		return err
	}
	i := slices.IndexFunc(profiles, func(p Profile) bool { return p.ID == id })
	switch {
	case expected == nil:
		if i >= 0 {
			return ErrProfileExists
		}
		profiles = append(profiles, *replacement)
	case i < 0:
		return ErrProfileNotFound
	case profiles[i].revision() != *expected:
		return ErrProfileChanged
	case replacement == nil:
		profiles = slices.Delete(profiles, i, i+1)
	default:
		profiles[i] = *replacement
	}
	body, err := json.MarshalIndent(profileDocument{Version: 1, Profiles: profiles}, "", "  ")
	if err != nil {
		return err
	}
	return filesystem.WriteFileAtomic(filepath.Join(e.StatePath, ProfileFile), append(body, '\n'), 0600)
}
