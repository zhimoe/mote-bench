package git

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
)

// StageFile adds all changes for one file to the index.
func StageFile(ctx context.Context, dir, file string) error {
	if file == "" || !filepath.IsLocal(file) {
		return errors.New("invalid path")
	}
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return err
	}
	_, err = run(ctx, top, "--literal-pathspecs", "add", "-A", "--", file)
	return err
}

// UnstageFile removes one file from the index, leaving the working tree alone.
func UnstageFile(ctx context.Context, dir, file string) error {
	if file == "" || !filepath.IsLocal(file) {
		return errors.New("invalid path")
	}
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return err
	}
	if _, err := run(ctx, top, "rev-parse", "--verify", "HEAD"); err != nil {
		// No commits yet: remove from the index entirely.
		_, rmErr := run(ctx, top, "--literal-pathspecs", "rm", "--cached", "--ignore-unmatch", "-r", "--", file)
		return rmErr
	}
	_, err = run(ctx, top, "--literal-pathspecs", "restore", "--staged", "--", file)
	if err != nil && strings.Contains(err.Error(), "pathspec") {
		return nil
	}
	return err
}

// DiffCached returns the staged diff, used for the "staged" view.
func DiffCached(ctx context.Context, dir string) (string, error) {
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return "", err
	}
	out, err := runRaw(ctx, top, "diff", "--cached", "--no-color", "--no-ext-diff", "--no-textconv")
	if err != nil {
		return "", err
	}
	return truncatePatch(out), nil
}
