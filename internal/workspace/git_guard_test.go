package workspace

import (
	"encoding/json"
	"testing"
)

func TestWorkspaceFileRPCsBlockGitMetadataAndReturnNonNilEmptyFiles(t *testing.T) {
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	folder, err := store.AddTrusted(dir)
	if err != nil {
		t.Fatal(err)
	}

	// Empty directory must serialize as [] rather than null.
	files, err := store.Files(folder.Directory, ".")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(files)
	if err != nil || string(raw) != "[]" {
		t.Fatalf("empty Files() JSON = %s, err=%v; want []", raw, err)
	}

	if err := store.CreateFile(folder.Directory, "ok.txt", "hello"); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{".git", ".git/config", ".git/hooks/pre-commit", ".GIT/config", `.git\config`} {
		if err := store.CreateFile(folder.Directory, bad, "evil"); err == nil {
			t.Errorf("CreateFile accepted reserved git path %q", bad)
		}
		if err := store.SaveFile(folder.Directory, bad, "rev", "evil", nil); err == nil {
			t.Errorf("SaveFile accepted reserved git path %q", bad)
		}
		if err := store.DeleteFile(folder.Directory, bad); err == nil {
			t.Errorf("DeleteFile accepted reserved git path %q", bad)
		}
		if err := store.RenameFile(folder.Directory, "ok.txt", bad); err == nil {
			t.Errorf("RenameFile accepted reserved git destination %q", bad)
		}
		if err := store.RenameFile(folder.Directory, bad, "moved.txt"); err == nil {
			t.Errorf("RenameFile accepted reserved git source %q", bad)
		}
	}
}
