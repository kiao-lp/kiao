package credentialstore

import (
	"errors"
	"maps"
	"os"
	"strings"
)

type Vault struct {
	Shared map[string]Record            `json:"shared"`
	Scoped map[string]map[string]Record `json:"scoped"`
	// A scope's imported records and the fingerprint of its source commit together.
	Imports map[string]string `json:"imports"`
}

type Context struct {
	RootID      string
	LegacyScope string
}

func (c Context) InstanceScope() string { return "instance:" + c.RootID }

func Load(path string) (Vault, error) {
	b, err := readPrivateFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return Vault{Shared: map[string]Record{}, Scoped: map[string]map[string]Record{}, Imports: map[string]string{}}, nil
	}
	if err != nil {
		return Vault{}, err
	}
	var v Vault
	if err := decode(b, 2, &v); err != nil {
		return Vault{}, err
	}
	if v.Shared == nil || v.Scoped == nil || v.Imports == nil {
		return Vault{}, errors.New("invalid account credential store contents")
	}
	return v, nil
}

func (v Vault) Encode() ([]byte, error) { return encode(2, v) }

const HTTPBrokerPrefix = "HTTP_BROKER."

func InstanceCredential(id string) bool {
	return id == Hybridflow || id == ResourceManager || strings.HasPrefix(id, HTTPBrokerPrefix)
}

// Scope keeps existing installations bound to their imported entries. New service
// connections and migrations belong to an instance. Other new entries can be shared.
func (v Vault) Scope(c Context, id string) string {
	if _, ok := v.Scoped[c.LegacyScope][id]; ok {
		return c.LegacyScope
	}
	scope := c.InstanceScope()
	if _, ok := v.Scoped[scope][id]; ok || InstanceCredential(id) || strings.HasPrefix(id, "$migration.") {
		return scope
	}
	return ""
}

func (v Vault) Get(scope, id string) (Record, bool) {
	entries := v.Shared
	if scope != "" {
		entries = v.Scoped[scope]
	}
	record, ok := entries[id]
	return record, ok
}

func (v Vault) Put(scope, id string, record Record) {
	if scope == "" {
		v.Shared[id] = record
		return
	}
	if v.Scoped[scope] == nil {
		v.Scoped[scope] = map[string]Record{}
	}
	v.Scoped[scope][id] = record
}

func (v Vault) Entries(c Context) map[string]Record {
	entries := maps.Clone(v.Shared)
	maps.Copy(entries, v.Scoped[c.InstanceScope()])
	maps.Copy(entries, v.Scoped[c.LegacyScope])
	return entries
}
