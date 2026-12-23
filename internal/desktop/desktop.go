package desktop

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"

	"github.com/zhimoe/mote-bench/internal/agent"
	"github.com/zhimoe/mote-bench/internal/audit"
	"github.com/zhimoe/mote-bench/internal/checkpoint"
	"github.com/zhimoe/mote-bench/internal/git"
	"github.com/zhimoe/mote-bench/internal/mote"
	"github.com/zhimoe/mote-bench/internal/moteconfig"
	"github.com/zhimoe/mote-bench/internal/scheduler"
	"github.com/zhimoe/mote-bench/internal/terminal"
	"github.com/zhimoe/mote-bench/internal/workspace"
)

var sessionEvent = mygo.NewEvent[mote.WatchEvent]("sessionEvent")

type Desktop struct {
	saveArtifactDialog func(mygo.SaveDialogOptions) (string, error)
	dataDir            string
	branchMu           sync.RWMutex
	audit              *audit.Log
	config             *moteconfig.Store
	folders            *workspace.Store
	mote               *mote.Manager
	prefs              *preferences
	checkpoints        *checkpoint.Store
	schedules          *scheduler.Store
	terminals          *terminal.Manager

	windowMu    sync.Mutex
	window      *mygo.Window
	pageReady   bool
	pendingOpen *notifyRef

	attachMu           sync.Mutex
	allowedAttachments map[string]time.Time
	memMu              sync.Mutex

	watchMu     sync.Mutex
	watchers    map[string]*sessionWatcher
	watchCtx    context.Context
	watchCancel context.CancelFunc
}

func (d *Desktop) Workspaces() []workspace.Folder { return d.folders.List() }

func (d *Desktop) PickWorkspace(ctx context.Context) (*workspace.Folder, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent: mygo.CallerWindow(ctx), Title: d.nativeLabel("添加工作区", "Add workspace"), ButtonLabel: d.nativeLabel("使用此文件夹", "Use Folder"),
		Directory: true, CreateDirectories: true,
	})
	if err != nil || len(paths) == 0 {
		return nil, err
	}
	folder, err := d.folders.AddTrusted(paths[0])
	return &folder, err
}

func (d *Desktop) RenameWorkspace(dir, name string) error { return d.folders.Rename(dir, name) }

func (d *Desktop) RemoveWorkspace(dir string) error {
	d.closeWorkspace(dir)
	return d.folders.Remove(dir)
}

func (d *Desktop) closeWorkspace(dir string) {
	d.closeDirWatchers(dir)
	if d.mote != nil {
		d.mote.CloseDir(dir)
	}
}

// WorkspaceStatus describes the git and project trust state of a workspace.
type WorkspaceStatus struct {
	Remotes       []string `json:"remotes"`
	Git           bool     `json:"git"`
	Branch        string   `json:"branch"`
	Changes       int      `json:"changes"`
	Trusted       bool     `json:"trusted"`
	ProjectConfig bool     `json:"projectConfig"`
	ProjectFiles  []string `json:"projectFiles"`
	Upstream      string   `json:"upstream,omitempty"`
	Ahead         int      `json:"ahead"`
	Behind        int      `json:"behind"`
}

func projectConfigPaths() []string {
	return []string{
		".mote/config.json", ".mote/skills", ".mote/commands", ".mote/agents", ".mote/plugins", ".mote/mcp.json",
		".agents/skills", "MOTE.md", "AGENTS.md", "AGENTS.override.md", "CLAUDE.md",
	}
}

func hasProjectConfig(dir string) bool {
	for _, rel := range projectConfigPaths() {
		if _, err := os.Stat(filepath.Join(dir, rel)); err == nil {
			return true
		}
	}
	return false
}

