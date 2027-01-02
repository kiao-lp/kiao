package boards

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPackageInstructions(t *testing.T) {
	project := t.TempDir()
	write := func(name, text string) {
		t.Helper()
		path := filepath.Join(project, name)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	const guidance = "# Developer guidance\nUse software-design for code and code-adjacent-documentation for documentation."
	const all = "---\ndescription: metadata only\napplyTo: \"**\"\n---\n"
	const rules = ".apm/instructions/"
	// APM assigns separate module roots to direct, aliased and transitive
	// packages. A dependency can carry an entire copy of another package.
	for _, root := range []string{"", "apm_modules/_local/first/", "apm_modules/second/", "apm_modules/_local/slot/shared/"} {
		write(root+"apm.yml", "version: 1.0.0\n")
		write(root+".apm/agents/other.agent.md", "Other persona")
		write(root+rules+"same.instructions.md", all+"Unique rule in "+root+"package")
		write(root+rules+"guide.instructions.md", all+guidance)
		write(root+rules+"ignored.md", "Unrelated Markdown")
		write(root+".apm/resources/unused/"+rules+"unused.instructions.md", "Unselected resource")
	}
	write(rules+"plain.instructions.md", "Local plain text")
	write("apm_modules/_local/first/"+rules+"extra.instructions.md", "---\ndescription: direct\n---\nDirect extra")
	write("apm_modules/_local/slot/shared/"+rules+"extra.instructions.md", "Transitive extra")
	const targeted = "apm_modules/second/" + rules + "go.instructions.md"
	write(targeted, "---\napplyTo: '**/*.go'\n---\nScoped body")
	write("apm_modules/standalone/SKILL.md", "Skill body")
	write("apm_modules/standalone/example/apm.yml", "name: sample")
	write("apm_modules/standalone/example/"+rules+"demo.instructions.md", "Unselected resource")
	write(".claude/rules/same.md", "Projected rule")
	write("CLAUDE.md", "Compiled rule")
	write("AGENTS.md", "Compiled rule")
	for _, name := range []string{"software-design", "code-adjacent-documentation"} {
		for _, projection := range []string{".agents", ".claude"} {
			write(projection+"/skills/"+name+"/SKILL.md", "---\ndescription: Select "+name+"\n---\nSkill body")
		}
	}
	got, err := packageInstructions(project, "Selected persona")
	if err != nil {
		t.Fatal(err)
	}
	for _, marker := range []string{"Selected persona", guidance, "Local plain text", "Direct extra", "Transitive extra",
		"**/*.go", filepath.Join(project, targeted), "Skill software-design:", "Skill code-adjacent-documentation:",
		"Select software-design", "Select code-adjacent-documentation"} {
		if strings.Count(got, marker) != 1 {
			t.Errorf("expected %q once in %q", marker, got)
		}
	}
	if strings.Count(got, "Unique rule in ") != 4 || !strings.HasPrefix(got, "Selected persona\n\n") {
		t.Errorf("lost persona or same-named rules: %s", got)
	}
	for _, marker := range []string{"Other persona", "Unrelated Markdown", "Compiled rule", "Projected rule",
		"Skill body", "Unselected resource", "Scoped body", "metadata only", "applyTo:"} {
		if strings.Contains(got, marker) {
			t.Errorf("unexpected %s in %s", marker, got)
		}
	}
	again, err := packageInstructions(project, "Selected persona")
	if err != nil || got != again {
		t.Fatalf("unstable package instructions: %v", err)
	}
	write(rules+"bad.instructions.md", "---\napplyTo: [\n---\nInvalid")
	if _, err := packageInstructions(project, ""); err == nil || !strings.Contains(err.Error(), "bad.instructions.md") {
		t.Fatalf("missing diagnostic for malformed rule: %v", err)
	}
}

func TestInstructionScope(t *testing.T) {
	for _, test := range []struct{ yaml, scope string }{
		{"description: general", ""},
		{"applyTo: ''", ""},
		{"applyTo: '**'", ""},
		{"applyTo: '**/*'", ""},
		{"applyTo: ['**/*.js', '**']", ""},
		{"applyTo: 'docs/**, **/*'", ""},
		{"applyTo: '*'", "*"},
		{"applyTo: ['**/*.js', '**/*.ts']", "**/*.js, **/*.ts"},
		{"applyTo: 'src/**/*.{go,ts},docs/**'", "src/**/*.{go,ts}, docs/**"},
		{"applyTo: 'docs/{one,**,two}/[a,b]'", "docs/{one,**,two}/[a,b]"},
		{"applyTo: 'one\\,**'", "one\\,**"},
	} {
		scope, body, err := parseInstruction("\ufeff---\r\n" + test.yaml + "\r\n---\r\n\r\nRule\r\n---\r\nMore")
		if err != nil || scope != test.scope || body != "Rule\n---\nMore" {
			t.Errorf("%s: got scope %q, body %q, error %v", test.yaml, scope, body, err)
		}
	}
	for _, text := range []string{"---\napplyTo: '**/*.go'\n", "---\napplyTo: {key: value}\n---\nBody"} {
		if _, _, err := parseInstruction(text); err == nil {
			t.Errorf("accepted invalid scope %q", text)
		}
	}
}
