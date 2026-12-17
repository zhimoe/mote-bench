package git

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBranchChangeListAndBaseWorktree(t *testing.T) {
	ctx := t.Context()
	repo := initRepository(t)
	runGit(t, repo, "branch", "-M", "main")
	runGit(t, repo, "switch", "-q", "-c", "feature")
	if err := os.WriteFile(filepath.Join(repo, "feature.txt"), []byte("feature\n"), 0600); err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "add", "feature.txt")
	runGit(t, repo, "commit", "-q", "-m", "feature work")
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte("changed on branch\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "untracked.txt"), []byte("new\n"), 0600); err != nil {
		t.Fatal(err)
	}
	changes, err := BranchChangeList(ctx, repo)
	if err != nil {
		t.Fatal(err)
	}
	if changes.Base != "main" {
		t.Fatalf("base = %q, want main", changes.Base)
	}
	byFile := map[string]Change{}
	for _, c := range changes.Changes {
		byFile[c.File] = c
	}
	if byFile["feature.txt"].Status != "added" || !strings.Contains(byFile["feature.txt"].Patch, "+feature") {
		t.Fatalf("feature.txt = %+v", byFile["feature.txt"])
	}
	if byFile["README.md"].Status != "modified" || !strings.Contains(byFile["README.md"].Patch, "+changed on branch") {
		t.Fatalf("README = %+v", byFile["README.md"])
	}
	if byFile["untracked.txt"].Status != "untracked" {
		t.Fatalf("untracked = %+v", byFile["untracked.txt"])
	}

	// A worktree based on main must not contain the feature branch commit.
	path := filepath.Join(t.TempDir(), "from-main")
	if err := AddWorktreeFrom(ctx, repo, path, "mote/base-test", "main"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = RemoveWorktree(ctx, repo, path) })
	if _, err := os.Stat(filepath.Join(path, "feature.txt")); !os.IsNotExist(err) {
		t.Fatalf("feature.txt should not exist in worktree based on main: %v", err)
	}
	if err := AddWorktreeFrom(ctx, repo, filepath.Join(t.TempDir(), "bad"), "mote/bad", "missing-branch"); err == nil {
		t.Fatal("accepted missing base branch")
	}
}
