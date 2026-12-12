package install

import (
	"context"
	"fmt"
	"kiao/worker/internal/core/containerexec"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolconfig "kiao/worker/internal/toolbox/config"
	"kiao/worker/internal/toolbox/docker"
	"kiao/worker/internal/toolbox/inventory"
	"runtime"
)

// ProbeDocker checks the same client, endpoint and working directory the launcher will use.
// A successful Configuration check describes the DCMS root at the time it was checked.
func (s *Service) ProbeDocker(ctx context.Context, workingDir string) docker.Diagnostic {
	return s.probeDocker(ctx, workingDir, containerexec.ControlDirectory{})
}

func (s *Service) probeDocker(ctx context.Context, workingDir string, control containerexec.ControlDirectory) docker.Diagnostic {
	bin, _ := s.RuntimeBinary(docker.ComponentID)
	return docker.Probe(ctx, bin, workingDir, s.cfg.DCMSRoot, s.cfg.DockerHostRoot, control)
}

// ContainerWorkspace issues a launcher for the directories just probed on the same engine.
func (s *Service) ContainerWorkspace(ctx context.Context, workingDir string, control containerexec.ControlDirectory) (containerexec.Workspace, error) {
	d := s.probeDocker(ctx, workingDir, control)
	if d.Status != docker.Ready || d.Launcher == nil || d.WorkspaceSource == "" {
		return containerexec.Workspace{}, fmt.Errorf("Docker %s: %s", d.Status, d.Reason)
	}
	return containerexec.Workspace{Source: d.WorkspaceSource, Command: d.Launcher.Command}, nil
}

func (s *Service) describeDocker(ctx context.Context, row *ToolboxComponentDto, entry inventory.Entry, recipe toolcatalog.Recipe, platform string) {
	diagnostic := s.ProbeDocker(ctx, s.cfg.DCMSRoot)
	row.DockerStatus, row.Reason, row.Version = diagnostic.Status, diagnostic.Reason, diagnostic.Version
	switch diagnostic.Status {
	case docker.ClientMissing:
		row.State = StateBlocked
		if _, _, supported := toolconfig.SystemInstaller(platform); recipe.Channel == toolcatalog.ChannelSystem && supported {
			row.State, row.CanInstall = StateAvailable, true
			if entry.Installed {
				row.State = StateMissing
			}
			row.Reason = "Install the Docker client here, then connect the worker to Docker Engine on the Linux host."
		}
	default:
		if runtime.GOOS != "linux" {
			row.State = StateUnavailable
			return
		}
		row.State = StatePresent
		if entry.Installed {
			row.State = StateInstalled
		}
	}
}
