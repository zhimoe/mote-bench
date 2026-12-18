package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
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
