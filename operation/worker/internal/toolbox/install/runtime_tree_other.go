//go:build !linux && !darwin

package install

import "errors"

func publishRuntimeTree(stage, target string) error {
	return errors.New("publishing a runtime directory requires Linux or macOS")
}
