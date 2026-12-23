package workspace

import (
	"bytes"
	"cmp"
	"crypto/rand"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"
)

const previewLimit = 512 << 10

type Entry struct {
	Name      string `json:"name"`
	Path      string `json:"path"`
	Directory bool   `json:"directory"`
}

type Preview struct {
	Text     string         `json:"text"`
	Rows     [][]string     `json:"rows"`
	Sheets   []SheetPreview `json:"sheets,omitempty"`
	Binary   bool           `json:"binary"`
	Partial  bool           `json:"partial"`
	Revision string         `json:"revision"`
}

func (s *Store) root(directory string) (*os.Root, error) {
	folder, err := s.Get(directory)
	if err != nil {
		return nil, err
	}
	return os.OpenRoot(folder.Directory)
}

func isReservedGitPath(p string) bool {
	cleaned := strings.ToLower(filepath.ToSlash(filepath.Clean(strings.ReplaceAll(p, `\`, "/"))))
	return cleaned == ".git" || strings.HasPrefix(cleaned, ".git/")
}

func (s *Store) Files(directory, path string) ([]Entry, error) {
	if !filepath.IsLocal(path) || isReservedGitPath(path) {
		return nil, fs.ErrInvalid
	}
	root, err := s.root(directory)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	files, err := fs.ReadDir(root.FS(), filepath.ToSlash(path))
	if err != nil {
		return nil, err
	}
	out := make([]Entry, 0, len(files))
	for _, item := range files {
		name := item.Name()
		if name == ".git" || name == ".DS_Store" || (!item.IsDir() && !item.Type().IsRegular()) {
			continue
		}
		out = append(out, Entry{Name: name, Path: filepath.ToSlash(filepath.Join(path, name)), Directory: item.IsDir()})
	}
	slices.SortFunc(out, func(a, b Entry) int {
		if a.Directory != b.Directory {
			if a.Directory {
				return -1
			}
			return 1
		}
		return cmp.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	return out, nil
}

func (s *Store) Preview(directory, path string) (Preview, error) {
	if !filepath.IsLocal(path) {
		return Preview{}, fs.ErrInvalid
	}
	root, err := s.root(directory)
	if err != nil {
		return Preview{}, err
	}
	defer root.Close()
	return previewFile(root, path)
}

func previewFile(root *os.Root, path string) (Preview, error) {
	stat, err := root.Lstat(path)
	if err != nil {
		return Preview{}, err
	}
	if !stat.Mode().IsRegular() {
		return Preview{}, errors.New("select a regular file")
	}
	f, err := root.Open(path)
	if err != nil {
		return Preview{}, err
	}
	defer f.Close()
	ext := strings.ToLower(filepath.Ext(path))
	if IsSpreadsheetName(path) {
		data, err := io.ReadAll(io.LimitReader(f, maxSpreadsheetFileBytes+1))
		if err != nil {
			return Preview{}, err
		}
		if len(data) > maxSpreadsheetFileBytes {
			return Preview{Binary: true, Partial: true}, nil
		}
		sheets, err := ParseSpreadsheet(path, data)
		if err != nil {
			return Preview{Binary: true}, nil
		}
		return Preview{Binary: true, Sheets: sheets}, nil
	}
	data, err := io.ReadAll(io.LimitReader(f, previewLimit+1))
	if err != nil {
		return Preview{}, err
	}
	partial := len(data) > previewLimit
	if partial {
		data = data[:previewLimit]
		for remaining := 3; remaining > 0 && !utf8.Valid(data); remaining-- {
			data = data[:len(data)-1]
		}
	}
	if !utf8.Valid(data) || bytes.ContainsRune(data, 0) {
		return Preview{Binary: true}, nil
	}
	out := Preview{Text: string(data), Partial: partial}
	if ext == ".csv" || ext == ".tsv" {
		reader := csv.NewReader(bytes.NewReader(data))
		reader.FieldsPerRecord = -1
		if ext == ".tsv" {
			reader.Comma = '\t'
		}
		for range 501 {
			row, err := reader.Read()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil || len(row) > 80 {
				out.Rows = nil
				break
			}
			if len(out.Rows) == 500 {
				out.Partial = true
				break
			}
			out.Rows = append(out.Rows, row)
		}
	}
	if !out.Partial {
		hash := sha256.Sum256(data)
		out.Revision = hex.EncodeToString(hash[:])
	}
	return out, nil
}

func (s *Store) Resolve(directory, path string) (string, error) {
	if !filepath.IsLocal(path) {
		return "", fs.ErrInvalid
	}
	if _, err := s.Get(directory); err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(filepath.Join(directory, path))
	if err != nil {
		return "", err
	}
	relative, err := filepath.Rel(directory, real)
	if err != nil || !filepath.IsLocal(relative) {
		return "", fs.ErrPermission
	}
	return real, nil
}

func (s *Store) SaveFile(directory, path, revision, text string, rows [][]string) error {
	if !filepath.IsLocal(path) || isReservedGitPath(path) || revision == "" {
		return fs.ErrInvalid
	}
	data := []byte(text)
	if rows != nil {
		var buffer bytes.Buffer
		writer := csv.NewWriter(&buffer)
		switch strings.ToLower(filepath.Ext(path)) {
		case ".csv":
		case ".tsv":
			writer.Comma = '\t'
		default:
			return errors.New("table edits require a CSV or TSV file")
		}
		if err := writer.WriteAll(rows); err != nil {
			return err
		}
		data = buffer.Bytes()
	}
	if len(data) > previewLimit || !utf8.Valid(data) || bytes.ContainsRune(data, 0) {
		return errors.New("save supports text files up to 512 KiB")
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	root, err := s.root(directory)
	if err != nil {
		return err
	}
	defer root.Close()
	stat, err := root.Lstat(path)
	if err != nil {
		return err
	}
	if !stat.Mode().IsRegular() {
		return errors.New("select a regular file")
	}

	temporary := filepath.Join(filepath.Dir(path), ".mote-bench-"+rand.Text())
	file, err := root.OpenFile(temporary, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer root.Remove(temporary)
	_, writeErr := file.Write(data)
	modeErr := file.Chmod(stat.Mode().Perm())
	closeErr := file.Close()
	if err := errors.Join(writeErr, modeErr, closeErr); err != nil {
		return err
	}
	current, err := previewFile(root, path)
	if err != nil {
		return err
	}
	if current.Revision != revision {
		return errors.New("the file changed on disk. Reopen it before saving")
	}
	return root.Rename(temporary, path)
}

// CreateFile creates a new UTF-8 text file inside a registered workspace.
func (s *Store) CreateFile(directory, path, text string) error {
	if !filepath.IsLocal(path) || path == "." || isReservedGitPath(path) {
		return fs.ErrInvalid
	}
	data := []byte(text)
	if len(data) > previewLimit || !utf8.Valid(data) || bytes.ContainsRune(data, 0) {
		return errors.New("files must be UTF-8 text up to 512 KiB")
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	root, err := s.root(directory)
	if err != nil {
		return err
	}
	defer root.Close()
	if dir := filepath.Dir(path); dir != "." {
		if err := root.MkdirAll(dir, 0o755); err != nil {
			return err
		}
	}
	file, err := root.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		if errors.Is(err, fs.ErrExist) {
			return errors.New("a file or folder with that name already exists")
		}
		return err
	}
	_, writeErr := file.Write(data)
	closeErr := file.Close()
	return errors.Join(writeErr, closeErr)
}

// DeleteFile removes a regular file inside a registered workspace.
func (s *Store) DeleteFile(directory, path string) error {
	if !filepath.IsLocal(path) || path == "." || isReservedGitPath(path) {
		return fs.ErrInvalid
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	root, err := s.root(directory)
	if err != nil {
		return err
	}
	defer root.Close()
	stat, err := root.Lstat(path)
	if err != nil {
		return err
	}
	if !stat.Mode().IsRegular() {
		return errors.New("select a regular file")
	}
	return root.Remove(path)
}

// RenameFile moves or renames a regular file or directory inside the workspace.
func (s *Store) RenameFile(directory, oldPath, newPath string) error {
	if !filepath.IsLocal(oldPath) || !filepath.IsLocal(newPath) || oldPath == "." || newPath == "." || isReservedGitPath(oldPath) || isReservedGitPath(newPath) {
		return fs.ErrInvalid
	}
	if oldPath == newPath {
		return nil
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	root, err := s.root(directory)
	if err != nil {
		return err
	}
	defer root.Close()
	if _, err := root.Lstat(oldPath); err != nil {
		return err
	}
	if dir := filepath.Dir(newPath); dir != "." {
		if err := root.MkdirAll(dir, 0o755); err != nil {
			return err
		}
	}
	if err := root.Rename(oldPath, newPath); err != nil {
		return errors.New("could not rename: the destination may already exist")
	}
	return nil
}
