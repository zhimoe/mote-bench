// Package checkpoint persists workspace file snapshots in a pure-Go SQLite
// database so checkpoints and session diffs work in any folder without Git.
package checkpoint

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"uuid"

	_ "modernc.org/sqlite"

	"github.com/zhimoe/mote-bench/internal/agent"
)

const (
	limit           = 20
	maxFileBytes    = 10 << 20  // 10 MiB per file
	maxTotalBytes   = 128 << 20 // 128 MiB newly hashed per snapshot
	maxScannedFiles = 25000
)

var ignoredDirs = map[string]bool{
	".git":         true,
	"node_modules": true,
	".cache":       true,
	".next":        true,
	".nuxt":        true,
	".venv":        true,
	"venv":         true,
	"__pycache__":  true,
	"target":       true,
	"dist":         true,
	"build":        true,
	".idea":        true,
	".vscode":      true,
}

// Checkpoint describes one saved workspace snapshot.
type Checkpoint struct {
	ID     string `json:"id"`
	SHA    string `json:"sha,omitempty"`
	Ref    string `json:"ref,omitempty"`
	At     int64  `json:"at"`
	Prompt string `json:"prompt,omitempty"`
}

// RestorePreview describes the files that restoring a checkpoint will change.
type RestorePreview struct {
	Revision string `json:"revision"`
	Patch    string `json:"patch"`
	Partial  bool   `json:"partial"`
}

// Token is a stable identifier for a session in a directory.
func Token(directory, session string) string {
	sum := sha256.Sum256([]byte(directory + "\x00" + session))
	return hex.EncodeToString(sum[:6])
}

type Store struct {
	mu sync.Mutex
	db *sql.DB
}

type fileMeta struct {
	path  string
	hash  string
	size  int64
	mtime int64
	mode  uint32
}

// Open opens or initializes checkpoints.db in dir.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	dbPath := filepath.Join(dir, "checkpoints.db")
	dsn := "file:" + url.PathEscape(filepath.ToSlash(dbPath)) +
		"?_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=synchronous(NORMAL)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := initSchema(db); err != nil {
		_ = db.Close()
		return nil, err
	}
	return &Store{db: db}, nil
}

func initSchema(db *sql.DB) error {
	stmts := []string{
		`PRAGMA journal_mode = WAL`,
		`PRAGMA foreign_keys = ON`,
		`PRAGMA busy_timeout = 5000`,
		`PRAGMA synchronous = NORMAL`,
		`CREATE TABLE IF NOT EXISTS blobs (
			hash       TEXT PRIMARY KEY,
			size       INTEGER NOT NULL,
			compressed INTEGER NOT NULL,
			data       BLOB NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS checkpoints (
			id        TEXT PRIMARY KEY,
			token     TEXT NOT NULL,
			directory TEXT NOT NULL,
			session   TEXT NOT NULL,
			at        INTEGER NOT NULL,
			prompt    TEXT NOT NULL,
			sha       TEXT NOT NULL DEFAULT '',
			ref       TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE INDEX IF NOT EXISTS idx_checkpoints_token_at ON checkpoints(token, at, id)`,
		`CREATE TABLE IF NOT EXISTS entries (
			checkpoint_id TEXT NOT NULL REFERENCES checkpoints(id) ON DELETE CASCADE,
			path          TEXT NOT NULL,
			hash          TEXT NOT NULL REFERENCES blobs(hash),
			size          INTEGER NOT NULL,
			mtime         INTEGER NOT NULL,
			mode          INTEGER NOT NULL,
			PRIMARY KEY (checkpoint_id, path)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_entries_hash ON entries(hash)`,
	}
	for _, stmt := range stmts {
		if _, err := db.Exec(stmt); err != nil {
			return fmt.Errorf("init checkpoint db: %w", err)
		}
	}
	return nil
}

// Close closes the underlying SQLite database.
func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.db.Close()
}

// Snapshot incrementally scans directory and stores a checkpoint in SQLite.
// Files whose (size, mtime) match the previous checkpoint for this session are
// reused without re-reading or re-hashing.
func (s *Store) Snapshot(ctx context.Context, directory, session, prompt string) (Checkpoint, error) {
	return s.snapshot(ctx, directory, session, prompt, "")
}

