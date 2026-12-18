package git

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/zhimoe/mote-bench/internal/process"
)

const (
	patchLimit = 200 << 10
	fileLimit  = 512 << 10
)

// Change is one file with uncommitted changes.
type Change struct {
	File      string `json:"file"`
	Status    string `json:"status"`
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
	Patch     string `json:"patch"`
	Untracked bool   `json:"untracked,omitempty"`
}

type statusEntry struct {
	code     string
	path     string
	original string
}

type numstat struct {
	additions int
	deletions int
}

func statusName(code string) (string, bool) {
	switch {
	case code == "??":
		return "untracked", true
	case strings.Contains(code, "U") || code == "AA" || code == "DD":
		return "conflicted", false
	case strings.Contains(code, "R"):
		return "renamed", false
	case strings.Contains(code, "C") || strings.Contains(code, "A"):
		return "added", false
	case strings.Contains(code, "D"):
		return "deleted", false
	default:
		return "modified", false
	}
}

func statusEntries(ctx context.Context, dir string) ([]statusEntry, error) {
	out, err := runRaw(ctx, dir, "status", "--porcelain=v1", "-z", "--untracked-files=all")
	if err != nil {
		return nil, err
	}
	fields := strings.Split(out, "\x00")
	var entries []statusEntry
	for i := 0; i < len(fields); i++ {
		entry := fields[i]
		if len(entry) < 4 {
			continue
		}
		code, path := entry[:2], entry[3:]
		original := ""
		if strings.ContainsAny(code, "RC") {
			i++
			if i < len(fields) {
				original = fields[i]
			}
		}
		if code == "??" && isMoteUploadPath(path) {
			continue
		}
		entries = append(entries, statusEntry{code: code, path: path, original: original})
	}
	return entries, nil
}

func parseNumstat(out string) map[string]numstat {
	result := make(map[string]numstat)
	fields := strings.Split(out, "\x00")
	for i := 0; i < len(fields); i++ {
		field := fields[i]
		if field == "" {
			continue
		}
		parts := strings.SplitN(field, "\t", 3)
		if len(parts) != 3 {
			continue
		}
		additions, _ := strconv.Atoi(parts[0])
		deletions, _ := strconv.Atoi(parts[1])
		entry := numstat{additions: additions, deletions: deletions}
		if parts[2] != "" {
			result[parts[2]] = entry
			continue
		}
		// A rename or copy: add, delete, NUL, old path, NUL, new path.
		if i+2 < len(fields) {
			result[fields[i+2]] = entry
			i += 2
		}
	}
	return result
}

func numstats(ctx context.Context, dir string) (map[string]numstat, error) {
	out, err := runRaw(ctx, dir, "diff", "HEAD", "--numstat", "-z", "--no-color", "--no-ext-diff")
	if err != nil {
		if _, headErr := run(ctx, dir, "rev-parse", "--verify", "HEAD"); headErr != nil {
			return map[string]numstat{}, nil
		}
		return nil, err
	}
	return parseNumstat(out), nil
}

func truncatePatch(patch string) string {
	if len(patch) <= patchLimit {
		return strings.ToValidUTF8(patch, "�")
	}
	return strings.ToValidUTF8(patch[:patchLimit], "�") + "\n…"
}

func patchFor(ctx context.Context, dir string, entry statusEntry) string {
	args := []string{"--literal-pathspecs", "diff", "--no-textconv", "HEAD", "--no-color", "--no-ext-diff", "--unified=3", "--"}
	if entry.original != "" && entry.original != entry.path {
		args = append(args, entry.original)
	}
	args = append(args, entry.path)
	out, err := run(ctx, dir, args...)
	if err != nil {
		return ""
	}
	return truncatePatch(out)
}

func untrackedPatch(dir, path string) (string, int) {
	if !filepath.IsLocal(path) {
		return "", 0
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", 0
	}
	defer root.Close()
	info, err := root.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > fileLimit {
		return "", 0
	}
	data, err := root.ReadFile(path)
	if err != nil || len(data) > fileLimit || !utf8.Valid(data) || strings.ContainsRune(string(data), 0) {
		return "", 0
	}
	text := strings.TrimSuffix(string(data), "\n")
	var lines []string
	if text != "" {
		lines = strings.Split(text, "\n")
	}
	patch := fmt.Sprintf("--- /dev/null\n+++ b/%s\n@@ -0,0 +1,%d @@\n", filepath.ToSlash(path), len(lines))
	if len(lines) > 0 {
		patch += "+" + strings.Join(lines, "\n+") + "\n"
	}
	return truncatePatch(patch), len(lines)
}

// ChangeCount returns the number of uncommitted entries without computing
// patch text. It is used for lightweight badge counts.
func ChangeCount(ctx context.Context, dir string) (int, error) {
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return 0, err
	}
	entries, err := statusEntries(ctx, top)
	if err != nil {
		return 0, err
	}
	return len(entries), nil
}

