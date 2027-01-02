package boards

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"gopkg.in/yaml.v3"
)

// Only the selected definition supplies a persona. Read the authored rules
// once, independently of the targets APM projected or compiled for a CLI.
func packageInstructions(project, persona string) (string, error) {
	var result strings.Builder
	result.WriteString(persona)
	seen := map[string]bool{strings.TrimSpace(persona): true}
	files, err := instructionFiles(project)
	if err != nil {
		return "", err
	}
	for _, path := range files {
		data, err := os.ReadFile(path)
		if err != nil {
			return "", err
		}
		scope, body, err := parseInstruction(string(data))
		if err != nil {
			return "", fmt.Errorf("check the instruction front matter in %s: %w", path, err)
		}
		if body == "" {
			continue
		}
		if scope != "" {
			fmt.Fprintf(&result, "\n\nFor files matching %s only, read and apply %s", scope, path)
		} else if !seen[body] {
			result.WriteString("\n\n" + body)
			seen[body] = true
		}
	}
	return publishedSkillInstructions(project, result.String())
}

func instructionFiles(project string) ([]string, error) {
	var files []string
	addRules := func(root string) error {
		dir := filepath.Join(root, ".apm", "instructions")
		entries, err := os.ReadDir(dir)
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil {
			return err
		}
		for _, entry := range entries {
			if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".instructions.md") {
				files = append(files, filepath.Join(dir, entry.Name()))
			}
		}
		return nil
	}
	if err := addRules(project); err != nil {
		return nil, err
	}
	// APM materializes each resolved dependency at its own module root.
	// Stop there so vendored sources, examples and skill files stay inert.
	modules := filepath.Join(project, "apm_modules")
	err := filepath.WalkDir(modules, func(path string, entry fs.DirEntry, err error) error {
		if path == modules && os.IsNotExist(err) {
			return nil
		}
		if err != nil || !entry.IsDir() {
			return err
		}
		if entry.Name() == "node_modules" || entry.Name() == ".git" || entry.Name() == ".apm" {
			return filepath.SkipDir
		}
		if _, err := os.Stat(filepath.Join(path, "apm.yml")); os.IsNotExist(err) {
			if _, err := os.Stat(filepath.Join(path, "SKILL.md")); err == nil {
				return filepath.SkipDir
			}
			return nil
		} else if err != nil {
			return err
		}
		if err := addRules(path); err != nil {
			return err
		}
		return filepath.SkipDir
	})
	return files, err
}

func parseInstruction(text string) (scope, body string, err error) {
	text = strings.ReplaceAll(strings.TrimPrefix(text, "\ufeff"), "\r\n", "\n")
	line, _, _ := strings.Cut(text, "\n")
	if strings.TrimSpace(line) != "---" {
		return "", strings.TrimSpace(text), nil
	}
	front, body, found := strings.Cut(text[len(line):]+"\n", "\n---\n")
	if !found {
		return "", "", fmt.Errorf("missing closing ---")
	}
	var header struct {
		ApplyTo yaml.Node `yaml:"applyTo"`
	}
	if err := yaml.Unmarshal([]byte(front), &header); err != nil {
		return "", "", err
	}
	var patterns []string
	switch node := header.ApplyTo; node.Kind {
	case yaml.SequenceNode:
		if err := node.Decode(&patterns); err != nil {
			return "", "", err
		}
	case yaml.ScalarNode:
		if node.Tag != "!!null" {
			patterns = splitApplyTo(node.Value)
		}
	case 0:
	default:
		return "", "", fmt.Errorf("applyTo must be a glob or list of globs")
	}
	var targets []string
	for _, pattern := range patterns {
		pattern = strings.TrimSpace(pattern)
		switch pattern {
		case "**", "**/*":
			return "", strings.TrimSpace(body), nil
		case "":
		default:
			targets = append(targets, pattern)
		}
	}
	return strings.Join(targets, ", "), strings.TrimSpace(body), nil
}

// APM accepts a comma-separated OR expression. A comma inside a glob
// such as **/*.{go,ts} or [a,b] does not start another pattern.
func splitApplyTo(value string) []string {
	var patterns []string
	start, braces := 0, 0
	var escaped, class bool
	for i, ch := range value {
		switch {
		case escaped:
			escaped = false
		case ch == '\\':
			escaped = true
		case class:
			class = ch != ']'
		case ch == '[':
			class = true
		case ch == '{':
			braces++
		case ch == '}' && braces > 0:
			braces--
		case ch == ',' && braces == 0:
			patterns = append(patterns, value[start:i])
			start = i + 1
		}
	}
	return append(patterns, value[start:])
}