func (d *Desktop) WorkspaceStatus(ctx context.Context, directory string) (WorkspaceStatus, error) {
	folder, err := d.folders.Get(directory)
	if err != nil {
		return WorkspaceStatus{}, err
	}
	status := WorkspaceStatus{Remotes: []string{}, Trusted: folder.Trusted, ProjectConfig: hasProjectConfig(directory), ProjectFiles: []string{}}
	for _, rel := range projectConfigPaths() {
		if _, err := os.Stat(filepath.Join(directory, rel)); err == nil {
			status.ProjectFiles = append(status.ProjectFiles, rel)
		}
	}
	if _, err := git.TopLevel(ctx, directory); err != nil {
		return status, nil
	}
	status.Git = true
	status.Branch, _ = git.Branch(ctx, directory)
	if repo, ierr := git.Inspect(ctx, directory); ierr == nil {
		status.Upstream = repo.Upstream
		status.Ahead = repo.Ahead
		status.Behind = repo.Behind
	}
	changes, err := git.DirtyCount(ctx, directory)
	status.Changes = changes
	status.Remotes = git.Remotes(ctx, directory)
	if status.Remotes == nil {
		status.Remotes = []string{}
	}
	return status, err
}

// SetWorkspaceTrust controls whether Mote may load project skills, instructions,
// MCP servers, plugins and settings from this workspace.
func (d *Desktop) SetWorkspaceTrust(directory string, trusted bool) (opErr error) {
	defer func() { d.record(directory, "", "workspace.trust", fmt.Sprint(trusted), opErr) }()
	folder, err := d.folders.Get(directory)
	if err != nil {
		return err
	}
	if d.workspaceBusy(directory) {
		return errors.New("finish running tasks before changing project trust")
	}
	if err := d.folders.SetTrusted(directory, trusted); err != nil {
		return err
	}
	// The serve process reads trust at launch; restart it so changes apply.
	d.closeWorkspace(folder.Directory)
	return nil
}

// NewWorktreeTask creates a git worktree on a new branch based on HEAD and
// registers it as a workspace so a task can run without touching the parent
// checkout.
func (d *Desktop) NewWorktreeTask(ctx context.Context, directory, name string) (result *workspace.Folder, opErr error) {
	return d.NewWorktreeWithBase(ctx, directory, name, "")
}

// NewWorktreeWithBase creates a git worktree on a new branch based on the
// named local branch (or HEAD when base is empty).
func (d *Desktop) NewWorktreeWithBase(ctx context.Context, directory, name, base string) (result *workspace.Folder, opErr error) {
	defer func() { d.record(directory, "", "git.worktree.create", base, opErr) }()
	parent, err := d.folders.Get(directory)
	if err != nil {
		return nil, err
	}
	repo, err := git.TopLevel(ctx, parent.Directory)
	if err != nil {
		return nil, errors.New("worktrees need a git repository")
	}
	if err := git.RequireCommits(ctx, repo); err != nil {
		return nil, err
	}
	slug := git.Slug(name)
	branch, err := git.UniqueBranch(ctx, repo, "mote/"+slug)
	if err != nil {
		return nil, err
	}
	path := git.UniquePath(filepath.Join(d.folders.Dir(), "worktrees", git.Slug(filepath.Base(repo))+"-"+slug))
	if err := git.AddWorktreeFrom(ctx, repo, path, branch, base); err != nil {
		return nil, err
	}
	created, err := d.folders.AddWorktree(path, parent.Directory, branch)
	if err != nil {
		_ = git.RemoveWorktree(ctx, repo, path)
		return nil, err
	}
	return &created, nil
}

// RemoveWorktree deletes the working tree and unregisters it. The branch stays
// in the repository.
func (d *Desktop) RemoveWorktree(ctx context.Context, directory string) (opErr error) {
	defer func() { d.record(directory, "", "git.worktree.remove", "", opErr) }()
	folder, err := d.folders.Get(directory)
	if err != nil {
		return err
	}
	if folder.WorktreeOf == "" {
		return errors.New("workspace is not a worktree")
	}
	repo, err := git.TopLevel(ctx, folder.WorktreeOf)
	if err != nil {
		return err
	}
	if err := git.RemoveWorktree(ctx, repo, folder.Directory); err != nil {
		return err
	}
	d.closeWorkspace(directory)
	return d.folders.Remove(directory)
}

