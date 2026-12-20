package desktop

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/zhimoe/mote-bench/internal/agent"
	"github.com/zhimoe/mote-bench/internal/workspace"
)

func TestDesktopChangesCommitAndRevert(t *testing.T) {
	repo := gitRepository(t)
	store, err := workspace.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	folder, err := store.Add(repo)
	if err != nil {
		t.Fatal(err)
	}
	d := &Desktop{folders: store}
	if err := os.WriteFile(filepath.Join(folder.Directory, "README.md"), []byte("hello\nworld\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder.Directory, "task.txt"), []byte("one\ntwo\n"), 0600); err != nil {
		t.Fatal(err)
	}
	set, err := d.Changes(t.Context(), folder.Directory, "")
	if err != nil {
		t.Fatal(err)
	}
	if !set.Git || set.Branch == "" || len(set.Changes) != 2 {
		t.Fatalf("Changes() = %+v", set)
	}
	statuses := make(map[string]agent.Diff)
	for _, change := range set.Changes {
		statuses[change.File] = change
	}
	if got := statuses["README.md"]; got.Status != "modified" || got.Additions != 1 {
		t.Fatalf("README change = %+v", got)
	}
	if got := statuses["task.txt"]; got.Status != "untracked" || got.Additions != 2 {
		t.Fatalf("task change = %+v", got)
	}
	if err := d.RevertFile(t.Context(), folder.Directory, "README.md", false); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(filepath.Join(folder.Directory, "README.md")); err != nil || string(data) != "hello\n" {
		t.Fatalf("README after revert = %q, %v", data, err)
	}
	hash, err := d.Commit(t.Context(), folder.Directory, "commit task file")
	if err != nil || hash == "" {
		t.Fatalf("Commit() = %q, %v", hash, err)
	}
	if set, err = d.Changes(t.Context(), folder.Directory, ""); err != nil || len(set.Changes) != 0 {
		t.Fatalf("Changes() after commit = %+v, %v", set, err)
	}
}

func TestDesktopFileOperationsAndSearch(t *testing.T) {
	store, err := workspace.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	folder, err := store.Add(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	d := &Desktop{folders: store}
	if err := d.CreateFile(folder.Directory, "src/hello.txt", "one\ntwo\n"); err != nil {
		t.Fatal(err)
	}
	entries, err := d.Files(folder.Directory, "src")
	if err != nil || len(entries) != 1 || entries[0].Name != "hello.txt" {
		t.Fatalf("Files() = %+v, %v", entries, err)
	}
	preview, err := d.Preview(folder.Directory, "src/hello.txt")
	if err != nil || preview.Text != "one\ntwo\n" || preview.Revision == "" {
		t.Fatalf("Preview() = %+v, %v", preview, err)
	}
	if err := d.SaveFile(folder.Directory, "src/hello.txt", preview.Revision, "one\ntwo\nthree\n", nil); err != nil {
		t.Fatal(err)
	}
	matches, err := d.SearchFiles(t.Context(), folder.Directory, "three", 20)
	if err != nil || len(matches) == 0 || matches[0].Path != "src/hello.txt" || matches[0].Line != 3 {
		t.Fatalf("SearchFiles() = %+v, %v", matches, err)
	}
	if err := d.RenameFile(folder.Directory, "src/hello.txt", "src/renamed.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := d.Preview(folder.Directory, "src/renamed.txt"); err != nil {
		t.Fatal(err)
	}
	if err := d.DeleteFile(folder.Directory, "src/renamed.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := d.Preview(folder.Directory, "src/renamed.txt"); err == nil {
		t.Fatal("deleted file still previews")
	}
}
