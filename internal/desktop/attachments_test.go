package desktop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/zhimoe/mote-bench/internal/workspace"
)

func TestReadAttachmentClassifiesFiles(t *testing.T) {
	dir := t.TempDir()
	d := &Desktop{}

	pdf := filepath.Join(dir, "spec.pdf")
	if err := os.WriteFile(pdf, []byte("%PDF-1.4\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	item, err := d.readAttachment(pdf)
	if err != nil {
		t.Fatal(err)
	}
	if item.Image || item.MIMEType != "application/pdf" || item.Size != 9 || item.Path != pdf {
		t.Fatalf("pdf attachment = %+v", item)
	}

	txt := filepath.Join(dir, "notes.txt")
	if err := os.WriteFile(txt, []byte("hello attachment"), 0o600); err != nil {
		t.Fatal(err)
	}
	item, err = d.readAttachment(txt)
	if err != nil {
		t.Fatal(err)
	}
	if item.Image || item.MIMEType != "text/plain" || item.Data != "" {
		t.Fatalf("text attachment = %+v", item)
	}

	png := filepath.Join(dir, "shot.png")
	if err := os.WriteFile(png, []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}, 0o600); err != nil {
		t.Fatal(err)
	}
	item, err = d.readAttachment(png)
	if err != nil {
		t.Fatal(err)
	}
	if !item.Image || item.MIMEType != "image/png" || item.Data == "" {
		t.Fatalf("image attachment = %+v", item)
	}

	big := filepath.Join(dir, "big.txt")
	if err := os.WriteFile(big, make([]byte, maxAttachmentBytes+1), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := d.readAttachment(big); err == nil || !strings.Contains(err.Error(), "8 MiB") {
		t.Fatalf("oversize attachment err = %v", err)
	}
}

func TestUploadAttachmentRejectsMissingFile(t *testing.T) {
	d := &Desktop{}
	if _, err := d.UploadAttachment(t.Context(), t.TempDir(), "s1", filepath.Join(t.TempDir(), "missing.txt")); err == nil {
		t.Fatal("UploadAttachment accepted a missing file")
	}
}

func TestDesktopWorkspaceAttachment(t *testing.T) {
	store, err := workspace.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	folder, err := store.Add(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	d := Desktop{folders: store}
	dir := folder.Directory
	rel := filepath.Join("中文 用户", strings.Repeat("path ", 15)+"目录", strings.Repeat("data ", 15)+"目录", strings.Repeat("docs ", 15)+"目录", "附件.pdf")
	path := filepath.Join(dir, rel)
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("%PDF-1.4\n%%EOF"), 0600); err != nil {
		t.Fatal(err)
	}
	a, err := d.WorkspaceAttachment(dir, path)
	if err != nil || a.Path != filepath.ToSlash(rel) {
		t.Fatal(a, err)
	}
	preview, err := d.WorkspaceAttachmentPreview(dir, a.Path)
	if err != nil || preview.Kind != "pdf" || !strings.HasPrefix(preview.DataURL, "data:application/pdf;base64,") {
		t.Fatal(preview, err)
	}
	other := filepath.Join(t.TempDir(), "outside.txt")
	if err := os.WriteFile(other, []byte("external"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{other, "../outside.txt", dir, "missing"} {
		if _, err := d.WorkspaceAttachment(dir, bad); err == nil {
			t.Fatal("accepted", bad)
		}
		if _, err := d.WorkspaceAttachmentPreview(dir, bad); err == nil {
			t.Fatal("previewed", bad)
		}
	}
	if err := os.Symlink(other, filepath.Join(dir, "link")); err == nil {
		if _, err := d.WorkspaceAttachmentPreview(dir, "link"); err == nil {
			t.Fatal("preview followed external link")
		}
	}
}
