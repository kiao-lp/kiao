package filesystem

import "path/filepath"

// OverlappingPath returns the first overlapping path in others. All paths must
// be absolute and resolved. Mount aliases count even across distinct bind targets.
func OverlappingPath(path string, others []string) (string, error) {
	mounts, err := filesystemMounts()
	if err != nil {
		return "", err
	}
	for _, other := range others {
		if containsPath(path, other) || containsPath(other, path) || mounts.overlap(path, other) {
			return other, nil
		}
	}
	return "", nil
}

type stateMount struct {
	device, source, target, filesystem string
}

type stateMounts []stateMount

func (mounts stateMounts) overlap(root, state string) bool {
	stateLocations := mounts.locations(state)
	for _, r := range mounts.locations(root) {
		for _, s := range stateLocations {
			if r.device == s.device && (containsPath(r.source, s.source) || containsPath(s.source, r.source)) {
				return true
			}
		}
	}
	return false
}

// The mounted subtree's path on its filesystem is independent of the namespace
// path. Two Docker binds on different namespace paths can still overlap there.
func (mounts stateMounts) locations(path string) []stateMount {
	var locations []stateMount
	for _, mount := range mounts {
		if containsPath(path, mount.target) && path != mount.target {
			locations = append(locations, mount)
		}
	}
	if owner := mounts.covering(path); owner.target != "" {
		suffix, _ := filepath.Rel(owner.target, path)
		owner.source = filepath.Join(owner.source, suffix)
		locations = append(locations, owner)
	}
	return locations
}

func (mounts stateMounts) covering(path string) stateMount {
	var owner stateMount
	for _, mount := range mounts {
		if containsPath(mount.target, path) && len(mount.target) >= len(owner.target) {
			owner = mount
		}
	}
	return owner
}

func (mounts stateMounts) onVolume(path string) bool {
	mount := mounts.covering(path)
	return mount.target != "" && mount.target != "/" && mount.filesystem != "tmpfs" && mount.filesystem != "ramfs"
}

// Whole-tree copies and cleanup must stay on the source volume.
func (mounts stateMounts) within(path string) bool {
	for _, mount := range mounts {
		if containsPath(path, mount.target) {
			return true
		}
	}
	return false
}
