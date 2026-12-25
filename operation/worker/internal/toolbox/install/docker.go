package install

import (
	"context"
	"fmt"
	"kiao/worker/internal/core/containerexec"
	toolcatalog "kiao/worker/internal/toolbox/catalog"
	toolconfig "kiao/worker/internal/toolbox/config"
	"kiao/worker/internal/toolbox/docker"
	"kiao/worker/internal/toolbox/inventory"
	"os"
	"runtime"
)

// checkDocker qualifies the DCMS root and a temporary private control directory for the panels.
func (s *Service) checkDocker(ctx context.Context) docker.Diagnostic {
	return s.probeDocker(ctx, s.cfg.DCMSRoot, func() (containerexec.ControlDirectory, func(), error) {
		control, err := containerexec.NewControlDirectory(s.cfg.DCMSRoot, s.cfg.ExecutionControlPath, s.cfg.DockerHostControlPath)
		if err != nil {
			return containerexec.ControlDirectory{}, nil, err
		}
		return control, func() { _ = os.Remove(control.Worker) }, nil
	})
}

func (s *Service) probeDocker(ctx context.Context, workingDir string, prepareControl func() (containerexec.ControlDirectory, func(), error)) docker.Diagnostic {
	bin, _ := s.RuntimeBinary(docker.ComponentID)
	return docker.Probe(ctx, bin, workingDir, s.cfg.DCMSRoot, s.cfg.DockerHostRoot, prepareControl)
}

// ContainerWorkspace issues a launcher for the directories just probed on the same engine.
func (s *Service) ContainerWorkspace(ctx context.Context, workingDir string, control containerexec.ControlDirectory) (containerexec.Workspace, error) {
	d := s.probeDocker(ctx, workingDir, func() (containerexec.ControlDirectory, func(), error) {
		return control, nil, nil
	})
	if d.Status != docker.Ready || d.Launcher == nil || d.WorkspaceSource == "" {
		return containerexec.Workspace{}, fmt.Errorf("Docker %s: %s", d.Status, d.Reason)
	}
	return containerexec.Workspace{Source: d.WorkspaceSource, Command: d.Launcher.Command}, nil
}

func (s *Service) describeDocker(ctx context.Context, row *ToolboxComponentDto, entry inventory.Entry, recipe toolcatalog.Recipe, platform string) {
	diagnostic := s.checkDocker(ctx)
	row.DockerStatus, row.Reason, row.Version = diagnostic.Status, diagnostic.Reason, diagnostic.Version
	switch diagnostic.Status {
	case docker.ClientMissing:
		row.State = StateBlocked
		if _, _, supported := toolconfig.SystemInstaller(platform); recipe.Channel == toolcatalog.ChannelSystem && supported {
			row.State, row.CanInstall = StateAvailable, true
			if entry.Installed {
				row.State = StateMissing
			}
			row.Reason = "Install the Docker client, then connect the worker to Docker Engine on the Linux host."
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
		s.describeRuntime(ctx, row, recipe, "")
		if row.Runtime != nil && row.Runtime.Origin == RuntimeImage {
			// An older image could have recorded an installation of this package.
			row.State, row.InstalledAt = StatePresent, ""
		}
	}
}
