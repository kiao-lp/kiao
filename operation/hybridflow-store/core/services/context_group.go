package services

import (
	"context"
	"encoding/json"
	"path"
	"strings"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/ports"
)

type NewContextGroup struct {
	Description string
	Folder      string
	Files       []string
	Values      map[string]json.RawMessage
	ValuesType  string
}

func (req NewContextGroup) read() (entities.ContextGroup, error) {
	group := entities.ContextGroup{
		Description: strings.TrimSpace(req.Description),
		ValuesType:  strings.TrimSpace(req.ValuesType),
	}
	patch := entities.ContextGroupPatch{Folder: &req.Folder, Files: req.Files, SetValues: req.Values}
	if err := normalizeGroupPatch(&patch); err != nil {
		return group, err
	}
	if req.Values != nil {
		raw, err := json.Marshal(req.Values)
		if err != nil {
			return group, err
		}
		group.Values = string(raw)
	}
	group.Folder, group.Files = *patch.Folder, patch.Files
	return group, nil
}

func normalizeGroupPatch(p *entities.ContextGroupPatch) error {
	if err := p.Validate(); err != nil {
		return err
	}
	if p.Description != nil {
		description := strings.TrimSpace(*p.Description)
		p.Description = &description
	}
	if p.ValuesType != nil {
		valuesType := strings.TrimSpace(*p.ValuesType)
		p.ValuesType = &valuesType
	}
	if p.Folder != nil {
		folder, err := readGroupFolder(*p.Folder)
		if err != nil {
			return err
		}
		p.Folder = &folder
	}
	files, err := readGroupFiles(p.Files)
	p.Files = files
	return err
}

func checkGroupValuesType(ctx context.Context, repo ports.BoardRepository, id string) error {
	if id == "" {
		return nil
	}
	if !entities.ValidID(id) {
		return entities.Invalidf("values type must name a JSON Schema value")
	}
	_, err := findSchemaValue(ctx, repo, id)
	return err
}

func readGroupFolder(folder string) (string, error) {
	trimmed := strings.TrimSpace(folder)
	if trimmed == "" {
		return "", nil
	}
	if !strings.ContainsRune(folder, 0) && entities.HasNodeContextReference(folder) {
		return trimmed, nil
	}
	return readGroupPath(folder)
}

func readGroupFiles(files []string) ([]string, error) {
	if files == nil {
		return nil, nil
	}
	links := make([]string, 0, len(files))
	seen := make(map[string]bool, len(files))
	for _, file := range files {
		link, err := readGroupPath(file)
		if err != nil {
			return nil, err
		}
		if link == "/" {
			return nil, entities.Invalidf("a group file must be an entry inside the store")
		}
		if !seen[link] {
			links = append(links, link)
			seen[link] = true
		}
	}
	return links, nil
}

func readGroupPath(link string) (string, error) {
	rel := path.Clean(strings.TrimLeft(link, "/"))
	if link == "" || strings.ContainsRune(link, 0) || rel == ".." || strings.HasPrefix(rel, "../") {
		return "", entities.Invalidf("invalid group store path %q", link)
	}
	if rel == "." {
		return "/", nil
	}
	return "/" + rel, nil
}