// ChangeList lists the uncommitted changes of a repository, including
// untracked files. Tracked patches are computed concurrently so switching
// sessions in a repository with many edits stays responsive.
func ChangeList(ctx context.Context, dir string) ([]Change, error) {
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return nil, err
	}
	entries, err := statusEntries(ctx, top)
	if err != nil {
		return nil, err
	}
	stats, err := numstats(ctx, top)
	if err != nil {
		return nil, err
	}
	changes := make([]Change, len(entries))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 6)
	for i, entry := range entries {
		status, untracked := statusName(entry.code)
		change := Change{File: filepath.ToSlash(entry.path), Status: status, Untracked: untracked}
		if untracked {
			change.Patch, change.Additions = untrackedPatch(top, entry.path)
			changes[i] = change
			continue
		}
		changes[i] = change
		wg.Add(1)
		sem <- struct{}{}
		go func(idx int, entry statusEntry, change Change) {
			defer wg.Done()
			defer func() { <-sem }()
			change.Patch = patchFor(ctx, top, entry)
			if stat, ok := stats[entry.path]; ok {
				change.Additions, change.Deletions = stat.additions, stat.deletions
			}
			changes[idx] = change
		}(i, entry, change)
	}
	wg.Wait()
	return changes, nil
}

// CommitAll stages every change, including untracked files, and commits it.
// It returns the short hash of the new commit.
func CommitAll(ctx context.Context, dir, message string) (string, error) {
	return commit(ctx, dir, message, true)
}

// CommitStaged leaves unstaged edits and untracked files untouched.
func CommitStaged(ctx context.Context, dir, message string) (string, error) {
	return commit(ctx, dir, message, false)
}

func commit(ctx context.Context, dir, message string, all bool) (string, error) {
	if strings.TrimSpace(message) == "" {
		return "", errors.New("enter a commit message")
	}
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return "", err
	}
	if all {
		if _, err := run(ctx, top, "add", "-A", "--", ".", ":(exclude)mote-upload-*"); err != nil {
			return "", err
		}
	}
	if _, err := run(ctx, top, "commit", "-m", message); err != nil {
		return "", err
	}
	return run(ctx, top, "rev-parse", "--short", "HEAD")
}

// RevertFile discards the uncommitted changes of one file.
func RevertFile(ctx context.Context, dir, path string, untracked bool) error {
	if path == "" || !filepath.IsLocal(path) {
		return errors.New("invalid path")
	}
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return err
	}
	entries, err := statusEntries(ctx, top)
	if err != nil {
		return err
	}
	var matched statusEntry
	valid := false
	for _, entry := range entries {
		if filepath.ToSlash(entry.path) == path && (entry.code == "??") == untracked {
			matched = entry
			valid = true
			break
		}
	}
	if !valid {
		return errors.New("file status changed, refresh changes")
	}
	if untracked {
		_, err = run(ctx, top, "--literal-pathspecs", "clean", "-f", "--", path)
		return err
	}
	restoreArgs := []string{"--literal-pathspecs", "restore", "--source=HEAD", "--worktree", "--staged", "--", path}
	if matched.original != "" && matched.original != path {
		// Renames/copies must also restore the original path, otherwise the
		// old file stays deleted while the new path is removed.
		restoreArgs = append(restoreArgs, matched.original)
	}
	_, err = run(ctx, top, restoreArgs...)
	return err
}

func runGH(ctx context.Context, dir string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	cmd := process.Command(ctx, "gh", args...)
	cmd.Dir = dir
	cmd.Env = cmd.Environ()
	var out, stderr strings.Builder
	cmd.Stdout, cmd.Stderr = &out, &stderr
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = strings.TrimSpace(out.String())
		}
		if detail == "" {
			detail = err.Error()
		}
		return "", errors.New(detail)
	}
	return strings.TrimSpace(out.String()), nil
}

// CreatePullRequest pushes the current branch and opens a pull request with
// the GitHub CLI. It returns the URL gh printed.
func CreatePullRequest(ctx context.Context, dir, title, body string) (string, error) {
	if strings.TrimSpace(title) == "" {
		return "", errors.New("enter a pull request title")
	}
	if _, err := exec.LookPath("gh"); err != nil {
		return "", errors.New("GitHub CLI (gh) is not installed")
	}
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return "", err
	}
	if _, err := run(ctx, top, "remote", "get-url", "origin"); err != nil {
		return "", errors.New("add a git remote named origin first")
	}
	if _, err := run(ctx, top, "push", "--set-upstream", "origin", "HEAD"); err != nil {
		return "", err
	}
	args := []string{"pr", "create", "--title", strings.TrimSpace(title)}
	if strings.TrimSpace(body) == "" {
		args = append(args, "--fill")
	} else {
		args = append(args, "--body", strings.TrimSpace(body))
	}
	out, err := runGH(ctx, top, args...)
	if err != nil {
		return "", err
	}
	lines := strings.Split(out, "\n")
	return strings.TrimSpace(lines[len(lines)-1]), nil
}
