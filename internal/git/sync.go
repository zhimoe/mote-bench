package git

import (
	"context"
	"encoding/json"
	"errors"
	"os/exec"
	"path/filepath"
	"strings"
)

// Fetch downloads remote refs without touching the working tree.
func Fetch(ctx context.Context, dir string) (string, error) {
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return "", err
	}
	out, err := runRaw(ctx, top, "fetch", "--prune")
	return strings.TrimSpace(out), err
}

// Pull fast-forwards the current branch from its upstream.
func Pull(ctx context.Context, dir string) (string, error) {
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return "", err
	}
	if _, err := run(ctx, top, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"); err != nil {
		return "", errors.New("current branch has no upstream to pull from")
	}
	out, err := runRaw(ctx, top, "pull", "--ff-only")
	if err != nil {
		if strings.Contains(err.Error(), "Not possible to fast-forward") || strings.Contains(err.Error(), "diverg") {
			return "", errors.New("无法快进：远端与本地分支已分叉，请手动合并或变基")
		}
		return "", err
	}
	return strings.TrimSpace(out), nil
}

// Push publishes the current branch, setting upstream to origin on first push.
func Push(ctx context.Context, dir string) (string, error) {
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return "", err
	}
	if _, err := run(ctx, top, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"); err != nil {
		if _, rerr := run(ctx, top, "remote", "get-url", "origin"); rerr != nil {
			return "", errors.New("add a git remote named origin first")
		}
		out, err := runRaw(ctx, top, "push", "--set-upstream", "origin", "HEAD")
		return strings.TrimSpace(out), err
	}
	out, err := runRaw(ctx, top, "push")
	return strings.TrimSpace(out), err
}

// DefaultBase guesses the repository's base branch for branch-diff views.
func DefaultBase(ctx context.Context, top string) (string, error) {
	if ref, err := run(ctx, top, "symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"); err == nil && ref != "" {
		return ref, nil
	}
	for _, candidate := range []struct {
		name string
		ref  string
	}{
		{"origin/main", "refs/remotes/origin/main"},
		{"origin/master", "refs/remotes/origin/master"},
		{"main", "refs/heads/main"},
		{"master", "refs/heads/master"},
	} {
		if _, err := run(ctx, top, "rev-parse", "--verify", "--quiet", candidate.ref+"^{commit}"); err == nil {
			return candidate.name, nil
		}
	}
	return "", errors.New("未找到默认分支（main / master）")
}

// RangeChanges is the diff of a branch against its default base, including
// uncommitted and untracked working tree files.
type RangeChanges struct {
	Base    string   `json:"base"`
	Changes []Change `json:"changes"`
}

// BranchChangeList lists all changes on the current branch relative to the
// repository's default branch.
func BranchChangeList(ctx context.Context, dir string) (RangeChanges, error) {
	top, err := TopLevel(ctx, dir)
	if err != nil {
		return RangeChanges{}, err
	}
	base, err := DefaultBase(ctx, top)
	if err != nil {
		return RangeChanges{}, err
	}
	mergeBase, err := run(ctx, top, "merge-base", base, "HEAD")
	if err != nil {
		return RangeChanges{}, errors.New("无法计算与 " + base + " 的共同祖先")
	}
	statusRaw, err := runRaw(ctx, top, "diff", "--name-status", "-z", "--no-renames", mergeBase, "--")
	if err != nil {
		return RangeChanges{}, err
	}
	statsRaw, err := runRaw(ctx, top, "diff", "--numstat", "-z", "--no-renames", mergeBase, "--")
	if err != nil {
		return RangeChanges{}, err
	}
	stats := parseNumstat(statsRaw)
	fields := strings.Split(statusRaw, "\x00")
	seen := map[string]bool{}
	changes := make([]Change, 0, len(fields)/2)
	for i := 0; i+1 < len(fields); i += 2 {
		code, path := strings.TrimSpace(fields[i]), fields[i+1]
		if code == "" || path == "" {
			continue
		}
		seen[path] = true
		status := "modified"
		switch {
		case strings.HasPrefix(code, "A"):
			status = "added"
		case strings.HasPrefix(code, "D"):
			status = "deleted"
		case strings.HasPrefix(code, "U"):
			status = "conflicted"
		}
		change := Change{File: filepath.ToSlash(path), Status: status}
		if stat, ok := stats[path]; ok {
			change.Additions, change.Deletions = stat.additions, stat.deletions
		}
		args := []string{"--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--unified=3", mergeBase, "--", path}
		if out, perr := runRaw(ctx, top, args...); perr == nil {
			change.Patch = truncatePatch(out)
		}
		changes = append(changes, change)
	}
	if entries, serr := statusEntries(ctx, top); serr == nil {
		for _, entry := range entries {
			if entry.code != "??" || seen[entry.path] {
				continue
			}
			patch, additions := untrackedPatch(top, entry.path)
			changes = append(changes, Change{
				File: filepath.ToSlash(entry.path), Status: "untracked", Untracked: true,
				Additions: additions, Patch: patch,
			})
		}
	}
	return RangeChanges{Base: base, Changes: changes}, nil
}

