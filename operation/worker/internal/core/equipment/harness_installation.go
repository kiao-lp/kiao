package equipment

import "golang.org/x/mod/semver"

const (
	PiVersion     = "1.7.0"
	PiRPCProtocol = "pi-rpc-1.7"
)

// Managed Pi updates must pass the toolbox RPC probe before the runner
// can offer them under the same protocol as the reference release.
func ManagedPiVersion(version string) bool {
	v, base := "v"+version, "v"+PiVersion
	return semver.Canonical(v) == v && semver.Prerelease(v) == "" &&
		semver.Major(v) == semver.Major(base) && semver.Compare(v, base) >= 0
}

// HarnessInstallation identifies an exact executable, independently of PATH order.
// The toolbox owns managed installations; an execution profile may declare an external one.
type HarnessInstallation struct {
	ID string `json:"id"`
	// The persisted profile format calls the harness ID "engine".
	Harness  string `json:"engine"`
	Version  string `json:"version"`
	Path     string `json:"path"`
	Protocol string `json:"protocol"`
	External bool   `json:"external,omitempty"`
}
