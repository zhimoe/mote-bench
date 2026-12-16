package workspace

import (
	"bufio"
	"bytes"
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// SearchMatch is a filename or text-content match inside a workspace.
type SearchMatch struct {
	Path string `json:"path"`
	Line int    `json:"line,omitempty"`
	Text string `json:"text"`
	Kind string `json:"kind"` // name | content
}

var searchSkipDirs = map[string]bool{
	".git": true, "node_modules": true, "dist": true, "build": true, "target": true,
	"vendor": true, ".venv": true, "venv": true, "__pycache__": true, ".next": true,
	".cache": true, "coverage": true, "Pods": true, ".idea": true,
}

// Search walks a workspace for filename and text-content matches. It is
// deliberately bounded (files, size, results) so it stays responsive.
func (s *Store) Search(ctx context.Context, directory, query string, limit int) ([]SearchMatch, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return []SearchMatch{}, nil
	}
	folder, err := s.Get(directory)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	lowerQuery := strings.ToLower(query)
	out := make([]SearchMatch, 0, 32)
	scanned := 0
	const maxFiles = 4000
	const maxFileBytes = 512 << 10
	err = filepath.WalkDir(folder.Directory, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		name := entry.Name()
		if entry.IsDir() {
			if path != folder.Directory && searchSkipDirs[name] {
				return filepath.SkipDir
			}
			return nil
		}
		if !entry.Type().IsRegular() || strings.HasPrefix(name, ".DS_Store") {
			return nil
		}
		scanned++
		if scanned > maxFiles || len(out) >= limit {
			return fs.SkipAll
		}
		rel, err := filepath.Rel(folder.Directory, path)
		if err != nil || !filepath.IsLocal(rel) {
			return nil
		}
		rel = filepath.ToSlash(rel)
		if strings.Contains(strings.ToLower(rel), lowerQuery) {
			out = append(out, SearchMatch{Path: rel, Text: rel, Kind: "name"})
		}
		info, err := entry.Info()
		if err != nil || info.Size() > maxFileBytes || info.Size() == 0 {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil || bytes.IndexByte(data, 0) >= 0 || !bytes.Contains(bytes.ToLower(data), []byte(lowerQuery)) {
			return nil
		}
		scanner := bufio.NewScanner(bytes.NewReader(data))
		scanner.Buffer(make([]byte, 0, 64<<10), 1<<20)
		lineNo := 0
		for scanner.Scan() {
			lineNo++
			line := scanner.Text()
			if strings.Contains(strings.ToLower(line), lowerQuery) {
				trimmed := strings.TrimSpace(line)
				if len([]rune(trimmed)) > 180 {
					trimmed = string([]rune(trimmed)[:180]) + "…"
				}
				out = append(out, SearchMatch{Path: rel, Line: lineNo, Text: trimmed, Kind: "content"})
				if len(out) >= limit {
					return fs.SkipAll
				}
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Kind != out[j].Kind {
			return out[i].Kind == "name"
		}
		return out[i].Path < out[j].Path
	})
	return out, nil
}
