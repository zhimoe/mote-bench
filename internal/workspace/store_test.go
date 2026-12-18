package workspace

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestStoreOpenAndPersist(t *testing.T) {
	dataDir := t.TempDir()
	store, err := Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	if got := store.List(); len(got) != 0 {
		t.Fatalf("List() on empty store = %+v", got)
	}
	if store.Dir() != dataDir {
		t.Fatalf("Dir() = %q, want %q", store.Dir(), dataDir)
	}

	dir := t.TempDir()
	realDir, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	folder, err := store.Add(dir)
	if err != nil {
		t.Fatal(err)
	}
	if folder.Directory != realDir || folder.Name != filepath.Base(realDir) {
		t.Fatalf("Add() = %+v", folder)
	}
	// Adding the same directory again returns the existing record.
	again, err := store.Add(dir)
	if err != nil {
		t.Fatal(err)
	}
	if again != folder {
		t.Fatalf("duplicate Add() = %+v, want %+v", again, folder)
	}
	if len(store.List()) != 1 {
		t.Fatalf("List() = %+v", store.List())
	}

	reloaded, err := Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	got, err := reloaded.Get(folder.Directory)
	if err != nil || got != folder {
		t.Fatalf("Get() after reload = %+v, %v", got, err)
	}
}

func TestStoreAddRejectsMissingAndFiles(t *testing.T) {
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Add(filepath.Join(t.TempDir(), "missing")); err == nil {
		t.Fatal("Add(missing) should fail")
	}
	file := filepath.Join(t.TempDir(), "file.txt")
	if err := os.WriteFile(file, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Add(file); err == nil || !strings.Contains(err.Error(), "choose a folder") {
		t.Fatalf("Add(file) error = %v", err)
	}
}

func TestStoreAddResolvesSymlinks(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink permissions vary on windows")
	}
	base := t.TempDir()
	target := filepath.Join(base, "actual")
	if err := os.Mkdir(target, 0o700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(base, "link")
	if err := os.Symlink(target, link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	folder, err := store.Add(link)
	if err != nil {
		t.Fatal(err)
	}
	if folder.Directory == link || !strings.HasSuffix(folder.Directory, string(filepath.Separator)+"actual") {
		t.Fatalf("Add(link) = %+v, want resolved target", folder)
	}
	// Adding through either name resolves to the same record.
	if again, err := store.Add(target); err != nil || again != folder {
		t.Fatalf("Add(target) = %+v, %v", again, err)
	}
}

func TestStoreRenameTrustRemove(t *testing.T) {
	dataDir := t.TempDir()
	store, err := Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	folder, err := store.Add(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Rename(folder.Directory, "  "); err == nil {
		t.Fatal("Rename(blank) should fail")
	}
	if err := store.Rename("/not/registered", "x"); err == nil {
		t.Fatal("Rename(unknown) should fail")
	}
	if err := store.Rename(folder.Directory, "  My Project  "); err != nil {
		t.Fatal(err)
	}
	if got, _ := store.Get(folder.Directory); got.Name != "My Project" {
		t.Fatalf("renamed folder = %+v", got)
	}
	if store.Trusted(folder.Directory) {
		t.Fatal("new workspace must not be trusted")
	}
	if err := store.SetTrusted(folder.Directory, true); err != nil {
		t.Fatal(err)
	}
	if !store.Trusted(folder.Directory) {
		t.Fatal("workspace should be trusted")
	}
	if err := store.SetTrusted("/not/registered", true); err == nil {
		t.Fatal("SetTrusted(unknown) should fail")
	}

	reloaded, err := Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := reloaded.Get(folder.Directory); got.Name != "My Project" || !got.Trusted {
		t.Fatalf("persisted folder = %+v", got)
	}
	if err := reloaded.Remove(folder.Directory); err != nil {
		t.Fatal(err)
	}
	if _, err := reloaded.Get(folder.Directory); err == nil {
		t.Fatal("removed workspace should be gone")
	}
	// Removing a missing folder is a no-op that still persists.
	if err := reloaded.Remove("/not/registered"); err != nil {
		t.Fatal(err)
	}
}

func TestStoreAddWorktreeValidation(t *testing.T) {
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.AddWorktree(t.TempDir(), "", "branch"); err == nil {
		t.Fatal("AddWorktree without parent should fail")
	}
	if _, err := store.AddWorktree(t.TempDir(), "/parent", " "); err == nil {
		t.Fatal("AddWorktree without branch should fail")
	}
	parent := t.TempDir()
	wt := t.TempDir()
	folder, err := store.AddWorktree(wt, parent, "niya/task")
	if err != nil {
		t.Fatal(err)
	}
	if folder.WorktreeOf != parent || folder.Branch != "niya/task" {
		t.Fatalf("worktree folder = %+v", folder)
	}
}

func TestStoreOpenCorruptFile(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "workspaces.json"), []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(dir); err == nil {
		t.Fatal("Open(corrupt) should fail")
	}
}

func TestStoreConcurrentAdds(t *testing.T) {
	dataDir := t.TempDir()
	store, err := Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	dirs := make([]string, 6)
	for i := range dirs {
		dirs[i] = t.TempDir()
	}
	errs := make(chan error, len(dirs))
	for _, dir := range dirs {
		go func() {
			_, err := store.Add(dir)
			errs <- err
		}()
	}
	for range dirs {
		if err := <-errs; err != nil {
			t.Fatal(err)
		}
	}
	if got := len(store.List()); got != len(dirs) {
		t.Fatalf("List() length = %d, want %d", got, len(dirs))
	}
	reloaded, err := Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	if got := len(reloaded.List()); got != len(dirs) {
		t.Fatalf("persisted List() length = %d, want %d", got, len(dirs))
	}
}

func TestStoreAddTrustedAndDefaultMigration(t *testing.T) {
	dataDir := t.TempDir()
	store, err := Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	path := t.TempDir()
	folder, err := store.AddTrusted(path)
	if err != nil || !folder.Trusted || !store.Trusted(folder.Directory) {
		t.Fatalf("AddTrusted = %+v, %v", folder, err)
	}
	if again, err := store.AddTrusted(path); err != nil || !again.Trusted {
		t.Fatalf("AddTrusted existing = %+v, %v", again, err)
	}

	legacyDir := t.TempDir()
	legacy, err := store.Add(legacyDir)
	if err != nil || legacy.Trusted {
		t.Fatalf("Add should stay untrusted: %+v, %v", legacy, err)
	}
	upgraded, err := store.AddTrusted(legacyDir)
	if err != nil || !upgraded.Trusted || !store.Trusted(upgraded.Directory) {
		t.Fatalf("AddTrusted existing untrusted = %+v, %v", upgraded, err)
	}

	// Migration trusts existing workspaces once and then respects opt-outs.
	migDir := t.TempDir()
	migStore, err := Open(migDir)
	if err != nil {
		t.Fatal(err)
	}
	old, err := migStore.Add(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := migStore.TrustExistingDefault(); err != nil {
		t.Fatal(err)
	}
	if !migStore.Trusted(old.Directory) {
		t.Fatal("existing workspace was not trusted by migration")
	}
	if err := migStore.SetTrusted(old.Directory, false); err != nil {
		t.Fatal(err)
	}
	if err := migStore.TrustExistingDefault(); err != nil {
		t.Fatal(err)
	}
	if migStore.Trusted(old.Directory) {
		t.Fatal("migration marker did not preserve later opt-out")
	}
}
