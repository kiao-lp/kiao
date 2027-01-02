package filesystem

import (
	"path"
	"strings"

	"gopkg.in/yaml.v3"
	"kiao/agentic-resource-manager/core/entities"
)

func readSkillIdentity(dir, entry string) entities.SkillIdentity {
	var identity entities.SkillIdentity
	if entry == "" {
		return identity
	}
	if source, err := resourceFile(dir, entry); err == nil {
		if file, err := readResourceContents(source); err == nil && !file.binary() {
			markdown := strings.ReplaceAll(strings.TrimPrefix(file.data, "\ufeff"), "\r\n", "\n")
			if front, ok := strings.CutPrefix(markdown, "---\n"); ok {
				front, _, closed := strings.Cut(front+"\n", "\n---\n")
				var fields struct{ Name string }
				if closed && yaml.Unmarshal([]byte(front), &fields) == nil {
					identity.SkillName = strings.TrimSpace(fields.Name)
				}
			}
		}
	}
	if source, err := resourceFile(dir, path.Join(path.Dir(entry), "agents/openai.yaml")); err == nil {
		if file, err := readResourceContents(source); err == nil && !file.binary() {
			var fields struct {
				Interface struct {
					DisplayName string `yaml:"display_name"`
				}
			}
			if yaml.Unmarshal([]byte(file.data), &fields) == nil {
				identity.DisplayName = strings.TrimSpace(fields.Interface.DisplayName)
			}
		}
	}
	return identity
}
