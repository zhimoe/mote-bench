package moteconfig

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func newTestStore(t *testing.T) *Store {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("MOTE_CONFIG_DIR", dir)
	t.Setenv("MOTE_DATA_DIR", filepath.Join(dir, "data"))
	s, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestProviderLifecycle(t *testing.T) {
	s := newTestStore(t)
	makeDefault := true
	if err := s.SaveProvider(ProviderInput{
		ID: "deepseek", Kind: "deepseek", BaseURL: "https://api.deepseek.com/v1", Model: "deepseek-flash",
		APIKey: "sk-secret-123", ReasoningEffort: "high", MaxTokens: 16000, ContextWindow: 1000000, MakeDefault: true,
	}); err != nil {
		t.Fatal(err)
	}
	// Key goes to credentials.json, never config.json.
	cfgRaw, _ := os.ReadFile(ConfigPath())
	if strings.Contains(string(cfgRaw), "sk-secret-123") {
		t.Fatal("API key leaked into config.json")
	}
	credRaw, err := os.ReadFile(CredentialsPath())
	if err != nil || !strings.Contains(string(credRaw), "sk-secret-123") {
		t.Fatalf("credentials missing key: %v", err)
	}
	if runtime.GOOS != "windows" {
		info, _ := os.Stat(CredentialsPath())
		if info.Mode().Perm() != 0o600 {
			t.Fatalf("credentials mode = %o", info.Mode().Perm())
		}
	}
	state, err := s.Providers()
	if err != nil {
		t.Fatal(err)
	}
	var ds *ProviderView
	for i := range state.Providers {
		if state.Providers[i].ID == "deepseek" {
			ds = &state.Providers[i]
		}
	}
	if ds == nil || !ds.HasKey || !ds.Configured || !ds.IsDefault || ds.ReasoningEffort != "high" || ds.MaxTokens != 16000 {
		t.Fatalf("deepseek view = %+v", ds)
	}
	// Updating without a key keeps the stored key.
	if err := s.SaveProvider(ProviderInput{ID: "deepseek", Kind: "deepseek", BaseURL: "https://api.deepseek.com/v1", Model: "deepseek-v4-pro"}); err != nil {
		t.Fatal(err)
	}
	state, _ = s.Providers()
	for _, p := range state.Providers {
		if p.ID == "deepseek" && (!p.HasKey || p.Model != "deepseek-v4-pro") {
			t.Fatalf("deepseek after update = %+v", p)
		}
	}
	// Custom keyless provider.
	noKey := false
	if err := s.SaveProvider(ProviderInput{
		ID: "local-llm", Kind: "openai", BaseURL: "http://127.0.0.1:11434/v1", Model: "qwen2.5-coder",
		RequiresAPIKey: &noKey, MakeDefault: true,
	}); err != nil {
		t.Fatal(err)
	}
	state, _ = s.Providers()
	if state.Default != "local-llm" {
		t.Fatalf("default = %q", state.Default)
	}
	for _, p := range state.Providers {
		if p.ID == "local-llm" && (!p.Keyless || !p.Configured || !p.Custom) {
			t.Fatalf("custom view = %+v", p)
		}
	}
	// Validation.
	if err := s.SaveProvider(ProviderInput{ID: "Bad ID", Model: "x", BaseURL: "http://x"}); err == nil {
		t.Fatal("accepted invalid provider ID")
	}
	if err := s.SaveProvider(ProviderInput{ID: "badurl", Model: "x", BaseURL: "ftp://x"}); err == nil {
		t.Fatal("accepted non-http URL")
	}
	// Remove.
	if err := s.SaveProvider(ProviderInput{ID: "local-llm", Remove: true}); err != nil {
		t.Fatal(err)
	}
	state, _ = s.Providers()
	for _, p := range state.Providers {
		if p.ID == "local-llm" {
			t.Fatal("removed provider still listed")
		}
	}
	if _, err := os.Stat(CredentialsPath()); err != nil {
		t.Fatal(err)
	}
	_ = makeDefault
}

func TestSettingsPreserveSystemPromptAndMCP(t *testing.T) {
	s := newTestStore(t)
	// Seed a raw config with system_prompt_file and MCP env/headers the UI doesn't know about.
	seed := `{"agent":{"system_prompt_file":"~/.config/mote/AGENTS.md","max_turns":10},"mcp_servers":{"custom":{"enabled":true,"transport":"stdio","command":"node","args":["s.js"],"env":{"TOKEN":"abc"},"headers":{"X-Test":"1"}}}}`
	if err := os.WriteFile(ConfigPath(), []byte(seed), 0o600); err != nil {
		t.Fatal(err)
	}
	settings, err := s.ReadSettings()
	if err != nil {
		t.Fatal(err)
	}
	if settings.MaxTurns != 10 || settings.PermissionsMode != "auto" {
		t.Fatalf("settings = %+v", settings)
	}
	settings.PermissionsMode = "auto"
	settings.MaxTurns = 77
	settings.Allow = []string{"run_command(git status)"}
	settings.Deny = []string{"write_file(.env*)"}
	if err := s.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	after, _ := s.ReadSettings()
	if after.PermissionsMode != "auto" || after.MaxTurns != 77 || len(after.Allow) != 1 {
		t.Fatalf("saved settings = %+v", after)
	}
	spf, err := s.systemPromptFileForTest()
	if err != nil || spf != "~/.config/mote/AGENTS.md" {
		t.Fatalf("system_prompt_file lost: %q, %v", spf, err)
	}
	// Updating an MCP server preserves env/headers.
	if err := s.SaveMCPServer(MCPServer{Name: "custom", Enabled: true, Transport: "stdio", Command: "node", Args: []string{"new.js"}, RequireConfirmation: true, TimeoutSec: 12}); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(ConfigPath())
	if !strings.Contains(string(raw), `"TOKEN"`) || !strings.Contains(string(raw), `"X-Test"`) || !strings.Contains(string(raw), "new.js") {
		t.Fatalf("mcp update lost fields: %s", raw)
	}
	servers, err := s.MCPServers()
	if err != nil || len(servers) != 1 || servers[0].Name != "custom" || !servers[0].RequireConfirmation || servers[0].TimeoutSec != 12 {
		t.Fatalf("MCPServers = %+v, %v", servers, err)
	}
	if err := s.SaveMCPServer(MCPServer{Name: "web", Enabled: true, Transport: "http", URL: "https://mcp.example/sse"}); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveMCPServer(MCPServer{Name: "bad", Enabled: true, Transport: "http", URL: "not a url"}); err == nil {
		t.Fatal("accepted invalid MCP URL")
	}
	if err := s.SaveMCPServer(MCPServer{Name: "req", Enabled: false, Transport: "http", URL: "https://x.example", Required: true}); err == nil {
		t.Fatal("accepted disabled required MCP server")
	}
	if err := s.DeleteMCPServer("web"); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveRawConfig("{not json"); err == nil {
		t.Fatal("accepted invalid raw config")
	}
}

func (s *Store) systemPromptFileForTest() (string, error) {
	raw, err := readObject(s.path)
	if err != nil {
		return "", err
	}
	agent, _ := raw["agent"].(map[string]any)
	return stringVal(agent, "system_prompt_file"), nil
}

func TestTestProvider(t *testing.T) {
	s := newTestStore(t)
	var gotAuth, gotModel, gotPath string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotPath = r.URL.Path
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		gotModel, _ = body["model"].(string)
		if gotAuth != "Bearer sk-ok" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":{"message":"bad key"}}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[]}`))
	}))
	defer server.Close()
	res := s.TestProvider(context.Background(), ProviderInput{ID: "custom", Kind: "openai", BaseURL: server.URL + "/v1", Model: "my-model", APIKey: "sk-ok"})
	if !res.OK || res.Status != 200 {
		t.Fatalf("TestProvider = %+v", res)
	}
	if gotPath != "/v1/chat/completions" || gotModel != "my-model" || gotAuth != "Bearer sk-ok" {
		t.Fatalf("request = path %q model %q auth %q", gotPath, gotModel, gotAuth)
	}
	bad := s.TestProvider(context.Background(), ProviderInput{ID: "custom", Kind: "openai", BaseURL: server.URL + "/v1", Model: "my-model", APIKey: "sk-bad"})
	if bad.OK || !strings.Contains(bad.Message, "bad key") {
		t.Fatalf("bad TestProvider = %+v", bad)
	}
	missing := s.TestProvider(context.Background(), ProviderInput{ID: "custom", Kind: "openai", BaseURL: server.URL + "/v1", Model: "my-model"})
	if missing.OK {
		t.Fatalf("missing key should fail: %+v", missing)
	}
	// Anthropic path + headers.
	var antPath, antKey string
	anth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		antPath = r.URL.Path
		antKey = r.Header.Get("x-api-key")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"content":[]}`))
	}))
	defer anth.Close()
	ares := s.TestProvider(context.Background(), ProviderInput{ID: "anthropic", Kind: "anthropic", BaseURL: anth.URL, Model: "claude-sonnet-4-20250514", APIKey: "sk-ant"})
	if !ares.OK || antPath != "/v1/messages" || antKey != "sk-ant" {
		t.Fatalf("anthropic TestProvider = %+v path=%q key=%q", ares, antPath, antKey)
	}
}

func TestSettingsPermissionModeValidation(t *testing.T) {
	s := newTestStore(t)
	if err := os.WriteFile(ConfigPath(), []byte(`{"permissions":{"mode":"turbo"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	settings, err := s.ReadSettings()
	if err != nil || settings.PermissionsMode != "auto" {
		t.Fatalf("invalid stored mode should fall back to auto: %+v, %v", settings, err)
	}
	settings.PermissionsMode = "turbo"
	if err := s.SaveSettings(settings); err == nil || !strings.Contains(err.Error(), "permission mode") {
		t.Fatalf("invalid mode save error = %v", err)
	}
	for _, mode := range []string{"auto", "plan", "yolo"} {
		settings.PermissionsMode = mode
		if err := s.SaveSettings(settings); err != nil {
			t.Fatalf("save mode %q: %v", mode, err)
		}
		after, err := s.ReadSettings()
		if err != nil || after.PermissionsMode != mode {
			t.Fatalf("mode %q round-trip = %+v, %v", mode, after, err)
		}
	}
}

func TestAllowPrivateNetDefaultAndMigration(t *testing.T) {
	s := newTestStore(t)
	if err := os.WriteFile(ConfigPath(), []byte(`{"permissions":{"mode":"auto"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	settings, err := s.ReadSettings()
	if err != nil || !settings.AllowPrivateNet {
		t.Fatalf("omitted allow_private_net should default true: %+v, %v", settings, err)
	}
	if err := os.WriteFile(ConfigPath(), []byte(`{"permissions":{"mode":"auto","allow_private_net":false}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	settings, err = s.ReadSettings()
	if err != nil || settings.AllowPrivateNet {
		t.Fatalf("explicit false should be respected: %+v, %v", settings, err)
	}
	if err := s.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		reopened, err := Open()
		if err != nil {
			t.Fatal(err)
		}
		got, err := reopened.ReadSettings()
		if err != nil || got.AllowPrivateNet {
			t.Fatalf("lost opt-out on reopen: %+v %v", got, err)
		}
	}
}

func TestDesktopProviderFailures(t *testing.T) {
	s := newTestStore(t)
	for _, status := range []int{401, 429, 500, 0} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if status == 0 {
					time.Sleep(250 * time.Millisecond)
					return
				}
				w.WriteHeader(status)
				_, _ = w.Write([]byte(`{"error":{"message":"eval failure"}}`))
			}))
			defer srv.Close()
			ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
			defer cancel()
			req := ProviderInput{ID: "eval", Kind: "openai", Model: "mock", APIKey: "eval", BaseURL: srv.URL}
			got := s.TestProvider(ctx, req)
			if got.OK || got.Status != status || got.Message == "" {
				t.Fatalf("unexpected failure result %+v", got)
			}
			if status == 0 && ctx.Err() != context.DeadlineExceeded {
				t.Fatal("expected timeout")
			}
			if status != 0 && got.Message != "eval failure" {
				t.Fatal(got.Message)
			}
		})
	}
}