// SnapshotKeeping behaves like Snapshot but never prunes the checkpoint with
// ID keepID when the retention limit is exceeded, so callers can snapshot the
// current state immediately before restoring keepID.
func (s *Store) SnapshotKeeping(ctx context.Context, directory, session, prompt, keepID string) (Checkpoint, error) {
	return s.snapshot(ctx, directory, session, prompt, keepID)
}

func (s *Store) snapshot(ctx context.Context, directory, session, prompt, keepID string) (Checkpoint, error) {
	if directory == "" || session == "" {
		return Checkpoint{}, errors.New("checkpoints are unavailable")
	}
	token := Token(directory, session)

	s.mu.Lock()
	prevMeta, err := s.latestEntriesLocked(token, directory)
	s.mu.Unlock()
	if err != nil {
		return Checkpoint{}, err
	}

	type pendingBlob struct {
		hash       string
		size       int64
		compressed int
		data       []byte
	}
	newBlobs := make(map[string]pendingBlob)
	entries := make([]fileMeta, 0, len(prevMeta))

	scanned := 0
	var readBytes int64
	walkErr := filepath.WalkDir(directory, func(fullPath string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if fullPath == directory {
			return nil
		}
		name := d.Name()
		if d.IsDir() {
			if ignoredDirs[name] {
				return filepath.SkipDir
			}
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 || !d.Type().IsRegular() {
			return nil
		}
		if scanned >= maxScannedFiles {
			return fs.SkipAll
		}
		info, err := d.Info()
		if err != nil || !info.Mode().IsRegular() || info.Size() > maxFileBytes {
			return nil
		}
		rel, err := filepath.Rel(directory, fullPath)
		if err != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		if rel == "." || strings.HasPrefix(rel, "../") {
			return nil
		}
		scanned++
		mtime := info.ModTime().UnixNano()
		mode := uint32(info.Mode().Perm())
		if prev, ok := prevMeta[rel]; ok && prev.size == info.Size() && prev.mtime == mtime {
			entries = append(entries, fileMeta{
				path: rel, hash: prev.hash, size: prev.size, mtime: mtime, mode: mode,
			})
			return nil
		}
		if readBytes+info.Size() > maxTotalBytes {
			return nil
		}
		raw, err := os.ReadFile(fullPath)
		if err != nil {
			return nil
		}
		readBytes += int64(len(raw))
		sum := sha256.Sum256(raw)
		hash := hex.EncodeToString(sum[:])
		if _, seen := newBlobs[hash]; !seen {
			data, compressed := compressBlob(raw)
			newBlobs[hash] = pendingBlob{
				hash: hash, size: int64(len(raw)), compressed: compressed, data: data,
			}
		}
		entries = append(entries, fileMeta{
			path: rel, hash: hash, size: int64(len(raw)), mtime: mtime, mode: mode,
		})
		return nil
	})
	if walkErr != nil && !errors.Is(walkErr, fs.SkipAll) {
		return Checkpoint{}, walkErr
	}

	now := time.Now()
	cp := Checkpoint{
		ID:     fmt.Sprintf("%d-%s", now.UnixNano(), uuid.New().String()[:8]),
		At:     now.UnixMilli(),
		Prompt: prompt,
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Checkpoint{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// If another session deleted a checkpoint while we were walking the tree,
	// ensure every reused blob hash still exists before inserting entries.
	var blobExistsStmt *sql.Stmt
	for i := range entries {
		e := &entries[i]
		if _, ok := newBlobs[e.hash]; ok {
			continue
		}
		if blobExistsStmt == nil {
			blobExistsStmt, err = tx.PrepareContext(ctx, `SELECT 1 FROM blobs WHERE hash = ?`)
			if err != nil {
				return Checkpoint{}, err
			}
		}
		var exists int
		if qerr := blobExistsStmt.QueryRowContext(ctx, e.hash).Scan(&exists); errors.Is(qerr, sql.ErrNoRows) {
			raw, rerr := os.ReadFile(filepath.Join(directory, filepath.FromSlash(e.path)))
			if rerr != nil {
				e.hash = ""
				continue
			}
			sum := sha256.Sum256(raw)
			hash := hex.EncodeToString(sum[:])
			data, compressed := compressBlob(raw)
			newBlobs[hash] = pendingBlob{hash: hash, size: int64(len(raw)), compressed: compressed, data: data}
			e.hash = hash
			e.size = int64(len(raw))
		} else if qerr != nil {
			_ = blobExistsStmt.Close()
			return Checkpoint{}, qerr
		}
	}
	if blobExistsStmt != nil {
		_ = blobExistsStmt.Close()
	}

	if len(newBlobs) > 0 {
		blobStmt, err := tx.PrepareContext(ctx, `INSERT OR IGNORE INTO blobs(hash, size, compressed, data) VALUES (?, ?, ?, ?)`)
		if err != nil {
			return Checkpoint{}, err
		}
		defer blobStmt.Close()
		for _, b := range newBlobs {
			if _, err := blobStmt.ExecContext(ctx, b.hash, b.size, b.compressed, b.data); err != nil {
				return Checkpoint{}, err
			}
		}
	}

	if _, err := tx.ExecContext(ctx,
		`INSERT INTO checkpoints(id, token, directory, session, at, prompt, sha, ref) VALUES (?, ?, ?, ?, ?, ?, '', '')`,
		cp.ID, token, directory, session, cp.At, cp.Prompt); err != nil {
		return Checkpoint{}, err
	}

	if len(entries) > 0 {
		entryStmt, err := tx.PrepareContext(ctx, `INSERT INTO entries(checkpoint_id, path, hash, size, mtime, mode) VALUES (?, ?, ?, ?, ?, ?)`)
		if err != nil {
			return Checkpoint{}, err
		}
		defer entryStmt.Close()
		for _, e := range entries {
			if e.hash == "" {
				continue
			}
			if _, err := entryStmt.ExecContext(ctx, cp.ID, e.path, e.hash, e.size, e.mtime, e.mode); err != nil {
				return Checkpoint{}, err
			}
		}
	}

	pruned, err := pruneExcessTx(ctx, tx, token, keepID)
	if err != nil {
		return Checkpoint{}, err
	}
	if len(pruned) > 0 {
		if err := gcBlobsTx(ctx, tx); err != nil {
			return Checkpoint{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return Checkpoint{}, err
	}
	return cp, nil
}

// List returns checkpoints for (directory, session), newest first.
func (s *Store) List(directory, session string) []Checkpoint {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(
		`SELECT id, sha, ref, at, prompt FROM checkpoints WHERE token = ? ORDER BY rowid DESC`,
		Token(directory, session),
	)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []Checkpoint
	for rows.Next() {
		var cp Checkpoint
		if err := rows.Scan(&cp.ID, &cp.SHA, &cp.Ref, &cp.At, &cp.Prompt); err == nil {
			out = append(out, cp)
		}
	}
	if rows.Err() != nil {
		return nil
	}
	return out
}

// Get fetches a single checkpoint metadata record.
func (s *Store) Get(directory, session, id string) (Checkpoint, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var cp Checkpoint
	err := s.db.QueryRow(
		`SELECT id, sha, ref, at, prompt FROM checkpoints WHERE token = ? AND id = ?`,
		Token(directory, session), id,
	).Scan(&cp.ID, &cp.SHA, &cp.Ref, &cp.At, &cp.Prompt)
	if err != nil {
		return Checkpoint{}, false
	}
	return cp, true
}

// Add inserts a metadata-only checkpoint record and enforces retention.
func (s *Store) Add(directory, session string, cp Checkpoint) ([]Checkpoint, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	token := Token(directory, session)
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.Exec(
		`INSERT INTO checkpoints(id, token, directory, session, at, prompt, sha, ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		cp.ID, token, directory, session, cp.At, cp.Prompt, cp.SHA, cp.Ref,
	); err != nil {
		return nil, err
	}
	pruned, err := pruneExcessTx(context.Background(), tx, token, "")
	if err != nil {
		return nil, err
	}
	if len(pruned) > 0 {
		if err := gcBlobsTx(context.Background(), tx); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return pruned, nil
}

// Delete removes every checkpoint for (directory, session) and cleans up
// unreferenced blobs.
func (s *Store) Delete(directory, session string) ([]Checkpoint, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	token := Token(directory, session)
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	rows, err := tx.Query(`SELECT id, sha, ref, at, prompt FROM checkpoints WHERE token = ? ORDER BY rowid ASC`, token)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var removed []Checkpoint
	for rows.Next() {
		var cp Checkpoint
		if err := rows.Scan(&cp.ID, &cp.SHA, &cp.Ref, &cp.At, &cp.Prompt); err != nil {
			return nil, err
		}
		removed = append(removed, cp)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	if len(removed) == 0 {
		return nil, nil
	}
	if _, err := tx.Exec(`DELETE FROM checkpoints WHERE token = ?`, token); err != nil {
		return nil, err
	}
	if err := gcBlobsTx(context.Background(), tx); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return removed, nil
}

// Preview computes an overlay restore preview for checkpoint id: only files
// recorded in the checkpoint are compared; files created later are untouched.
func (s *Store) Preview(ctx context.Context, directory, session, id string) (RestorePreview, error) {
	s.mu.Lock()
	entries, err := s.loadEntriesWithBlobsLocked(Token(directory, session), id)
	s.mu.Unlock()
	if err != nil {
		return RestorePreview{}, err
	}

	paths := make([]string, 0, len(entries))
	for p := range entries {
		paths = append(paths, p)
	}
	slices.Sort(paths)

	var fullPatch strings.Builder
	for _, rel := range paths {
		if err := ctx.Err(); err != nil {
			return RestorePreview{}, err
		}
		snap := entries[rel]
		diskPath := filepath.Join(directory, filepath.FromSlash(rel))
		diskData, readErr := os.ReadFile(diskPath)
		diskExists := readErr == nil
		if readErr != nil && !errors.Is(readErr, os.ErrNotExist) {
			return RestorePreview{}, readErr
		}
		if diskExists && bytes.Equal(diskData, snap.data) {
			continue
		}
		patch, _, _ := unifiedDiff(rel, diskExists, diskData, true, snap.data)
		fullPatch.WriteString(patch)
	}

	rawPatch := fullPatch.String()
	rev := fmt.Sprintf("%x", sha256.Sum256([]byte(id+"\x00"+rawPatch)))
	clipped, partial := truncatePatch(rawPatch)
	return RestorePreview{Revision: rev, Patch: clipped, Partial: partial}, nil
}

// Restore restores every file recorded in checkpoint id back onto disk using
// overlay semantics (files created after the checkpoint stay on disk).
func (s *Store) Restore(ctx context.Context, directory, session, id, revision string) error {
	preview, err := s.Preview(ctx, directory, session, id)
	if err != nil {
		return err
	}
	if revision != preview.Revision {
		return errors.New("workspace changed, review the checkpoint again")
	}

	s.mu.Lock()
	entries, err := s.loadEntriesWithBlobsLocked(Token(directory, session), id)
	s.mu.Unlock()
	if err != nil {
		return err
	}

	root, err := os.OpenRoot(directory)
	if err != nil {
		return err
	}
	defer root.Close()

	for _, rel := range slices.Sorted(maps.Keys(entries)) {
		snap := entries[rel]
		if err := ctx.Err(); err != nil {
			return err
		}
		if existing, rerr := root.ReadFile(rel); rerr == nil && bytes.Equal(existing, snap.data) {
			continue
		}
		if err := writeRootFile(root, rel, snap.data, os.FileMode(snap.mode)); err != nil {
			return err
		}
	}
	return nil
}

// SessionChanges compares the session's earliest (baseline) checkpoint against
// the current workspace files on disk. Used for non-Git folders.
func (s *Store) SessionChanges(ctx context.Context, directory, session string) ([]agent.Diff, error) {
	if directory == "" || session == "" {
		return nil, nil
	}
	token := Token(directory, session)
	s.mu.Lock()
	baselineID, ok := s.oldestCheckpointIDLocked(token)
	var baseline map[string]snapFile
	var err error
	if ok {
		baseline, err = s.loadEntriesWithBlobsLocked(token, baselineID)
	}
	s.mu.Unlock()
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, nil
	}

	currentFiles := make(map[string][]byte)
	scanned := 0
	walkErr := filepath.WalkDir(directory, func(fullPath string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if fullPath == directory {
			return nil
		}
		if d.IsDir() {
			if ignoredDirs[d.Name()] {
				return filepath.SkipDir
			}
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 || !d.Type().IsRegular() {
			return nil
		}
		if scanned >= maxScannedFiles {
			return fs.SkipAll
		}
		info, err := d.Info()
		if err != nil || !info.Mode().IsRegular() || info.Size() > maxFileBytes {
			return nil
		}
		rel, err := filepath.Rel(directory, fullPath)
		if err != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		if rel == "." || strings.HasPrefix(rel, "../") {
			return nil
		}
		scanned++
		if base, exists := baseline[rel]; exists && base.size == info.Size() && base.mtime == info.ModTime().UnixNano() {
			currentFiles[rel] = base.data
			return nil
		}
		raw, err := os.ReadFile(fullPath)
		if err != nil {
			return nil
		}
		currentFiles[rel] = raw
		return nil
	})
	if walkErr != nil && !errors.Is(walkErr, fs.SkipAll) {
		return nil, walkErr
	}

	allPaths := make(map[string]struct{}, len(baseline)+len(currentFiles))
	for p := range baseline {
		allPaths[p] = struct{}{}
	}
	for p := range currentFiles {
		allPaths[p] = struct{}{}
	}
	sorted := make([]string, 0, len(allPaths))
	for p := range allPaths {
		sorted = append(sorted, p)
	}
	slices.Sort(sorted)

	var out []agent.Diff
	for _, rel := range sorted {
		base, hadBase := baseline[rel]
		cur, hasCur := currentFiles[rel]
		switch {
		case hadBase && hasCur:
			if bytes.Equal(base.data, cur) {
				continue
			}
			patch, add, del := unifiedDiff(rel, true, base.data, true, cur)
			clipped, _ := truncatePatch(patch)
			out = append(out, agent.Diff{
				File: rel, Status: "modified", Additions: add, Deletions: del, Patch: clipped,
			})
		case hadBase && !hasCur:
			patch, add, del := unifiedDiff(rel, true, base.data, false, nil)
			clipped, _ := truncatePatch(patch)
			out = append(out, agent.Diff{
				File: rel, Status: "deleted", Additions: add, Deletions: del, Patch: clipped,
			})
		case !hadBase && hasCur:
			patch, add, del := unifiedDiff(rel, false, nil, true, cur)
			clipped, _ := truncatePatch(patch)
			out = append(out, agent.Diff{
				File: rel, Status: "added", Additions: add, Deletions: del, Patch: clipped,
			})
		}
	}
	return out, nil
}

// RevertSessionFile reverts a single file in a non-Git workspace back to the
// session's baseline checkpoint (or removes it if created during the session).
func (s *Store) RevertSessionFile(ctx context.Context, directory, session, relPath string) error {
	if directory == "" || session == "" {
		return errors.New("checkpoints are unavailable")
	}
	clean := path.Clean(strings.ReplaceAll(strings.TrimSpace(relPath), "\\", "/"))
	if clean == "" || clean == "." || strings.HasPrefix(clean, "/") || strings.HasPrefix(clean, "../") || clean == ".." {
		return errors.New("invalid path")
	}

	token := Token(directory, session)
	s.mu.Lock()
	baselineID, ok := s.oldestCheckpointIDLocked(token)
	var baseline map[string]snapFile
	var err error
	if ok {
		baseline, err = s.loadEntriesWithBlobsLocked(token, baselineID)
	}
	s.mu.Unlock()
	if err != nil {
		return err
	}
	if !ok {
		return errors.New("checkpoint not found")
	}

	root, err := os.OpenRoot(directory)
	if err != nil {
		return err
	}
	defer root.Close()

	if snap, existed := baseline[clean]; existed {
		return writeRootFile(root, clean, snap.data, os.FileMode(snap.mode))
	}
	if err := root.Remove(clean); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

type snapFile struct {
	data  []byte
	size  int64
	mtime int64
	mode  uint32
}

func (s *Store) latestEntriesLocked(token, directory string) (map[string]fileMeta, error) {
	var id string
	err := s.db.QueryRow(`SELECT id FROM checkpoints WHERE token = ? ORDER BY rowid DESC LIMIT 1`, token).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) && directory != "" {
		err = s.db.QueryRow(`SELECT id FROM checkpoints WHERE directory = ? ORDER BY rowid DESC LIMIT 1`, directory).Scan(&id)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`SELECT path, hash, size, mtime, mode FROM entries WHERE checkpoint_id = ?`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]fileMeta)
	for rows.Next() {
		var m fileMeta
		if err := rows.Scan(&m.path, &m.hash, &m.size, &m.mtime, &m.mode); err != nil {
			return nil, err
		}
		out[m.path] = m
	}
	return out, rows.Err()
}

func (s *Store) oldestCheckpointIDLocked(token string) (string, bool) {
	var id string
	err := s.db.QueryRow(`SELECT id FROM checkpoints WHERE token = ? ORDER BY rowid ASC LIMIT 1`, token).Scan(&id)
	if err != nil {
		return "", false
	}
	return id, true
}

func (s *Store) loadEntriesWithBlobsLocked(token, id string) (map[string]snapFile, error) {
	var exists int
	if err := s.db.QueryRow(`SELECT 1 FROM checkpoints WHERE token = ? AND id = ?`, token, id).Scan(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, errors.New("checkpoint not found")
		}
		return nil, err
	}
	rows, err := s.db.Query(`
		SELECT e.path, e.size, e.mtime, e.mode, b.compressed, b.data
		FROM entries e
		JOIN blobs b ON b.hash = e.hash
		WHERE e.checkpoint_id = ?
	`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make(map[string]snapFile)
	for rows.Next() {
		var rel string
		var size, mtime int64
		var mode uint32
		var compressed int
		var raw []byte
		if err := rows.Scan(&rel, &size, &mtime, &mode, &compressed, &raw); err != nil {
			return nil, err
		}
		data, err := decompressBlob(raw, compressed != 0)
		if err != nil {
			return nil, err
		}
		out[rel] = snapFile{data: data, size: size, mtime: mtime, mode: mode}
	}
	return out, rows.Err()
}

func pruneExcessTx(ctx context.Context, tx *sql.Tx, token, keepID string) ([]Checkpoint, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id, sha, ref, at, prompt FROM checkpoints WHERE token = ? ORDER BY rowid ASC`, token)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []Checkpoint
	for rows.Next() {
		var cp Checkpoint
		if err := rows.Scan(&cp.ID, &cp.SHA, &cp.Ref, &cp.At, &cp.Prompt); err != nil {
			return nil, err
		}
		all = append(all, cp)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	if len(all) <= limit {
		return nil, nil
	}
	remove := len(all) - limit
	excess := make([]Checkpoint, 0, remove)
	for _, cp := range all {
		if remove == 0 {
			break
		}
		if cp.ID == keepID {
			continue
		}
		excess = append(excess, cp)
		remove--
	}
	for _, cp := range excess {
		if _, err := tx.ExecContext(ctx, `DELETE FROM checkpoints WHERE id = ?`, cp.ID); err != nil {
			return nil, err
		}
	}
	return excess, nil
}

func gcBlobsTx(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `DELETE FROM blobs WHERE hash NOT IN (SELECT DISTINCT hash FROM entries)`)
	return err
}

func compressBlob(raw []byte) ([]byte, int) {
	if len(raw) < 256 {
		return raw, 0
	}
	var buf bytes.Buffer
	zw, err := gzip.NewWriterLevel(&buf, gzip.BestSpeed)
	if err != nil {
		return raw, 0
	}
	if _, err := zw.Write(raw); err != nil {
		return raw, 0
	}
	if err := zw.Close(); err != nil {
		return raw, 0
	}
	if buf.Len() < len(raw) {
		return buf.Bytes(), 1
	}
	return raw, 0
}

func decompressBlob(data []byte, compressed bool) ([]byte, error) {
	if !compressed {
		return data, nil
	}
	zr, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	defer zr.Close()
	return io.ReadAll(zr)
}

func writeRootFile(root *os.Root, rel string, data []byte, mode os.FileMode) error {
	if mode == 0 {
		mode = 0o644
	}
	dir := path.Dir(rel)
	if dir != "." && dir != "" {
		if err := root.MkdirAll(dir, 0o755); err != nil {
			return err
		}
	}
	tmpName := ".mote-restore-" + uuid.New().String()
	tmpRel := tmpName
	if dir != "." && dir != "" {
		tmpRel = dir + "/" + tmpName
	}
	f, err := root.OpenFile(tmpRel, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return err
	}
	_, werr := f.Write(data)
	cerr := f.Close()
	if err := errors.Join(werr, cerr); err != nil {
		_ = root.Remove(tmpRel)
		return err
	}
	if err := root.Rename(tmpRel, rel); err != nil {
		_ = root.Remove(tmpRel)
		return err
	}
	return nil
}
