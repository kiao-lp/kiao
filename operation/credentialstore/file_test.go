package credentialstore

import (
	"os"
	"path/filepath"
	"testing"
)

func TestReadLegacyRejectsPartialJSON(t *testing.T) {
	path := filepath.Join(t.TempDir(), LegacyFilename)
	write := func(data []byte) {
		t.Helper()
		if err := os.WriteFile(path, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	// A valid envelope can still contain records of the wrong type.
	invalid, err := encode(1, map[string]any{"first": Record{Revision: 3}, "second": false, "third": 2})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		data []byte
		want string
	}{
		{[]byte(`{"version":`), "unsupported or damaged credential store"},
		{invalid, "invalid credential store contents"},
	} {
		write(tc.data)
		entries, fingerprint, err := ReadLegacy(path)
		if err == nil || err.Error() != tc.want || entries != nil || fingerprint != "" {
			t.Fatalf("expected no records or fingerprint and %q, got error %v", tc.want, err)
		}
	}
	data, err := EncodeLegacy(map[string]Record{"first": {Revision: 3}})
	if err != nil {
		t.Fatal(err)
	}
	write(data)
	entries, fingerprint, err := ReadLegacy(path)
	if err != nil || len(entries) != 1 || entries["first"].Revision != 3 || fingerprint == "" {
		t.Fatalf("valid legacy store did not round-trip: %v", err)
	}
}
