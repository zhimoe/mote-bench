package checkpoint

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestStoreRetentionAndReopen(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	var pruned []Checkpoint
	for i := 0; i < 25; i++ {
		items, err := store.Add("/repo", "session", Checkpoint{ID: strconv.Itoa(i), SHA: "sha" + strconv.Itoa(i)})
		if err != nil {
			t.Fatal(err)
		}
		pruned = append(pruned, items...)
	}
	if len(pruned) != 5 || pruned[0].ID != "0" || pruned[4].ID != "4" {
		t.Fatalf("pruned = %+v", pruned)
	}
	items := store.List("/repo", "session")
	if len(items) != limit || items[0].ID != "24" || items[limit-1].ID != "5" {
		t.Fatalf("List() = %+v", items)
	}
	if _, ok := store.Get("/repo", "session", "5"); !ok {
		t.Fatal("checkpoint 5 was pruned too early")
	}
	if _, ok := store.Get("/repo", "session", "4"); ok {
		t.Fatal("checkpoint 4 should have been pruned")
	}
	if items := store.List("/repo", "other-session"); len(items) != 0 {
		t.Fatalf("other session leaked checkpoints: %+v", items)
	}
	reopened, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if items := reopened.List("/repo", "session"); len(items) != limit || items[0].ID != "24" {
		t.Fatalf("List() after reopen = %+v", items)
	}
}

func TestDeleteSessionCheckpoints(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, err := store.Add("/repo", "a", Checkpoint{ID: "1"}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Add("/repo", "b", Checkpoint{ID: "2"}); err != nil {
		t.Fatal(err)
	}
	removed, err := store.Delete("/repo", "a")
	if err != nil || len(removed) != 1 || removed[0].ID != "1" {
		t.Fatalf("Delete() = %+v, %v", removed, err)
	}
	if items := store.List("/repo", "a"); len(items) != 0 {
		t.Fatalf("session a still has checkpoints: %+v", items)
	}
	if items := store.List("/repo", "b"); len(items) != 1 {
		t.Fatalf("session b lost its checkpoint: %+v", items)
	}
	reopened, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if items := reopened.List("/repo", "a"); len(items) != 0 {
		t.Fatalf("deleted checkpoints came back after reopen: %+v", items)
	}
	if removed, err := store.Delete("/repo", "missing"); err != nil || removed != nil {
		t.Fatalf("Delete(missing) = %+v, %v", removed, err)
	}
}

func TestTokenIsStable(t *testing.T) {
	first := Token("/repo", "a")
	second := Token("/repo", "a")
	if first != second {
		t.Fatal("Token is not stable")
	}
	if Token("/repo", "a") == Token("/repo", "b") || Token("/repo", "a") == Token("/other", "a") {
		t.Fatal("Token does not separate sessions or directories")
	}
}

func TestSQLiteSnapshotPreviewRestoreAndSessionChanges(t *testing.T) {
	ws := t.TempDir()
	dbDir := t.TempDir()
	store, err := Open(dbDir)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	// Plain non-Git workspace with nested files + ignored dir.
	if err := os.MkdirAll(filepath.Join(ws, "docs"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(ws, "node_modules", "pkg"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "notes.txt"), []byte("line 1\nline 2\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "docs", "brief.md"), []byte("# Brief\nhello\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "node_modules", "pkg", "index.js"), []byte("ignored\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	cp1, err := store.Snapshot(t.Context(), ws, "ses-1", "initial task")
	if err != nil {
		t.Fatal(err)
	}

	// Mutate workspace: modify notes.txt, delete docs/brief.md, add new.txt.
	if err := os.WriteFile(filepath.Join(ws, "notes.txt"), []byte("line 1\nline 2 edited\nline 3\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(ws, "docs", "brief.md")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "new.txt"), []byte("created later\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	// SessionChanges compares baseline (cp1) vs current disk.
	diffs, err := store.SessionChanges(t.Context(), ws, "ses-1")
	if err != nil {
		t.Fatal(err)
	}
	if len(diffs) != 3 {
		t.Fatalf("SessionChanges() = %+v, want 3 changes", diffs)
	}
	byFile := map[string]string{}
	for _, d := range diffs {
		byFile[d.File] = d.Status
	}
	if byFile["notes.txt"] != "modified" || byFile["docs/brief.md"] != "deleted" || byFile["new.txt"] != "added" {
		t.Fatalf("unexpected statuses: %+v", byFile)
	}

	// Revert single added file -> removed from disk.
	if err := store.RevertSessionFile(t.Context(), ws, "ses-1", "new.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(ws, "new.txt")); !os.IsNotExist(err) {
		t.Fatalf("new.txt should be deleted after revert, err=%v", err)
	}

	// Recreate later.txt and test overlay preview & restore to cp1.
	if err := os.WriteFile(filepath.Join(ws, "later.txt"), []byte("keep me\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	preview, err := store.Preview(t.Context(), ws, "ses-1", cp1.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(preview.Patch, "-line 2 edited") || !strings.Contains(preview.Patch, "+line 2") || !strings.Contains(preview.Patch, "+# Brief") || strings.Contains(preview.Patch, "later.txt") {
		t.Fatalf("unexpected preview patch:\n%s", preview.Patch)
	}
	if err := store.Restore(t.Context(), ws, "ses-1", cp1.ID, preview.Revision); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(filepath.Join(ws, "notes.txt")); err != nil || string(got) != "line 1\nline 2\n" {
		t.Fatalf("notes.txt = %q, %v", got, err)
	}
	if got, err := os.ReadFile(filepath.Join(ws, "docs", "brief.md")); err != nil || string(got) != "# Brief\nhello\n" {
		t.Fatalf("docs/brief.md = %q, %v", got, err)
	}
	if _, err := os.Stat(filepath.Join(ws, "later.txt")); err != nil {
		t.Fatalf("later.txt must stay on disk: %v", err)
	}

	// Deleting session checkpoints should GC all unreferenced blobs.
	if _, err := store.Delete(ws, "ses-1"); err != nil {
		t.Fatal(err)
	}
	var blobCount int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM blobs`).Scan(&blobCount); err != nil {
		t.Fatal(err)
	}
	if blobCount != 0 {
		t.Fatalf("expected 0 blobs after delete GC, got %d", blobCount)
	}
}
