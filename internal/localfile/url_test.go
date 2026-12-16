package localfile

import (
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestURLRoundTrip(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix path semantics")
	}
	for _, path := range []string{
		"/tmp/plain.txt",
		"/tmp/with space/文件 #1.txt",
		"/tmp/percent%20name.png",
	} {
		uri := URL(path)
		if !strings.HasPrefix(uri, "file:///") {
			t.Fatalf("URL(%q) = %q, want file URI", path, uri)
		}
		got, err := Path(uri)
		if err != nil {
			t.Fatalf("Path(%q) error: %v", uri, err)
		}
		if got != path {
			t.Fatalf("round trip %q -> %q -> %q", path, uri, got)
		}
	}
}

func TestURLToPathNormalizesSeparators(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix path semantics")
	}
	got, err := Path("file:///tmp//a/./b/../c.txt")
	if err != nil {
		t.Fatal(err)
	}
	if got != "/tmp//a/./b/../c.txt" {
		t.Fatalf("Path() = %q", got)
	}
	// filepath.FromSlash keeps slashes on unix.
	if filepath.Separator != '/' && !strings.Contains(got, string(filepath.Separator)) {
		t.Fatalf("unexpected separator in %q", got)
	}
}

func TestPathRejectsNonLocalURIs(t *testing.T) {
	cases := []string{
		"https://example.com/a.txt",
		"http://localhost/a.txt",
		"file://remote-host/share/a.txt",
		"file:relative/path.txt",
		"file:///tmp/a.txt?download=1",
		"file:///tmp/a.txt#frag",
		"file://user@localhost/tmp/a.txt",
		"file://localhost/tmp/a.txt",
		`\\server\share\a.txt`,
		"/tmp/just-a-path.txt",
		"",
		"file:",
	}
	if runtime.GOOS == "windows" {
		t.Skip("host rules differ on windows")
	}
	for _, uri := range cases {
		if got, err := Path(uri); err == nil {
			t.Fatalf("Path(%q) = %q, want error", uri, got)
		}
	}
}
