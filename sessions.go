package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"mime"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/egoist/mygo"

	"github.com/zhimoe/mote-bench/internal/mote"
	"github.com/zhimoe/mote-bench/internal/workspace"
)

func base64Encode(raw []byte) string { return base64.StdEncoding.EncodeToString(raw) }

func (d *Desktop) serverFor(ctx context.Context, dir string) (*mote.Server, error) {
	folder, err := d.folders.Get(dir)
	if err != nil {
		return nil, err
	}
	return d.mote.Server(ctx, folder.Directory, folder.Trusted)
}

func sameDir(a, b string) bool {
	if a == b {
		return true
	}
	if strings.EqualFold(filepath.Clean(a), filepath.Clean(b)) {
		return true
	}
	ra, errA := filepath.EvalSymlinks(a)
	rb, errB := filepath.EvalSymlinks(b)
	return errA == nil && errB == nil && strings.EqualFold(filepath.Clean(ra), filepath.Clean(rb))
}

// --- session CRUD -----------------------------------------------------------

// Sessions lists top-level sessions belonging to one workspace, newest first.
func (d *Desktop) Sessions(ctx context.Context, dir, search string) ([]mote.Session, error) {
	folder, err := d.folders.Get(dir)
	if err != nil {
		return nil, err
	}
	srv, err := d.mote.Server(ctx, folder.Directory, folder.Trusted)
	if err != nil {
		return nil, err
	}
	all, err := srv.Client().ListSessions(ctx)
	if err != nil {
		return nil, err
	}
	needle := strings.ToLower(strings.TrimSpace(search))
	out := make([]mote.Session, 0, len(all))
	for _, s := range all {
		if !sameDir(s.Workspace, folder.Directory) {
			continue
		}
		if strings.TrimSpace(s.AgentProfile) != "" {
			continue
		}
		if needle != "" && !strings.Contains(strings.ToLower(s.Title), needle) {
			continue
		}
		out = append(out, s)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].UpdatedAt.After(out[j].UpdatedAt) })
	return out, nil
}

// SearchSessions performs full-text search across message content and maps
// hits back to sessions in this workspace.
func (d *Desktop) SearchSessions(ctx context.Context, dir, query string) ([]mote.SessionSearchHit, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return []mote.SessionSearchHit{}, nil
	}
	folder, err := d.folders.Get(dir)
	if err != nil {
		return nil, err
	}
	srv, err := d.mote.Server(ctx, folder.Directory, folder.Trusted)
	if err != nil {
		return nil, err
	}
	client := srv.Client()
	all, err := client.ListSessions(ctx)
	if err != nil {
		return nil, err
	}
	byID := map[string]mote.Session{}
	for _, s := range all {
		if sameDir(s.Workspace, folder.Directory) && strings.TrimSpace(s.AgentProfile) == "" {
			byID[s.ID] = s
		}
	}
	hits, err := client.Search(ctx, query, 120)
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	out := make([]mote.SessionSearchHit, 0, len(hits))
	for _, hit := range hits {
		sess, ok := byID[hit.SessionID]
		if !ok || seen[hit.SessionID] {
			continue
		}
		seen[hit.SessionID] = true
		out = append(out, mote.SessionSearchHit{
			SessionID: hit.SessionID, Title: sess.Title, Snippet: hit.Snippet,
			MessageID: hit.MessageID, UpdatedAt: sess.UpdatedAt,
		})
	}
	// Also match titles so sessions whose messages don't contain the query still show up.
	lowered := strings.ToLower(query)
	for _, s := range byID {
		if seen[s.ID] || !strings.Contains(strings.ToLower(s.Title), lowered) {
			continue
		}
		out = append(out, mote.SessionSearchHit{SessionID: s.ID, Title: s.Title, Snippet: s.Title, UpdatedAt: s.UpdatedAt})
	}
	return out, nil
}

// defaultPermissionMode returns the configured default mode for new sessions,
// falling back to "auto" when Mote's config has no explicit permissions.mode.
func (d *Desktop) defaultPermissionMode() string {
	if d.config != nil {
		if settings, err := d.config.ReadSettings(); err == nil {
			switch mode := strings.ToLower(strings.TrimSpace(settings.PermissionsMode)); mode {
			case "auto", "plan", "yolo":
				return mode
			}
		}
	}
	return "auto"
}

