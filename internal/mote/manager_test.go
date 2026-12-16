package mote

import (
	"archive/tar"
	"compress/gzip"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func writeRuntimeArchive(t *testing.T, path, version, binContent string) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	add := func(name string, mode int64, data string) {
		t.Helper()
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: mode, Size: int64(len(data)), Typeflag: tar.TypeReg}); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write([]byte(data)); err != nil {
			t.Fatal(err)
		}
	}
	add("VERSION", 0o644, version+"\n")
	add("bin/mote", 0o755, binContent)
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestInstallReextractsChangedArchiveWithSameVersion(t *testing.T) {
	root := t.TempDir()
	resDir := filepath.Join(root, "resources")
	archiveDir := filepath.Join(resDir, runtime.GOOS+"-"+runtime.GOARCH)
	if err := os.MkdirAll(archiveDir, 0o700); err != nil {
		t.Fatal(err)
	}
	archive := filepath.Join(archiveDir, "mote-runtime.tar.gz")
	dataDir := filepath.Join(root, "appdata")
	mgr := NewManager(dataDir, resDir)
	extracted := filepath.Join(dataDir, "runtimes", "mote", "9.9.9", "bin", "mote")

	writeRuntimeArchive(t, archive, "9.9.9", "#!/bin/sh\necho one\n")
	if err := mgr.Install(t.Context(), false); err != nil {
		t.Fatal(err)
	}
	if raw, err := os.ReadFile(extracted); err != nil || !strings.Contains(string(raw), "one") {
		t.Fatalf("first install content = %q, %v", raw, err)
	}

	writeRuntimeArchive(t, archive, "9.9.9", "#!/bin/sh\necho two\n")
	if err := mgr.Install(t.Context(), false); err != nil {
		t.Fatal(err)
	}
	if raw, err := os.ReadFile(extracted); err != nil || !strings.Contains(string(raw), "two") {
		t.Fatalf("reinstall content = %q, %v", raw, err)
	}
}
