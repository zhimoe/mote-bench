package desktop

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/zhimoe/mote-bench/internal/audit"
	"github.com/zhimoe/mote-bench/internal/checkpoint"
	"github.com/zhimoe/mote-bench/internal/mote"
	"github.com/zhimoe/mote-bench/internal/moteconfig"
	"github.com/zhimoe/mote-bench/internal/testutil"
	"github.com/zhimoe/mote-bench/internal/workspace"
)

func integrationMoteBin(t *testing.T) string {
	t.Helper()
	candidates := []string{os.Getenv("MOTE_BENCH_MOTE"), filepath.Join("..", "..", "..", "mote", "bin", "mote")}
	for _, c := range candidates {
		if c == "" {
			continue
		}
		if abs, err := filepath.Abs(c); err == nil {
			if info, err := os.Stat(abs); err == nil && !info.IsDir() {
				return abs
			}
		}
	}
	t.Skip("real mote binary not available")
	return ""
}

func mockLLMServer() *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(testutil.MockCompletion))
}

func waitForAssistant(t *testing.T, d *Desktop, dir, sid string) string {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		hist, err := d.History(context.Background(), dir, sid)
		if err == nil {
			var out strings.Builder
			for _, m := range hist.Messages {
				if m.Role == "assistant" {
					out.WriteString(m.Content)
				}
			}
			if out.Len() > 0 {
				return out.String()
			}
		}
		time.Sleep(120 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for assistant reply")
	return ""
}

func TestDesktopMoteIntegration(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("integration test targets unix-like hosts")
	}
	bin := integrationMoteBin(t)
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git unavailable")
	}
	llm := mockLLMServer()
	defer llm.Close()

	tmp := t.TempDir()
	cfgDir := filepath.Join(tmp, "config")
	dataDir := filepath.Join(tmp, "data")
	ws := filepath.Join(tmp, "project")
	for _, dir := range []string{cfgDir, ws} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("MOTE_CONFIG_DIR", cfgDir)
	t.Setenv("MOTE_DATA_DIR", dataDir)
	t.Setenv("MOCK_MODEL_KEY", "test-key")
	t.Setenv("MOTE_BENCH_MOTE", bin)

	cfg := map[string]any{
		"default_provider": "mock",
		"profiles": map[string]any{
			"mock": map[string]any{
				"provider": "openai", "base_url": llm.URL + "/v1", "model": "mock-model",
				"api_key_env": "MOCK_MODEL_KEY", "max_tokens": 1024, "context_window": 128000,
			},
		},
		"permissions": map[string]any{"mode": "auto", "allow": []string{}, "ask": []string{}, "deny": []string{}, "protected_paths": []string{}},
		"sandbox":     map[string]any{"mode": "workspace-write", "require": true},
		"plugins":     map[string]any{"enabled": false},
	}
	raw, _ := json.MarshalIndent(cfg, "", "  ")
	if err := os.WriteFile(filepath.Join(cfgDir, "config.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "README.md"), []byte("# Project\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "MOTE.md"), []byte("# Initial project rules\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	// git repo
	for _, args := range [][]string{{"init", "-q"}, {"config", "user.email", "t@example.invalid"}, {"config", "user.name", "Test"}, {"add", "."}, {"commit", "-q", "-m", "init"}} {
		cmd := exec.Command("git", append([]string{"-C", ws}, args...)...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}

	store, err := workspace.Open(filepath.Join(tmp, "appdata"))
	if err != nil {
		t.Fatal(err)
	}
	folder, err := store.Add(ws)
	if err != nil {
		t.Fatal(err)
	}
	cfgStore, err := moteconfig.Open()
	if err != nil {
		t.Fatal(err)
	}
	cp, _ := checkpoint.Open(filepath.Join(tmp, "appdata"))
	if cp != nil {
		defer cp.Close()
	}
	prefs, err := loadPreferences(filepath.Join(tmp, "appdata"))
	if err != nil {
		t.Fatal(err)
	}
	manager := mote.NewManager(filepath.Join(tmp, "appdata"), filepath.Join(tmp, "no-resources"))
	manager.SetBinary("")
	defer manager.CloseAll()
	d := &Desktop{
		dataDir: filepath.Join(tmp, "appdata"), audit: audit.Open(filepath.Join(tmp, "appdata")),
		config: cfgStore, folders: store, mote: manager, checkpoints: cp, prefs: prefs,
		watchers: map[string]*sessionWatcher{},
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()

	// Workspace status and trust.
	status, err := d.WorkspaceStatus(ctx, folder.Directory)
	if err != nil || !status.Git || !status.ProjectConfig {
		t.Fatalf("WorkspaceStatus = %+v, %v", status, err)
	}
	if status.Trusted {
		t.Fatal("workspace should start untrusted")
	}
	if err := d.SetWorkspaceTrust(folder.Directory, true); err != nil {
		t.Fatal(err)
	}

	// Runtime status starts a server for the workspace.
	state := d.MoteStatus(ctx, folder.Directory)
	if !state.Available || !state.ServerRunning || state.Capabilities == nil {
		t.Fatalf("MoteStatus = %+v", state)
	}
	if state.Capabilities.TrustedWorkspace != true {
		t.Fatalf("trust flag not passed to mote: %+v", state.Capabilities)
	}

	// Sessions: create, prompt, mock reply via real runtime.
	sess, err := d.Create(ctx, folder.Directory, "First task")
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if sess.PermissionMode != "auto" {
		t.Fatalf("new session default mode = %q, want auto", sess.PermissionMode)
	}

	// Attachments: unpicked host paths outside workspace are rejected; picked
	// files are authorized and uploaded into the session workspace.
	attachPath := filepath.Join(tmp, "notes.txt")
	if err := os.WriteFile(attachPath, []byte("attachment body\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := d.UploadAttachment(ctx, folder.Directory, sess.ID, attachPath); err == nil {
		t.Fatal("UploadAttachment unexpectedly allowed unauthorized external path")
	}
	d.authorizeAttachment(attachPath)
	art, err := d.UploadAttachment(ctx, folder.Directory, sess.ID, attachPath)
	if err != nil {
		t.Fatalf("UploadAttachment: %v", err)
	}
	if art.Kind != "input" || art.Name != "notes.txt" || !strings.HasPrefix(art.Path, "mote-upload-") {
		t.Fatalf("UploadAttachment artifact = %+v", art)
	}
	if data, err := os.ReadFile(filepath.Join(ws, filepath.FromSlash(art.Path))); err != nil || string(data) != "attachment body\n" {
		t.Fatalf("uploaded workspace file = %q, %v", data, err)
	}
	if items, err := d.Artifacts(ctx, folder.Directory, sess.ID); err != nil || len(items) != 1 || items[0].ID != art.ID {
		t.Fatalf("Artifacts after upload = %+v, %v", items, err)
	}
	preview, err := d.ArtifactPreview(ctx, folder.Directory, sess.ID, art.ID)
	if err != nil || preview.Kind != "text" || !strings.Contains(preview.Text, "attachment body") {
		t.Fatalf("ArtifactPreview = %+v, %v", preview, err)
	}

	if _, err := d.Prompt(ctx, folder.Directory, sess.ID, mote.PromptRequest{Text: "Say hi"}); err != nil {
		t.Fatalf("Prompt: %v", err)
	}
	reply := waitForAssistant(t, d, folder.Directory, sess.ID)
	if !strings.Contains(reply, "all systems nominal") {
		t.Fatalf("reply = %q", reply)
	}
	sessions, err := d.Sessions(ctx, folder.Directory, "")
	if err != nil || len(sessions) != 1 || sessions[0].ID != sess.ID {
		t.Fatalf("Sessions = %+v, %v", sessions, err)
	}
	// rename/search/usage/state/queue
	if err := d.Rename(ctx, folder.Directory, sess.ID, "Renamed task"); err != nil {
		t.Fatal(err)
	}
	hits, err := d.SearchSessions(ctx, folder.Directory, "hi")
	if err != nil || len(hits) == 0 {
		t.Fatalf("SearchSessions = %+v, %v", hits, err)
	}
	if usage, err := d.SessionUsage(ctx, folder.Directory, sess.ID); err != nil || usage.Turns != 1 {
		t.Fatalf("SessionUsage = %+v, %v", usage, err)
	}
	st, err := d.SessionState(ctx, folder.Directory, sess.ID)
	if err != nil || st.Busy {
		t.Fatalf("SessionState = %+v, %v", st, err)
	}
	if _, err := d.SetMode(ctx, folder.Directory, sess.ID, "plan"); err != nil {
		t.Fatal(err)
	}
	// Forking must inherit the source session's live permission mode.
	planFork, err := d.Fork(ctx, folder.Directory, sess.ID, "", "")
	if err != nil {
		t.Fatalf("Fork(plan): %v", err)
	}
	if planFork.PermissionMode != "plan" {
		t.Fatalf("forked permission mode = %q, want plan", planFork.PermissionMode)
	}
	if forkState, err := d.SessionState(ctx, folder.Directory, planFork.ID); err != nil || forkState.Mode != "plan" {
		t.Fatalf("forked state mode = %+v, %v", forkState, err)
	}
	// Plan mode makes the runtime read-only; switch back for further turns.
	if _, err := d.SetMode(ctx, folder.Directory, sess.ID, "auto"); err != nil {
		t.Fatal(err)
	}
	// Fork / export / compact
	forked, err := d.Fork(ctx, folder.Directory, sess.ID, "", "")
	if err != nil || forked.ID == "" || forked.ParentSession != sess.ID {
		t.Fatalf("Fork = %+v, %v", forked, err)
	}
	exported, err := manager.Server(ctx, folder.Directory, true)
	if err != nil {
		t.Fatal(err)
	}
	if content, err := exported.Client().Export(ctx, sess.ID, "markdown"); err != nil || !strings.Contains(content, "Renamed task") {
		t.Fatalf("Export = %q, %v", content, err)
	}
	if _, err := d.Compact(ctx, folder.Directory, sess.ID); err != nil {
		t.Fatalf("Compact: %v", err)
	}

	// Rules: workspace + global.
	rules, err := d.RulesState(ctx, folder.Directory)
	if err != nil || len(rules.WorkspaceFiles) != 4 || rules.WorkspaceFiles[0].Name != "MOTE.md" || !rules.WorkspaceFiles[0].Exists {
		t.Fatalf("RulesState = %+v, %v", rules, err)
	}
	if err := d.SaveWorkspaceRule(ctx, folder.Directory, "MOTE.md", "# Updated rules\nUse tabs.\n"); err != nil {
		t.Fatal(err)
	}
	if err := d.SaveGlobalRules(ctx, "# Global rules\nAlways be concise.\n"); err != nil {
		t.Fatal(err)
	}
	rules, err = d.RulesState(ctx, folder.Directory)
	if err != nil || !rules.GlobalConfigured || !strings.Contains(rules.GlobalContent, "Always be concise") {
		t.Fatalf("RulesState after save = %+v, %v", rules, err)
	}
	if data, err := os.ReadFile(filepath.Join(ws, "MOTE.md")); err != nil || !strings.Contains(string(data), "Use tabs") {
		t.Fatalf("workspace rule not written: %q %v", data, err)
	}

	// Skills: create user + workspace, list, delete.
	if _, err := d.SaveSkill(ctx, folder.Directory, "user", "my-skill", "Does useful things", "Follow these steps."); err != nil {
		t.Fatalf("SaveSkill: %v", err)
	}
	if _, err := d.SaveSkill(ctx, folder.Directory, "workspace", "ws-skill", "Workspace skill", "Workspace steps."); err != nil {
		t.Fatalf("SaveSkill workspace: %v", err)
	}
	lib, err := d.SkillsLibrary(ctx, folder.Directory)
	if err != nil {
		t.Fatalf("SkillsLibrary: %v", err)
	}
	foundUser, foundWS := false, false
	for _, sk := range lib.Skills {
		if sk.Name == "my-skill" && sk.Scope == "user" && sk.Loaded && sk.Editable {
			foundUser = true
		}
		if sk.Name == "ws-skill" && sk.Scope == "workspace" && sk.Loaded {
			foundWS = true
		}
	}
	if !foundUser || !foundWS {
		t.Fatalf("skills not loaded after save: %+v (runtime err %q)", lib.Skills, lib.RuntimeError)
	}
	if err := d.DeleteSkill(ctx, folder.Directory, "user", "my-skill"); err != nil {
		t.Fatal(err)
	}
	lib, _ = d.SkillsLibrary(ctx, folder.Directory)
	for _, sk := range lib.Skills {
		if sk.Name == "my-skill" {
			t.Fatal("deleted skill still present")
		}
	}

	// MCP config save/list.
	if err := d.SaveMCPServer(ctx, moteconfig.MCPServer{Name: "docs", Enabled: false, Transport: "http", URL: "https://mcp.example.test/sse", RequireConfirmation: true, TimeoutSec: 20}); err != nil {
		t.Fatalf("SaveMCPServer: %v", err)
	}
	mcpState, err := d.MCPState(ctx, folder.Directory)
	if err != nil {
		t.Fatalf("MCPState: %v", err)
	}
	foundMCP := false
	for _, m := range mcpState.Servers {
		if m.Name == "docs" && m.Transport == "http" && m.RequireConfirmation {
			foundMCP = true
		}
	}
	if !foundMCP {
		t.Fatalf("MCPState = %+v", mcpState)
	}

	// Config / providers APIs.
	providers, err := d.Providers()
	if err != nil {
		t.Fatal(err)
	}
	foundMock := false
	for _, p := range providers.Providers {
		if p.ID == "mock" && p.Configured && p.IsDefault {
			foundMock = true
		}
	}
	if !foundMock {
		t.Fatalf("providers = %+v", providers.Providers)
	}
	// SaveProvider causes server recycle; verify next call restarts cleanly.
	if err := d.config.SaveProvider(moteconfig.ProviderInput{ID: "ollama", Kind: "openai", BaseURL: "http://127.0.0.1:11434/v1", Model: "qwen2.5-coder"}); err != nil {
		t.Fatal(err)
	}
	// Files APIs.
	if err := d.CreateFile(folder.Directory, "notes/todo.md", "- one\n"); err != nil {
		t.Fatal(err)
	}
	if _, err := d.SaveFileChecked(folder.Directory, "notes/todo.md", "- one\n- two\n"); err != nil {
		t.Fatalf("SaveFileChecked: %v", err)
	}
	if matches, err := d.SearchFiles(ctx, folder.Directory, "two", 10); err != nil || len(matches) == 0 {
		t.Fatalf("SearchFiles = %+v, %v", matches, err)
	}
	// Diagnostics.
	diag := d.Diagnostics(ctx, folder.Directory)
	if diag.Mote == "" || !diag.WorkspaceTrusted {
		t.Fatalf("Diagnostics = %+v", diag)
	}

	// Goal IPC: start, poll until completion, and verify persisted status.
	goalRes, err := d.StartGoal(ctx, folder.Directory, sess.ID, mote.GoalRequest{
		Goal:      "Confirm workspace is nominal",
		MaxCycles: 2,
	})
	if err != nil || goalRes.GoalID == "" || goalRes.RunID == "" {
		t.Fatalf("StartGoal = %+v, %v", goalRes, err)
	}
	goalDeadline := time.Now().Add(20 * time.Second)
	var goalState *mote.GoalState
	for time.Now().Before(goalDeadline) {
		goalState, err = d.GoalStatus(ctx, folder.Directory, sess.ID)
		if err != nil {
			t.Fatalf("GoalStatus: %v", err)
		}
		if goalState != nil && goalState.Status != "running" {
			break
		}
		time.Sleep(120 * time.Millisecond)
	}
	if goalState == nil || goalState.Status != "completed" {
		t.Fatalf("final GoalStatus = %+v", goalState)
	}
	if rec, err := d.GoalRecovery(ctx, folder.Directory, sess.ID); err != nil || rec == nil || rec.CurrentHead == "" {
		t.Fatalf("GoalRecovery = %+v, %v", rec, err)
	}
	if pending, err := d.PendingInteractions(ctx); err != nil || len(pending) != 0 {
		t.Fatalf("PendingInteractions = %+v, %v", pending, err)
	}
	if stopped, err := d.StopGoal(ctx, folder.Directory, sess.ID); err != nil || stopped {
		t.Fatalf("StopGoal after completed = %v, %v", stopped, err)
	}

	// Cleanup session via Desktop.
	if err := d.Delete(ctx, folder.Directory, sess.ID); err != nil {
		t.Fatalf("Delete: %v", err)
	}
}

// SaveFileChecked reads the current revision, edits, and saves a file.
func (d *Desktop) SaveFileChecked(dir, path, text string) (string, error) {
	preview, err := d.Preview(dir, path)
	if err != nil {
		return "", err
	}
	if err := d.SaveFile(dir, path, preview.Revision, text, nil); err != nil {
		return "", err
	}
	return preview.Revision, nil
}
