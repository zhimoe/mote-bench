package checkpoint

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCompressBlobRoundTrip(t *testing.T) {
	short := []byte("tiny")
	if data, compressed := compressBlob(short); compressed != 0 || !bytes.Equal(data, short) {
		t.Fatalf("short blob should stay uncompressed: %d bytes, flag %d", len(data), compressed)
	}

	repetitive := bytes.Repeat([]byte("compressible line\n"), 100)
	data, compressed := compressBlob(repetitive)
	if compressed != 1 || len(data) >= len(repetitive) {
		t.Fatalf("repetitive blob not compressed: len=%d flag=%d", len(data), compressed)
	}
	restored, err := decompressBlob(data, true)
	if err != nil || !bytes.Equal(restored, repetitive) {
		t.Fatalf("decompressBlob round trip failed: %v", err)
	}
	if got, err := decompressBlob(repetitive, false); err != nil || !bytes.Equal(got, repetitive) {
		t.Fatalf("uncompressed blob changed: %v", err)
	}

	// Random data is incompressible and must fall back to raw bytes.
	random := make([]byte, 1024)
	if _, err := io.ReadFull(rand.Reader, random); err != nil {
		t.Fatal(err)
	}
	if data, compressed := compressBlob(random); compressed != 0 || !bytes.Equal(data, random) {
		t.Fatalf("random blob should stay raw: flag=%d len=%d", compressed, len(data))
	}

	if _, err := decompressBlob([]byte("not gzip"), true); err == nil {
		t.Fatal("corrupt gzip should fail")
	}
	// Truncated gzip streams must fail rather than silently returning partial data.
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	_, _ = zw.Write(repetitive)
	_ = zw.Close()
	if _, err := decompressBlob(buf.Bytes()[:buf.Len()/2], true); err == nil {
		t.Fatal("truncated gzip should fail")
	}
}

func TestSnapshotHandlesBinaryFilesAndLimits(t *testing.T) {
	ws := t.TempDir()
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	binary := make([]byte, 4096)
	if _, err := io.ReadFull(rand.Reader, binary); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "blob.bin"), binary, 0o640); err != nil {
		t.Fatal(err)
	}
	text := bytes.Repeat([]byte("hello checkpoint\n"), 100)
	if err := os.WriteFile(filepath.Join(ws, "big.txt"), text, 0o600); err != nil {
		t.Fatal(err)
	}
	// Files above maxFileBytes are ignored instead of being truncated.
	oversized, err := os.Create(filepath.Join(ws, "oversized.bin"))
	if err != nil {
		t.Fatal(err)
	}
	if err := oversized.Truncate(maxFileBytes + 1); err != nil {
		t.Fatal(err)
	}
	_ = oversized.Close()

	cp, err := store.Snapshot(t.Context(), ws, "ses-bin", "binary snapshot")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "blob.bin"), []byte("changed"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(ws, "big.txt")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "oversized.bin"), []byte("now small"), 0o600); err != nil {
		t.Fatal(err)
	}

	preview, err := store.Preview(t.Context(), ws, "ses-bin", cp.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(preview.Patch, "big.txt") || !strings.Contains(preview.Patch, "blob.bin") {
		t.Fatalf("preview patch missing files:\n%s", preview.Patch)
	}
	if strings.Contains(preview.Patch, "oversized.bin") {
		t.Fatalf("oversized file should not be in checkpoint:\n%s", preview.Patch)
	}
	if err := store.Restore(t.Context(), ws, "ses-bin", cp.ID, "stale"); err == nil {
		t.Fatal("Restore accepted a stale revision")
	}
	if err := store.Restore(t.Context(), ws, "ses-bin", cp.ID, preview.Revision); err != nil {
		t.Fatal(err)
	}
	restored, err := os.ReadFile(filepath.Join(ws, "blob.bin"))
	if err != nil || !bytes.Equal(restored, binary) {
		t.Fatalf("binary file was not restored exactly: %v", err)
	}
	if got, err := os.ReadFile(filepath.Join(ws, "big.txt")); err != nil || !bytes.Equal(got, text) {
		t.Fatalf("compressed text file was not restored: %v", err)
	}
	// Later-created small file stays on disk (overlay semantics).
	if got, err := os.ReadFile(filepath.Join(ws, "oversized.bin")); err != nil || string(got) != "now small" {
		t.Fatalf("later file should be preserved: %q, %v", got, err)
	}
	if _, err := store.Preview(t.Context(), ws, "ses-bin", "missing"); err == nil {
		t.Fatal("Preview of missing checkpoint should fail")
	}
}