// --- files -----------------------------------------------------------------

func (d *Desktop) Files(dir, path string) ([]workspace.Entry, error) {
	return d.folders.Files(dir, path)
}

func (d *Desktop) Preview(dir, path string) (workspace.Preview, error) {
	return d.folders.Preview(dir, path)
}

func (d *Desktop) SaveFile(dir, path, revision, text string, rows [][]string) (opErr error) {
	defer func() { d.record(dir, "", "file.save", path, opErr) }()
	return d.folders.SaveFile(dir, path, revision, text, rows)
}

func (d *Desktop) CreateFile(dir, path, text string) (opErr error) {
	defer func() { d.record(dir, "", "file.create", path, opErr) }()
	return d.folders.CreateFile(dir, path, text)
}

func (d *Desktop) DeleteFile(dir, path string) (opErr error) {
	defer func() { d.record(dir, "", "file.delete", path, opErr) }()
	return d.folders.DeleteFile(dir, path)
}

func (d *Desktop) RenameFile(dir, oldPath, newPath string) (opErr error) {
	defer func() { d.record(dir, "", "file.rename", oldPath+" -> "+newPath, opErr) }()
	return d.folders.RenameFile(dir, oldPath, newPath)
}

func (d *Desktop) SearchFiles(ctx context.Context, dir, query string, limit int) ([]workspace.SearchMatch, error) {
	return d.folders.Search(ctx, dir, query, limit)
}

func (d *Desktop) Reveal(dir, path string) error {
	real, err := d.folders.Resolve(dir, path)
	if err != nil {
		return err
	}
	mygo.Shell.ShowItemInFolder(real)
	return nil
}

func (d *Desktop) OpenLink(address string) error {
	u, err := url.ParseRequestURI(address)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return errors.New("unsupported link")
	}
	return mygo.Shell.OpenExternal(u.String())
}

func (d *Desktop) OpenPath(path string) error {
	target := strings.TrimSpace(path)
	if target == "" {
		return errors.New("path is empty")
	}
	info, err := os.Stat(target)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return errors.New("OpenPath only opens allowlisted directories")
	}
	if !d.isAllowedOpenDir(target) {
		return errors.New("directory is outside allowed paths")
	}
	return mygo.Shell.OpenPath(target)
}

func isWithinDir(base, target string) bool {
	if strings.TrimSpace(base) == "" || strings.TrimSpace(target) == "" {
		return false
	}
	absBase, err := filepath.Abs(base)
	if err != nil {
		return false
	}
	if realBase, err := filepath.EvalSymlinks(absBase); err == nil {
		absBase = realBase
	}
	absTarget, err := filepath.Abs(target)
	if err != nil {
		return false
	}
	if realTarget, err := filepath.EvalSymlinks(absTarget); err == nil {
		absTarget = realTarget
	} else if realParent, perr := filepath.EvalSymlinks(filepath.Dir(absTarget)); perr == nil {
		absTarget = filepath.Join(realParent, filepath.Base(absTarget))
	}
	rel, err := filepath.Rel(absBase, absTarget)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)))
}

func (d *Desktop) isAllowedOpenDir(dir string) bool {
	if isWithinDir(moteconfig.ConfigDir(), dir) {
		return true
	}
	if d.config != nil {
		if settings, err := d.config.ReadSettings(); err == nil {
			if p := strings.TrimSpace(settings.WebBrowserProfileDir); p != "" && isWithinDir(p, dir) {
				return true
			}
		}
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		for _, base := range []string{
			filepath.Join(home, ".local", "share", "mote"),
			filepath.Join(home, "Library", "Application Support", "mote"),
		} {
			if isWithinDir(base, dir) {
				return true
			}
		}
	}
	if d.folders != nil {
		for _, f := range d.folders.List() {
			if isWithinDir(f.Directory, dir) {
				return true
			}
		}
	}
	return false
}

