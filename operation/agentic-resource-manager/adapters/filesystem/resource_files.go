package filesystem

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"kiao/agentic-resource-manager/core/entities"
)

type resourceContents struct {
	data string
	mode os.FileMode
}

func readResourceContents(path string) (resourceContents, error) {
	info, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return resourceContents{}, entities.NotFoundf("resource file %s", filepath.Base(path))
	}
	if err != nil {
		return resourceContents{}, err
	}
	if !info.Mode().IsRegular() {
		return resourceContents{}, entities.Invalidf("select a regular resource file")
	}
	data, err := os.ReadFile(path)
	return resourceContents{data: string(data), mode: info.Mode().Perm()}, err
}

func (file resourceContents) binary() bool {
	return !utf8.ValidString(file.data) || strings.ContainsRune(file.data, 0)
}

func (file resourceContents) checkRevision(revision string) error {
	digest := (entities.ResourceFile{Content: file.data}).Versioned().Revision
	if revision != digest && revision != strconv.Quote(digest) {
		return entities.ErrFileRevision
	}
	return nil
}

func (s *Store) ReadResourceFile(_ context.Context, name, path string) (*entities.ResourceFile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	dir, err := s.resource(name)
	if err != nil {
		return nil, err
	}
	source, err := resourceFile(dir, path)
	if err != nil {
		return nil, err
	}
	file, err := readResourceContents(source)
	if err != nil {
		return nil, err
	}
	result := (entities.ResourceFile{Path: path, Content: file.data}).Versioned()
	if file.binary() {
		result.Content, result.Binary = "", true
	}
	return &result, nil
}

func (s *Store) WriteResourceFile(_ context.Context, name string, file entities.ResourceFile) error {
	return s.writeResourceFile(name, file, false)
}

func (s *Store) CreateResourceFile(_ context.Context, name string, file entities.ResourceFile) error {
	return s.writeResourceFile(name, file, true)
}

func (s *Store) writeResourceFile(name string, file entities.ResourceFile, createOnly bool) error {
	data := resourceContents{data: file.Content, mode: 0644}
	if file.Binary || data.binary() {
		return entities.Invalidf("resource content must be UTF-8 text")
	}
	if len(data.data) > entities.MaxResourceFileBytes {
		return entities.Invalidf("resource file exceeds 4 MiB")
	}
	return s.editResourceFiles(name, func(dir string) (func() error, error) {
		path, err := resourceFile(dir, file.Path)
		if err != nil {
			return nil, err
		}
		if file.Path == configurationFile && isAgentDirectory(dir) {
			return nil, entities.Invalidf("edit agent settings through the agent fields")
		}
		var before resourceContents
		replace := false
		if !createOnly {
			before, err = readResourceContents(path)
			if err == nil {
				if file.Revision != "" {
					if err = before.checkRevision(file.Revision); err != nil {
						return nil, err
					}
				}
				if before.binary() {
					return nil, entities.Invalidf("binary resource files cannot be edited as text")
				}
				data.mode, replace = before.mode, true
			} else if !errors.Is(err, entities.ErrNotFound) {
				return nil, err
			} else if file.Revision != "" {
				return nil, errors.Join(err, entities.ErrFileRevision)
			}
		}
		if err = os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			return nil, err
		}
		if err = writeAtomicFile(path, []byte(data.data), data.mode, replace); os.IsExist(err) {
			return nil, entities.Conflictf("a file or directory already exists at %s", file.Path)
		} else if err != nil {
			return nil, err
		}
		return func() error {
			if replace {
				return writeAtomicFile(path, []byte(before.data), before.mode, true)
			}
			return os.Remove(path)
		}, nil
	})
}

func fixedResourcePath(dir, path string) bool {
	return path == manifestFile || (isAgentDirectory(dir) && (path == configurationFile || path == definitionFile(dir)))
}

func (s *Store) MoveResourceFile(_ context.Context, name, path, destination, revision string) error {
	return s.changeResourcePath(name, path, revision, func(dir, source string, _ resourceContents) (func() error, error) {
		target, err := resourceFile(dir, destination)
		if err != nil {
			return nil, err
		}
		if fixedResourcePath(dir, destination) {
			return nil, entities.Invalidf("use the package file's existing path for %s", destination)
		}
		if err = os.MkdirAll(filepath.Dir(target), 0755); err != nil {
			return nil, err
		}
		if err = moveResourceContents(source, target); os.IsExist(err) {
			return nil, entities.Conflictf("a file or directory already exists at %s", destination)
		} else if err != nil {
			return nil, err
		}
		return func() error { return moveResourceContents(target, source) }, nil
	})
}

func moveResourceContents(source, destination string) error {
	if err := os.Link(source, destination); err != nil {
		return err
	}
	if err := os.Remove(source); err != nil {
		return errors.Join(err, os.Remove(destination))
	}
	return nil
}

func (s *Store) DeleteResourceFile(_ context.Context, name, path, revision string) error {
	return s.changeResourcePath(name, path, revision, func(_, source string, before resourceContents) (func() error, error) {
		if err := os.Remove(source); err != nil {
			return nil, err
		}
		return func() error { return writeAtomicFile(source, []byte(before.data), before.mode, false) }, nil
	})
}

func (s *Store) changeResourcePath(name, path, revision string, change func(string, string, resourceContents) (func() error, error)) error {
	return s.editResourceFiles(name, func(dir string) (func() error, error) {
		source, err := resourceFile(dir, path)
		if err != nil {
			return nil, err
		}
		if fixedResourcePath(dir, path) {
			return nil, entities.Invalidf("%s is required by the package", path)
		}
		before, err := readResourceContents(source)
		if err != nil {
			return nil, err
		}
		if err = before.checkRevision(revision); err != nil {
			return nil, err
		}
		return change(dir, source, before)
	})
}

func (s *Store) editResourceFiles(name string, edit func(string) (func() error, error)) error {
	if r := s.snapshot.byName[name]; r != nil {
		return r.readOnly()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	dir, err := s.resource(name)
	if err != nil {
		return err
	}
	var metadata []byte
	var metadataPath string
	if isAgentDirectory(dir) {
		metadataPath, err = resourceFile(dir, configurationFile)
		if err != nil {
			return err
		}
		metadata, err = nextAgentMetadata(metadataPath)
		if err != nil {
			return err
		}
	}
	undo, err := edit(dir)
	if err != nil || metadata == nil {
		return err
	}
	if err = atomicWrite(metadataPath, metadata); err != nil {
		return errors.Join(err, undo())
	}
	return nil
}

func nextAgentMetadata(path string) ([]byte, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(data, &fields) != nil || fields == nil {
		return nil, entities.Invalidf("fix the JSON in %s before editing package files", configurationFile)
	}
	var revision int64
	if value, ok := fields["revision"]; ok {
		if err = json.Unmarshal(value, &revision); err != nil {
			return nil, entities.Invalidf("fix the revision in %s before editing package files", configurationFile)
		}
	}
	fields["revision"] = []byte(strconv.FormatInt(revision+1, 10))
	fields["updatedAt"], err = time.Now().UTC().MarshalJSON()
	if err != nil {
		return nil, err
	}
	updated, err := json.MarshalIndent(fields, "", "  ")
	return append(updated, '\n'), err
}
