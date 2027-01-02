// Package gitidentity shares the store's Git identity with KIAO subprocesses.
package gitidentity

import (
	"os"
	"path/filepath"
	"strings"
)

func Path(statePath string) string {
	return filepath.Join(statePath, "git.conf")
}

// Install adds a command-scope include to the service environment before it starts
// any children. Git reads the file on each invocation, including during a harness turn.
// An absent include is ignored. Move inherited identity variables to the same
// scope first so they still work as fallbacks and the saved identity can win.
func Install(statePath string) error {
	path, err := filepath.Abs(Path(statePath))
	if err != nil {
		return err
	}
	// Git propagates -c through this variable. Agent shells can filter the individual
	// GIT_CONFIG_KEY_* names while leaving GIT_CONFIG_COUNT set.
	const envKey = "GIT_CONFIG_PARAMETERS"
	parameters := []string{strings.TrimSpace(os.Getenv(envKey))}
	inherited := []struct{ env, config string }{
		{"GIT_AUTHOR_NAME", "author.name"},
		{"GIT_AUTHOR_EMAIL", "author.email"},
		{"GIT_COMMITTER_NAME", "committer.name"},
		{"GIT_COMMITTER_EMAIL", "committer.email"},
	}
	for _, entry := range inherited {
		if value, ok := os.LookupEnv(entry.env); ok {
			parameters = append(parameters, QuoteWord(entry.config)+"="+QuoteWord(value))
		}
	}
	parameters = append(parameters, QuoteWord("include.path")+"="+QuoteWord(path), QuoteWord("include.path")+"="+QuoteWord(filepath.Join(filepath.Dir(path), "git-ssh.conf")))
	if err := os.Setenv(envKey, strings.TrimSpace(strings.Join(parameters, " "))); err != nil {
		return err
	}
	for _, entry := range inherited {
		if err := os.Unsetenv(entry.env); err != nil {
			return err
		}
	}
	return nil
}

var escapeWord = strings.NewReplacer("'", "'\\''", "!", "'\\!'")

// QuoteWord is Git's sq_quote syntax for propagated configuration and SSH pack commands.
func QuoteWord(value string) string { return "'" + escapeWord.Replace(value) + "'" }
