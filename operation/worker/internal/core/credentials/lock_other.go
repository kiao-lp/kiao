//go:build !linux

package credentials

import (
	"errors"
	"os"
)

func lockVault(string) (func(), error) {
	return nil, errors.New("the shared credential store requires Linux file locking")
}

func ownedByAccount(os.FileInfo) bool { return false }
