package desktop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/zhimoe/mote-bench/internal/checkpoint"
	"github.com/zhimoe/mote-bench/internal/workspace"
)

func TestDesktopCheckpointRestore(t *testing.T) {
	repo := gitRepository(t)
	store, err := workspace.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	folder, err := store.Add(repo)
	if err != nil {
		t.Fatal(err)
	}
	checkpoints, err := checkpoint.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer checkpoints.Close()
	d := &Desktop{folders: store, checkpoints: checkpoints}
	if err := os.WriteFile(filepath.Join(folder.Directory, "README.md"), []byte("first change\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder.Directory, "new.txt"), []byte("new\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := d.SaveCheckpoint(t.Context(), folder.Directory, "session", "first task"); err != nil {
		t.Fatal(err)
	}
	items, err := d.Checkpoints(t.Context(), folder.Directory, "session")
	if err != nil || len(items) != 1 {
		t.Fatalf("Checkpoints() = %+v, %v", items, err)
	}
	first := items[0]
	if err := os.WriteFile(filepath.Join(folder.Directory, "README.md"), []byte("second change\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(folder.Directory, "new.txt")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder.Directory, "later.txt"), []byte("kept\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := d.SaveCheckpoint(t.Context(), folder.Directory, "session", "second task"); err != nil {
		t.Fatal(err)
	}
	preview, err := d.PreviewCheckpoint(t.Context(), folder.Directory, "session", first.ID)
	if err != nil || !strings.Contains(preview.Patch, "+first change") || !strings.Contains(preview.Patch, "-second change") || !strings.Contains(preview.Patch, "+new") || strings.Contains(preview.Patch, "later.txt") {
		t.Fatal(preview, err)
	}
	if err := os.WriteFile(filepath.Join(folder.Directory, "README.md"), []byte("third change\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := d.RestoreCheckpoint(t.Context(), folder.Directory, "session", first.ID, preview.Revision); err == nil {
		t.Fatal("accepted stale preview")
	}
	preview, err = d.PreviewCheckpoint(t.Context(), folder.Directory, "session", first.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := d.RestoreCheckpoint(t.Context(), folder.Directory, "session", first.ID, preview.Revision); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(filepath.Join(folder.Directory, "README.md")); err != nil || string(data) != "first change\n" {
		t.Fatalf("README after restore = %q, %v", data, err)
	}
	if data, err := os.ReadFile(filepath.Join(folder.Directory, "new.txt")); err != nil || string(data) != "new\n" {
		t.Fatalf("new.txt after restore = %q, %v", data, err)
	}
	if _, err := os.Stat(filepath.Join(folder.Directory, "later.txt")); err != nil {
		t.Fatalf("later file should stay on disk: %v", err)
	}
	items, err = d.Checkpoints(t.Context(), folder.Directory, "session")
	if err != nil || len(items) != 3 || items[0].Prompt != "Before restoring a checkpoint" {
		t.Fatalf("Checkpoints() after restore = %+v, %v", items, err)
	}
	if _, err := checkpoints.Delete(folder.Directory, "session"); err != nil {
		t.Fatal(err)
	}
	if items, err = d.Checkpoints(t.Context(), folder.Directory, "session"); err != nil || len(items) != 0 {
		t.Fatalf("Checkpoints() after session delete = %+v, %v", items, err)
	}
}