func (d *Desktop) Create(ctx context.Context, dir, title string) (result mote.Session, opErr error) {
	defer func() { d.record(dir, result.ID, "session.create", "", opErr) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.Session{}, err
	}
	sess, err := srv.Client().CreateSession(ctx, strings.TrimSpace(title))
	if err == nil {
		// MoteBench defaults new sessions to "auto" unless the user configured
		// another default in Settings → Permissions.
		if mode := d.defaultPermissionMode(); mode != "" {
			if applied, merr := srv.Client().SetSessionMode(ctx, sess.ID, mode); merr == nil {
				sess.PermissionMode = applied
			} else if sess.PermissionMode == "" {
				sess.PermissionMode = mode
			}
		}
		result = sess
	}
	return sess, err
}

func (d *Desktop) Rename(ctx context.Context, dir, id, title string) (opErr error) {
	defer func() { d.record(dir, id, "session.rename", "", opErr) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return err
	}
	return srv.Client().RenameSession(ctx, id, strings.TrimSpace(title))
}

func (d *Desktop) Delete(ctx context.Context, dir, id string) (opErr error) {
	defer func() { d.record(dir, id, "session.delete", "", opErr) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return err
	}
	d.closeWatcher(dir, id)
	err = srv.Client().DeleteSession(ctx, id)
	if err == nil && d.checkpoints != nil {
		_, _ = d.checkpoints.Delete(dir, id)
	}
	return err
}

func (d *Desktop) History(ctx context.Context, dir, id string) (mote.History, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.History{}, err
	}
	return srv.Client().Messages(ctx, id)
}

func (d *Desktop) SessionState(ctx context.Context, dir, id string) (mote.SessionState, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.SessionState{}, err
	}
	return srv.Client().State(ctx, id)
}

// --- live event watchers ----------------------------------------------------

type sessionWatcher struct {
	key    string
	dir    string
	sid    string
	parent *Desktop
	mu     sync.Mutex
	seq    int64
	cancel context.CancelFunc
}

func watcherKey(dir, sid string) string { return dir + "\x00" + sid }

func (w *sessionWatcher) sequence() int64 {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.seq
}

func (w *sessionWatcher) setSeq(seq int64) {
	w.mu.Lock()
	w.seq = seq
	w.mu.Unlock()
}

func (w *sessionWatcher) emit(ev mote.WatchEvent) {
	ev.Directory = w.dir
	ev.SessionID = w.sid
	w.parent.emitWatch(ev)
}

func (w *sessionWatcher) emitStatus(status, message string) {
	w.emit(mote.WatchEvent{Kind: "status", Status: status, Message: message})
}

func (d *Desktop) emitWatch(ev mote.WatchEvent) {
	win := d.currentWindow()
	if win == nil {
		return
	}
	_ = sessionEvent.Emit(win, ev)
}

// WatchSession starts (or replaces) the live event subscription for one
// session. lastSeq is the transcript snapshot cursor the frontend already has.
func (d *Desktop) WatchSession(dir, id string, lastSeq int64) error {
	folder, err := d.folders.Get(dir)
	if err != nil {
		return err
	}
	if d.watchCtx == nil {
		return errors.New("event bridge is not running")
	}
	key := watcherKey(folder.Directory, id)
	ctx, cancel := context.WithCancel(d.watchCtx)
	w := &sessionWatcher{key: key, dir: folder.Directory, sid: id, parent: d, seq: lastSeq, cancel: cancel}
	d.watchMu.Lock()
	old := d.watchers[key]
	d.watchers[key] = w
	d.watchMu.Unlock()
	if old != nil {
		old.cancel()
	}
	go w.run(ctx)
	return nil
}

func (d *Desktop) UnwatchSession(dir, id string) error {
	folder, err := d.folders.Get(dir)
	if err != nil {
		return err
	}
	d.closeWatcher(folder.Directory, id)
	return nil
}

func (d *Desktop) closeWatcher(dir, id string) {
	key := watcherKey(dir, id)
	d.watchMu.Lock()
	w := d.watchers[key]
	delete(d.watchers, key)
	d.watchMu.Unlock()
	if w != nil {
		w.cancel()
	}
}

func (d *Desktop) closeDirWatchers(dir string) {
	d.watchMu.Lock()
	var list []*sessionWatcher
	for key, w := range d.watchers {
		if w.dir == dir || strings.HasPrefix(key, dir+"\x00") {
			list = append(list, w)
			delete(d.watchers, key)
		}
	}
	d.watchMu.Unlock()
	for _, w := range list {
		w.cancel()
	}
}

