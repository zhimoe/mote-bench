package search

import (
	"strings"
	"testing"
)

func TestSnippet(t *testing.T) {
	text := "The agent wrote the file. " + strings.Repeat("padding ", 20) + "Smoke file created successfully."
	snippet, ok := Snippet(text, "smoke FILE")
	if !ok {
		t.Fatal("Snippet did not find a case-insensitive match")
	}
	if !strings.Contains(snippet, "Smoke file created") || len(snippet) > 180 {
		t.Fatalf("Snippet() = %q", snippet)
	}
	if _, ok := Snippet(text, "missing"); ok {
		t.Fatal("Snippet found text that is not there")
	}
	if _, ok := Snippet("", "query"); ok {
		t.Fatal("Snippet matched empty text")
	}
	if _, ok := Snippet(text, "   "); ok {
		t.Fatal("Snippet matched an empty query")
	}
}

func TestSnippetCollapsesWhitespace(t *testing.T) {
	snippet, ok := Snippet("line one\n\nline\ttwo", "line two")
	if !ok || snippet != "line one line two" {
		t.Fatalf("Snippet() = %q, %v", snippet, ok)
	}
}

func TestSnippetUnicodeCaseFolding(t *testing.T) {
	// "K" (KELVIN SIGN) lowercases to a 1-byte "k", which used to slice past
	// the end of the original text.
	snippet, ok := Snippet("k", "K")
	if !ok || snippet != "k" {
		t.Fatalf("Snippet(k, K) = %q, %v", snippet, ok)
	}
	snippet, ok = Snippet("aK bc", "bc")
	if !ok || snippet != "aK bc" {
		t.Fatalf("Snippet(aK bc, bc) = %q, %v", snippet, ok)
	}
	snippet, ok = Snippet("hello Kworld", "kworld")
	if !ok || !strings.Contains(snippet, "Kworld") {
		t.Fatalf("Snippet(hello Kworld, kworld) = %q, %v", snippet, ok)
	}
	snippet, ok = Snippet(strings.Repeat("前", 80)+"目标"+strings.Repeat("后", 80), "目标")
	if !ok || !strings.Contains(snippet, "目标") || len([]rune(snippet)) > 170 {
		t.Fatalf("CJK snippet = %q (%d runes), %v", snippet, len([]rune(snippet)), ok)
	}
}