// SaveTextFile prompts for a destination and writes UTF-8 text content.
func (d *Desktop) SaveTextFile(ctx context.Context, defaultName, content string) (string, error) {
	if strings.TrimSpace(defaultName) == "" {
		defaultName = "export.txt"
	}
	path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: mygo.CallerWindow(ctx), DefaultPath: filepath.Base(defaultName)})
	if err != nil || path == "" {
		return "", err
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		return "", err
	}
	return path, nil
}

func (d *Desktop) Platform() string { return runtime.GOOS }

func (d *Desktop) Relaunch() {
	go func() {
		time.Sleep(80 * time.Millisecond)
		mygo.App.Relaunch()
	}()
}

func (d *Desktop) ListFiles(ctx context.Context, dir string) ([]string, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return nil, err
	}
	return git.ListFiles(ctx, dir)
}

// --- terminal --------------------------------------------------------------

func (d *Desktop) TerminalOpen(dir string, cols, rows int) (terminal.SessionInfo, error) {
	if d.terminals == nil {
		return terminal.SessionInfo{}, errors.New("terminal manager unavailable")
	}
	if strings.TrimSpace(dir) != "" {
		folder, err := d.folders.Get(dir)
		if err != nil {
			return terminal.SessionInfo{}, err
		}
		dir = folder.Directory
	}
	return d.terminals.Open(dir, cols, rows)
}

func (d *Desktop) TerminalWrite(id, data string) error {
	if d.terminals == nil {
		return errors.New("terminal manager unavailable")
	}
	return d.terminals.Write(id, data)
}

func (d *Desktop) TerminalResize(id string, cols, rows int) error {
	if d.terminals == nil {
		return nil
	}
	return d.terminals.Resize(id, cols, rows)
}

func (d *Desktop) TerminalClose(id string) error {
	if d.terminals == nil {
		return nil
	}
	return d.terminals.Close(id)
}

// --- git -------------------------------------------------------------------

type ChangeSet struct {
	Git            bool            `json:"git"`
	Branch         string          `json:"branch"`
	Changes        []agent.Diff    `json:"changes"`
	SessionChanges []mote.FileDiff `json:"sessionChanges"`
	SnapshotID     string          `json:"snapshotId,omitempty"`
}

// ChangeSummary is a lightweight change counter used for panel badges without
// loading full diffs or repository history.
type ChangeSummary struct {
	Git            bool `json:"git"`
	Changes        int  `json:"changes"`
	SessionChanges int  `json:"sessionChanges"`
}

func (d *Desktop) ChangesSummary(ctx context.Context, dir, id string) (ChangeSummary, error) {
	folder, err := d.folders.Get(dir)
	if err != nil {
		return ChangeSummary{}, err
	}
	var out ChangeSummary
	if id != "" {
		if srv := d.mote.Running(folder.Directory); srv != nil {
			if diff, derr := srv.Client().Diff(ctx, id, ""); derr == nil {
				out.SessionChanges = len(diff.Files)
			}
		}
	}
	count, err := git.ChangeCount(ctx, dir)
	if err != nil {
		if errors.Is(err, git.ErrNotRepository) {
			return out, nil
		}
		return out, err
	}
	out.Git = true
	out.Changes = count
	return out, nil
}

func (d *Desktop) Changes(ctx context.Context, dir, id string) (ChangeSet, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return ChangeSet{}, err
	}
	out := ChangeSet{Changes: []agent.Diff{}, SessionChanges: []mote.FileDiff{}}
	if id != "" {
		if srv, err := d.serverFor(ctx, dir); err == nil {
			if diff, derr := srv.Client().Diff(ctx, id, ""); derr == nil {
				out.SessionChanges = diff.Files
			}
		}
	}
	changes, err := git.ChangeList(ctx, dir)
	if err != nil {
		if errors.Is(err, git.ErrNotRepository) {
			out.Changes = make([]agent.Diff, 0, len(out.SessionChanges))
			for _, sc := range out.SessionChanges {
				out.Changes = append(out.Changes, agent.Diff{
					File: sc.Path, Patch: sc.Patch, Status: sc.Status, Additions: sc.Additions, Deletions: sc.Deletions,
				})
			}
			return out, nil
		}
		return out, err
	}
	out.Git = true
	for _, change := range changes {
		out.Changes = append(out.Changes, agent.Diff{
			File: change.File, Status: change.Status, Additions: change.Additions,
			Deletions: change.Deletions, Patch: change.Patch, Untracked: change.Untracked,
		})
	}
	out.Branch, _ = git.Branch(ctx, dir)
	return out, nil
}

