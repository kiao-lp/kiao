package filesystem

import (
	"os"
	"path/filepath"
)

// The editable workspace belongs to the manager even when it lives in the
// document store. Keep its local checkouts out of the store's own Git index.
func PrepareWorkspace(path string) error {
	if err := os.MkdirAll(path, 0755); err != nil {
		return err
	}
	for name, content := range map[string]string{".gitignore": "*\n", ".kiao-files": "[migration]\n/\n[refactor]\n/\n"} {
		file, err := os.OpenFile(filepath.Join(path, name), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
		if os.IsExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		_, err = file.WriteString(content)
		closeErr := file.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}