// PRCheck summarizes one CI check attached to the current pull request.
type PRCheck struct {
	Name       string `json:"name"`
	Status     string `json:"status"`
	Conclusion string `json:"conclusion,omitempty"`
	URL        string `json:"url,omitempty"`
}

// PRStatus describes the pull request and CI state of the current branch.
// Available is false when gh is missing, no PR exists, or no remote is set;
// Error carries a human-readable reason in those cases.
type PRStatus struct {
	Available        bool      `json:"available"`
	Number           int       `json:"number,omitempty"`
	State            string    `json:"state,omitempty"`
	Title            string    `json:"title,omitempty"`
	URL              string    `json:"url,omitempty"`
	MergeStateStatus string    `json:"mergeStateStatus,omitempty"`
	Checks           []PRCheck `json:"checks"`
	Error            string    `json:"error,omitempty"`
}

// PullRequestStatus inspects the current branch's PR and checks through gh.
func PullRequestStatus(ctx context.Context, dir string) (PRStatus, error) {
	status := PRStatus{Checks: []PRCheck{}}
	if _, err := exec.LookPath("gh"); err != nil {
		status.Error = "未安装 GitHub CLI (gh)"
		return status, nil
	}
	top, err := TopLevel(ctx, dir)
	if err != nil {
		status.Error = "当前目录不是 Git 仓库"
		return status, nil
	}
	if _, err := run(ctx, top, "remote", "get-url", "origin"); err != nil {
		status.Error = "未配置 origin 远程"
		return status, nil
	}
	out, err := runGH(ctx, top, "pr", "view", "--json", "number,state,title,url,mergeStateStatus,statusCheckRollup")
	if err != nil {
		lower := strings.ToLower(err.Error())
		if strings.Contains(lower, "no pull requests found") || strings.Contains(lower, "no pull request") || strings.Contains(lower, "not a git repository") {
			return status, nil
		}
		status.Error = err.Error()
		return status, nil
	}
	var raw struct {
		Number            int    `json:"number"`
		State             string `json:"state"`
		Title             string `json:"title"`
		URL               string `json:"url"`
		MergeStateStatus  string `json:"mergeStateStatus"`
		StatusCheckRollup []struct {
			TypeName   string `json:"__typename"`
			Name       string `json:"name"`
			Context    string `json:"context"`
			Status     string `json:"status"`
			State      string `json:"state"`
			Conclusion string `json:"conclusion"`
			DetailsURL string `json:"detailsUrl"`
			TargetURL  string `json:"targetUrl"`
		} `json:"statusCheckRollup"`
	}
	if err := json.Unmarshal([]byte(out), &raw); err != nil {
		status.Error = "无法解析 gh 输出"
		return status, nil
	}
	status.Available = true
	status.Number = raw.Number
	status.State = raw.State
	status.Title = raw.Title
	status.URL = raw.URL
	status.MergeStateStatus = raw.MergeStateStatus
	for _, c := range raw.StatusCheckRollup {
		name := c.Name
		if name == "" {
			name = c.Context
		}
		st := c.Status
		if st == "" {
			st = c.State
		}
		url := c.DetailsURL
		if url == "" {
			url = c.TargetURL
		}
		status.Checks = append(status.Checks, PRCheck{Name: name, Status: st, Conclusion: c.Conclusion, URL: url})
	}
	return status, nil
}