func (d *Desktop) SessionDiff(ctx context.Context, dir, id, messageID string) (mote.SessionDiff, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.SessionDiff{}, err
	}
	return srv.Client().Diff(ctx, id, messageID)
}

func (d *Desktop) Commit(ctx context.Context, dir, message string) (result string, opErr error) {
	defer func() { d.record(dir, "", "git.commitAll", "", opErr) }()
	if _, err := d.folders.Get(dir); err != nil {
		return "", err
	}
	return git.CommitAll(ctx, dir, message)
}

func (d *Desktop) CommitStaged(ctx context.Context, dir, message string) (result string, opErr error) {
	defer func() { d.record(dir, "", "git.commitStaged", "", opErr) }()
	if _, err := d.folders.Get(dir); err != nil {
		return "", err
	}
	return git.CommitStaged(ctx, dir, message)
}

func (d *Desktop) RevertFile(ctx context.Context, dir, file string, untracked bool) (opErr error) {
	defer func() { d.record(dir, "", "git.revert", file, opErr) }()
	if _, err := d.folders.Get(dir); err != nil {
		return err
	}
	return git.RevertFile(ctx, dir, file, untracked)
}

func (d *Desktop) CreatePR(ctx context.Context, dir, title, body string) (result string, opErr error) {
	defer func() { d.record(dir, "", "git.pr", "", opErr) }()
	if _, err := d.folders.Get(dir); err != nil {
		return "", err
	}
	return git.CreatePullRequest(ctx, dir, title, body)
}

func (d *Desktop) GitFetch(ctx context.Context, dir string) (result string, opErr error) {
	defer func() { d.record(dir, "", "git.fetch", "", opErr) }()
	if _, err := d.folders.Get(dir); err != nil {
		return "", err
	}
	return git.Fetch(ctx, dir)
}

func (d *Desktop) GitPull(ctx context.Context, dir string) (result string, opErr error) {
	defer func() { d.record(dir, "", "git.pull", "", opErr) }()
	if _, err := d.folders.Get(dir); err != nil {
		return "", err
	}
	return git.Pull(ctx, dir)
}

func (d *Desktop) GitPush(ctx context.Context, dir string) (result string, opErr error) {
	defer func() { d.record(dir, "", "git.push", "", opErr) }()
	if _, err := d.folders.Get(dir); err != nil {
		return "", err
	}
	return git.Push(ctx, dir)
}

// GitBranchChanges lists the current branch's changes relative to the default
// branch (committed, uncommitted, and untracked files).
func (d *Desktop) GitBranchChanges(ctx context.Context, dir string) (git.RangeChanges, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return git.RangeChanges{}, err
	}
	res, err := git.BranchChangeList(ctx, dir)
	if err != nil {
		return git.RangeChanges{}, err
	}
	if res.Changes == nil {
		res.Changes = []git.Change{}
	}
	return res, nil
}

func (d *Desktop) GitPRStatus(ctx context.Context, dir string) (git.PRStatus, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return git.PRStatus{Checks: []git.PRCheck{}}, err
	}
	return git.PullRequestStatus(ctx, dir)
}

func (d *Desktop) Hunks(ctx context.Context, dir, file string) ([]git.Hunk, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return nil, err
	}
	return git.Hunks(ctx, dir, file)
}

func (d *Desktop) ApplyHunk(ctx context.Context, dir, file, rev string, index int, revert bool) (opErr error) {
	defer func() {
		op := "git.stageHunk"
		if revert {
			op = "git.revertHunk"
		}
		d.record(dir, "", op, file, opErr)
	}()
	if _, err := d.folders.Get(dir); err != nil {
		return err
	}
	return git.ApplyHunk(ctx, dir, file, rev, index, revert)
}

