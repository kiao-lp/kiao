//go:build !linux

package credentials

import (
	"errors"
	"os"
)

func keyFile(string) (*os.File, error) {
	return nil, errors.New("memory-backed Git keys require Linux")
}