// StopWatchers cancels every live session subscription (used on app quit).
func (d *Desktop) StopWatchers() {
	if d.watchCancel != nil {
		d.watchCancel()
	}
	d.watchMu.Lock()
	clear(d.watchers)
	d.watchMu.Unlock()
}

// workspaceBusy reports whether any session in dir currently runs a turn.
func (d *Desktop) workspaceBusy(dir string) bool {
	if d.mote == nil {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	folder, err := d.folders.Get(dir)
	if err != nil {
		return false
	}
	// Only query a server that is already running; never spawn one just to check.
	srv := d.mote.Running(folder.Directory)
	if srv == nil {
		return false
	}
	sessions, err := srv.Client().ListSessions(ctx)
	if err != nil {
		return false
	}
	for _, s := range sessions {
		if !sameDir(s.Workspace, folder.Directory) || strings.TrimSpace(s.AgentProfile) != "" {
			continue
		}
		state, err := srv.Client().State(ctx, s.ID)
		if err == nil && state.Busy {
			return true
		}
	}
	return false
}

func (w *sessionWatcher) run(ctx context.Context) {
	backoff := 300 * time.Millisecond
	first := true
	for {
		if ctx.Err() != nil {
			return
		}
		if first {
			w.emitStatus("connecting", "")
		}
		srv, err := w.parent.serverFor(ctx, w.dir)
		if err != nil {
			w.emitStatus("error", err.Error())
		} else {
			client := srv.Client()
			if _, err := client.State(ctx, w.sid); err != nil {
				w.emitStatus("error", err.Error())
			} else {
				w.emitStatus("connected", "")
				backoff = 300 * time.Millisecond
				first = false
				streamErr := client.StreamEvents(ctx, w.sid, w.sequence(), func(ev mote.Event) {
					w.setSeq(ev.Seq)
					eventCopy := ev
					w.emit(mote.WatchEvent{Kind: "event", Event: &eventCopy})
				}, func() {
					w.emit(mote.WatchEvent{Kind: "resync"})
				})
				if ctx.Err() != nil {
					return
				}
				msg := "connection closed"
				if streamErr != nil && !errors.Is(streamErr, context.Canceled) {
					msg = streamErr.Error()
				}
				w.emitStatus("reconnecting", msg)
			}
		}
		if !sleepContext(ctx, backoff) {
			return
		}
		if backoff < 5*time.Second {
			backoff *= 2
			if backoff > 5*time.Second {
				backoff = 5 * time.Second
			}
		}
	}
}

func sleepContext(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

// --- prompts and turns ------------------------------------------------------

func (d *Desktop) Prompt(ctx context.Context, dir, id string, req mote.PromptRequest) (result mote.PromptResult, opErr error) {
	defer func() { d.record(dir, id, "turn.prompt", req.QueueMode, opErr) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return result, err
	}
	client := srv.Client()
	if req.Model != nil && strings.TrimSpace(req.Model.Provider) != "" && strings.TrimSpace(req.Model.ID) != "" {
		if err := client.SetSessionModel(ctx, id, req.Model.Provider, req.Model.ID); err != nil {
			return result, err
		}
	}
	if mode := strings.TrimSpace(req.Mode); mode != "" {
		if _, err := client.SetSessionMode(ctx, id, mode); err != nil {
			return result, err
		}
	}
	if strings.TrimSpace(req.Effort) != "" {
		if _, err := client.SetEffort(ctx, id, req.Effort); err != nil {
			return result, err
		}
	}
	text := req.Text
	if strings.TrimSpace(text) == "" && len(req.Images) == 0 {
		return result, errors.New("enter a task or attach an image")
	}
	if strings.TrimSpace(text) == "" {
		text = "Please inspect the attached image."
	}
	switch req.QueueMode {
	case "steer":
		if len(req.Images) > 0 {
			return result, errors.New("steering accepts text only")
		}
		if err := client.Steer(ctx, id, text); err != nil {
			return result, err
		}
		result.SessionID = id
		return result, nil
	case "followup":
		if err := client.FollowUp(ctx, id, text, req.Images); err != nil {
			return result, err
		}
		result.SessionID = id
		return result, nil
	default:
		res, err := client.Prompt(ctx, id, text, "enqueue", req.Images)
		if err != nil {
			return result, err
		}
		if res.SessionID == "" {
			res.SessionID = id
		}
		return res, nil
	}
}

func (d *Desktop) Steer(ctx context.Context, dir, id, text string) (opErr error) {
	defer func() { d.record(dir, id, "turn.steer", "", opErr) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return err
	}
	return srv.Client().Steer(ctx, id, text)
}

func (d *Desktop) FollowUp(ctx context.Context, dir, id, text string) (opErr error) {
	defer func() { d.record(dir, id, "turn.followUp", "", opErr) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return err
	}
	return srv.Client().FollowUp(ctx, id, text, nil)
}

func (d *Desktop) Cancel(ctx context.Context, dir, id string) (opErr error) {
	defer func() { d.record(dir, id, "turn.cancel", "", opErr) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return err
	}
	return srv.Client().Cancel(ctx, id)
}

func (d *Desktop) Queue(ctx context.Context, dir, id string) (mote.QueueState, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.QueueState{}, err
	}
	q, err := srv.Client().Queue(ctx, id)
	if q.Steering == nil {
		q.Steering = []mote.QueuedPrompt{}
	}
	if q.FollowUp == nil {
		q.FollowUp = []mote.QueuedPrompt{}
	}
	return q, err
}

func (d *Desktop) RemoveQueueItem(ctx context.Context, dir, id, itemID string) (bool, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return false, err
	}
	return srv.Client().RemoveQueueItem(ctx, id, itemID)
}

