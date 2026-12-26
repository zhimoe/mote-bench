package workspace

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"
)

func newWorkspace(t *testing.T) (*Store, string) {
	t.Helper()
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	folder, err := store.Add(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return store, folder.Directory
}

func writeFile(t *testing.T, dir, name, content string) {
	t.Helper()
	path := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestFilesListsVisibleEntries(t *testing.T) {
	store, dir := newWorkspace(t)
	writeFile(t, dir, "b.txt", "b")
	writeFile(t, dir, "A.txt", "a")
	writeFile(t, dir, ".hidden", "secret")
	writeFile(t, dir, "sub/inner.txt", "inner")
	if err := os.Symlink(filepath.Join(dir, "b.txt"), filepath.Join(dir, "link.txt")); err != nil && runtime.GOOS != "windows" {
		t.Fatal(err)
	}

	entries, err := store.Files(dir, ".")
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, entry := range entries {
		names = append(names, entry.Name)
	}
	want := []string{"sub", ".hidden", "A.txt", "b.txt"}
	if !slices.Equal(names, want) {
		t.Fatalf("Files() names = %v, want %v (symlinks excluded, hidden files shown, dirs first, case-insensitive)", names, want)
	}
	if !entries[0].Directory || entries[0].Path != "sub" {
		t.Fatalf("directory entry = %+v", entries[0])
	}
	if entries[2].Directory || entries[2].Path != "A.txt" {
		t.Fatalf("file entry = %+v", entries[2])
	}

	nested, err := store.Files(dir, "sub")
	if err != nil || len(nested) != 1 || nested[0].Path != "sub/inner.txt" {
		t.Fatalf("Files(sub) = %+v, %v", nested, err)
	}
}

func TestFilesRejectsTraversalAndUnknownWorkspace(t *testing.T) {
	store, dir := newWorkspace(t)
	for _, path := range []string{"../outside", "/etc", "a/../../outside", ""} {
		if _, err := store.Files(dir, path); !errors.Is(err, fs.ErrInvalid) {
			t.Fatalf("Files(%q) error = %v, want ErrInvalid", path, err)
		}
		if _, err := store.Preview(dir, path); !errors.Is(err, fs.ErrInvalid) {
			t.Fatalf("Preview(%q) error = %v, want ErrInvalid", path, err)
		}
	}
	if _, err := store.Files("/not/registered", "."); err == nil {
		t.Fatal("Files on unregistered workspace should fail")
	}
	if _, err := store.Preview("/not/registered", "a.txt"); err == nil {
		t.Fatal("Preview on unregistered workspace should fail")
	}
}

func TestPreviewTextAndBinary(t *testing.T) {
	store, dir := newWorkspace(t)
	writeFile(t, dir, "hello.txt", "hello\nworld\n")
	preview, err := store.Preview(dir, "hello.txt")
	if err != nil {
		t.Fatal(err)
	}
	if preview.Text != "hello\nworld\n" || preview.Binary || preview.Partial || preview.Revision == "" {
		t.Fatalf("Preview(hello.txt) = %+v", preview)
	}
	// Revision is content-addressed: same content, same revision.
	writeFile(t, dir, "copy.txt", "hello\nworld\n")
	copied, err := store.Preview(dir, "copy.txt")
	if err != nil || copied.Revision != preview.Revision {
		t.Fatalf("revision mismatch: %q vs %q (%v)", copied.Revision, preview.Revision, err)
	}

	writeFile(t, dir, "blob.bin", "abc\x00def")
	binaryPreview, err := store.Preview(dir, "blob.bin")
	if err != nil {
		t.Fatal(err)
	}
	if !binaryPreview.Binary || binaryPreview.Text != "" || binaryPreview.Revision != "" {
		t.Fatalf("Preview(binary) = %+v", binaryPreview)
	}

	if err := os.Mkdir(filepath.Join(dir, "folder"), 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Preview(dir, "folder"); err == nil || !strings.Contains(err.Error(), "regular file") {
		t.Fatalf("Preview(folder) error = %v", err)
	}
}

func TestPreviewPartialAndInvalidUTF8(t *testing.T) {
	store, dir := newWorkspace(t)
	big := strings.Repeat("a", previewLimit+10)
	writeFile(t, dir, "big.txt", big)
	preview, err := store.Preview(dir, "big.txt")
	if err != nil {
		t.Fatal(err)
	}
	if !preview.Partial || len(preview.Text) != previewLimit || preview.Revision != "" {
		t.Fatalf("partial preview: partial=%v len=%d revision=%q", preview.Partial, len(preview.Text), preview.Revision)
	}

	// A multi-byte rune split exactly at the truncation boundary must be
	// trimmed rather than flipping the file to binary.
	prefix := strings.Repeat("a", previewLimit-1)
	writeFile(t, dir, "split.txt", prefix+"中文")
	split, err := store.Preview(dir, "split.txt")
	if err != nil {
		t.Fatal(err)
	}
	if split.Binary || !split.Partial || len(split.Text) != previewLimit-1 {
		t.Fatalf("split rune preview: binary=%v partial=%v len=%d", split.Binary, split.Partial, len(split.Text))
	}
	if !strings.HasSuffix(split.Text, "a") || len([]rune(split.Text)) != previewLimit-1 {
		t.Fatalf("split preview is not valid utf8 text")
	}

	writeFile(t, dir, "latin1.txt", "caf\xe9")
	bad, err := store.Preview(dir, "latin1.txt")
	if err != nil {
		t.Fatal(err)
	}
	if !bad.Binary {
		t.Fatalf("invalid utf8 should be binary: %+v", bad)
	}
}

func TestPreviewCSVAndTSV(t *testing.T) {
	store, dir := newWorkspace(t)
	writeFile(t, dir, "data.csv", "name,age\nalice,30\n\"bob, jr\",25\n")
	preview, err := store.Preview(dir, "data.csv")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(preview.Rows, [][]string{{"name", "age"}, {"alice", "30"}, {"bob, jr", "25"}}) {
		t.Fatalf("CSV rows = %v", preview.Rows)
	}
	if preview.Revision == "" {
		t.Fatal("small CSV should have a revision")
	}

	writeFile(t, dir, "data.tsv", "a\tb\n1\t2\n")
	tsv, err := store.Preview(dir, "data.tsv")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(tsv.Rows, [][]string{{"a", "b"}, {"1", "2"}}) {
		t.Fatalf("TSV rows = %v", tsv.Rows)
	}

	// Malformed CSV falls back to plain text without rows.
	writeFile(t, dir, "bad.csv", "a,\"unterminated\n")
	bad, err := store.Preview(dir, "bad.csv")
	if err != nil {
		t.Fatal(err)
	}
	if bad.Rows != nil || bad.Text == "" {
		t.Fatalf("malformed CSV preview = %+v", bad)
	}
}

func TestPreviewLargeCSVIsPartial(t *testing.T) {
	store, dir := newWorkspace(t)
	var b strings.Builder
	for i := range 501 {
		b.WriteString("row")
		b.WriteString(string(rune('a' + i%26)))
		b.WriteByte('\n')
	}
	writeFile(t, dir, "many.csv", b.String())
	preview, err := store.Preview(dir, "many.csv")
	if err != nil {
		t.Fatal(err)
	}
	if !preview.Partial || len(preview.Rows) != 500 || preview.Revision != "" {
		t.Fatalf("large CSV: partial=%v rows=%d revision=%q", preview.Partial, len(preview.Rows), preview.Revision)
	}
}

func TestResolveSymlinks(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink permissions vary on windows")
	}
	store, dir := newWorkspace(t)
	writeFile(t, dir, "real/a.txt", "a")
	outside := t.TempDir()
	writeFile(t, outside, "secret.txt", "secret")
	if err := os.Symlink(filepath.Join(dir, "real"), filepath.Join(dir, "inside")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "escape")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "secret.txt"), filepath.Join(dir, "secret.txt")); err != nil {
		t.Fatal(err)
	}

	resolved, err := store.Resolve(dir, "inside/a.txt")
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(dir, "real", "a.txt"); resolved != want {
		t.Fatalf("Resolve() = %q, want %q", resolved, want)
	}
	if _, err := store.Resolve(dir, "escape/secret.txt"); !errors.Is(err, fs.ErrPermission) {
		t.Fatalf("Resolve(escape) error = %v, want ErrPermission", err)
	}
	if _, err := store.Resolve(dir, "secret.txt"); !errors.Is(err, fs.ErrPermission) {
		t.Fatalf("Resolve(file symlink) error = %v, want ErrPermission", err)
	}
	if _, err := store.Resolve(dir, "../outside"); !errors.Is(err, fs.ErrInvalid) {
		t.Fatalf("Resolve(traversal) error = %v, want ErrInvalid", err)
	}
	if _, err := store.Resolve("/not/registered", "a.txt"); err == nil {
		t.Fatal("Resolve on unregistered workspace should fail")
	}
}

