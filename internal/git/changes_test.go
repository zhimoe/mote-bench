package git

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseNumstat(t *testing.T) {
	stats := parseNumstat("3\t1\tfile.txt\x00" + "2\t0\t\x00old.txt\x00new.txt\x00")
	if got := stats["file.txt"]; got.additions != 3 || got.deletions != 1 {
		t.Fatalf("file.txt = %+v", got)
	}
	if got := stats["new.txt"]; got.additions != 2 || got.deletions != 0 {
		t.Fatalf("renamed new.txt = %+v", got)
	}
}

func TestStatusName(t *testing.T) {
	cases := map[string]struct {
		status    string
		untracked bool
	}{
		"??": {"untracked", true},
		" M": {"modified", false},
		"M ": {"modified", false},
		"A ": {"added", false},
		" D": {"deleted", false},
		"R ": {"renamed", false},
		"UU": {"conflicted", false},
		"AA": {"conflicted", false},
	}
	for code, want := range cases {
		status, untracked := statusName(code)
		if status != want.status || untracked != want.untracked {
			t.Fatalf("statusName(%q) = %q, %v; want %+v", code, status, untracked, want)
		}
	}
}

func TestChangeListCommitAndRevert(t *testing.T) {
	repo := initRepository(t)
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte("hello\nworld\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "new.txt"), []byte("one\ntwo\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "staged.txt"), []byte("staged\n"), 0600); err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "add", "staged.txt")

	changes, err := ChangeList(t.Context(), repo)
	if err != nil {
		t.Fatal(err)
	}
	byFile := make(map[string]Change)
	for _, change := range changes {
		byFile[change.File] = change
	}
	if got := byFile["README.md"]; got.Status != "modified" || got.Additions != 1 || got.Deletions != 0 || !strings.Contains(got.Patch, "+world") {
		t.Fatalf("README change = %+v", got)
	}
	if got := byFile["new.txt"]; got.Status != "untracked" || !got.Untracked || got.Additions != 2 || !strings.Contains(got.Patch, "+one") {
		t.Fatalf("new.txt change = %+v", got)
	}
	if got := byFile["staged.txt"]; got.Status != "added" || got.Additions != 1 {
		t.Fatalf("staged.txt change = %+v", got)
	}

	if err := RevertFile(t.Context(), repo, "README.md", false); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(filepath.Join(repo, "README.md")); err != nil || string(data) != "hello\n" {
		t.Fatalf("README after revert = %q, %v", data, err)
	}
	if err := RevertFile(t.Context(), repo, "new.txt", true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(repo, "new.txt")); !os.IsNotExist(err) {
		t.Fatalf("new.txt still exists: %v", err)
	}

	hash, err := CommitAll(t.Context(), repo, "add staged file")
	if err != nil || hash == "" {
		t.Fatalf("CommitAll() = %q, %v", hash, err)
	}
	changes, err = ChangeList(t.Context(), repo)
	if err != nil || len(changes) != 0 {
		t.Fatalf("changes after commit = %+v, %v", changes, err)
	}
}

func TestApplyHunk(t *testing.T) {
	dir := initRepository(t)
	path := filepath.Join(dir, "h.txt")
	text := "first\n" + strings.Repeat("context\n", 12) + "last\n"
	write := func(s string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(s), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(text)
	runGit(t, dir, "add", "h.txt")
	runGit(t, dir, "commit", "-m", "initial")
	write(strings.ReplaceAll(strings.ReplaceAll(text, "first", "one"), "last", "two"))
	list, err := Hunks(t.Context(), dir, "h.txt")
	if err != nil || len(list) != 2 {
		t.Fatal(err, list)
	}
	if err := ApplyHunk(t.Context(), dir, "h.txt", list[0].Revision, 0, false); err != nil {
		t.Fatal(err)
	}
	if err := ApplyHunk(t.Context(), dir, "h.txt", list[0].Revision, 0, true); err == nil {
		t.Fatal("accepted stale revision")
	}
	list, err = Hunks(t.Context(), dir, "h.txt")
	if err != nil || len(list) != 1 {
		t.Fatal(err, list)
	}
	if err := ApplyHunk(t.Context(), dir, "h.txt", list[0].Revision, 0, true); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(path)
	if err != nil || string(b) != strings.ReplaceAll(text, "first", "one") {
		t.Fatal(err, string(b))
	}
}

func TestCommitStaged(t *testing.T) {
	dir := initRepository(t)
	for _, name := range []string{"approve", "keep"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(name), 0600); err != nil {
			t.Fatal(err)
		}
	}
	runGit(t, dir, "add", "approve")
	if _, err := CommitStaged(t.Context(), dir, "approve only"); err != nil {
		t.Fatal(err)
	}
	changes, err := ChangeList(t.Context(), dir)
	if err != nil || len(changes) != 1 || changes[0].File != "keep" || !changes[0].Untracked {
		t.Fatal(changes, err)
	}
}

