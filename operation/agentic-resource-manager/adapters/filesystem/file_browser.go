package filesystem

import (
	"context"
	"io/fs"
	"os"
	"path"
	"slices"
	"strings"

	"kiao/agentic-resource-manager/core/entities"
)

// Each request resolves the selected working tree on the manager that owns it.
func (s *Store) browseRoot(name, rel string) (*os.Root, string, error) {
	dir, err := s.resource(name)
	if err != nil {
		return nil, "", err
	}
	switch rel {
	case "", ".", "/":
		rel = "."
	default:
		if _, err := resourceFile(dir, rel); err != nil {
			return nil, "", err
		}
	}
	root, err := os.OpenRoot(dir)
	return root, rel, err
}

func visibleEntries(root *os.Root, folder string) ([]fs.DirEntry, error) {
	entries, err := fs.ReadDir(root.FS(), folder)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(entries, func(entry fs.DirEntry) bool {
		return !validResourcePath(entry.Name()) || (!entry.IsDir() && !entry.Type().IsRegular())
	}), nil
}

func describeEntry(root *os.Root, rel string, info fs.FileInfo) entities.FileEntry {
	entry := entities.FileEntry{Path: rel, IsDirectory: info.IsDir(), LastModified: info.ModTime().UnixMilli()}
	if !entry.IsDirectory {
		entry.Size = info.Size()
	} else if children, err := visibleEntries(root, rel); err == nil {
		count := len(children)
		entry.ChildrenCount = &count
	}
	return entry
}

func (s *Store) ListFiles(_ context.Context, name, folder string) ([]entities.FileEntry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	root, rel, err := s.browseRoot(name, folder)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	entries, err := visibleEntries(root, rel)
	if os.IsNotExist(err) {
		return []entities.FileEntry{}, nil
	}
	if err != nil {
		return nil, err
	}
	files := make([]entities.FileEntry, 0, len(entries))
	for _, entry := range entries {
		info, err := entry.Info()
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		files = append(files, describeEntry(root, path.Join(rel, entry.Name()), info))
	}
	slices.SortStableFunc(files, func(a, b entities.FileEntry) int {
		return strings.Compare(strings.ToLower(a.Path), strings.ToLower(b.Path))
	})
	return files, nil
}

func (s *Store) FileInfo(_ context.Context, name, file string) (*entities.FileEntry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	root, rel, err := s.browseRoot(name, file)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	info, err := root.Lstat(rel)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !info.IsDir() && !info.Mode().IsRegular() {
		return nil, entities.Invalidf("select a resource file or directory")
	}
	entry := describeEntry(root, rel, info)
	return &entry, nil
}

func (s *Store) OpenFile(_ context.Context, name, file string) (*entities.OpenFile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	root, rel, err := s.browseRoot(name, file)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	info, err := root.Lstat(rel)
	if os.IsNotExist(err) {
		return nil, entities.NotFoundf("resource file %s", file)
	}
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, entities.Invalidf("select a regular resource file")
	}
	handle, err := root.Open(rel)
	if err != nil {
		return nil, err
	}
	return &entities.OpenFile{ReadSeekCloser: handle, ModTime: info.ModTime()}, nil
}
