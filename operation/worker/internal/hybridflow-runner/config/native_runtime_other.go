//go:build !linux

package config

import "errors"

func checkPrivateRuntime(string) error {
	return errors.New("memory-backed native credential sessions require Linux")
}