func (d *Desktop) ClearQueue(ctx context.Context, dir, id string) (opErr error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return err
	}
	return srv.Client().ClearQueue(ctx, id)
}

func (d *Desktop) AnswerApproval(ctx context.Context, dir, id, approvalID string, approved, always bool) (opErr error) {
	defer func() {
		d.record(dir, id, "approval", fmt.Sprintf("%s approved=%v always=%v", approvalID, approved, always), opErr)
	}()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return err
	}
	return srv.Client().Approve(ctx, approvalID, approved, always)
}

func (d *Desktop) AnswerAsk(ctx context.Context, dir, id, askID, answer string) (opErr error) {
	defer func() { d.record(dir, id, "ask", askID, opErr) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return err
	}
	return srv.Client().Answer(ctx, askID, answer)
}

// --- model, mode, effort ----------------------------------------------------

func (d *Desktop) ModelsCatalog(ctx context.Context, dir, sessionID string) (mote.ModelsReport, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.ModelsReport{}, err
	}
	return srv.Client().Models(ctx, sessionID)
}

func (d *Desktop) SetModel(ctx context.Context, dir, session, provider, model string) (mote.ModelRef, error) {
	defer func() { d.record(dir, session, "model.set", provider+"/"+model, nil) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.ModelRef{}, err
	}
	if err := srv.Client().SetSessionModel(ctx, session, provider, model); err != nil {
		return mote.ModelRef{}, err
	}
	return mote.ModelRef{Provider: provider, ID: model}, nil
}

func (d *Desktop) SetMode(ctx context.Context, dir, session, mode string) (string, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return "", err
	}
	return srv.Client().SetSessionMode(ctx, session, mode)
}

func (d *Desktop) SetEffort(ctx context.Context, dir, session, level string) (string, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return "", err
	}
	return srv.Client().SetEffort(ctx, session, level)
}

// --- branching, compaction, rewind -----------------------------------------

func (d *Desktop) Compact(ctx context.Context, dir, id string) (result mote.CompactResult, opErr error) {
	defer func() { d.record(dir, id, "session.compact", "", opErr) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return result, err
	}
	return srv.Client().Compact(ctx, id)
}

func (d *Desktop) Fork(ctx context.Context, dir, id, messageID, title string) (result mote.Session, opErr error) {
	defer func() { d.record(dir, id, "session.fork", "", opErr) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return result, err
	}
	client := srv.Client()
	// Capture the live permission mode of the source session before forking;
	// Runtime state is authoritative even if a legacy session row is stale.
	mode := ""
	if state, serr := client.State(ctx, id); serr == nil {
		mode = strings.TrimSpace(state.Mode)
	}
	if mode == "" {
		if list, lerr := client.ListSessions(ctx); lerr == nil {
			for _, s := range list {
				if s.ID == id {
					mode = strings.TrimSpace(s.PermissionMode)
					break
				}
			}
		}
	}
	sess, err := client.Fork(ctx, id, messageID, title)
	if err != nil {
		return sess, err
	}
	if mode == "" {
		mode = strings.TrimSpace(sess.PermissionMode)
	}
	if mode != "" {
		if applied, serr := client.SetSessionMode(ctx, sess.ID, mode); serr == nil {
			sess.PermissionMode = applied
		} else {
			// Keep the requested mode on the returned row; the fork itself
			// already copied the source's stored permission mode.
			sess.PermissionMode = mode
		}
	}
	result = sess
	return sess, nil
}

