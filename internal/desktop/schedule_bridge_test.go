package desktop

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/zhimoe/mote-bench/internal/audit"
	"github.com/zhimoe/mote-bench/internal/scheduler"
	"github.com/zhimoe/mote-bench/internal/workspace"
)

func newBridgeTestDesktop(t *testing.T) (*Desktop, string) {
	t.Helper()
	dataDir := t.TempDir()
	folders, err := workspace.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(dir+"/readme.txt", []byte("hello\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	folder, err := folders.AddTrusted(dir)
	if err != nil {
		t.Fatal(err)
	}
	schedules, err := scheduler.Open(dataDir, func(context.Context, scheduler.Task) (string, error) {
		return "session-1", nil
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return &Desktop{dataDir: dataDir, audit: audit.Open(dataDir), folders: folders, schedules: schedules}, folder.Directory
}

func bridgeRequest(t *testing.T, method, url, token, body string) (*http.Response, []byte) {
	t.Helper()
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req, err := http.NewRequestWithContext(context.Background(), method, url, reader)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return resp, raw
}

func TestScheduleBridgeCRUD(t *testing.T) {
	d, directory := newBridgeTestDesktop(t)
	bridge, err := startScheduleBridge(d)
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.Close()

	env := strings.Join(bridge.Env(), "\n")
	if !strings.Contains(env, scheduleBridgeURLEnv+"="+bridge.url) || !strings.Contains(env, scheduleBridgeTokenEnv+"="+bridge.token) {
		t.Fatalf("Env() = %q", env)
	}

	if resp, _ := bridgeRequest(t, http.MethodGet, bridge.url+"/workspaces", "", ""); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated GET status = %d", resp.StatusCode)
	}
	if resp, _ := bridgeRequest(t, http.MethodGet, bridge.url+"/workspaces", "wrong", ""); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong token status = %d", resp.StatusCode)
	}

	resp, raw := bridgeRequest(t, http.MethodGet, bridge.url+"/workspaces", bridge.token, "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("workspaces status = %d body=%s", resp.StatusCode, raw)
	}
	var workspaces []bridgeWorkspace
	if err := json.Unmarshal(raw, &workspaces); err != nil || len(workspaces) != 1 || workspaces[0].Directory != directory {
		t.Fatalf("workspaces = %+v, %v", workspaces, err)
	}

	createBody, err := json.Marshal(map[string]any{
		"name": "Daily summary", "directory": directory,
		"prompt": "Summarize changes", "cron": "0 9 * * *",
	})
	if err != nil {
		t.Fatal(err)
	}
	resp, raw = bridgeRequest(t, http.MethodPost, bridge.url+"/schedules", bridge.token, string(createBody))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("create status = %d body=%s", resp.StatusCode, raw)
	}
	var created scheduler.Task
	if err := json.Unmarshal(raw, &created); err != nil {
		t.Fatal(err)
	}
	if created.ID == "" || !created.Enabled || created.Name != "Daily summary" || created.NextRunAt == 0 {
		t.Fatalf("created = %+v", created)
	}

	// Partial update pauses the task without resetting other fields.
	pauseBody := `{"id":"` + created.ID + `","enabled":false}`
	resp, raw = bridgeRequest(t, http.MethodPost, bridge.url+"/schedules", bridge.token, pauseBody)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("update status = %d body=%s", resp.StatusCode, raw)
	}
	var updated scheduler.Task
	if err := json.Unmarshal(raw, &updated); err != nil {
		t.Fatal(err)
	}
	if updated.Enabled || updated.Name != created.Name || updated.Cron != "0 9 * * *" || updated.Prompt != "Summarize changes" {
		t.Fatalf("updated = %+v", updated)
	}

	// Invalid cron is rejected with the scheduler validation message.
	badBody := `{"id":"` + created.ID + `","cron":"99 * * * *"}`
	resp, raw = bridgeRequest(t, http.MethodPost, bridge.url+"/schedules", bridge.token, badBody)
	if resp.StatusCode != http.StatusBadRequest || !bytes.Contains(raw, []byte("minute")) {
		t.Fatalf("invalid cron status = %d body=%s", resp.StatusCode, raw)
	}

	// Unregistered workspace is rejected.
	badDir := `{"name":"Bad","directory":"/not/a/workspace","prompt":"x","cron":"0 9 * * *"}`
	resp, raw = bridgeRequest(t, http.MethodPost, bridge.url+"/schedules", bridge.token, badDir)
	if resp.StatusCode != http.StatusBadRequest || !bytes.Contains(raw, []byte("workspace")) {
		t.Fatalf("bad directory status = %d body=%s", resp.StatusCode, raw)
	}

	resp, raw = bridgeRequest(t, http.MethodGet, bridge.url+"/schedules", bridge.token, "")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("list status = %d body=%s", resp.StatusCode, raw)
	}
	var list []scheduler.Task
	if err := json.Unmarshal(raw, &list); err != nil || len(list) != 1 || list[0].ID != created.ID || list[0].Enabled {
		t.Fatalf("list = %+v, %v", list, err)
	}

	resp, raw = bridgeRequest(t, http.MethodDelete, bridge.url+"/schedules/"+created.ID, bridge.token, "")
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("delete status = %d body=%s", resp.StatusCode, raw)
	}
	if resp, _ = bridgeRequest(t, http.MethodDelete, bridge.url+"/schedules/"+created.ID, bridge.token, ""); resp.StatusCode != http.StatusNotFound {
		t.Fatalf("second delete status = %d", resp.StatusCode)
	}
	if resp, _ = bridgeRequest(t, http.MethodPost, bridge.url+"/schedules", bridge.token, `{"id":"missing","enabled":true}`); resp.StatusCode != http.StatusNotFound {
		t.Fatalf("update missing status = %d", resp.StatusCode)
	}
	if got := d.Schedules(); len(got) != 0 {
		t.Fatalf("schedules after delete = %+v", got)
	}
}
