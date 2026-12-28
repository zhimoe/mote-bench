package mote

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func testMoteBinary(t *testing.T) string {
	t.Helper()
	candidates := []string{os.Getenv("MOTE_BENCH_MOTE"), filepath.Join("..", "..", "..", "mote", "bin", "mote")}
	if runtime.GOOS == "windows" {
		candidates = append([]string{os.Getenv("MOTE_BENCH_MOTE"), filepath.Join("..", "..", "..", "mote", "bin", "mote.exe")}, candidates...)
	}
	for _, c := range candidates {
		if c == "" {
			continue
		}
		if abs, err := filepath.Abs(c); err == nil && fileExists(abs) {
			return abs
		}
	}
	t.Skip("real mote binary not available (set MOTE_BENCH_MOTE)")
	return ""
}

// TestServeLifecycle starts a real `mote serve` process, creates a session,
// runs a turn against a mock OpenAI-compatible endpoint, and consumes events.
func TestServeLifecycle(t *testing.T) {
	bin := testMoteBinary(t)
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git unavailable")
	}
	// Mock OpenAI-compatible streaming endpoint.
	llm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/chat/completions") {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		chunks := []map[string]any{
			{"id": "c1", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{"role": "assistant", "content": "Hello "}}}},
			{"id": "c1", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{"content": "from mock!"}}}},
			{"id": "c1", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{}, "finish_reason": "stop"}}},
		}
		for _, c := range chunks {
			b, _ := json.Marshal(c)
			fmt.Fprintf(w, "data: %s\n\n", b)
			if flusher != nil {
				flusher.Flush()
			}
		}
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer llm.Close()

	tmp := t.TempDir()
	cfgDir := filepath.Join(tmp, "config")
	dataDir := filepath.Join(tmp, "data")
	ws := filepath.Join(tmp, "workspace")
	if err := os.MkdirAll(cfgDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(ws, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "README.md"), []byte("# demo\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{{"init", "-q"}, {"config", "user.email", "t@example.invalid"}, {"config", "user.name", "Test"}, {"add", "."}, {"commit", "-q", "-m", "init"}} {
		cmd := exec.Command("git", append([]string{"-C", ws}, args...)...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	cfg := map[string]any{
		"default_provider": "mock",
		"show_thoughts":    true,
		"profiles": map[string]any{
			"mock": map[string]any{
				"provider": "openai", "base_url": llm.URL + "/v1", "model": "mock-model",
				"api_key_env": "MOCK_MODEL_KEY", "max_tokens": 1024, "context_window": 128000,
			},
		},
		"permissions": map[string]any{"mode": "auto", "allow": []string{}, "ask": []string{}, "deny": []string{}, "protected_paths": []string{}},
		"sandbox":     map[string]any{"mode": "workspace-write", "require": true},
		"plugins":     map[string]any{"enabled": false},
		"server":      map[string]any{"host": "127.0.0.1", "enable_web_ui": false},
	}
	raw, _ := json.MarshalIndent(cfg, "", "  ")
	if err := os.WriteFile(filepath.Join(cfgDir, "config.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MOTE_CONFIG_DIR", cfgDir)
	t.Setenv("MOTE_DATA_DIR", dataDir)
	t.Setenv("MOCK_MODEL_KEY", "test-key")
	t.Setenv("MOTE_BENCH_MOTE", bin)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	manager := NewManager(tmp, filepath.Join(tmp, "no-resources"))
	manager.SetBinary("")
	defer manager.CloseAll()
	info := manager.Locate(ctx)
	if !info.Available || info.Source != "env" {
		t.Fatalf("Locate() = %+v", info)
	}

	srv, err := manager.Server(ctx, ws, true)
	if err != nil {
		t.Fatalf("Server: %v", err)
	}
	client := srv.Client()
	caps, err := client.Capabilities(ctx)
	if err != nil {
		t.Fatalf("Capabilities: %v", err)
	}
	if caps.Name != "mote" || caps.Workspace == "" {
		t.Fatalf("Capabilities = %+v", caps)
	}
	models, err := client.Models(ctx, "")
	if err != nil || models.Active.Model != "mock-model" {
		t.Fatalf("Models = %+v, %v", models, err)
	}

	sess, err := client.CreateSession(ctx, "Integration test")
	if err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	// Snapshot cursor before starting the async turn so fast events are never missed.
	history, err := client.Messages(ctx, sess.ID)
	if err != nil {
		t.Fatalf("Messages: %v", err)
	}
	if _, err := client.Prompt(ctx, sess.ID, "Say hello", "enqueue", nil); err != nil {
		t.Fatalf("Prompt: %v", err)
	}
	eventCtx, stopEvents := context.WithTimeout(ctx, 20*time.Second)
	defer stopEvents()
	seen := map[string]int{}
	var text strings.Builder
	done := false
	streamErr := client.StreamEvents(eventCtx, sess.ID, history.LastSeq, func(ev Event) {
		seen[ev.Type]++
		if ev.Type == "text_delta" {
			if s, ok := ev.Payload["text"].(string); ok {
				text.WriteString(s)
			}
		}
		if ev.Type == "done" {
			done = true
			stopEvents()
		}
	}, func() {})
	if streamErr != nil && eventCtx.Err() == nil {
		t.Fatalf("StreamEvents: %v", streamErr)
	}
	if !done {
		t.Fatalf("did not observe done event; seen=%v state=%+v", seen, mustState(t, client, sess.ID))
	}
	final, err := client.Messages(ctx, sess.ID)
	if err != nil {
		t.Fatalf("Messages final: %v", err)
	}
	var assistant string
	for _, m := range final.Messages {
		if m.Role == "assistant" {
			assistant += m.Content
		}
	}
	if !strings.Contains(assistant, "Hello from mock!") {
		t.Fatalf("assistant content = %q, events=%v streamed=%q", assistant, seen, text.String())
	}
	state, err := client.State(ctx, sess.ID)
	if err != nil || state.Busy {
		t.Fatalf("State after done = %+v, %v", state, err)
	}
	// Rename, usage, diff/export endpoints.
	if err := client.RenameSession(ctx, sess.ID, "Renamed task"); err != nil {
		t.Fatalf("RenameSession: %v", err)
	}
	if usage, err := client.Usage(ctx, sess.ID); err != nil || usage.Turns != 1 {
		t.Fatalf("Usage = %+v, %v", usage, err)
	}
	if out, err := client.Export(ctx, sess.ID, "json"); err != nil || !strings.Contains(out, "Renamed task") {
		t.Fatalf("Export = %q, %v", out, err)
	}
	// Streaming SSE for a second turn with a fork target message id.
	if len(final.Messages) == 0 {
		t.Fatal("expected persisted messages")
	}
	wsList, err := client.ListSessions(ctx)
	if err != nil || len(wsList) == 0 {
		t.Fatalf("ListSessions = %v, %v", wsList, err)
	}
	if err := client.DeleteSession(ctx, sess.ID); err != nil {
		t.Fatalf("DeleteSession: %v", err)
	}
}

func mustState(t *testing.T, c *Client, sid string) SessionState {
	t.Helper()
	st, err := c.State(context.Background(), sid)
	if err != nil {
		t.Fatalf("State: %v", err)
	}
	return st
}

// TestApprovalFlow drives a tool call gated by an explicit ask rule in auto
// mode and verifies approval_required/resolution and execution.
func TestApprovalFlow(t *testing.T) {
	bin := testMoteBinary(t)
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git unavailable")
	}
	var requests atomic.Int32
	llm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/chat/completions") {
			http.NotFound(w, r)
			return
		}
		reqNum := requests.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		write := func(v any) {
			b, _ := json.Marshal(v)
			fmt.Fprintf(w, "data: %s\n\n", b)
			if flusher != nil {
				flusher.Flush()
			}
		}
		switch reqNum {
		case 1:
			write(map[string]any{"id": "c1", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{"role": "assistant", "tool_calls": []any{map[string]any{"index": 0, "id": "call_1", "type": "function", "function": map[string]any{"name": "run_command", "arguments": `{"command":"echo approved-ok"}`}}}}}}})
			write(map[string]any{"id": "c1", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{}, "finish_reason": "tool_calls"}}})
		case 2:
			write(map[string]any{"id": "c2", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{"role": "assistant", "content": "Command approved and finished."}}}})
			write(map[string]any{"id": "c2", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{}, "finish_reason": "stop"}}})
		case 3:
			write(map[string]any{"id": "c3", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{"role": "assistant", "tool_calls": []any{map[string]any{"index": 0, "id": "call_2", "type": "function", "function": map[string]any{"name": "run_command", "arguments": `{"command":"echo should-not-run"}`}}}}}}})
			write(map[string]any{"id": "c3", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{}, "finish_reason": "tool_calls"}}})
		default:
			write(map[string]any{"id": "c4", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{"role": "assistant", "content": "Command was denied."}}}})
			write(map[string]any{"id": "c4", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{}, "finish_reason": "stop"}}})
		}
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer llm.Close()

	tmp := t.TempDir()
	cfgDir := filepath.Join(tmp, "config")
	dataDir := filepath.Join(tmp, "data")
	ws := filepath.Join(tmp, "workspace")
	for _, d := range []string{cfgDir, ws} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(ws, "README.md"), []byte("# demo\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := map[string]any{
		"default_provider": "mock",
		"profiles": map[string]any{"mock": map[string]any{
			"provider": "openai", "base_url": llm.URL + "/v1", "model": "mock-model",
			"api_key_env": "MOCK_MODEL_KEY", "max_tokens": 1024, "context_window": 128000,
		}},
		"permissions": map[string]any{"mode": "auto", "allow": []string{}, "ask": []string{"run_command(echo approved-ok)", "run_command(echo should-not-run)"}, "deny": []string{}, "protected_paths": []string{}},
		"sandbox":     map[string]any{"mode": "workspace-write", "require": true},
		"plugins":     map[string]any{"enabled": false},
	}
	raw, _ := json.MarshalIndent(cfg, "", "  ")
	if err := os.WriteFile(filepath.Join(cfgDir, "config.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MOTE_CONFIG_DIR", cfgDir)
	t.Setenv("MOTE_DATA_DIR", dataDir)
	t.Setenv("MOCK_MODEL_KEY", "test-key")
	t.Setenv("MOTE_BENCH_MOTE", bin)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	manager := NewManager(tmp, filepath.Join(tmp, "no-resources"))
	manager.SetBinary(bin)
	defer manager.CloseAll()
	srv, err := manager.Server(ctx, ws, true)
	if err != nil {
		t.Fatal(err)
	}
	client := srv.Client()
	sess, err := client.CreateSession(ctx, "Approval flow")
	if err != nil {
		t.Fatal(err)
	}
	history, err := client.Messages(ctx, sess.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.Prompt(ctx, sess.ID, "Run the check command", "enqueue", nil); err != nil {
		t.Fatal(err)
	}
	eventCtx, stop := context.WithTimeout(ctx, 30*time.Second)
	defer stop()
	var approved, sawResult, done bool
	var resultContent, reply string
	streamErr := client.StreamEvents(eventCtx, sess.ID, history.LastSeq, func(ev Event) {
		switch ev.Type {
		case "approval_required":
			id, _ := ev.Payload["approval_id"].(string)
			tool, _ := ev.Payload["tool_name"].(string)
			risk, _ := ev.Payload["risk_level"].(string)
			if id == "" || tool != "run_command" || risk != "exec" {
				t.Errorf("unexpected approval payload: %+v", ev.Payload)
			}
			if err := client.Approve(ctx, id, true, false); err != nil {
				t.Errorf("Approve: %v", err)
				return
			}
			approved = true
		case "approval_resolved":
			if ok, _ := ev.Payload["approved"].(bool); !ok {
				t.Errorf("approval_resolved approved=%v", ev.Payload["approved"])
			}
		case "tool_call_result":
			if c, _ := ev.Payload["content"].(string); strings.Contains(c, "approved-ok") {
				sawResult = true
				resultContent = c
			}
		case "text_delta":
			if s, _ := ev.Payload["text"].(string); s != "" {
				reply += s
			}
		case "done":
			done = true
			stop()
		}
	}, func() {})
	if streamErr != nil && eventCtx.Err() == nil {
		t.Fatalf("stream: %v", streamErr)
	}
	if !approved || !sawResult || !done {
		t.Fatalf("approved=%v sawResult=%v done=%v result=%q reply=%q", approved, sawResult, done, resultContent, reply)
	}
	if !strings.Contains(reply, "Command approved") {
		t.Fatalf("reply = %q", reply)
	}
	// Deny path: ensure a denied tool does not execute and the loop still terminates.
	denyHistory, err := client.Messages(ctx, sess.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.Prompt(ctx, sess.ID, "Run another command", "enqueue", nil); err != nil {
		t.Fatal(err)
	}
	denyCtx, stopDeny := context.WithTimeout(ctx, 20*time.Second)
	defer stopDeny()
	var denied, ranDenied, denyDone bool
	denyErr := client.StreamEvents(denyCtx, sess.ID, denyHistory.LastSeq, func(ev Event) {
		switch ev.Type {
		case "approval_required":
			id, _ := ev.Payload["approval_id"].(string)
			if err := client.Approve(ctx, id, false, false); err != nil {
				t.Errorf("Deny Approve: %v", err)
				return
			}
			denied = true
		case "tool_call_result":
			if c, _ := ev.Payload["content"].(string); strings.Contains(c, "should-not-run") {
				ranDenied = true
			}
		case "done":
			denyDone = true
			stopDeny()
		}
	}, func() {})
	if denyErr != nil && denyCtx.Err() == nil {
		t.Fatalf("deny stream: %v", denyErr)
	}
	if !denied || ranDenied || !denyDone {
		t.Fatalf("deny flow failed: denied=%v ranDenied=%v denyDone=%v", denied, ranDenied, denyDone)
	}
	if err := client.DeleteSession(ctx, sess.ID); err != nil {
		t.Fatal(err)
	}
}

// TestGoalLifecycle starts a real `mote serve` process, runs a multi-cycle Goal
// whose verification command fails on cycle 1 and passes after a workspace edit
// on cycle 2, and verifies goal persistence and cancellation.
func TestGoalLifecycle(t *testing.T) {
	bin := testMoteBinary(t)
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git unavailable")
	}
	var requests atomic.Int32
	llm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/chat/completions") {
			http.NotFound(w, r)
			return
		}
		reqNum := requests.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		write := func(v any) {
			b, _ := json.Marshal(v)
			fmt.Fprintf(w, "data: %s\n\n", b)
			if flusher != nil {
				flusher.Flush()
			}
		}
		switch reqNum {
		case 1:
			// Cycle 1: claim done without fixing the check so verify fails.
			write(map[string]any{"id": "g1", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{"role": "assistant", "content": "Checking first."}}}})
			write(map[string]any{"id": "g1", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{}, "finish_reason": "stop"}}})
		case 2:
			// Cycle 2 step 1: create the expected marker file so verification passes.
			write(map[string]any{"id": "g2", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{"role": "assistant", "tool_calls": []any{map[string]any{"index": 0, "id": "call_fix", "type": "function", "function": map[string]any{"name": "write_file", "arguments": `{"path":"fixed.txt","content":"OK\n"}`}}}}}}})
			write(map[string]any{"id": "g2", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{}, "finish_reason": "tool_calls"}}})
		default:
			write(map[string]any{"id": "g3", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{"role": "assistant", "content": "Created fixed.txt."}}}})
			write(map[string]any{"id": "g3", "object": "chat.completion.chunk", "model": "mock-model", "choices": []any{map[string]any{"index": 0, "delta": map[string]any{}, "finish_reason": "stop"}}})
		}
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer llm.Close()

	tmp := t.TempDir()
	cfgDir := filepath.Join(tmp, "config")
	dataDir := filepath.Join(tmp, "data")
	ws := filepath.Join(tmp, "workspace")
	for _, d := range []string{cfgDir, ws} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(ws, "README.md"), []byte("# goal test\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := map[string]any{
		"default_provider": "mock",
		"profiles": map[string]any{"mock": map[string]any{
			"provider": "openai", "base_url": llm.URL + "/v1", "model": "mock-model",
			"api_key_env": "MOCK_MODEL_KEY", "max_tokens": 1024, "context_window": 128000,
		}},
		"permissions": map[string]any{"mode": "auto", "allow": []string{}, "ask": []string{}, "deny": []string{}, "protected_paths": []string{}},
		"sandbox":     map[string]any{"mode": "workspace-write", "require": true},
		"plugins":     map[string]any{"enabled": false},
	}
	raw, _ := json.MarshalIndent(cfg, "", "  ")
	if err := os.WriteFile(filepath.Join(cfgDir, "config.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MOTE_CONFIG_DIR", cfgDir)
	t.Setenv("MOTE_DATA_DIR", dataDir)
	t.Setenv("MOCK_MODEL_KEY", "test-key")
	t.Setenv("MOTE_BENCH_MOTE", bin)

	ctx, cancel := context.WithTimeout(t.Context(), 60*time.Second)
	defer cancel()
	manager := NewManager(tmp, filepath.Join(tmp, "no-resources"))
	manager.SetBinary(bin)
	defer manager.CloseAll()
	srv, err := manager.Server(ctx, ws, true)
	if err != nil {
		t.Fatal(err)
	}
	client := srv.Client()
	sess, err := client.CreateSession(ctx, "Goal lifecycle")
	if err != nil {
		t.Fatal(err)
	}
	// Before starting any goal, GoalStatus returns nil without error.
	if initial, err := client.GoalStatus(ctx, sess.ID); err != nil || initial != nil {
		t.Fatalf("initial GoalStatus = %+v, %v; want nil, nil", initial, err)
	}
	history, err := client.Messages(ctx, sess.ID)
	if err != nil {
		t.Fatal(err)
	}
	started, err := client.StartGoal(ctx, sess.ID, GoalRequest{
		Goal:       "Create fixed.txt containing OK",
		Verify:     "grep -qx OK fixed.txt",
		MaxCycles:  4,
		MaxCostUSD: 2.0,
	})
	if err != nil {
		t.Fatalf("StartGoal: %v", err)
	}
	if started.GoalID == "" || started.RunID == "" {
		t.Fatalf("StartGoal result = %+v", started)
	}

	eventCtx, stop := context.WithTimeout(ctx, 30*time.Second)
	defer stop()
	sawGoalNotice := false
	sawFinished := false
	streamErr := client.StreamEvents(eventCtx, sess.ID, history.LastSeq, func(ev Event) {
		if ev.Type != "notice" {
			return
		}
		kind, _ := ev.Payload["kind"].(string)
		if kind == "goal" {
			sawGoalNotice = true
		}
		if kind == "goal_finished" {
			sawFinished = true
			stop()
		}
	}, func() {})
	if streamErr != nil && eventCtx.Err() == nil {
		t.Fatalf("StreamEvents: %v", streamErr)
	}
	if !sawGoalNotice || !sawFinished {
		t.Fatalf("sawGoalNotice=%v sawFinished=%v", sawGoalNotice, sawFinished)
	}

	// Query status after completion (as on session switch / reload).
	st, err := client.GoalStatus(ctx, sess.ID)
	if err != nil || st == nil {
		t.Fatalf("GoalStatus after completion = %+v, %v", st, err)
	}
	if st.Status != "completed" || st.Cycle != 2 || !st.LastVerifyOK {
		t.Fatalf("unexpected GoalState = %+v", st)
	}
	if len(st.DeadEnds) == 0 || len(st.Milestones) == 0 {
		t.Fatalf("expected cycle 1 verify failure dead end and cycle 2 milestone, got %+v", st)
	}
	// Stopping an already-finished goal returns stopped=false cleanly.
	if stopped, err := client.StopGoal(ctx, sess.ID); err != nil || stopped {
		t.Fatalf("StopGoal after completion = %v, %v", stopped, err)
	}
	if err := client.DeleteSession(ctx, sess.ID); err != nil {
		t.Fatal(err)
	}
}