func (d *Desktop) Clone(ctx context.Context, dir, id string) (mote.Session, error) {
	return d.Fork(ctx, dir, id, "", "")
}

func (d *Desktop) RewindPreview(ctx context.Context, dir, id, messageID string) (mote.RewindPreview, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.RewindPreview{}, err
	}
	return srv.Client().RewindPreview(ctx, id, messageID)
}

func (d *Desktop) Rewind(ctx context.Context, dir, id, messageID string) (result mote.RewindResult, opErr error) {
	defer func() { d.record(dir, id, "session.rewind", messageID, opErr) }()
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return result, err
	}
	return srv.Client().Rewind(ctx, id, messageID)
}

func (d *Desktop) ExportSession(ctx context.Context, dir, id, format string) (string, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return "", err
	}
	if format != "json" {
		format = "markdown"
	}
	content, err := srv.Client().Export(ctx, id, format)
	if err != nil {
		return "", err
	}
	ext := ".md"
	if format == "json" {
		ext = ".json"
	}
	path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: mygo.CallerWindow(ctx), DefaultPath: "mote-session" + ext})
	if err != nil || path == "" {
		return "", err
	}
	if !strings.EqualFold(filepath.Ext(path), ext) {
		path += ext
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		return "", err
	}
	d.record(dir, id, "session.export", format, nil)
	return path, nil
}

func (d *Desktop) SessionUsage(ctx context.Context, dir, id string) (mote.UsageReport, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.UsageReport{}, err
	}
	return srv.Client().Usage(ctx, id)
}

func (d *Desktop) Traces(ctx context.Context, dir, id string) ([]mote.TurnTrace, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return nil, err
	}
	return srv.Client().Traces(ctx, id)
}

func (d *Desktop) RuntimeAudit(ctx context.Context, dir, id string, limit int) ([]mote.AuditEvent, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 100
	}
	events, err := srv.Client().Audit(ctx, id, limit)
	if events == nil {
		events = []mote.AuditEvent{}
	}
	return events, err
}

// --- subagents --------------------------------------------------------------

func (d *Desktop) Agents(ctx context.Context, dir, id string) ([]mote.Session, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return nil, err
	}
	agents, err := srv.Client().Agents(ctx, id)
	if agents == nil {
		agents = []mote.Session{}
	}
	return agents, err
}

func (d *Desktop) AgentReport(ctx context.Context, dir, id, agentID string) (mote.AgentReport, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.AgentReport{}, err
	}
	return srv.Client().AgentReport(ctx, id, agentID)
}

func (d *Desktop) SteerAgent(ctx context.Context, dir, id, agentID, text string) error {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return err
	}
	return srv.Client().SteerAgent(ctx, id, agentID, text)
}

func (d *Desktop) StopAgent(ctx context.Context, dir, id, agentID string) (bool, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return false, err
	}
	return srv.Client().StopAgent(ctx, id, agentID)
}

// --- artifacts --------------------------------------------------------------

func (d *Desktop) Artifacts(ctx context.Context, dir, id string) ([]mote.Artifact, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return nil, err
	}
	items, err := srv.Client().Artifacts(ctx, id)
	if items == nil {
		items = []mote.Artifact{}
	}
	return items, err
}

func (d *Desktop) UploadFile(ctx context.Context, dir, id, name, dataBase64 string) (mote.Artifact, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.Artifact{}, err
	}
	raw, err := base64.StdEncoding.DecodeString(dataBase64)
	if err != nil {
		return mote.Artifact{}, errors.New("invalid file data")
	}
	artifact, err := srv.Client().Upload(ctx, id, name, raw)
	d.record(dir, id, "artifact.upload", name, err)
	return artifact, err
}