// StageFile adds one file (or all its changes) to the index.
func (d *Desktop) StageFile(ctx context.Context, dir, file string) (opErr error) {
	defer func() { d.record(dir, "", "git.stage", file, opErr) }()
	if _, err := d.folders.Get(dir); err != nil {
		return err
	}
	return git.StageFile(ctx, dir, file)
}

// UnstageFile removes one file from the index without touching its worktree copy.
func (d *Desktop) UnstageFile(ctx context.Context, dir, file string) (opErr error) {
	defer func() { d.record(dir, "", "git.unstage", file, opErr) }()
	if _, err := d.folders.Get(dir); err != nil {
		return err
	}
	return git.UnstageFile(ctx, dir, file)
}

// --- app / runtime status ---------------------------------------------------

type MoteState struct {
	Available        bool               `json:"available"`
	Version          string             `json:"version,omitempty"`
	Source           string             `json:"source,omitempty"`
	Path             string             `json:"path,omitempty"`
	RuntimeDir       string             `json:"runtimeDir,omitempty"`
	BundledVersion   string             `json:"bundledVersion,omitempty"`
	Archive          bool               `json:"archive"`
	Error            string             `json:"error,omitempty"`
	ConfigDir        string             `json:"configDir"`
	ConfigPath       string             `json:"configPath"`
	CredentialsPath  string             `json:"credentialsPath"`
	DataDir          string             `json:"dataDir"`
	SessionDB        string             `json:"sessionDb"`
	SkillsDir        string             `json:"skillsDir"`
	Chrome           string             `json:"chrome,omitempty"`
	Language         string             `json:"language"`
	Platform         string             `json:"platform"`
	ActiveWorkspaces []string           `json:"activeWorkspaces"`
	ServerRunning    bool               `json:"serverRunning"`
	ServerError      string             `json:"serverError,omitempty"`
	Capabilities     *mote.Capabilities `json:"capabilities,omitempty"`
	Doctor           *mote.DoctorReport `json:"doctor,omitempty"`
	SecurityKnobs    bool               `json:"securityKnobs"`
}

func (d *Desktop) MoteStatus(ctx context.Context, dir string) MoteState {
	info := d.mote.Locate(ctx)
	state := MoteState{
		Available: info.Available, Version: info.Version, Source: info.Source, Path: info.Path,
		RuntimeDir: filepath.Join(d.dataDir, "runtimes", "mote"), BundledVersion: info.BundledVersion,
		Archive: info.Archive, Error: info.Error,
		ConfigDir: moteconfig.ConfigDir(), ConfigPath: moteconfig.ConfigPath(), CredentialsPath: moteconfig.CredentialsPath(),
		DataDir: moteconfig.DataDir(), SessionDB: moteconfig.SessionDBPath(),
		SkillsDir: filepath.Join(moteconfig.ConfigDir(), "skills"),
		Chrome:    findChrome(), Language: d.Language(), Platform: runtime.GOOS,
		ActiveWorkspaces: d.mote.ActiveWorkspaces(), SecurityKnobs: true,
	}
	if state.ActiveWorkspaces == nil {
		state.ActiveWorkspaces = []string{}
	}
	if state.Available && dir != "" {
		if _, err := d.folders.Get(dir); err == nil {
			srv, err := d.serverFor(ctx, dir)
			if err != nil {
				state.ServerError = err.Error()
			} else {
				state.ServerRunning = true
				if caps, err := srv.Client().Capabilities(ctx); err == nil {
					state.Capabilities = &caps
				}
				if doc, err := srv.Client().Doctor(ctx); err == nil {
					state.Doctor = &doc
				}
			}
		}
	}
	return state
}

