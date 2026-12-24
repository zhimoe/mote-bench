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
	binary := "bin/mote"
	if runtime.GOOS == "windows" {
		binary += ".exe"
	}
	add(binary, 0o755, binContent)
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

	if runtime.GOOS == "windows" {
		extracted += ".exe"
	}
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

func TestBrowserControlUsesRuntimeEnvironment(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX fixture")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "mote")
	script := `#!/bin/sh
if [ "$1" = "--version" ]; then echo "mote 1"; exit; fi
if [ "$1" = "--help" ]; then echo "browser status"; exit; fi
[ "$1" = browser ] && [ "$2" = login ] && [ "$3" = "https://example.com/" ] && [ "$MOTE_TOOLS_DIR" = fixture ] || exit 1
echo '{"profileDir":"/runtime/profile","resolvedBin":"/runtime/agent-browser"}'
`
	if err := os.WriteFile(path, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	m := NewManager(dir, dir)
	m.SetBinary(path)
	m.SetExtraEnv(func() []string { return []string{"MOTE_TOOLS_DIR=fixture"} })
	result, err := m.BrowserControl(t.Context(), "login", "https://example.com/")
	if err != nil || result.ProfileDir != "/runtime/profile" || result.ResolvedBin != "/runtime/agent-browser" {
		t.Fatalf("%+v %v", result, err)
	}
}

func TestLegacyRuntimeNeverReceivesBrowserArgs(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX fixture")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "mote")
	log := filepath.Join(dir, "args")
	t.Setenv("TEST_MOTE_ARGS", log)
	if err := os.WriteFile(path, []byte("#!/bin/sh\necho \"$@\" >> \"$TEST_MOTE_ARGS\"\necho legacy\n"), 0700); err != nil {
		t.Fatal(err)
	}
	m := NewManager(dir, dir)
	m.SetBinary(path)
	if _, err := m.BrowserControl(t.Context(), "login", "https://example.org/private"); err == nil {
		t.Fatal("legacy runtime accepted")
	}
	data, err := os.ReadFile(log)
	if err != nil || strings.Contains(string(data), "private") {
		t.Fatalf("unexpected invocation %s %v", data, err)
	}
}

func TestInvalidArchivePreservesInstalledRuntime(t *testing.T) {
	dir := t.TempDir()
	archive := filepath.Join(dir, "mote-runtime.tar.gz")
	mgr := NewManager(filepath.Join(dir, "data"), dir)
	writeRuntimeArchive(t, archive, "2.4.0", "original")
	if err := mgr.Install(t.Context(), false); err != nil {
		t.Fatal(err)
	}
	stamp := filepath.Join(runtimeRoot(filepath.Join(dir, "data")), "2.4.0", ".archive-sha256")
	original, err := os.ReadFile(stamp)
	if err != nil {
		t.Fatal(err)
	}
	for _, version := range []string{".", "..", "../other", `..\other`, "a/b", strings.Repeat("a", 257), "2.4.0"} {
		content := "replacement"
		if version == "2.4.0" {
			content = ""
		}
		writeRuntimeArchive(t, archive, version, content)
		if err := mgr.Install(t.Context(), true); err == nil {
			t.Fatalf("accepted invalid archive with version %q", version)
		}
		if got, err := os.ReadFile(stamp); err != nil || string(got) != string(original) {
			t.Fatalf("lost existing installation after %q: %v", version, err)
		}
	}
}
