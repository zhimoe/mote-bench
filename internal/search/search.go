// Package search finds and excerpts matches in session text.
package search

import (
	"strings"
	"unicode/utf8"
)

// Snippet reports whether text contains query, ignoring case, and returns a
// short excerpt around the first match with whitespace collapsed.
func Snippet(text, query string) (string, bool) {
	text = strings.Join(strings.Fields(text), " ")
	query = strings.TrimSpace(query)
	if text == "" || query == "" {
		return "", false
	}
	lowerText := strings.ToLower(text)
	lowerQuery := strings.ToLower(query)
	index := strings.Index(lowerText, lowerQuery)
	if index < 0 {
		return "", false
	}
	// Unicode case folding can change byte lengths (for example "K" -> "k"),
	// so map the match offsets in lowerText back to byte offsets in text.
	start, end := originalSpan(text, index, index+len(lowerQuery))
	rangeStart := start
	for count := 0; rangeStart > 0 && count < 40; count++ {
		_, size := utf8.DecodeLastRuneInString(text[:rangeStart])
		rangeStart -= size
	}
	rangeEnd := end
	for count := 0; rangeEnd < len(text) && count < 120; count++ {
		_, size := utf8.DecodeRuneInString(text[rangeEnd:])
		rangeEnd += size
	}
	start, end = rangeStart, rangeEnd
	out := strings.TrimSpace(text[start:end])
	if out == "" {
		return "", false
	}
	if start > 0 {
		out = "…" + out
	}
	if end < len(text) {
		out += "…"
	}
	return out, true
}

// originalSpan maps a byte span in strings.ToLower(text) back to the matching
// byte span in text. Lowercasing a rune can expand it to several runes, so we
// record the byte offset in text for each lowered rune boundary.
func originalSpan(text string, lowerStart, lowerEnd int) (int, int) {
	type point struct{ lower, orig int }
	points := make([]point, 0, len(text)+1)
	lowerPos := 0
	for i, r := range text {
		points = append(points, point{lowerPos, i})
		lowerPos += len(strings.ToLower(string(r)))
	}
	points = append(points, point{lowerPos, len(text)})
	start, end := len(text), len(text)
	for _, p := range points {
		if p.lower <= lowerStart {
			start = p.orig
		}
	}
	for i := len(points) - 1; i >= 0; i-- {
		if points[i].lower >= lowerEnd {
			end = points[i].orig
		}
	}
	if end < start {
		end = start
	}
	if start > len(text) {
		start = len(text)
	}
	if end > len(text) {
		end = len(text)
	}
	return start, end
}