func TestSaveFileRevisionAndModes(t *testing.T) {
	store, dir := newWorkspace(t)
	path := filepath.Join(dir, "note.txt")
	if err := os.WriteFile(path, []byte("first"), 0o640); err != nil {
		t.Fatal(err)
	}
	original, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	preview, err := store.Preview(dir, "note.txt")
	if err != nil {
		t.Fatal(err)
	}

	if err := store.SaveFile(dir, "note.txt", "", "x", nil); !errors.Is(err, fs.ErrInvalid) {
		t.Fatalf("SaveFile(empty revision) error = %v", err)
	}
	if err := store.SaveFile(dir, "../note.txt", preview.Revision, "x", nil); !errors.Is(err, fs.ErrInvalid) {
		t.Fatalf("SaveFile(traversal) error = %v", err)
	}
	if err := store.SaveFile(dir, "note.txt", "stale", "x", nil); err == nil {
		t.Fatal("SaveFile with stale revision should fail")
	}
	if err := store.SaveFile(dir, "note.txt", preview.Revision, "second", nil); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) != "second" {
		t.Fatalf("saved content = %q, %v", data, err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != original.Mode().Perm() {
		t.Fatalf("mode after save = %o, want %o", info.Mode().Perm(), original.Mode().Perm())
	}
	// No temporary files left behind.
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".pi-desk-") {
			t.Fatalf("temporary file left behind: %s", entry.Name())
		}
	}
	// Old revision cannot overwrite new content.
	if err := store.SaveFile(dir, "note.txt", preview.Revision, "lost update", nil); err == nil {
		t.Fatal("stale revision after save should fail")
	}
	data, _ = os.ReadFile(path)
	if string(data) != "second" {
		t.Fatalf("content changed by stale save: %q", data)
	}
}

