// Package git runs the git CLI for worktrees, change review, and snapshots.
package git

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"

	"github.com/zhimoe/mote-bench/internal/process"
)

// ErrNotRepository reports that a folder is not inside a git work tree.
var ErrNotRepository = errors.New("not a git repository")

func run(ctx context.Context, dir string, args ...string) (string, error) {
	out, err := runRaw(ctx, dir, args...)
	return strings.TrimSpace(out), err
}

// runRaw leaves the output untouched. Porcelain status codes start with a
// space when only the work tree changed, so trimming would corrupt them.
func runRaw(ctx context.Context, dir string, args ...string) (string, error) {
	return runRawEnv(ctx, dir, nil, args...)
}

func runRawEnv(ctx context.Context, dir string, env []string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	cmd := process.Command(ctx, "git", append([]string{"--no-pager", "-C", dir}, args...)...)
	cmd.Env = append(cmd.Environ(), "GIT_TERMINAL_PROMPT=0", "GIT_OPTIONAL_LOCKS=0")
	cmd.Env = append(cmd.Env, env...)
	var out, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &stderr
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = err.Error()
		}
		return "", errors.New(detail)
	}
	return out.String(), nil
}

func runEnv(ctx context.Context, dir string, env []string, args ...string) (string, error) {
	out, err := runRawEnv(ctx, dir, env, args...)
	return strings.TrimSpace(out), err
}

// TopLevel returns the root of the repository containing dir.
func TopLevel(ctx context.Context, dir string) (string, error) {
	out, err := run(ctx, dir, "rev-parse", "--show-toplevel")
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrNotRepository, err)
	}
	return filepath.Clean(out), nil
}

// RequireCommits reports whether the repository has a commit to branch from.
func RequireCommits(ctx context.Context, repo string) error {
	if _, err := run(ctx, repo, "rev-parse", "--verify", "HEAD"); err != nil {
		return errors.New("this repository has no commits yet")
	}
	return nil
}

// Branch returns the checked out branch of dir.
func Branch(ctx context.Context, dir string) (string, error) {
	out, err := run(ctx, dir, "rev-parse", "--abbrev-ref", "HEAD")
	if err != nil {
		return "", err
	}
	if out == "HEAD" || out == "" {
		return "", errors.New("repository has no checked out branch")
	}
	return out, nil
}

// isMoteUploadPath reports whether path lives in a Mote-managed upload
// directory (mote-upload-<uuid>/) used to stage session attachments.
func isMoteUploadPath(path string) bool {
	path = strings.TrimPrefix(filepath.ToSlash(path), "./")
	first, _, _ := strings.Cut(path, "/")
	return strings.HasPrefix(first, "mote-upload-")
}

// DirtyCount counts the files git reports as modified, staged, or untracked.
// Mote-managed attachment uploads are ignored so attaching files does not
// inflate the workspace change badge.
func DirtyCount(ctx context.Context, dir string) (int, error) {
	out, err := runRaw(ctx, dir, "status", "--porcelain=v1", "-z")
	if err != nil {
		return 0, err
	}
	fields := strings.Split(out, "\x00")
	count := 0
	for i := 0; i < len(fields); i++ {
		entry := fields[i]
		if len(entry) < 4 {
			continue
		}
		code, path := entry[:2], entry[3:]
		if strings.ContainsAny(code, "RC") {
			i++
		}
		if code == "??" && isMoteUploadPath(path) {
			continue
		}
		count++
	}
	return count, nil
}

// AddWorktree creates a working tree at path on a new branch based on HEAD.
func AddWorktree(ctx context.Context, repo, path, branch string) error {
	return AddWorktreeFrom(ctx, repo, path, branch, "")
}

// AddWorktreeFrom creates a working tree at path on a new branch based on base
// (a local branch name or commit); an empty base uses HEAD.
func AddWorktreeFrom(ctx context.Context, repo, path, branch, base string) error {
	if _, err := os.Stat(path); err == nil {
		return errors.New("worktree path already exists")
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	start := "HEAD"
	if b := strings.TrimSpace(base); b != "" {
		if strings.HasPrefix(b, "-") || strings.ContainsAny(b, " \t\n") {
			return errors.New("invalid base branch")
		}
		if _, err := run(ctx, repo, "rev-parse", "--verify", "--quiet", "refs/heads/"+b+"^{commit}"); err != nil {
			return fmt.Errorf("base branch %q does not exist", b)
		}
		start = b
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	if _, err := run(ctx, repo, "worktree", "add", "-b", branch, path, start); err != nil {
		return err
	}
	return nil
}

// RemoveWorktree deletes a working tree, including uncommitted changes. The
// branch and its commits stay in the repository.
func RemoveWorktree(ctx context.Context, repo, path string) error {
	_, err := run(ctx, repo, "worktree", "remove", "--force", path)
	return err
}

// Slug turns a task name into a readable branch and folder slug. Letters and
// numbers survive in any language; other separators collapse to one dash.
func Slug(name string) string {
	var out strings.Builder
	dashed := false
	for _, r := range strings.TrimSpace(name) {
		switch {
		case unicode.IsLetter(r) || unicode.IsNumber(r):
			out.WriteRune(unicode.ToLower(r))
			dashed = false
		case r == '_' || r == '-':
			out.WriteRune(r)
			dashed = r == '-'
		default:
			if !dashed && out.Len() > 0 {
				out.WriteByte('-')
				dashed = true
			}
		}
	}
	slug := strings.Trim(out.String(), "-_")
	runes := []rune(slug)
	if len(runes) > 40 {
		slug = strings.TrimRight(string(runes[:40]), "-_")
	}
	if slug == "" {
		return "task"
	}
	return slug
}

// UniqueBranch finds base, base-2, base-3, and so on that does not exist yet.
func UniqueBranch(ctx context.Context, repo, base string) (string, error) {
	for i := 1; i <= 100; i++ {
		candidate := base
		if i > 1 {
			candidate = fmt.Sprintf("%s-%d", base, i)
		}
		out, err := run(ctx, repo, "for-each-ref", "--format=%(refname:short)", "refs/heads/"+candidate)
		if err != nil {
			return "", err
		}
		taken := false
		for _, ref := range strings.Split(out, "\n") {
			if ref == candidate {
				taken = true
				break
			}
		}
		if !taken {
			return candidate, nil
		}
	}
	return "", errors.New("too many branches with the same name")
}

// UniquePath finds path, path-2, path-3, and so on that does not exist yet.
func UniquePath(path string) string {
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		return path
	}
	for i := 2; i <= 100; i++ {
		candidate := fmt.Sprintf("%s-%d", path, i)
		if _, err := os.Stat(candidate); errors.Is(err, os.ErrNotExist) {
			return candidate
		}
	}
	return fmt.Sprintf("%s-%d", path, time.Now().Unix())
}
