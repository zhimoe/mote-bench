package desktop

import (
	"context"
	"errors"
	"github.com/zhimoe/mote-bench/internal/git"
)

func (d *Desktop) GitHistory(ctx context.Context, dir string) (git.Repository, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return git.Repository{}, err
	}
	return git.Inspect(ctx, dir)
}
func (d *Desktop) CompareGit(ctx context.Context, dir, base, head string) (string, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return "", err
	}
	return git.Compare(ctx, dir, base, head)
}
func (d *Desktop) SwitchBranch(ctx context.Context, dir, name, head string, create bool) (err error) {
	defer func() { d.record(dir, "", "git.switch", name, err) }()
	if _, err = d.folders.Get(dir); err != nil {
		return err
	}
	d.branchMu.Lock()
	defer d.branchMu.Unlock()
	if d.workspaceBusy(dir) {
		return errors.New("finish current workspace tasks before switching branches")
	}
	return git.Switch(ctx, dir, name, head, create)
}