func TestSaveFileCSVRows(t *testing.T) {
	store, dir := newWorkspace(t)
	writeFile(t, dir, "table.csv", "a,b\n1,2\n")
	preview, err := store.Preview(dir, "table.csv")
	if err != nil {
		t.Fatal(err)
	}
	rows := [][]string{{"a", "b"}, {"1", "3"}, {"x,y", "4"}}
	if err := store.SaveFile(dir, "table.csv", preview.Revision, "", rows); err != nil {
		t.Fatal(err)
	}
	reloaded, err := store.Preview(dir, "table.csv")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(reloaded.Rows, rows) {
		t.Fatalf("saved rows = %v", reloaded.Rows)
	}

	writeFile(t, dir, "plain.txt", "a")
	txt, _ := store.Preview(dir, "plain.txt")
	if err := store.SaveFile(dir, "plain.txt", txt.Revision, "", rows); err == nil {
		t.Fatal("table edit on .txt should fail")
	}
	if err := store.SaveFile(dir, "table.csv", reloaded.Revision, strings.Repeat("x", previewLimit+1), nil); err == nil {
		t.Fatal("oversized save should fail")
	}
	if err := store.SaveFile(dir, "table.csv", reloaded.Revision, "bad\x00", nil); err == nil {
		t.Fatal("NUL save should fail")
	}
}

func TestSaveFileRejectsNonRegular(t *testing.T) {
	store, dir := newWorkspace(t)
	if err := os.Mkdir(filepath.Join(dir, "folder"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveFile(dir, "folder", "rev", "x", nil); err == nil || !strings.Contains(err.Error(), "regular file") {
		t.Fatalf("SaveFile(folder) error = %v", err)
	}
	if err := store.SaveFile(dir, "missing.txt", "rev", "x", nil); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("SaveFile(missing) error = %v", err)
	}
}
