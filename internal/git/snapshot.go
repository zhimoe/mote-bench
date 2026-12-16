package git

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// Snapshot records the work tree, including untracked files, as a commit
// without touching the real index or working tree. The commit is kept alive by
// ref, which callers remove when they prune old snapshots.
func Snapshot(ctx context.Context, dir, ref string) (string, error) {
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return "", err
	}
	if _, err := run(ctx, top, "rev-parse", "--verify", "HEAD"); err != nil {
		return "", errors.New("this repository has no commits yet")
	}
	index, err := os.CreateTemp("", "pi-desk-index-")
	if err != nil {
		return "", err
	}
	indexPath := index.Name()
	index.Close()
	// Git writes the index itself; an empty file would be a valid empty index
	// as well, but removing it keeps the read-tree behavior unambiguous.
	os.Remove(indexPath)
	defer os.Remove(indexPath)
	env := []string{
		"GIT_INDEX_FILE=" + indexPath,
		"GIT_AUTHOR_NAME=Pi Desk",
		"GIT_AUTHOR_EMAIL=pi-desk@localhost",
		"GIT_COMMITTER_NAME=Pi Desk",
		"GIT_COMMITTER_EMAIL=pi-desk@localhost",
	}
	if _, err := runEnv(ctx, top, env, "read-tree", "HEAD"); err != nil {
		return "", err
	}
	if _, err := runEnv(ctx, top, env, "add", "-A", "."); err != nil {
		return "", err
	}
	tree, err := runEnv(ctx, top, env, "write-tree")
	if err != nil {
		return "", err
	}
	commit, err := runEnv(ctx, top, env, "commit-tree", tree, "-p", "HEAD", "-m", "pi-desk checkpoint")
	if err != nil {
		return "", err
	}
	if _, err := run(ctx, top, "update-ref", ref, commit); err != nil {
		return "", err
	}
	return commit, nil
}

// RestoreSnapshot brings tracked files back to the snapshot. Files created
// after the snapshot stay on disk; opening them is the user's choice.
func RestoreSnapshot(ctx context.Context, dir, commit string) error {
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return err
	}
	if _, err := run(ctx, top, "cat-file", "-e", commit+"^{commit}"); err != nil {
		return errors.New("checkpoint is no longer available")
	}
	_, err = run(ctx, top, "restore", "--overlay", "--source="+commit, "--worktree", "--", ".")
	return err
}

// DeleteSnapshotRef removes the reference that keeps a snapshot alive.
func DeleteSnapshotRef(ctx context.Context, dir, ref string) error {
	if ref == "" {
		return nil
	}
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return err
	}
	_, err = run(ctx, top, "update-ref", "-d", ref)
	return err
}

type RestorePreview struct {
	Revision string `json:"revision"`
	Patch    string `json:"patch"`
	Partial  bool   `json:"partial"`
}

// PreviewSnapshot uses the checkpoint as the temporary index. The reverse
// patch thus shows only the paths that overlay restore will actually update.
func PreviewSnapshot(ctx context.Context, dir, commit string) (RestorePreview, error) {
	var result RestorePreview
	if !objectID.MatchString(commit) {
		return result, errors.New("invalid checkpoint")
	}
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return result, err
	}
	temp, err := os.MkdirTemp("", "bench-preview-")
	if err != nil {
		return result, err
	}
	defer os.RemoveAll(temp)
	env := []string{"GIT_INDEX_FILE=" + filepath.Join(temp, "index")}
	if _, err = runEnv(ctx, top, env, "read-tree", commit); err != nil {
		return result, err
	}
	patch, err := runRawEnv(ctx, top, env, "diff", "-R", "--full-index", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--")
	if err != nil {
		return result, err
	}
	result.Revision = fmt.Sprintf("%x", sha256.Sum256([]byte(commit+"\x00"+patch)))
	result.Patch = truncatePatch(patch)
	result.Partial = len(patch) > patchLimit
	return result, nil
}
