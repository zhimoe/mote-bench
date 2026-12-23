package git

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"github.com/zhimoe/mote-bench/internal/process"
	"path/filepath"
	"strings"
	"time"
)

type Hunk struct {
	Revision string `json:"revision"`
	Patch    string `json:"patch"`
}

// Hunks are always relative to the index. This prevents discarding already
// staged edits when reverting just one unstaged hunk.
func Hunks(ctx context.Context, dir, file string) ([]Hunk, error) {
	if !filepath.IsLocal(file) || file == "." {
		return nil, errors.New("invalid file")
	}
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return nil, err
	}
	raw, err := runRaw(ctx, top, "--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--diff-filter=M", "--src-prefix=a/", "--dst-prefix=b/", "--", file)
	if err != nil {
		return nil, err
	}
	if len(raw) > patchLimit || strings.Contains(raw, "\ndiff --git ") {
		return nil, errors.New("select a single, smaller text file")
	}
	parts := strings.Split(raw, "\n@@ ")
	if len(parts) < 2 {
		return []Hunk{}, nil
	}
	if strings.Contains(parts[0], "\nold mode ") {
		return nil, errors.New("review mode changes separately")
	}
	rev := fmt.Sprintf("%x", sha256.Sum256([]byte(raw)))
	var out []Hunk
	for _, part := range parts[1:] {
		out = append(out, Hunk{Revision: rev, Patch: parts[0] + "\n@@ " + strings.TrimSuffix(part, "\n") + "\n"})
	}
	return out, nil
}
func ApplyHunk(ctx context.Context, dir, file, rev string, index int, revert bool) error {
	list, err := Hunks(ctx, dir, file)
	if err != nil {
		return err
	}
	if index < 0 || index >= len(list) || list[index].Revision != rev {
		return errors.New("file or index changed, refresh the diff")
	}
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	action := "--cached"
	if revert {
		action = "--reverse"
	}
	cmd := process.Command(ctx, "git", "-C", top, "apply", "--whitespace=nowarn", action, "-")
	cmd.Stdin = strings.NewReader(list[index].Patch)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("git apply: %w %s", err, out)
	}
	return nil
}