func TestUntrackedSymlink(t *testing.T) {
	dir := t.TempDir()
	secret := filepath.Join(t.TempDir(), "private")
	if err := os.WriteFile(secret, []byte("secret"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secret, filepath.Join(dir, "link")); err != nil {
		t.Skip(err)
	}
	if patch, _ := untrackedPatch(dir, "link"); patch != "" {
		t.Fatal("followed symlink")
	}
}

func TestRevertFileRestoresRenamedOriginal(t *testing.T) {
	repo := initRepository(t)
	if err := os.WriteFile(filepath.Join(repo, "old.txt"), []byte("content\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "add", "old.txt")
	runGit(t, repo, "commit", "-q", "-m", "add old")
	runGit(t, repo, "mv", "old.txt", "new.txt")

	if err := RevertFile(t.Context(), repo, "new.txt", false); err != nil {
		t.Fatalf("RevertFile(new.txt): %v", err)
	}
	if got, err := os.ReadFile(filepath.Join(repo, "old.txt")); err != nil || string(got) != "content\n" {
		t.Fatalf("old.txt after revert = %q, %v", got, err)
	}
	if _, err := os.Stat(filepath.Join(repo, "new.txt")); !os.IsNotExist(err) {
		t.Fatalf("new.txt should be removed after revert: %v", err)
	}
	changes, err := ChangeList(t.Context(), repo)
	if err != nil {
		t.Fatal(err)
	}
	if len(changes) != 0 {
		t.Fatalf("changes after reverting rename = %+v", changes)
	}
}

func TestMoteUploadsExcludedFromChangesAndCommitAll(t *testing.T) {
	repo := initRepository(t)
	uploadDir := filepath.Join(repo, "mote-upload-abc123")
	if err := os.MkdirAll(uploadDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(uploadDir, "spec.txt"), []byte("attachment payload\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	changes, err := ChangeList(t.Context(), repo)
	if err != nil {
		t.Fatal(err)
	}
	if len(changes) != 0 {
		t.Fatalf("ChangeList included Mote uploads: %+v", changes)
	}
	if dirty, err := DirtyCount(t.Context(), repo); err != nil || dirty != 0 {
		t.Fatalf("DirtyCount = %d, %v; want 0", dirty, err)
	}

	if err := os.WriteFile(filepath.Join(repo, "notes.txt"), []byte("real change\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	changes, err = ChangeList(t.Context(), repo)
	if err != nil {
		t.Fatal(err)
	}
	if len(changes) != 1 || changes[0].File != "notes.txt" {
		t.Fatalf("ChangeList = %+v, want only notes.txt", changes)
	}
	if dirty, err := DirtyCount(t.Context(), repo); err != nil || dirty != 1 {
		t.Fatalf("DirtyCount = %d, %v; want 1", dirty, err)
	}

	if _, err := CommitAll(t.Context(), repo, "commit real change"); err != nil {
		t.Fatal(err)
	}
	files := strings.Split(strings.TrimSpace(runOut(t, repo, "ls-files")), "\n")
	for _, f := range files {
		if strings.HasPrefix(f, "mote-upload-") {
			t.Fatalf("CommitAll committed Mote upload: %v", files)
		}
	}
	found := false
	for _, f := range files {
		if f == "notes.txt" {
			found = true
		}
	}
	if !found {
		t.Fatalf("CommitAll missed notes.txt: %v", files)
	}
	if _, err := os.Stat(filepath.Join(uploadDir, "spec.txt")); err != nil {
		t.Fatalf("upload file should remain on disk: %v", err)
	}
}
