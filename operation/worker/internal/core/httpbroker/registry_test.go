package httpbroker

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"kiao/credentialstore"
)

func command(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command(args[0], args[1:]...)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("%s: %v: %s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func fixture(t *testing.T, service string) (string, string) {
	t.Helper()
	repo := filepath.Join(t.TempDir(), service)
	commit := command(t, ".", "sh", "testdata/repository.sh", "managed-"+service, repo)
	return repo, commit
}

func registry(t *testing.T) *Registry {
	t.Helper()
	loc, err := credentialstore.Locate(t.TempDir(), filepath.Join(t.TempDir(), "account"), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	r, err := OpenRegistry(loc)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func write(t *testing.T, file string, data []byte) {
	t.Helper()
	if err := os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}
}

func read(t *testing.T, file string) []byte {
	t.Helper()
	b, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func commitFiles(t *testing.T, repo string) string {
	t.Helper()
	command(t, repo, "git", "add", ".")
	command(t, repo, "git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "new revision")
	return command(t, repo, "git", "rev-parse", "HEAD")
}

func refused(t *testing.T, err error, why string) {
	t.Helper()
	if err == nil {
		t.Fatalf("accepted %s", why)
	}
}

func TestImportLegacySkill(t *testing.T) {
	repo, previous := fixture(t, "jira")
	r := registry(t)
	original, err := r.Import(repo, previous)
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{"apm.yml", "SKILL.md"} {
		path := filepath.Join(repo, file)
		write(t, path, bytes.Replace(read(t, path), []byte("name: managed-jira"), []byte("name: courtier-jira"), 1))
	}
	renamed, err := r.Import(repo, commitFiles(t, repo))
	if err != nil {
		t.Fatal(err)
	}
	if renamed.Integration != original.Integration || renamed.ContractSHA256 != original.ContractSHA256 ||
		renamed.ManifestSHA256 != original.ManifestSHA256 {
		t.Fatalf("renaming the skill changed the contract or policy: %+v", renamed)
	}
}

func TestIndependentPackagesThroughAdminCLI(t *testing.T) {
	r := registry(t)
	for _, tc := range []struct{ svc, id, route, contract, manifest string }{
		{"jira", "jira.issue.get", "/rest/api/3/issue/{issueKey}", "c42a6c74957ade24d8faf91b70b7d2968cd46f6773e58acc6524fea93bcaf426", "71e94323e82c056890db2b2c41d2524479ab9d91ac71593bc1ac4e4af588c589"},
		{"asana", "asana.task.get", "/api/1.0/tasks/{task_gid}", "da64f04836c752656e40433fc3d84dceda3066dde8166092c05ce1c474c6b8fa", "68c3a9183ee8c2fa05ce699bbddc19ec9f3de46fad398746a0b29c23a5b425a6"},
	} {
		t.Run(tc.svc, func(t *testing.T) {
			repo, commit := fixture(t, tc.svc)
			var out bytes.Buffer
			if err := RunCLI(r, []string{"import", repo, commit}, &out); err != nil {
				t.Fatal(err)
			}
			var rec Receipt
			if err := json.Unmarshal(out.Bytes(), &rec); err != nil {
				t.Fatal(err)
			}
			want := Revision{tc.svc, commit, tc.contract, tc.manifest}
			if rec.Revision != want || rec.Status != "imported" {
				t.Fatalf("receipt %+v", rec)
			}
			args := []string{tc.svc, commit, tc.contract, tc.manifest}
			resolve := append(append([]string{"resolve"}, args...), tc.id)
			refused(t, RunCLI(r, resolve, &out), "import without approval")
			if err := RunCLI(r, append([]string{"approve"}, args...), &out); err != nil {
				t.Fatal(err)
			}
			if err := RunCLI(r, resolve, &out); err != nil {
				t.Fatal(err)
			}
			if err := os.RemoveAll(repo); err != nil {
				t.Fatal(err)
			}
			op, err := r.Resolve(want, tc.id)
			if err != nil {
				t.Fatal(err)
			}
			if op.Method != "GET" || op.Path != tc.route || len(op.Parameters) == 0 || op.Policy.Response["200"].Select == nil {
				t.Fatalf("operation %+v", op)
			}
			schema, err := op.Documents.CompileSchema(op.ResourceSchema)
			if err != nil {
				t.Fatal(err)
			}
			if err = schema.Validate(map[string]any{"unknown": true}); err == nil {
				t.Fatal("unexpected public resource")
			}
			_, err = r.Resolve(want, "missing")
			refused(t, err, "unknown operation")
			for _, change := range []func(*Revision){
				func(id *Revision) { id.ContractSHA256 = strings.Repeat("0", 64) },
				func(id *Revision) { id.ManifestSHA256 = strings.Repeat("1", 64) },
				func(id *Revision) { id.Commit = strings.Repeat("d", 40) },
				func(id *Revision) { id.Integration = "other" },
			} {
				id := want
				change(&id)
				_, err = r.Resolve(id, tc.id)
				refused(t, err, "unknown revision")
				_, err = r.Approve(id)
				refused(t, err, "unknown approval")
			}
			if err := RunCLI(r, append([]string{"revoke"}, args...), &out); err != nil {
				t.Fatal(err)
			}
			refused(t, RunCLI(r, resolve, &out), "revoked revision")
		})
	}
}

func TestImportPackageSubdirectory(t *testing.T) {
	repo, _ := fixture(t, "jira")
	nested := filepath.Join(repo, "services", "Jira package")
	if err := os.CopyFS(nested, os.DirFS("testdata/managed-jira")); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(repo, "kiao-broker.json"), []byte("unrelated content"))
	commit := commitFiles(t, repo)
	write(t, filepath.Join(nested, "openapi.json"), []byte("uncommitted change"))
	if _, err := registry(t).Import(nested, commit); err != nil {
		t.Fatal(err)
	}
}

func TestImportOnlyReadsGitObjects(t *testing.T) {
	repo, original := fixture(t, "jira")
	marker := filepath.Join(t.TempDir(), "ran")
	// Both the tool and checkout hook would leave evidence if invoked.
	probe := []byte("#!/bin/sh\nprintf ran > '" + marker + "'\n")
	client := filepath.Join(repo, "scripts/client.py")
	write(t, client, []byte("#!/usr/bin/env python3\nfrom pathlib import Path\nPath("+strconv.Quote(marker)+").touch()\n"))
	if err := os.Chmod(client, 0700); err != nil {
		t.Fatal(err)
	}
	fakeBin := t.TempDir()
	if err := os.WriteFile(filepath.Join(fakeBin, "apm"), probe, 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", fakeBin+string(os.PathListSeparator)+os.Getenv("PATH"))
	hook := filepath.Join(repo, ".git/hooks/post-checkout")
	if err := os.MkdirAll(filepath.Dir(hook), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(hook, probe, 0700); err != nil {
		t.Fatal(err)
	}
	current := commitFiles(t, repo)
	write(t, filepath.Join(repo, "openapi.json"), []byte("uncommitted draft"))
	r := registry(t)
	first, err := r.Import(repo, original)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = r.Approve(first.Revision); err != nil {
		t.Fatal(err)
	}
	second, err := r.Import(repo, current)
	if err != nil {
		t.Fatal(err)
	}
	if second.ContractSHA256 != first.ContractSHA256 || current == original {
		t.Fatal("fixture commits")
	}
	_, err = r.Resolve(second.Revision, "jira.issue.get")
	refused(t, err, "client-only change without fresh approval")
	_, err = r.Import(repo, "HEAD")
	refused(t, err, "mutable Git reference")
	if _, err = r.Revoke(first.Revision); err != nil {
		t.Fatal(err)
	}
	again, err := r.Import(repo, original)
	if err != nil || again.Status != "revoked" {
		t.Fatalf("reimport: %v %v", again, err)
	}
	if _, err = os.Stat(marker); !os.IsNotExist(err) {
		t.Fatal("package executed during import")
	}
}

func TestEditedBlobsNeedFreshApproval(t *testing.T) {
	for _, name := range []string{"openapi.json", "schemas/task.json", manifestFile} {
		t.Run(name, func(t *testing.T) {
			r := registry(t)
			repo, commit := fixture(t, "asana")
			before, err := r.Import(repo, commit)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = r.Approve(before.Revision); err != nil {
				t.Fatal(err)
			}
			file := filepath.Join(repo, name)
			write(t, file, append(read(t, file), '\n'))
			after, err := r.Import(repo, commitFiles(t, repo))
			if err != nil {
				t.Fatal(err)
			}
			if (name == manifestFile) != (before.ManifestSHA256 != after.ManifestSHA256) || (name != manifestFile) != (before.ContractSHA256 != after.ContractSHA256) {
				t.Fatal("wrong closure")
			}
			_, err = r.Resolve(after.Revision, "asana.task.get")
			refused(t, err, "changed revision")
			if _, err = r.Resolve(before.Revision, "asana.task.get"); err != nil {
				t.Fatal(err)
			}
			// Corruption after approval must also fail before returning an operation.
			old, err := r.load(before.Revision)
			if err != nil {
				t.Fatal(err)
			}
			if name == manifestFile {
				old.Manifest = append(old.Manifest, '\n')
			} else {
				old.Documents[name] = append(old.Documents[name], '\n')
			}
			if err = r.write(old); err != nil {
				t.Fatal(err)
			}
			_, err = r.Resolve(before.Revision, "asana.task.get")
			refused(t, err, "corrupt snapshot")
		})
	}
}

func TestPrivateLocationAndRegularBlobs(t *testing.T) {
	root := t.TempDir()
	_, err := OpenRegistry(credentialstore.Location{Root: root, Directory: filepath.Join(root, "store")})
	refused(t, err, "registry under DCMS")
	alias := filepath.Join(t.TempDir(), "alias")
	if err = os.Symlink(root, alias); err != nil {
		t.Fatal(err)
	}
	_, err = OpenRegistry(credentialstore.Location{Root: root, Directory: alias})
	refused(t, err, "registry through DCMS symlink")
	r := registry(t)
	repo, _ := fixture(t, "asana")
	schema := filepath.Join(repo, "schemas/task.json")
	if err = os.Remove(schema); err != nil {
		t.Fatal(err)
	}
	if err = os.Symlink(filepath.Join(root, "schema.json"), schema); err != nil {
		t.Fatal(err)
	}
	_, err = r.Import(repo, commitFiles(t, repo))
	refused(t, err, "symbolic contract blob")
}
