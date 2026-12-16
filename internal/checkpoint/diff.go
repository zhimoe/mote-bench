package checkpoint

import (
	"bytes"
	"fmt"
	"strings"
	"unicode/utf8"
)

const (
	patchLimit   = 256 << 10
	maxDiffLines = 4000
	contextLines = 3
)

type diffOp byte

const (
	opEqual diffOp = ' '
	opDel   diffOp = '-'
	opAdd   diffOp = '+'
)

type diffEdit struct {
	op   diffOp
	text string
}

func isBinary(data []byte) bool {
	if len(data) == 0 {
		return false
	}
	sample := data
	truncated := false
	if len(sample) > 8192 {
		sample = sample[:8192]
		truncated = true
	}
	if bytes.IndexByte(sample, 0) >= 0 {
		return true
	}
	if !utf8.Valid(sample) && truncated {
		// The sample may cut a multi-byte rune at the boundary; drop up to
		// three trailing bytes before deciding the file is binary.
		for i := 0; i < 3 && len(sample) > 0 && !utf8.Valid(sample); i++ {
			sample = sample[:len(sample)-1]
		}
	}
	return !utf8.Valid(sample)
}

func splitLines(data []byte) []string {
	if len(data) == 0 {
		return nil
	}
	lines := strings.Split(string(data), "\n")
	// Drop the trailing empty element produced by a final newline so line counts
	// match git diff conventions.
	if len(lines) > 0 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	return lines
}

// unifiedDiff builds a standard unified diff between oldData and newData for
// slash-separated relPath, returning the patch plus line addition/deletion counts.
func unifiedDiff(relPath string, oldExists bool, oldData []byte, newExists bool, newData []byte) (patch string, additions, deletions int) {
	if oldExists && newExists && bytes.Equal(oldData, newData) {
		return "", 0, 0
	}
	var b strings.Builder
	fmt.Fprintf(&b, "diff --git a/%s b/%s\n", relPath, relPath)
	if !oldExists {
		b.WriteString("new file mode 100644\n")
	} else if !newExists {
		b.WriteString("deleted file mode 100644\n")
	}
	if (oldExists && isBinary(oldData)) || (newExists && isBinary(newData)) {
		fmt.Fprintf(&b, "Binary files a/%s and b/%s differ\n", relPath, relPath)
		return b.String(), 0, 0
	}

	oldLabel := "a/" + relPath
	newLabel := "b/" + relPath
	if !oldExists {
		oldLabel = "/dev/null"
	}
	if !newExists {
		newLabel = "/dev/null"
	}
	fmt.Fprintf(&b, "--- %s\n+++ %s\n", oldLabel, newLabel)

	oldLines := splitLines(oldData)
	newLines := splitLines(newData)
	edits := diffLines(oldLines, newLines)

	for _, e := range edits {
		switch e.op {
		case opAdd:
			additions++
		case opDel:
			deletions++
		}
	}
	if additions == 0 && deletions == 0 && len(edits) > 0 {
		// Bytes differ while normalized lines matched (for example a trailing
		// newline or final CR). Mark the last line changed so the patch has a
		// hunk instead of only file headers.
		last := len(edits) - 1
		text := edits[last].text
		edits = append(edits[:last], diffEdit{op: opDel, text: text}, diffEdit{op: opAdd, text: text})
		additions, deletions = 1, 1
	}
	writeHunks(&b, edits)
	return b.String(), additions, deletions
}

func diffLines(a, b []string) []diffEdit {
	// Trim common prefix and suffix to shrink the DP window.
	prefix := 0
	for prefix < len(a) && prefix < len(b) && a[prefix] == b[prefix] {
		prefix++
	}
	aEnd, bEnd := len(a), len(b)
	for aEnd > prefix && bEnd > prefix && a[aEnd-1] == b[bEnd-1] {
		aEnd--
		bEnd--
	}

	var edits []diffEdit
	for i := range prefix {
		edits = append(edits, diffEdit{op: opEqual, text: a[i]})
	}

	midA := a[prefix:aEnd]
	midB := b[prefix:bEnd]
	if len(midA) == 0 {
		for _, line := range midB {
			edits = append(edits, diffEdit{op: opAdd, text: line})
		}
	} else if len(midB) == 0 {
		for _, line := range midA {
			edits = append(edits, diffEdit{op: opDel, text: line})
		}
	} else if len(midA)*len(midB) <= maxDiffLines*maxDiffLines/4 {
		edits = append(edits, lcsDiff(midA, midB)...)
	} else {
		// Fallback for very large modified files so diffing stays bounded.
		for _, line := range midA {
			edits = append(edits, diffEdit{op: opDel, text: line})
		}
		for _, line := range midB {
			edits = append(edits, diffEdit{op: opAdd, text: line})
		}
	}

	for i := aEnd; i < len(a); i++ {
		edits = append(edits, diffEdit{op: opEqual, text: a[i]})
	}
	return edits
}

