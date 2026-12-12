package credentials

import (
	"os"
	"path/filepath"
	"testing"
)

func TestGitPackCommandAdmission(t *testing.T) {
	for _, tc := range []struct {
		raw    string
		args   []string
		method string
	}{
		{"ssh://git@example.com:2222/team/repo.git", []string{"-o", "SendEnv=GIT_PROTOCOL", "-p", "2222", "git@EXAMPLE.com", "git-upload-pack '/team/repo.git'"}, GitRead},
		{"git@example.com:group/repo.git", []string{"git@example.com", "git-receive-pack 'group/repo.git'"}, GitWrite},
		{"ssh://git@[::1]:22/team/a%20b", []string{"-p", "22", "git@::1", "git-upload-pack '/team/a b'"}, GitRead},
		{"git@[::1]:team/repo.git", []string{"git@::1", "git-upload-pack 'team/repo.git'"}, GitRead},
		{"ssh://git@example.com/~/archives/Caf%C3%A9%27s%21", []string{"git@example.com", `git-upload-pack '~/archives/Café'\''s'\!''`}, GitRead},
	} {
		op, err := ParseGitCommand(tc.args)
		u, resource, urlErr := repositoryURL(tc.raw)
		if err != nil || urlErr != nil || op != (GitOperation{u.String(), resource, tc.method}) {
			t.Errorf("Git arguments and credential URL disagree for %q", tc.raw)
		}
	}
	for _, args := range [][]string{
		{"git@example.com", "git-upload-archive '/repo'"},
		{"git@example.com", "git-upload-pack '/group/../repo'"},
		{"git@example.com", "git-upload-pack '../repo'"},
		{"git@example.com", "git-upload-pack '/group//repo'"},
		{"git@example.com", "git-upload-pack '/repo' extra"},
		{"-o", "SendEnv=OTHER", "git@example.com", "git-upload-pack '/repo'"},
		{"-p", "65536", "git@example.com", "git-upload-pack '/repo'"},
		{"example.com", "git-upload-pack '/repo'"},
	} {
		if _, err := ParseGitCommand(args); err == nil {
			t.Errorf("unexpectedly admitted %q", args)
		}
	}
}

func TestGitWithoutConventionalKeysUsesSelectedSSH(t *testing.T) {
	dir := t.TempDir()
	ssh := filepath.Join(dir, "selected-ssh")
	if err := os.WriteFile(ssh, []byte("#!/bin/sh\n[ \"$1\" = git@host ] && exit 19\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_SSH", ssh)
	t.Setenv("PATH", dir)
	store, _, _ := fixture(t)
	check := func() {
		t.Helper()
		if code := RunGitSSH(store.path, store.location.Context, "", []string{"git@host", "git-upload-pack '/repo'"}); code != 19 {
			t.Fatalf("conventional SSH exit code %d", code)
		}
	}
	check()
	if err := store.Put(GitPrefix+"profile", Values{URL: "ssh://git@host/repo", HostKey: "fixture host key", Secret: "delegated identity"}); err != nil {
		t.Fatal(err)
	}
	check()
	if err := store.Put(GitPrefix+"profile", Values{}); err != nil {
		t.Fatal(err)
	}
	check()
}
