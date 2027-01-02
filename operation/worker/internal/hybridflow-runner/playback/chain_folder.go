package playback

import (
	"fmt"

	"kiao/worker/internal/core/filesystem"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
)

func (r *ChainRunner) resolveTaskFolder(expression string, values pkgBoards.NodeContext) (runnerconfig.ResolvedFolder, error) {
	value, err := values.RenderField("task folder", expression)
	if err != nil {
		return runnerconfig.ResolvedFolder{}, err
	}
	return r.resolveRenderedTaskFolder(value)
}

func (r *ChainRunner) resolveRenderedTaskFolder(value string) (runnerconfig.ResolvedFolder, error) {
	if value == "" {
		return runnerconfig.ResolvedFolder{}, fmt.Errorf("the task folder reference resolved to an empty path")
	}
	folder, err := r.cfg.ResolveFolder(value)
	if err != nil {
		return runnerconfig.ResolvedFolder{}, fmt.Errorf("could not use the resolved task folder: %w", err)
	}
	return folder, nil
}

func (r *ChainRunner) successorFolder(node pkgBoards.FlowNode, rendered string) (string, error) {
	if !pkgBoards.HasContextReference(node.Settings.Folder) {
		return filesystem.NormaliseVirtual(node.Settings.FolderPath()), nil
	}
	folder, err := r.resolveRenderedTaskFolder(rendered)
	return folder.StorePath, err
}

// A new play can replace a conversation when the task folder resolves to a different store path.
// A handoff uses the source conversation's folder.
func (r *ChainRunner) chatForTaskFolder(node *pkgBoards.FlowNode, rendered string, chat string, handoff bool) (string, error) {
	folder := filesystem.NormaliseVirtual(node.Settings.FolderPath())
	dynamic := pkgBoards.HasContextReference(node.Settings.Folder)
	if dynamic {
		resolved, err := r.resolveRenderedTaskFolder(rendered)
		if err != nil {
			return "", err
		}
		folder = resolved.StorePath
		node.Settings.Folder = folder
	}
	if chat == "" || (!dynamic && !handoff) {
		return chat, nil
	}
	meta, err := r.convs.Get(chat)
	if err != nil {
		return "", err
	}
	if meta.Folder == folder {
		return chat, nil
	}
	if handoff {
		return "", fmt.Errorf("“%s” runs in another folder than the chat it would follow on from", node.Title)
	}
	return "", nil
}