func TestBrowserProfileAndDisabledSkills(t *testing.T) {
	s := newTestStore(t)
	settings, err := s.ReadSettings()
	if err != nil {
		t.Fatal(err)
	}
	if !settings.WebBrowserPersistProfile || !settings.WebBrowserHeaded || settings.WebBrowserAutoConnect || settings.WebBrowserCDP != "" {
		t.Fatalf("unexpected defaults: %+v", settings)
	}
	settings.WebBrowserHeaded = false
	settings.WebBrowserPersistProfile = false
	settings.WebBrowserProfileDir = "~/my-chrome"
	settings.WebBrowserAutoConnect = true
	settings.WebBrowserCDP = "9222"
	if err := s.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	got, err := s.ReadSettings()
	if err != nil {
		t.Fatal(err)
	}
	if got.WebBrowserHeaded || got.WebBrowserPersistProfile || got.WebBrowserProfileDir != "~/my-chrome" || !got.WebBrowserAutoConnect || got.WebBrowserCDP != "9222" {
		t.Fatalf("browser settings round-trip failed: %+v", got)
	}

	if got := BrowserProfileDirForOS("windows", "", `C:\Users\bob\AppData\Local`, `C:\Users\bob`); got != `C:\Users\bob\AppData\Local\Mote\browser-profile` {
		t.Fatalf("windows profile path = %q", got)
	}
	if got := BrowserProfileDirForOS("darwin", "/tmp/data", "", "/Users/bob"); got != filepath.Join("/tmp/data", "browser-profile") {
		t.Fatalf("darwin profile path = %q", got)
	}

	// Skill enable/disable persists cleanly without removing unrelated config.
	disabled, err := s.SetSkillEnabled("code-review", false)
	if err != nil || len(disabled) != 1 || disabled[0] != "code-review" {
		t.Fatalf("disable skill = %v, %v", disabled, err)
	}
	disabled, err = s.SetSkillEnabled("CODE-REVIEW", false)
	if err != nil || len(disabled) != 1 {
		t.Fatalf("duplicate disable should dedupe: %v, %v", disabled, err)
	}
	disabled, err = s.SetSkillEnabled("code-review", true)
	if err != nil || len(disabled) != 0 {
		t.Fatalf("re-enable skill = %v, %v", disabled, err)
	}
}