// PickUpload opens a native file picker and uploads the chosen file.
func (d *Desktop) PickUpload(ctx context.Context, dir, id string) (mote.Artifact, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return mote.Artifact{}, err
	}
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent: mygo.CallerWindow(ctx), Title: d.nativeLabel("上传文件", "Upload file"), ButtonLabel: d.nativeLabel("上传", "Upload"),
		DefaultPath: dir, Multiple: false,
	})
	if err != nil || len(paths) == 0 {
		return mote.Artifact{}, err
	}
	info, err := os.Stat(paths[0])
	if err != nil {
		return mote.Artifact{}, err
	}
	if !info.Mode().IsRegular() {
		return mote.Artifact{}, errors.New("select a regular file")
	}
	if info.Size() > 8<<20 {
		return mote.Artifact{}, errors.New("file is larger than 8 MiB")
	}
	raw, err := os.ReadFile(paths[0])
	if err != nil {
		return mote.Artifact{}, err
	}
	return d.UploadFile(ctx, dir, id, filepath.Base(paths[0]), base64Encode(raw))
}

// PickedAttachment is a generic file attachment selected by the user. Images
// are passed to the model inline; other files (text, PDF, binary) are uploaded
// into the session workspace by UploadAttachment and referenced by path, so
// their contents never enter the conversation transcript.
type PickedAttachment struct {
	Name     string `json:"name"`
	MIMEType string `json:"mimeType"`
	Size     int    `json:"size"`
	Path     string `json:"path,omitempty"`
	Image    bool   `json:"image,omitempty"`
	Data     string `json:"data,omitempty"`
}

const maxAttachmentBytes = 8 << 20

func (d *Desktop) readAttachment(path string) (PickedAttachment, error) {
	info, err := os.Stat(path)
	if err != nil {
		return PickedAttachment{}, err
	}
	if !info.Mode().IsRegular() {
		return PickedAttachment{}, errors.New("select a regular file")
	}
	if info.Size() > maxAttachmentBytes {
		return PickedAttachment{}, fmt.Errorf("%s is larger than 8 MiB", filepath.Base(path))
	}
	out := PickedAttachment{Name: filepath.Base(path), Size: int(info.Size()), Path: path}
	if mime, ok := imageMime(path); ok {
		raw, err := os.ReadFile(path)
		if err != nil {
			return PickedAttachment{}, err
		}
		out.MIMEType = mime
		out.Image = true
		out.Data = base64Encode(raw)
		return out, nil
	}
	if mime, ok := artifactBinaryMime(path); ok {
		out.MIMEType = mime
		return out, nil
	}
	out.MIMEType = "text/plain"
	switch strings.ToLower(filepath.Ext(path)) {
	case ".json":
		out.MIMEType = "application/json"
	case ".md", ".markdown":
		out.MIMEType = "text/markdown"
	case ".html", ".htm":
		out.MIMEType = "text/html"
	case ".csv", ".tsv":
		out.MIMEType = "text/csv"
	case ".yaml", ".yml", ".xml", ".css", ".js", ".ts", ".py", ".go", ".rs", ".sh", ".sql":
		out.MIMEType = "text/plain"
	}
	return out, nil
}

// UploadAttachment copies a picked file into the session workspace through
// Mote's uploads API. The returned artifact carries a workspace-relative path
// the agent can read with its normal tools; the transcript only receives a
// short attachment manifest instead of the file contents.
func (d *Desktop) UploadAttachment(ctx context.Context, dir, id, path string) (artifact mote.Artifact, opErr error) {
	defer func() { d.record(dir, id, "attachment.upload", filepath.Base(path), opErr) }()
	info, err := os.Stat(path)
	if err != nil {
		return artifact, err
	}
	if !info.Mode().IsRegular() {
		return artifact, errors.New("select a regular file")
	}
	if info.Size() > maxAttachmentBytes {
		return artifact, fmt.Errorf("%s is larger than 8 MiB", filepath.Base(path))
	}
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return artifact, err
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return artifact, err
	}
	artifact, err = srv.Client().Upload(ctx, id, filepath.Base(path), raw)
	if err != nil {
		return mote.Artifact{}, err
	}
	return artifact, nil
}

