package terminals

import (
	"bytes"
	"errors"
	"os"
	"testing"
)

func TestTerminalScrollbackAndTaskIdentitySurviveRestart(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir, t.TempDir())
	info := Info{BoardID: "board-1", FlowNodeID: "script", RunID: "run-1", Title: "Check"}
	session, err := store.Create(info)
	if err != nil {
		t.Fatal(err)
	}
	original := session.Info()
	if err := store.Delete(original.ID); !errors.Is(err, ErrBusy) {
		t.Fatalf("deleted live attempt: %v", err)
	}
	payload := bytes.Repeat([]byte("0123456789abcdef"), segmentSize/16*2+3)
	if _, err := session.Write(payload); err != nil {
		t.Fatal(err)
	}
	tail, err := session.Read(int64(len(payload)))
	if err != nil {
		t.Fatal(err)
	}
	code := 7
	if err := session.Finish("exited", &code, ""); err != nil {
		t.Fatal(err)
	}
	select {
	case <-tail.Changed:
	default:
		t.Fatal("a waiting viewer missed completion")
	}
	archived := true
	title := "Review"
	if err := session.Edit(&title, &archived); err != nil {
		t.Fatal(err)
	}
	again, err := store.Create(info)
	if err != nil {
		t.Fatal(err)
	}
	if again.Info().ID == original.ID {
		t.Fatal("the replay reused the earlier terminal")
	}
	store.Close()

	reopened := NewStore(dir, store.root)
	defer reopened.Close()
	list, err := reopened.List()
	if err != nil || len(list) != 2 {
		t.Fatalf("restored list: %v, %v", list, err)
	}
	held, err := reopened.Get(original.ID)
	if err != nil {
		t.Fatal(err)
	}
	meta := held.Info()
	if meta.FlowNodeID != info.FlowNodeID || meta.BoardID != info.BoardID || meta.RunID != info.RunID || meta.Result != "exited" ||
		meta.ExitCode == nil || *meta.ExitCode != 7 || !meta.Archived || meta.Title != title || meta.Revision <= original.Revision {
		t.Fatalf("restored terminal: %+v", meta)
	}
	interrupted, err := reopened.Get(again.Info().ID)
	if err != nil || interrupted.Info().Result != "interrupted" {
		t.Fatalf("unfinished attempt: %v", err)
	}
	var seen []byte
	var cursor int64
	for {
		output, err := held.Read(cursor)
		if err != nil || output.Shell || output.Skipped != (cursor == 0) {
			t.Fatalf("read at %d: skipped=%v, shell=%v, error=%v", cursor, output.Skipped, output.Shell, err)
		}
		seen = append(seen, output.Data...)
		cursor = output.Next
		if !output.More {
			break
		}
	}
	if !bytes.Equal(seen, payload[segmentSize:]) || cursor != int64(len(payload)) {
		t.Fatal("retained output or offsets changed on restart")
	}
	if _, err := reopened.Get("../elsewhere"); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("unexpected terminal lookup: %v", err)
	}
}

func TestDeleteWakesAttachedViewersAndForgetsTheTerminal(t *testing.T) {
	store := NewStore(t.TempDir(), t.TempDir())
	defer store.Close()
	session, err := store.Create(Info{})
	if err != nil {
		t.Fatal(err)
	}
	if err := session.Finish("cancelled", nil, ""); err != nil {
		t.Fatal(err)
	}
	output, err := session.Read(0)
	if err != nil {
		t.Fatal(err)
	}
	id := session.Info().ID
	if err := store.Delete(id); err != nil {
		t.Fatal(err)
	}
	select {
	case <-output.Changed:
	default:
		t.Fatal("a detached viewer missed deletion")
	}
	if _, err := session.Read(0); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	if err := session.OpenShell(80, 24); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	if _, err := store.Get(id); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
}
