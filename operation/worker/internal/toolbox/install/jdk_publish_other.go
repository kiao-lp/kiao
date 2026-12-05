//go:build !linux

package install

import "errors"

func publishJDK(stage, target string) error {
	return errors.New("Temurin installation requires Linux")
}