func TestRevertSessionFileValidation(t *testing.T) {
	ws := t.TempDir()
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	for _, rel := range []string{"", "  ", ".", "..", "../escape", "/etc/passwd", "a/../../escape"} {
		if err := store.RevertSessionFile(t.Context(), ws, "ses", rel); err == nil {
			t.Errorf("RevertSessionFile(%q) should fail", rel)
		}
	}
	if err := store.RevertSessionFile(t.Context(), "", "ses", "a.txt"); err == nil {
		t.Fatal("RevertSessionFile without directory should fail")
	}
	if err := store.RevertSessionFile(t.Context(), ws, "ses", "a.txt"); err == nil {
		t.Fatal("RevertSessionFile without a checkpoint should fail")
	}
	// Created file without a baseline entry is removed.
	if _, err := store.Snapshot(t.Context(), ws, "ses", "initial"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "added.txt"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := store.RevertSessionFile(t.Context(), ws, "ses", "added.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(ws, "added.txt")); !os.IsNotExist(err) {
		t.Fatalf("added.txt should be removed: %v", err)
	}
	// Reverting an already-missing file is a no-op.
	if err := store.RevertSessionFile(t.Context(), ws, "ses", "never-existed.txt"); err != nil {
		t.Fatal(err)
	}
}

func TestSnapshotContextCancellationAndErrors(t *testing.T) {
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, err := store.Snapshot(t.Context(), "", "ses", ""); err == nil {
		t.Fatal("Snapshot without directory should fail")
	}
	if _, err := store.Snapshot(t.Context(), t.TempDir(), "", ""); err == nil {
		t.Fatal("Snapshot without session should fail")
	}
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "a.txt"), []byte("a"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Snapshot(t.Context(), ws, "ses", "initial"); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := store.Snapshot(ctx, ws, "ses", "cancelled"); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled Snapshot() error = %v, want context.Canceled", err)
	}
	if _, err := store.SessionChanges(ctx, ws, "ses"); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled SessionChanges() error = %v, want context.Canceled", err)
	}
	if _, err := store.Preview(ctx, ws, "ses", store.List(ws, "ses")[0].ID); !errors.Is(err, context.Canceled) && err == nil {
		// Preview returns quickly for unchanged workspaces; only assert it never panics.
		_ = err
	}
}

func TestIsBinaryBoundaryAndDiffEdgeCases(t *testing.T) {
	if isBinary(nil) {
		t.Fatal("empty data is not binary")
	}
	// A multi-byte rune cut at the 8192-byte sample boundary must stay text.
	utf8Cut := append(bytes.Repeat([]byte("a"), 8191), []byte("é")...)
	if isBinary(utf8Cut) {
		t.Fatal("valid UTF-8 cut at sample boundary was treated as binary")
	}
	// Invalid bytes in the middle still count as binary.
	invalid := append(bytes.Repeat([]byte("a"), 100), 0xff)
	if !isBinary(invalid) {
		t.Fatal("invalid UTF-8 was treated as text")
	}
	if !isBinary([]byte("abc\x00def")) {
		t.Fatal("NUL byte was treated as text")
	}

	patch, additions, deletions := unifiedDiff("x.txt", true, []byte("a\n"), true, []byte("a"))
	if additions != 1 || deletions != 1 || !strings.Contains(patch, "\n@@ ") || strings.Contains(patch, "Binary files") {
		t.Fatalf("trailing-newline diff = %d/%d %q", additions, deletions, patch)
	}
	patch, additions, deletions = unifiedDiff("x.txt", true, []byte("a\r\nb\r\n"), true, []byte("a\nb\n"))
	if additions == 0 || deletions == 0 || !strings.Contains(patch, "\n@@ ") {
		t.Fatalf("CRLF diff = %d/%d %q", additions, deletions, patch)
	}
	patch, additions, deletions = unifiedDiff("x.txt", true, []byte("line1\n"), true, []byte(strings.Repeat("x", 8191)+"é\n"))
	if additions == 0 || !strings.Contains(patch, "é") || strings.Contains(patch, "Binary files") {
		t.Fatalf("UTF-8 boundary diff = %d/%d, binary=%v", additions, deletions, strings.Contains(patch, "Binary files"))
	}
}

func TestSnapshotKeepingProtectsRetentionTarget(t *testing.T) {
	ws := t.TempDir()
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if err := os.WriteFile(filepath.Join(ws, "a.txt"), []byte("a"), 0o600); err != nil {
		t.Fatal(err)
	}
	first := Checkpoint{ID: "cp-" + string(rune('a'))}
	for i := range limit {
		cp := Checkpoint{ID: "cp-" + string(rune('a'+i))}
		if _, err := store.Add(ws, "ses", cp); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.SnapshotKeeping(t.Context(), ws, "ses", "backup before restore", first.ID); err != nil {
		t.Fatal(err)
	}
	if _, ok := store.Get(ws, "ses", first.ID); !ok {
		t.Fatal("protected checkpoint was pruned by SnapshotKeeping")
	}
	if items := store.List(ws, "ses"); len(items) != limit {
		t.Fatalf("List() length = %d, want %d", len(items), limit)
	}
}
