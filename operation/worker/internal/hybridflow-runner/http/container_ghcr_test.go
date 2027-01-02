package runnerhttp

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/hybridflow-runner/boards"
)

func TestDockerDelegatedGHCRPush(t *testing.T) {
	const ref, token = "ghcr.io/example/kiao:latest", "fixture-ghcr-token"
	grant := containerexec.Grant{Operation: containerexec.Operation{
		Transport: containerexec.GHCRPushTransport, Destination: "https://ghcr.io", Resource: "/example/kiao:latest", Method: "PUSH",
	}, Credential: credentials.GHCRPrefix + "release"}
	rt := dockerScript(t, containerexec.Profile{
		ID: "reports", Image: "golang@sha256:47667934874913a449b96faa7ef4777fa285d9ec29126ee80ed61c45b7cccf0e",
		Mounts: []containerexec.Mount{{Folder: "out", Access: "rw"}}, Channels: []containerexec.Grant{grant},
	})
	if err := rt.cfg.Credentials.Put(grant.Credential, credentials.Values{User: "owner", Secret: token, URL: "https://ghcr.io/example/kiao"}); err != nil {
		t.Fatal(err)
	}
	script, err := os.ReadFile("../../../../../bin/push-kiao-image.sh")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rt.root, "out", "push.sh"), script, 0644); err != nil {
		t.Fatal(err)
	}
	engine := rt.cfg.Containers
	engine.Transports[containerexec.GHCRPushTransport] = containerexec.GHCRPush{Store: rt.cfg.Credentials}
	probe := engine.Workspace
	var pushes atomic.Int32
	engine.Workspace = func(ctx context.Context, dir string, control containerexec.ControlDirectory) (containerexec.Workspace, error) {
		workspace, err := probe(ctx, dir, control)
		if err != nil {
			return workspace, err
		}
		docker := workspace.Command
		workspace.Command = func(ctx context.Context, args ...string) *exec.Cmd {
			if len(args) == 5 && args[0] == "--config" && args[2] == "image" && args[3] == "push" {
				pushes.Add(1)
				if args[4] != ref {
					t.Errorf("unexpected image reference %q", args[4])
				}
				return exec.CommandContext(ctx, "/bin/echo", token)
			}
			return docker(ctx, args...)
		}
		return workspace, nil
	}
	rt.editFlowNode("script", func(n *boards.FlowNode) {
		n.Script = `set -eu
hostname > out/container
test ! -e /var/run/docker.sock
test -z "${GHCR_TOKEN:-}${GHCR_USERNAME:-}"
if bash out/push.sh --repository ghcr.io/example/kiao --tag forbidden; then exit 1; fi
exec bash out/push.sh --repository ghcr.io/example/kiao`
	})
	rt.play("script")
	rt.waitIdle()
	logs := scriptRunLogs(t, rt)
	if len(logs) != 1 || logs[0].ExitCode == nil || *logs[0].ExitCode != 0 || !strings.Contains(logs[0].Stdout, "Published "+ref) ||
		strings.Contains(logs[0].Stdout+logs[0].Stderr, token) || pushes.Load() != 1 {
		t.Fatalf("unexpected delegated push outcome: %+v", logs)
	}
	assertContainerGone(t, rt, "container")
}
