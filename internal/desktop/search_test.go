package desktop

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/zhimoe/mote-bench/internal/workspace"
)

func TestDesktopListFiles(t *testing.T) {
	store, err := workspace.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("a\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "node_modules"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "node_modules", "dep.js"), []byte("x\n"), 0600); err != nil {
		t.Fatal(err)
	}
	folder, err := store.Add(dir)
	if err != nil {
		t.Fatal(err)
	}
	d := &Desktop{folders: store}
	files, err := d.ListFiles(t.Context(), folder.Directory)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(files, []string{"a.txt"}) {
		t.Fatalf("ListFiles() = %v", files)
	}
}
