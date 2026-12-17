package git

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

type Revision struct {
	Hash    string `json:"hash"`
	Subject string `json:"subject"`
	Author  string `json:"author"`
	Date    string `json:"date"`
}
type Repository struct {
	Current  string     `json:"current"`
	Head     string     `json:"head"`
	Branches []string   `json:"branches"`
	Remotes  []string   `json:"remotes"`
	History  []Revision `json:"history"`
	Upstream string     `json:"upstream,omitempty"`
	Ahead    int        `json:"ahead"`
	Behind   int        `json:"behind"`
}

func Remotes(ctx context.Context, dir string) []string {
	// Only display remote names. URLs may contain access credentials.
	names, _ := run(ctx, dir, "remote")
	return strings.Fields(names)
}

func Inspect(ctx context.Context, dir string) (Repository, error) {
	branches, err := run(ctx, dir, "for-each-ref", "--format=%(refname:strip=2)", "refs/heads/")
	if err != nil {
		return Repository{}, err
	}
	r := Repository{Branches: strings.Fields(branches), Remotes: Remotes(ctx, dir)}
	r.Current, _ = run(ctx, dir, "symbolic-ref", "-q", "--short", "HEAD")
	r.Upstream, _ = run(ctx, dir, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}")
	if r.Upstream != "" {
		if counts, cerr := run(ctx, dir, "rev-list", "--left-right", "--count", "HEAD...@{upstream}"); cerr == nil {
			fields := strings.Fields(counts)
			if len(fields) == 2 {
				r.Ahead, _ = strconv.Atoi(fields[0])
				r.Behind, _ = strconv.Atoi(fields[1])
			}
		}
	}
	r.Head, err = run(ctx, dir, "rev-parse", "--verify", "HEAD")
	if err != nil {
		if r.Current != "" {
			return r, nil
		}
		return Repository{}, err
	}
	raw, err := runRaw(ctx, dir, "log", "--no-show-signature", "-100", "--format=%H%x00%aN%x00%aI%x00%s", "-z", r.Head, "--")
	if err != nil {
		return Repository{}, err
	}
	fields := strings.Split(raw, "\x00")
	for len(fields) >= 4 {
		r.History = append(r.History, Revision{Hash: fields[0], Author: fields[1], Date: fields[2], Subject: fields[3]})
		fields = fields[4:]
	}
	return r, nil
}

var objectID = regexp.MustCompile(`^(?:[0-9a-f]{40}|[0-9a-f]{64})$`)

func Compare(ctx context.Context, dir, base, head string) (string, error) {
	if !objectID.MatchString(head) {
		return "", errors.New("invalid head")
	}
	r, err := Inspect(ctx, dir)
	if err != nil {
		return "", err
	}
	if head != r.Head {
		return "", errors.New("HEAD changed, reload history")
	}
	switch {
	case strings.HasPrefix(base, "refs/heads/") && slices.Contains(r.Branches, strings.TrimPrefix(base, "refs/heads/")):
	case objectID.MatchString(base) && slices.ContainsFunc(r.History, func(v Revision) bool { return v.Hash == base }):
	default:
		return "", errors.New("select a local branch or recent commit")
	}
	patch, err := runRaw(ctx, dir, "diff", "--no-color", "--no-ext-diff", "--no-textconv", base, head, "--")
	return truncatePatch(patch), err
}

func Switch(ctx context.Context, dir, name, head string, create bool) error {
	if name == "" || strings.HasPrefix(name, "-") || name == "HEAD" || name == "@" || strings.TrimSpace(name) != name {
		return errors.New("invalid branch name")
	}
	if _, err := run(ctx, dir, "check-ref-format", "refs/heads/"+name); err != nil {
		return errors.New("invalid branch name")
	}
	r, err := Inspect(ctx, dir)
	if err != nil {
		return err
	}
	if head == "" || r.Head != head {
		return errors.New("HEAD changed, reload history")
	}
	if create == slices.Contains(r.Branches, name) {
		return errors.New("branch list changed or branch already exists")
	}
	dirty, err := DirtyCount(ctx, dir)
	if err != nil {
		return err
	}
	if dirty != 0 {
		return errors.New("commit or stash changes before switching branches")
	}
	args := []string{"switch", "--no-guess", "--no-overwrite-ignore"}
	if create {
		args = append(args, "-c", name, head)
	} else {
		args = append(args, "--", name)
	}
	_, err = run(ctx, dir, args...)
	return err
}
