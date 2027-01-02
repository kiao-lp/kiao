package install

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const piPackage = "@earendil-works/pi-coding-agent"

// Start from the verified KIAO manifest, retaining its dependency overrides.
// Compare the resolved package with the publisher's digest before npm ci.
func (in *installer) stagePiLock(npm []string, stage, version, integrity string) error {
	asset := piInstallManifests[0]
	data, err := verifiedPiManifest(asset.name, asset.sha256)
	if err != nil {
		return err
	}
	var manifest struct {
		Name         string            `json:"name"`
		Version      string            `json:"version"`
		Private      bool              `json:"private"`
		Dependencies map[string]string `json:"dependencies"`
		Overrides    map[string]string `json:"overrides"`
		Engines      map[string]string `json:"engines"`
	}
	if err := json.Unmarshal(data, &manifest); err != nil {
		return err
	}
	manifest.Version = version
	manifest.Dependencies[piPackage] = version
	manifest.Overrides["ws"] = piWSVersion
	data, err = json.Marshal(manifest)
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(stage, "package.json"), data, 0o644); err != nil {
		return err
	}
	if err := in.run(append(npm, "install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", stage), stage); err != nil {
		return err
	}
	data, err = os.ReadFile(filepath.Join(stage, "package-lock.json"))
	if err != nil {
		return err
	}
	var lock struct {
		Packages map[string]struct{ Version, Integrity string }
	}
	if err := json.Unmarshal(data, &lock); err != nil {
		return err
	}
	pkg := lock.Packages["node_modules/"+piPackage]
	if pkg.Version != version || pkg.Integrity != integrity {
		return fmt.Errorf("Pi %s does not match the npm release digest", version)
	}
	return nil
}

// Use a disposable profile, no credentials and no model request. A version
// banner alone does not show that the modular CLI can start the RPC driver.
func (in *installer) probePiRelease(stage, version string) error {
	home, err := os.MkdirTemp(in.cfg.Prefix, ".pi-check-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(home)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	command := func(args ...string) *exec.Cmd {
		cmd := exec.CommandContext(ctx, filepath.Join(stage, "bin", "pi"), args...)
		cmd.Dir = home
		cmd.Env = []string{"PATH=" + in.cfg.InstallEnv()["PATH"], "HOME=" + home, "PI_CODING_AGENT_DIR=" + filepath.Join(home, "agent"), "PI_OFFLINE=1"}
		cmd.WaitDelay = time.Second
		return cmd
	}
	in.log.printf("Checking Pi %s and its RPC interface", version)
	banner, err := command("--version").Output()
	if err != nil || strings.TrimSpace(string(banner)) != version {
		return fmt.Errorf("the staged Pi executable did not report version %s", version)
	}
	cmd := command("--mode", "rpc", "--no-approve", "--no-extensions", "--extension", "builtin:mcp",
		"--extension", "builtin:codemode", "--no-skills", "--no-prompt-templates", "--no-session")
	cmd.Stdin = strings.NewReader(`{"type":"get_state","id":"check"}` + "\n")
	out, err := cmd.Output()
	if err != nil {
		return fmt.Errorf("Pi %s failed its RPC check: %w", version, err)
	}
	var response struct {
		ID, Type, Command string
		Success           bool
	}
	if json.Unmarshal(out, &response) != nil || response.ID != "check" || response.Type != "response" || response.Command != "get_state" || !response.Success {
		return fmt.Errorf("Pi %s did not answer the RPC state request", version)
	}
	return nil
}