// TestBundledRuntimeExtraction verifies the app extracts and locates a bundled
// runtime archive in both the dev (platform folder) and packaged (flattened) layouts.
func TestBundledRuntimeExtraction(t *testing.T) {
	if runtime.GOOS != "darwin" || runtime.GOARCH != "arm64" {
		t.Skip("bundled runtime fixture targets darwin/arm64")
	}
	archive := filepath.Join("..", "..", "resources", "darwin-arm64", "mote-runtime.tar.gz")
	raw, err := os.ReadFile(archive)
	if err != nil {
		t.Skip("bundled runtime archive not present")
	}
	for _, flat := range []bool{false, true} {
		tmp := t.TempDir()
		resDir := filepath.Join(tmp, "resources")
		if flat {
			if err := os.MkdirAll(resDir, 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(resDir, "mote-runtime.tar.gz"), raw, 0o600); err != nil {
				t.Fatal(err)
			}
		} else {
			dir := filepath.Join(resDir, "darwin-arm64")
			if err := os.MkdirAll(dir, 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(dir, "mote-runtime.tar.gz"), raw, 0o600); err != nil {
				t.Fatal(err)
			}
		}
		t.Setenv("MOTE_BENCH_MOTE", "")
		dataDir := filepath.Join(tmp, "appdata")
		mgr := NewManager(dataDir, resDir)
		mgr.SetBinary("")
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		info := mgr.Locate(ctx)
		cancel()
		if !info.Available || info.Source != "bundled" || info.Version == "" {
			t.Fatalf("flat=%v Locate() = %+v", flat, info)
		}
		expectedPath := "/runtimes/mote/" + info.Version + "/bin/mote"
		if !strings.Contains(filepath.ToSlash(info.Path), expectedPath) {
			t.Fatalf("flat=%v extracted path = %q, want %q", flat, info.Path, expectedPath)
		}
		if !fileExists(info.Path) {
			t.Fatalf("flat=%v extracted binary missing at %q", flat, info.Path)
		}
	}
}
