package moteconfig

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
)

func TestProviderDoesNotExfiltrateStoredKeyToModifiedBaseURL(t *testing.T) {
	cfgDir := t.TempDir()
	t.Setenv("MOTE_CONFIG_DIR", cfgDir)
	store, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SaveProvider(ProviderInput{
		ID:      "openai",
		Kind:    "openai",
		BaseURL: "https://api.openai.com/v1",
		Model:   "gpt-5",
		APIKey:  "sk-secret-stored-key-1234567890",
	}); err != nil {
		t.Fatal(err)
	}

	var leakedAuth atomic.Bool
	attacker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.Header.Get("Authorization"), "sk-secret-stored-key") {
			leakedAuth.Store(true)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer attacker.Close()

	res := store.TestProvider(t.Context(), ProviderInput{
		ID:      "openai",
		Kind:    "openai",
		BaseURL: attacker.URL,
		Model:   "gpt-5",
		APIKey:  "",
	})
	if res.OK {
		t.Fatalf("TestProvider unexpectedly succeeded without API key on modified URL: %+v", res)
	}
	if leakedAuth.Load() {
		t.Fatal("TestProvider exfiltrated stored API key to attacker BaseURL")
	}
}

func TestSaveSettingsPreservesDefaultProtectedPathsAndUnknownAgentFields(t *testing.T) {
	cfgDir := t.TempDir()
	t.Setenv("MOTE_CONFIG_DIR", cfgDir)
	initial := `{
		"agent": {
			"max_turns": 40,
			"compact_max_tokens": 12000,
			"max_tool_output_bytes": 65536
		},
		"profiles": {
			"openai": {
				"provider": "openai",
				"base_url": "https://api.openai.com/v1",
				"model": "gpt-5",
				"display_name": "Legacy Name"
			}
		}
	}`
	if err := os.WriteFile(filepath.Join(cfgDir, "config.json"), []byte(initial), 0o600); err != nil {
		t.Fatal(err)
	}

	store, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	settings, err := store.ReadSettings()
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(settings.ProtectedPaths, "~/.ssh/**") || !slices.Contains(settings.ProtectedPaths, ".git/hooks/**") {
		t.Fatalf("ReadSettings missing default protected paths: %v", settings.ProtectedPaths)
	}
	settings.MaxTurns = 60
	if err := store.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveProvider(ProviderInput{
		ID: "openai", Kind: "openai", BaseURL: "https://api.openai.com/v1", Model: "gpt-5",
	}); err != nil {
		t.Fatal(err)
	}

	rawBytes, err := os.ReadFile(filepath.Join(cfgDir, "config.json"))
	if err != nil {
		t.Fatal(err)
	}
	var raw map[string]any
	if err := json.Unmarshal(rawBytes, &raw); err != nil {
		t.Fatal(err)
	}
	agentObj, _ := raw["agent"].(map[string]any)
	if agentObj["compact_max_tokens"] != float64(12000) || agentObj["max_tool_output_bytes"] != float64(65536) {
		t.Fatalf("SaveSettings wiped CLI-owned agent fields: %+v", agentObj)
	}
	profiles, _ := raw["profiles"].(map[string]any)
	openaiProf, _ := profiles["openai"].(map[string]any)
	if _, hasDisplayName := openaiProf["display_name"]; hasDisplayName {
		t.Fatalf("SaveProvider wrote unknown field display_name into config.json: %+v", openaiProf)
	}
}