func lcsDiff(a, b []string) []diffEdit {
	m, n := len(a), len(b)
	dp := make([]int32, (m+1)*(n+1))
	stride := n + 1
	for i := m - 1; i >= 0; i-- {
		row := i * stride
		next := (i + 1) * stride
		for j := n - 1; j >= 0; j-- {
			if a[i] == b[j] {
				dp[row+j] = dp[next+j+1] + 1
			} else if dp[next+j] >= dp[row+j+1] {
				dp[row+j] = dp[next+j]
			} else {
				dp[row+j] = dp[row+j+1]
			}
		}
	}
	out := make([]diffEdit, 0, m+n)
	i, j := 0, 0
	for i < m && j < n {
		if a[i] == b[j] {
			out = append(out, diffEdit{op: opEqual, text: a[i]})
			i++
			j++
		} else if dp[(i+1)*stride+j] >= dp[i*stride+j+1] {
			out = append(out, diffEdit{op: opDel, text: a[i]})
			i++
		} else {
			out = append(out, diffEdit{op: opAdd, text: b[j]})
			j++
		}
	}
	for ; i < m; i++ {
		out = append(out, diffEdit{op: opDel, text: a[i]})
	}
	for ; j < n; j++ {
		out = append(out, diffEdit{op: opAdd, text: b[j]})
	}
	return out
}

func writeHunks(b *strings.Builder, edits []diffEdit) {
	// Precompute 1-based old/new line numbers before each edit.
	oldPos := make([]int, len(edits)+1)
	newPos := make([]int, len(edits)+1)
	o, n := 1, 1
	for i, e := range edits {
		oldPos[i], newPos[i] = o, n
		switch e.op {
		case opEqual:
			o++
			n++
		case opDel:
			o++
		case opAdd:
			n++
		}
	}
	oldPos[len(edits)], newPos[len(edits)] = o, n

	i := 0
	for i < len(edits) {
		for i < len(edits) && edits[i].op == opEqual {
			i++
		}
		if i >= len(edits) {
			break
		}
		start := max(0, i-contextLines)
		end := i
		for end < len(edits) {
			if edits[end].op != opEqual {
				end++
				continue
			}
			// Count consecutive equal lines.
			eqEnd := end
			for eqEnd < len(edits) && edits[eqEnd].op == opEqual {
				eqEnd++
			}
			if eqEnd >= len(edits) {
				end = min(len(edits), end+contextLines)
				break
			}
			if eqEnd-end <= contextLines*2 {
				end = eqEnd
			} else {
				end += contextLines
				break
			}
		}

		oldStart := oldPos[start]
		newStart := newPos[start]
		oldCount := oldPos[end] - oldStart
		newCount := newPos[end] - newStart
		if oldCount == 0 {
			oldStart = max(0, oldStart-1)
		}
		if newCount == 0 {
			newStart = max(0, newStart-1)
		}
		fmt.Fprintf(b, "@@ -%d,%d +%d,%d @@\n", oldStart, oldCount, newStart, newCount)
		for k := start; k < end; k++ {
			b.WriteByte(byte(edits[k].op))
			b.WriteString(edits[k].text)
			b.WriteByte('\n')
		}
		i = end
	}
}

func truncatePatch(patch string) (string, bool) {
	if len(patch) <= patchLimit {
		return patch, false
	}
	cut := patch[:patchLimit]
	if idx := strings.LastIndexByte(cut, '\n'); idx > 0 {
		cut = cut[:idx+1]
	}
	return cut, true
}