// InstallMote (re)extracts the bundled native Mote runtime.
func (d *Desktop) InstallMote(ctx context.Context) (state MoteState, opErr error) {
	defer func() { d.record("", "", "mote.install", "", opErr) }()
	if len(d.mote.ActiveWorkspaces()) > 0 {
		d.mote.CloseAll()
	}
	if err := d.mote.Install(ctx, true); err != nil {
		return d.MoteStatus(ctx, ""), err
	}
	return d.MoteStatus(ctx, ""), nil
}

func (d *Desktop) RefreshMote(ctx context.Context) (MoteState, error) {
	d.mote.Refresh()
	return d.MoteStatus(ctx, ""), nil
}

// --- checkpoints (extra safety net independent of Mote snapshots) -----------

func (d *Desktop) Checkpoints(ctx context.Context, dir, session string) ([]checkpoint.Checkpoint, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return nil, err
	}
	if d.checkpoints == nil || session == "" {
		return []checkpoint.Checkpoint{}, nil
	}
	list := d.checkpoints.List(dir, session)
	if list == nil {
		return []checkpoint.Checkpoint{}, nil
	}
	return list, nil
}

func (d *Desktop) PreviewCheckpoint(ctx context.Context, dir, session, id string) (checkpoint.RestorePreview, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return checkpoint.RestorePreview{}, err
	}
	if d.checkpoints == nil || session == "" {
		return checkpoint.RestorePreview{}, errors.New("checkpoints are unavailable")
	}
	return d.checkpoints.Preview(ctx, dir, session, id)
}

func (d *Desktop) RestoreCheckpoint(ctx context.Context, dir, session, id, revision string) (opErr error) {
	defer func() { d.record(dir, session, "checkpoint.restore", id, opErr) }()
	folder, err := d.folders.Get(dir)
	if err != nil {
		return err
	}
	if d.checkpoints == nil || session == "" {
		return errors.New("checkpoints are unavailable")
	}
	if d.workspaceBusy(dir) {
		return errors.New("finish running tasks before restoring a checkpoint")
	}
	preview, err := d.checkpoints.Preview(ctx, folder.Directory, session, id)
	if err != nil {
		return err
	}
	if revision != preview.Revision {
		return errors.New("workspace changed, review the checkpoint again")
	}
	if _, err = d.checkpoints.SnapshotKeeping(ctx, folder.Directory, session, "Before restoring a checkpoint", id); err != nil {
		return err
	}
	return d.checkpoints.Restore(ctx, folder.Directory, session, id, revision)
}

func (d *Desktop) SaveCheckpoint(ctx context.Context, dir, session, label string) (opErr error) {
	defer func() { d.record(dir, session, "checkpoint.save", label, opErr) }()
	folder, err := d.folders.Get(dir)
	if err != nil {
		return err
	}
	if d.checkpoints == nil || session == "" {
		return errors.New("checkpoints are unavailable")
	}
	if strings.TrimSpace(label) == "" {
		label = "Manual checkpoint"
	}
	if _, err := d.checkpoints.Snapshot(ctx, folder.Directory, session, label); err != nil {
		return err
	}
	return nil
}

func (d *Desktop) currentWindow() *mygo.Window {
	d.windowMu.Lock()
	defer d.windowMu.Unlock()
	return d.window
}

func (d *Desktop) Version(ctx context.Context) (string, error) {
	info := d.mote.Locate(ctx)
	if !info.Available {
		return "", errors.New(cmp.Or(info.Error, "Mote runtime is unavailable"))
	}
	return info.Version, nil
}

// WorkspaceInfo bundles folder metadata with git/trust state for the UI.
type WorkspaceInfo struct {
	workspace.Folder
	Status WorkspaceStatus `json:"status"`
}

func (d *Desktop) WorkspaceInfos(ctx context.Context) ([]WorkspaceInfo, error) {
	folders := d.folders.List()
	out := make([]WorkspaceInfo, 0, len(folders))
	for _, folder := range folders {
		status, err := d.WorkspaceStatus(ctx, folder.Directory)
		if err != nil {
			status = WorkspaceStatus{Trusted: folder.Trusted}
		}
		out = append(out, WorkspaceInfo{Folder: folder, Status: status})
	}
	return out, nil
}
