package playback

import (
	"strings"
	"testing"
)

func TestLiveScriptOutputMasksAcrossWritesBeforeItsLogLimit(t *testing.T) {
	var terminal strings.Builder
	stream := scriptStream{secrets: []string{"private-key", "private"}, terminal: &terminal}
	_, _ = stream.Write([]byte("ready\npri"))
	if got := terminal.String(); got != "ready\n" {
		t.Fatalf("first live output = %q", got)
	}
	_, _ = stream.Write([]byte("vate"))
	if got := terminal.String(); got != "ready\n" {
		t.Fatalf("a longer match remains possible: %q", got)
	}
	_, _ = stream.Write([]byte("-key\n"))
	if got := terminal.String(); got != "ready\n***********\n" {
		t.Fatalf("live output after the match = %q", got)
	}
	padding := strings.Repeat("x", maxScriptStreamBytes)
	_, _ = stream.Write([]byte(padding + "private"))
	stream.emit(nil, true)
	if !stream.truncated() || len(stream.text()) != maxScriptStreamBytes || !strings.HasSuffix(terminal.String(), padding+"*******") {
		t.Fatal("terminal output should continue beyond the per-stream script log and mask a match at EOF")
	}
}