// PickAttachments opens a native multi-file picker supporting images, PDFs,
// and text/code files.
func (d *Desktop) PickAttachments(ctx context.Context, dir string) ([]PickedAttachment, error) {
	if dir != "" {
		if _, err := d.folders.Get(dir); err != nil {
			return nil, err
		}
	}
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent: mygo.CallerWindow(ctx), Title: d.nativeLabel("添加附件", "Attach files"), ButtonLabel: d.nativeLabel("添加", "Attach"),
		DefaultPath: dir, Multiple: true,
	})
	if err != nil || len(paths) == 0 {
		return nil, err
	}
	if len(paths) > 6 {
		return nil, errors.New("at most 6 files can be attached")
	}
	out := make([]PickedAttachment, 0, len(paths))
	for _, p := range paths {
		item, err := d.readAttachment(p)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, nil
}

// FileToAttachment reads one dragged/dropped path as a generic attachment.
func (d *Desktop) FileToAttachment(path string) (PickedAttachment, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return PickedAttachment{}, err
	}
	return d.readAttachment(abs)
}

type ArtifactPreview struct {
	Name      string `json:"name"`
	Text      string `json:"text"`
	Binary    bool   `json:"binary"`
	Truncated bool   `json:"truncated"`
	Size      int    `json:"size"`
	Kind      string `json:"kind"`
	DataURL   string `json:"dataUrl,omitempty"`
}

func isTextName(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".md", ".markdown", ".mdx", ".txt", ".csv", ".tsv", ".json", ".jsonl", ".log", ".yaml", ".yml", ".xml", ".html", ".htm", ".css", ".js", ".ts", ".tsx", ".jsx", ".py", ".go", ".rs", ".sh", ".sql", ".toml", ".ini":
		return true
	}
	return false
}

const artifactMediaLimit = 8 << 20

func artifactBinaryMime(name string) (string, bool) {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".png":
		return "image/png", true
	case ".jpg", ".jpeg":
		return "image/jpeg", true
	case ".gif":
		return "image/gif", true
	case ".webp":
		return "image/webp", true
	case ".bmp":
		return "image/bmp", true
	case ".svg":
		return "image/svg+xml", true
	case ".avif":
		return "image/avif", true
	case ".ico":
		return "image/x-icon", true
	case ".pdf":
		return "application/pdf", true
	}
	return "", false
}

func (d *Desktop) ArtifactPreview(ctx context.Context, dir, id, artifactID string) (ArtifactPreview, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return ArtifactPreview{}, err
	}
	data, disposition, err := srv.Client().ArtifactBytes(ctx, id, artifactID)
	if err != nil {
		return ArtifactPreview{}, err
	}
	name := ""
	if _, params, perr := mime.ParseMediaType(disposition); perr == nil {
		name = params["filename"]
	}
	if name == "" {
		if items, aerr := srv.Client().Artifacts(ctx, id); aerr == nil {
			for _, item := range items {
				if item.ID == artifactID {
					name = item.Name
					break
				}
			}
		}
	}
	out := ArtifactPreview{Size: len(data), Name: name}
	ext := strings.ToLower(filepath.Ext(name))
	if mime, ok := artifactBinaryMime(name); ok && len(data) <= artifactMediaLimit {
		if ext == ".svg" {
			out.Kind = "image"
		} else if ext == ".pdf" {
			out.Kind = "pdf"
		} else {
			out.Kind = "image"
		}
		out.DataURL = "data:" + mime + ";base64," + base64Encode(data)
		return out, nil
	}
	if ext == ".html" || ext == ".htm" {
		out.Kind = "html"
	} else if ext == ".md" || ext == ".markdown" || ext == ".mdx" {
		out.Kind = "markdown"
	} else {
		out.Kind = "text"
	}
	if !utf8.Valid(data) || strings.ContainsRune(string(data), 0) {
		out.Binary = true
		out.Kind = "binary"
		return out, nil
	}
	const limit = 64 << 10
	if len(data) > limit {
		data = data[:limit]
		for !utf8.Valid(data) && len(data) > 0 {
			data = data[:len(data)-1]
		}
		out.Truncated = true
	}
	out.Text = string(data)
	return out, nil
}

func (d *Desktop) SaveArtifact(ctx context.Context, dir, id, artifactID, name string) (string, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return "", err
	}
	data, _, err := srv.Client().ArtifactBytes(ctx, id, artifactID)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(name) == "" {
		name = "artifact"
	}
	path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: mygo.CallerWindow(ctx), DefaultPath: filepath.Base(name)})
	if err != nil || path == "" {
		return "", err
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return "", err
	}
	d.record(dir, id, "artifact.download", artifactID, nil)
	return path, nil
}

// --- workspace extras -------------------------------------------------------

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
