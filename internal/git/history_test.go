package git

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestHistory(t *testing.T) {
	ctx := t.Context()
	d := initRepository(t)
	runGit(t, d, "remote", "add", "origin", "https://user:private@example.invalid/repo")
	r, err := Inspect(ctx, d)
	if err != nil || len(r.History) != 1 || r.History[0].Subject != "initial" || len(r.Remotes) != 1 || r.Remotes[0] != "origin" {
		t.Fatal(r, err)
	}
	for _, name := range []string{"-f", "@{-1}", "bad..path", "HEAD"} {
		if Switch(ctx, d, name, r.Head, true) == nil {
			t.Fatal("invalid branch accepted")
		}
	}
	if err = Switch(ctx, d, "feature/a", r.Head, true); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(d, "new"), []byte("feature"), 0600); err != nil {
		t.Fatal(err)
	}
	if Switch(ctx, d, r.Current, r.Head, false) == nil {
		t.Fatal("dirty switch")
	}
	if _, err = CommitAll(ctx, d, "feature"); err != nil {
		t.Fatal(err)
	}
	next, err := Inspect(ctx, d)
	if err != nil || next.Current != "feature/a" || len(next.History) != 2 {
		t.Fatal(next, err)
	}
	for _, base := range []string{r.Head, "refs/heads/" + r.Current} {
		patch, err := Compare(ctx, d, base, next.Head)
		if err != nil || !strings.Contains(patch, "+feature") {
			t.Fatal(err, patch)
		}
	}
	if _, err = Compare(ctx, d, "--output=bad", next.Head); err == nil {
		t.Fatal("unsafe ref")
	}
	if Switch(ctx, d, r.Current, r.Head, false) == nil {
		t.Fatal("stale switch")
	}
	if err = Switch(ctx, d, r.Current, next.Head, false); err != nil {
		t.Fatal(err)
	}
}

func TestRevertLiteralFile(t *testing.T) {
	d := initRepository(t)
	for _, name := range []string{"a[1]", "a1"} {
		if err := os.WriteFile(filepath.Join(d, name), []byte("sample"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if RevertFile(t.Context(), d, ".", true) == nil {
		t.Fatal("accepted directory")
	}
	if err := RevertFile(t.Context(), d, "a[1]", true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(d, "a1")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(d, "a[1]")); !os.IsNotExist(err) {
		t.Fatal(err)
	}
}
