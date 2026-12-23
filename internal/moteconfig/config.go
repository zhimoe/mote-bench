// Package moteconfig manages the Mote configuration shared with the `mote`
// CLI: ~/.config/mote/config.json and ~/.config/mote/credentials.json.
package moteconfig

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

var providerIDPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,63}$`)

type BuiltinProvider struct {
	ID            string   `json:"id"`
	DisplayName   string   `json:"displayName"`
	DefaultURL    string   `json:"defaultUrl"`
	DefaultModel  string   `json:"defaultModel"`
	Models        []string `json:"models"`
	EnvVar        string   `json:"envVar"`
	ContextWindow int      `json:"contextWindow"`
}

var builtins = []BuiltinProvider{
	{ID: "deepseek", DisplayName: "DeepSeek", DefaultURL: "https://api.deepseek.com/v1", DefaultModel: "deepseek-flash", Models: []string{"deepseek-flash", "deepseek-v4-pro", "deepseek-chat", "deepseek-reasoner"}, EnvVar: "DEEPSEEK_API_KEY", ContextWindow: 1000000},
	{ID: "openai", DisplayName: "OpenAI", DefaultURL: "https://api.openai.com/v1", DefaultModel: "gpt-4.1", Models: []string{"gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano", "o4-mini", "gpt-4o"}, EnvVar: "OPENAI_API_KEY", ContextWindow: 128000},
	{ID: "anthropic", DisplayName: "Anthropic", DefaultURL: "https://api.anthropic.com", DefaultModel: "claude-sonnet-4-20250514", Models: []string{"claude-sonnet-4-20250514", "claude-opus-4-20250514", "claude-3-5-haiku-20241022"}, EnvVar: "ANTHROPIC_API_KEY", ContextWindow: 200000},
}

func BuiltinProviders() []BuiltinProvider { return slices.Clone(builtins) }

func builtinByKind(kind string) (BuiltinProvider, bool) {
	for _, b := range builtins {
		if b.ID == kind {
			return b, true
		}
	}
	return BuiltinProvider{}, false
}

// ConfigDir honors MOTE_CONFIG_DIR like Mote itself.
func ConfigDir() string {
	if v := strings.TrimSpace(os.Getenv("MOTE_CONFIG_DIR")); v != "" {
		return v
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ".mote-config"
	}
	return filepath.Join(home, ".config", "mote")
}

// DataDir honors MOTE_DATA_DIR like Mote itself.
func DataDir() string {
	if v := strings.TrimSpace(os.Getenv("MOTE_DATA_DIR")); v != "" {
		return v
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ".mote-data"
	}
	return filepath.Join(home, ".local", "share", "mote")
}

func ConfigPath() string      { return filepath.Join(ConfigDir(), "config.json") }
func CredentialsPath() string { return filepath.Join(ConfigDir(), "credentials.json") }
func SessionDBPath() string   { return filepath.Join(DataDir(), "mote.db") }

type Store struct {
	mu   sync.Mutex
	path string
}

func Open() (*Store, error) {
	if err := os.MkdirAll(ConfigDir(), 0o700); err != nil {
		return nil, err
	}
	return &Store{path: ConfigPath()}, nil
}

type Prices struct {
	Input      float64 `json:"input,omitempty"`
	Output     float64 `json:"output,omitempty"`
	CacheRead  float64 `json:"cache_read,omitempty"`
	CacheWrite float64 `json:"cache_write,omitempty"`
}

type ProviderInput struct {
	ID              string  `json:"id"`
	Kind            string  `json:"kind"`
	BaseURL         string  `json:"baseURL"`
	Model           string  `json:"model"`
	APIKey          string  `json:"apiKey"`
	APIKeyEnv       string  `json:"apiKeyEnv"`
	ReasoningEffort string  `json:"reasoningEffort"`
	MaxTokens       int     `json:"maxTokens"`
	ContextWindow   int     `json:"contextWindow"`
	ThinkingBudget  int     `json:"thinkingBudget"`
	Prices          *Prices `json:"prices,omitempty"`
	RequiresAPIKey  *bool   `json:"requiresAPIKey,omitempty"`
	Remove          bool    `json:"remove,omitempty"`
	MakeDefault     bool    `json:"makeDefault,omitempty"`
}

type ProviderView struct {
	ID              string   `json:"id"`
	DisplayName     string   `json:"displayName"`
	Kind            string   `json:"kind"`
	BaseURL         string   `json:"baseURL"`
	Model           string   `json:"model"`
	APIKeyEnv       string   `json:"apiKeyEnv"`
	ReasoningEffort string   `json:"reasoningEffort"`
	HasKey          bool     `json:"hasKey"`
	Keyless         bool     `json:"keyless"`
	Configured      bool     `json:"configured"`
	IsDefault       bool     `json:"isDefault"`
	Builtin         bool     `json:"builtin"`
	Custom          bool     `json:"custom"`
	MaxTokens       int      `json:"maxTokens"`
	ContextWindow   int      `json:"contextWindow"`
	ThinkingBudget  int      `json:"thinkingBudget"`
	Prices          *Prices  `json:"prices,omitempty"`
	Models          []string `json:"models"`
	DefaultModel    string   `json:"defaultModel"`
	CredentialSet   bool     `json:"credentialSet"`
}

type ProvidersState struct {
	Providers       []ProviderView    `json:"providers"`
	Default         string            `json:"default"`
	ConfigDir       string            `json:"configDir"`
	ConfigPath      string            `json:"configPath"`
	CredentialsPath string            `json:"credentialsPath"`
	DataDir         string            `json:"dataDir"`
	SessionDB       string            `json:"sessionDb"`
	Builtins        []BuiltinProvider `json:"builtins"`
}

type credEntry struct {
	APIKey          string `json:"api_key"`
	BaseURL         string `json:"base_url,omitempty"`
	Model           string `json:"model,omitempty"`
	ReasoningEffort string `json:"reasoning_effort,omitempty"`
	RequiresAPIKey  *bool  `json:"requires_api_key,omitempty"`
}

type credentialsFile struct {
	DefaultProvider string               `json:"default_provider,omitempty"`
	Providers       map[string]credEntry `json:"providers"`
}

func readObject(path string) (map[string]any, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return map[string]any{}, nil
	}
	if err != nil {
		return nil, err
	}
	if len(bytes.TrimSpace(data)) == 0 {
		return map[string]any{}, nil
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	var obj map[string]any
	if err := dec.Decode(&obj); err != nil {
		return nil, fmt.Errorf("parse %s: %w", path, err)
	}
	if obj == nil {
		obj = map[string]any{}
	}
	return obj, nil
}

func writeAtomic(path string, data []byte, mode os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".mote-bench-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if err := tmp.Chmod(mode); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpName, path)
}

func writeObject(path string, obj map[string]any) error {
	data, err := json.MarshalIndent(obj, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return writeAtomic(path, data, 0o600)
}

func readCredentials() credentialsFile {
	creds := credentialsFile{Providers: map[string]credEntry{}}
	raw, err := os.ReadFile(CredentialsPath())
	if err != nil || len(bytes.TrimSpace(raw)) == 0 {
		return creds
	}
	if json.Unmarshal(raw, &creds) != nil {
		return credentialsFile{Providers: map[string]credEntry{}}
	}
	if creds.Providers == nil {
		creds.Providers = map[string]credEntry{}
	}
	return creds
}

func saveCredentials(creds credentialsFile) error {
	if creds.Providers == nil {
		creds.Providers = map[string]credEntry{}
	}
	data, err := json.MarshalIndent(creds, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return writeAtomic(CredentialsPath(), data, 0o600)
}

func stringVal(m map[string]any, key string) string {
	v, _ := m[key].(string)
	return v
}

func boolVal(m map[string]any, key string) bool {
	v, _ := m[key].(bool)
	return v
}

func intVal(m map[string]any, key string) int {
	switch v := m[key].(type) {
	case json.Number:
		n, _ := v.Int64()
		return int(n)
	case float64:
		return int(v)
	case int:
		return v
	}
	return 0
}

func boolPtrVal(m map[string]any, key string) *bool {
	v, ok := m[key].(bool)
	if !ok {
		return nil
	}
	return &v
}

func providersObject(raw map[string]any) map[string]any {
	profiles, _ := raw["profiles"].(map[string]any)
	if profiles == nil {
		return map[string]any{}
	}
	return profiles
}

// Providers returns the merged profile view (config.json + credentials.json +
// built-in defaults), never exposing API keys.
func (s *Store) Providers() (ProvidersState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := readObject(s.path)
	if err != nil {
		return ProvidersState{}, err
	}
	creds := readCredentials()
	profiles := providersObject(raw)
	merged := map[string]map[string]any{}
	for _, b := range builtins {
		merged[b.ID] = map[string]any{
			"provider": b.ID, "base_url": b.DefaultURL, "model": b.DefaultModel,
			"api_key_env": b.EnvVar, "max_tokens": 32768, "context_window": b.ContextWindow,
		}
	}
	for id, v := range profiles {
		m, _ := v.(map[string]any)
		if m == nil {
			continue
		}
		entry := merged[id]
		if entry == nil {
			entry = map[string]any{}
		}
		for k, val := range m {
			entry[k] = val
		}
		if stringVal(entry, "provider") == "" {
			entry["provider"] = id
		}
		merged[id] = entry
	}
	for id, entry := range creds.Providers {
		m := merged[id]
		if m == nil {
			m = map[string]any{"provider": id}
		}
		if stringVal(m, "provider") == "" {
			m["provider"] = id
		}
		if entry.BaseURL != "" {
			m["base_url"] = entry.BaseURL
		}
		if entry.Model != "" {
			m["model"] = entry.Model
		}
		if entry.ReasoningEffort != "" {
			m["reasoning_effort"] = entry.ReasoningEffort
		}
		if entry.RequiresAPIKey != nil {
			m["requires_api_key"] = *entry.RequiresAPIKey
		}
		merged[id] = m
	}
	defaultID := cmp.Or(creds.DefaultProvider, stringVal(raw, "default_provider"), "deepseek")
	ids := make([]string, 0, len(merged))
	for id := range merged {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	out := make([]ProviderView, 0, len(ids))
	for _, id := range ids {
		m := merged[id]
		kind := cmp.Or(stringVal(m, "provider"), id)
		info, kindBuiltin := builtinByKind(kind)
		isBuiltin := kindBuiltin && id == string(info.ID)
		baseURL := stringVal(m, "base_url")
		if baseURL == "" && isBuiltin {
			baseURL = info.DefaultURL
		}
		model := stringVal(m, "model")
		if model == "" && isBuiltin {
			model = info.DefaultModel
		}
		env := stringVal(m, "api_key_env")
		if env == "" && isBuiltin {
			env = info.EnvVar
		}
		display := id
		if isBuiltin {
			display = info.DisplayName
		}
		if name := stringVal(m, "display_name"); name != "" && !isBuiltin {
			display = name
		}
		maxTokens := intVal(m, "max_tokens")
		if maxTokens == 0 {
			maxTokens = 32768
		}
		contextWindow := intVal(m, "context_window")
		if contextWindow == 0 {
			if isBuiltin {
				contextWindow = info.ContextWindow
			} else {
				contextWindow = 128000
			}
		}
		requiresPtr := boolPtrVal(m, "requires_api_key")
		keyless := requiresPtr != nil && !*requiresPtr && baseURL != "" && kind != "anthropic" && kind != "deepseek"
		cred, inCreds := creds.Providers[id]
		hasKey := strings.TrimSpace(cred.APIKey) != "" || (env != "" && strings.TrimSpace(os.Getenv(env)) != "")
		if isBuiltin && strings.TrimSpace(os.Getenv(info.EnvVar)) != "" {
			hasKey = true
		}
		models := []string{}
		if model != "" {
			models = append(models, model)
		}
		if isBuiltin {
			for _, mid := range info.Models {
				if !slices.Contains(models, mid) {
					models = append(models, mid)
				}
			}
		}
		var prices *Prices
		if pm, ok := m["prices_per_million"].(map[string]any); ok {
			prices = &Prices{
				Input: floatVal(pm["input"]), Output: floatVal(pm["output"]),
				CacheRead: floatVal(pm["cache_read"]), CacheWrite: floatVal(pm["cache_write"]),
			}
		}
		_, inProfiles := profiles[id]
		out = append(out, ProviderView{
			ID: id, DisplayName: display, Kind: kind, BaseURL: baseURL, Model: model,
			APIKeyEnv: env, ReasoningEffort: stringVal(m, "reasoning_effort"),
			HasKey: hasKey, Keyless: keyless, Configured: keyless || hasKey,
			IsDefault: id == defaultID, Builtin: isBuiltin, Custom: !isBuiltin && (inProfiles || inCreds),
			MaxTokens: maxTokens, ContextWindow: contextWindow, ThinkingBudget: intVal(m, "thinking_budget"),
			Prices: prices, Models: models, DefaultModel: model, CredentialSet: strings.TrimSpace(cred.APIKey) != "",
		})
	}
	return ProvidersState{
		Providers: out, Default: defaultID, ConfigDir: ConfigDir(), ConfigPath: ConfigPath(),
		CredentialsPath: CredentialsPath(), DataDir: DataDir(), SessionDB: SessionDBPath(), Builtins: BuiltinProviders(),
	}, nil
}

func floatVal(v any) float64 {
	switch x := v.(type) {
	case json.Number:
		f, _ := x.Float64()
		return f
	case float64:
		return x
	}
	return 0
}

// SaveProvider creates, updates, or removes one provider profile. API keys are
// written only to credentials.json (0600) so they stay compatible with
// `mote login` and the CLI.
func (s *Store) SaveProvider(in ProviderInput) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	id := strings.ToLower(strings.TrimSpace(in.ID))
	if !providerIDPattern.MatchString(id) {
		return errors.New("provider ID must use lowercase letters, numbers, dots, dashes or underscores")
	}
	raw, err := readObject(s.path)
	if err != nil {
		return err
	}
	creds := readCredentials()
	profiles := providersObject(raw)
	if in.Remove {
		delete(profiles, id)
		delete(creds.Providers, id)
		if creds.DefaultProvider == id || stringVal(raw, "default_provider") == id {
			next := ""
			ids := make([]string, 0, len(profiles))
			for pid := range profiles {
				ids = append(ids, pid)
			}
			slices.Sort(ids)
			for _, pid := range ids {
				entry, ok := creds.Providers[pid]
				if ok && (entry.APIKey != "" || (entry.RequiresAPIKey != nil && !*entry.RequiresAPIKey)) {
					next = pid
					break
				}
			}
			if next == "" && len(ids) > 0 {
				next = ids[0]
			}
			if next == "" {
				next = "deepseek"
			}
			creds.DefaultProvider = next
			raw["default_provider"] = next
		}
		raw["profiles"] = profiles
		if err := writeObject(s.path, raw); err != nil {
			return err
		}
		return saveCredentials(creds)
	}
	kind := strings.ToLower(strings.TrimSpace(in.Kind))
	if kind == "" {
		kind = id
	}
	switch kind {
	case "deepseek", "openai", "anthropic":
	default:
		return errors.New("adapter must be deepseek, openai, or anthropic (OpenAI-compatible endpoints use openai)")
	}
	info, kindBuiltin := builtinByKind(kind)
	isBuiltin := kindBuiltin && id == string(info.ID)
	model := strings.TrimSpace(in.Model)
	if model == "" && isBuiltin {
		model = info.DefaultModel
	}
	if model == "" {
		return errors.New("enter a model ID")
	}
	baseURL := strings.TrimRight(strings.TrimSpace(in.BaseURL), "/")
	if baseURL == "" && isBuiltin {
		baseURL = info.DefaultURL
	}
	if baseURL == "" {
		return errors.New("enter a Base URL")
	}
	endpoint, err := url.Parse(baseURL)
	if err != nil || endpoint.Hostname() == "" || (endpoint.Scheme != "http" && endpoint.Scheme != "https") {
		return errors.New("Base URL must be an http(s) URL")
	}
	env := strings.TrimSpace(in.APIKeyEnv)
	if env == "" && isBuiltin {
		env = info.EnvVar
	}
	maxTokens := in.MaxTokens
	if maxTokens <= 0 {
		maxTokens = 32768
	}
	contextWindow := in.ContextWindow
	if contextWindow <= 0 {
		if isBuiltin {
			contextWindow = info.ContextWindow
		} else {
			contextWindow = 128000
		}
	}
	effort := strings.ToLower(strings.TrimSpace(in.ReasoningEffort))
	if effort == "default" {
		effort = ""
	}
	existing, _ := profiles[id].(map[string]any)
	if existing == nil {
		existing = map[string]any{}
	}
	profile := map[string]any{
		"provider": kind, "base_url": baseURL, "model": model,
		"max_tokens": maxTokens, "context_window": contextWindow,
	}
	if env != "" {
		profile["api_key_env"] = env
	}
	if effort != "" {
		profile["reasoning_effort"] = effort
	}
	if in.ThinkingBudget > 0 {
		profile["thinking_budget"] = in.ThinkingBudget
	}
	if in.Prices != nil && (in.Prices.Input != 0 || in.Prices.Output != 0 || in.Prices.CacheRead != 0 || in.Prices.CacheWrite != 0) {
		profile["prices_per_million"] = map[string]any{
			"input": in.Prices.Input, "output": in.Prices.Output,
			"cache_read": in.Prices.CacheRead, "cache_write": in.Prices.CacheWrite,
		}
	}
	if in.RequiresAPIKey != nil {
		if *in.RequiresAPIKey {
			delete(profile, "requires_api_key")
		} else {
			profile["requires_api_key"] = false
		}
	}
	// Preserve fields owned by the CLI or raw config (headers, temperature).
	for _, key := range []string{"headers", "temperature"} {
		if v, ok := existing[key]; ok {
			profile[key] = v
		}
	}
	profiles[id] = profile
	raw["profiles"] = profiles

	cred := creds.Providers[id]
	key := strings.TrimSpace(in.APIKey)
	if key != "" {
		cred.APIKey = key
	}
	if in.RequiresAPIKey != nil {
		if *in.RequiresAPIKey {
			cred.RequiresAPIKey = nil
		} else {
			cred.RequiresAPIKey = in.RequiresAPIKey
		}
	}
	cred.BaseURL = baseURL
	cred.Model = model
	cred.ReasoningEffort = effort
	creds.Providers[id] = cred
	if in.MakeDefault || creds.DefaultProvider == "" {
		creds.DefaultProvider = id
		raw["default_provider"] = id
	}
	if err := writeObject(s.path, raw); err != nil {
		return err
	}
	return saveCredentials(creds)
}

// SetDefaultProvider switches the default profile for new sessions/CLI runs.
func (s *Store) SetDefaultProvider(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := readObject(s.path)
	if err != nil {
		return err
	}
	profiles := providersObject(raw)
	if _, ok := profiles[id]; !ok {
		if _, builtin := builtinByKind(id); !builtin {
			return errors.New("provider not found")
		}
	}
	raw["default_provider"] = id
	creds := readCredentials()
	creds.DefaultProvider = id
	if err := writeObject(s.path, raw); err != nil {
		return err
	}
	return saveCredentials(creds)
}

// ResolveKey finds the effective API key for provider id (credentials, then
// configured env var, then built-in env var).
func (s *Store) ResolveKey(in ProviderInput) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if key := strings.TrimSpace(in.APIKey); key != "" {
		return key
	}
	creds := readCredentials()
	id := strings.ToLower(strings.TrimSpace(in.ID))
	kind := strings.ToLower(strings.TrimSpace(in.Kind))
	if kind == "" {
		kind = id
	}
	if entry, ok := creds.Providers[id]; ok && strings.TrimSpace(entry.APIKey) != "" {
		return strings.TrimSpace(entry.APIKey)
	}
	if env := strings.TrimSpace(in.APIKeyEnv); env != "" {
		if v := strings.TrimSpace(os.Getenv(env)); v != "" {
			return v
		}
	}
	if id == kind {
		if info, ok := builtinByKind(kind); ok {
			return strings.TrimSpace(os.Getenv(info.EnvVar))
		}
	}
	if info, ok := builtinByKind(id); ok && (kind == "" || kind == id) {
		return strings.TrimSpace(os.Getenv(info.EnvVar))
	}
	return ""
}

type ProviderTestResult struct {
	OK        bool   `json:"ok"`
	Status    int    `json:"status"`
	Message   string `json:"message"`
	Endpoint  string `json:"endpoint"`
	LatencyMS int64  `json:"latencyMs"`
	Model     string `json:"model"`
}

// TestProvider sends a minimal real request to validate endpoint, model, and key.
func (s *Store) TestProvider(ctx context.Context, in ProviderInput) ProviderTestResult {
	kind := strings.ToLower(strings.TrimSpace(in.Kind))
	if kind == "" {
		kind = strings.ToLower(strings.TrimSpace(in.ID))
	}
	info, isBuiltin := builtinByKind(kind)
	base := strings.TrimRight(strings.TrimSpace(in.BaseURL), "/")
	if base == "" && isBuiltin {
		base = info.DefaultURL
	}
	model := strings.TrimSpace(in.Model)
	if model == "" && isBuiltin {
		model = info.DefaultModel
	}
	result := ProviderTestResult{Endpoint: base, Model: model}
	if base == "" || model == "" {
		result.Message = "Base URL and model are required"
		return result
	}
	parsedBase, parseErr := url.Parse(base)
	if parseErr != nil || (parsedBase.Scheme != "http" && parsedBase.Scheme != "https") || parsedBase.Host == "" {
		result.Message = "Base URL must be a valid http or https URL"
		return result
	}
	key := strings.TrimSpace(in.APIKey)
	if key == "" {
		// Only attach a stored credential when testing the provider's already-configured
		// or builtin default URL so an untrusted BaseURL cannot exfiltrate stored keys.
		allowedBase := ""
		if isBuiltin {
			allowedBase = strings.TrimRight(strings.TrimSpace(info.DefaultURL), "/")
		}
		if stored, ok := s.storedBaseURL(in.ID); ok && stored != "" {
			allowedBase = strings.TrimRight(strings.TrimSpace(stored), "/")
		}
		if allowedBase != "" && strings.EqualFold(base, allowedBase) {
			key = s.ResolveKey(in)
		}
	}
	keyless := in.RequiresAPIKey != nil && !*in.RequiresAPIKey && kind != "anthropic" && kind != "deepseek"
	if key == "" && !keyless {
		result.Message = "No API key configured (provide an API key when testing a modified Base URL)"
		return result
	}
	var endpoint string
	var body map[string]any
	headers := map[string]string{"Content-Type": "application/json"}
	switch kind {
	case "anthropic":
		endpoint = base + "/v1/messages"
		headers["x-api-key"] = key
		headers["anthropic-version"] = "2023-06-01"
		body = map[string]any{"model": model, "max_tokens": 1, "messages": []map[string]string{{"role": "user", "content": "ping"}}}
	default:
		endpoint = base + "/chat/completions"
		if key != "" {
			headers["Authorization"] = "Bearer " + key
		}
		body = map[string]any{"model": model, "max_tokens": 1, "stream": false, "messages": []map[string]string{{"role": "user", "content": "ping"}}}
	}
	result.Endpoint = endpoint
	raw, _ := json.Marshal(body)
	tctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(tctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		result.Message = err.Error()
		return result
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	start := time.Now()
	testClient := &http.Client{
		Timeout: 20 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := testClient.Do(req)
	result.LatencyMS = time.Since(start).Milliseconds()
	if err != nil {
		result.Message = err.Error()
		return result
	}
	defer resp.Body.Close()
	payload, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<10))
	result.Status = resp.StatusCode
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		result.OK = true
		result.Message = "Connection successful"
		return result
	}
	msg := extractAPIError(payload)
	if msg == "" {
		msg = fmt.Sprintf("HTTP %d", resp.StatusCode)
	}
	result.Message = msg
	return result
}

func extractAPIError(raw []byte) string {
	var parsed struct {
		Error any `json:"error"`
	}
	if json.Unmarshal(raw, &parsed) != nil {
		return strings.TrimSpace(string(raw))
	}
	switch v := parsed.Error.(type) {
	case string:
		return v
	case map[string]any:
		if m, _ := v["message"].(string); m != "" {
			return m
		}
	}
	return strings.TrimSpace(string(raw))
}

type RuntimeSettings struct {
	DefaultProvider          string   `json:"defaultProvider"`
	PermissionsMode          string   `json:"permissionsMode"`
	Allow                    []string `json:"allow"`
	Ask                      []string `json:"ask"`
	Deny                     []string `json:"deny"`
	ProtectedPaths           []string `json:"protectedPaths"`
	AllowPrivateNet          bool     `json:"allowPrivateNet"`
	SandboxMode              string   `json:"sandboxMode"`
	SandboxRequire           bool     `json:"sandboxRequire"`
	SandboxNoNetwork         bool     `json:"sandboxNoNetwork"`
	WriteRoots               []string `json:"writeRoots"`
	MaxTurns                 int      `json:"maxTurns"`
	TurnTimeoutSec           int      `json:"turnTimeoutSec"`
	MaxCostUSD               float64  `json:"maxCostUsd"`
	CompactThreshold         int      `json:"compactThreshold"`
	MaxParallelAgents        int      `json:"maxParallelAgents"`
	MaxSubagentDepth         int      `json:"maxSubagentDepth"`
	MaxParallelTools         int      `json:"maxParallelTools"`
	ShowThoughts             bool     `json:"showThoughts"`
	WebFetchEnabled          bool     `json:"webFetchEnabled"`
	WebSearchProvider        string   `json:"webSearchProvider"`
	WebBrowserMaxSessions    int      `json:"webBrowserMaxSessions"`
	WebBrowserEnabled        bool     `json:"webBrowserEnabled"`
	WebBrowserBinary         string   `json:"webBrowserBinary"`
	WebBrowserHeaded         bool     `json:"webBrowserHeaded"`
	WebBrowserPersistProfile bool     `json:"webBrowserPersistProfile"`
	WebBrowserProfileDir     string   `json:"webBrowserProfileDir"`
	WebBrowserAutoConnect    bool     `json:"webBrowserAutoConnect"`
	WebBrowserCDP            string   `json:"webBrowserCdp"`
	PluginsEnabled           bool     `json:"pluginsEnabled"`
}

func normalizePermissionMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "auto", "plan", "yolo":
		return strings.ToLower(strings.TrimSpace(mode))
	default:
		return "auto"
	}
}

func sliceStrings(v any) []string {
	arr, _ := v.([]any)
	out := make([]string, 0, len(arr))
	for _, item := range arr {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

var defaultProtectedPaths = []string{
	"~/.ssh/**",
	"~/.aws/**",
	"~/.gnupg/**",
	"~/.config/mote/credentials.json",
	".git/hooks/**",
}

func (s *Store) storedBaseURL(id string) (string, bool) {
	id = strings.ToLower(strings.TrimSpace(id))
	if id == "" {
		return "", false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := readObject(s.path)
	if err != nil {
		return "", false
	}
	profiles, _ := raw["profiles"].(map[string]any)
	if prof, ok := profiles[id].(map[string]any); ok {
		if u := strings.TrimSpace(stringVal(prof, "base_url")); u != "" {
			return u, true
		}
	}
	creds := readCredentials()
	if c, ok := creds.Providers[id]; ok && strings.TrimSpace(c.BaseURL) != "" {
		return strings.TrimSpace(c.BaseURL), true
	}
	return "", false
}

func mapOrEmpty(v any) map[string]any {
	if m, ok := v.(map[string]any); ok && m != nil {
		return m
	}
	return map[string]any{}
}

func allowPrivateNetValue(perm map[string]any) bool {
	if v, ok := perm["allow_private_net"].(bool); ok {
		return v
	}
	return true
}

// ReadSettings returns effective settings with Mote's defaults applied.
func (s *Store) ReadSettings() (RuntimeSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := readObject(s.path)
	if err != nil {
		return RuntimeSettings{}, err
	}
	creds := readCredentials()
	perm, _ := raw["permissions"].(map[string]any)
	sandbox, _ := raw["sandbox"].(map[string]any)
	agent, _ := raw["agent"].(map[string]any)
	web, _ := raw["web"].(map[string]any)
	plugins, _ := raw["plugins"].(map[string]any)
	out := RuntimeSettings{
		DefaultProvider: cmp.Or(creds.DefaultProvider, stringVal(raw, "default_provider"), "deepseek"),
		PermissionsMode: normalizePermissionMode(cmp.Or(stringVal(perm, "mode"), "auto")),
		Allow:           sliceStrings(perm["allow"]), Ask: sliceStrings(perm["ask"]), Deny: sliceStrings(perm["deny"]),
		ProtectedPaths:  sliceStrings(perm["protected_paths"]),
		AllowPrivateNet: allowPrivateNetValue(perm),
		SandboxMode:     cmp.Or(stringVal(sandbox, "mode"), "workspace-write"),
		SandboxRequire:  true, SandboxNoNetwork: boolVal(sandbox, "no_network"),
		WriteRoots:               sliceStrings(sandbox["write_roots"]),
		MaxTurns:                 cmp.Or(intVal(agent, "max_turns"), 50),
		TurnTimeoutSec:           cmp.Or(intVal(agent, "turn_timeout_sec"), 600),
		MaxCostUSD:               floatVal(agent["max_cost_usd"]),
		CompactThreshold:         cmp.Or(intVal(agent, "compact_threshold"), 100000),
		MaxParallelAgents:        cmp.Or(intVal(agent, "max_parallel_agents"), 4),
		MaxSubagentDepth:         cmp.Or(intVal(agent, "max_subagent_depth"), 2),
		MaxParallelTools:         cmp.Or(intVal(agent, "max_parallel_tools"), 4),
		ShowThoughts:             true,
		WebFetchEnabled:          cmp.Or(boolVal(web, "fetch_enabled"), true),
		WebSearchProvider:        cmp.Or(stringVal(web, "search_provider"), "duckduckgo"),
		WebBrowserMaxSessions:    8,
		WebBrowserEnabled:        cmp.Or(boolVal(web, "browser_enabled"), true),
		WebBrowserBinary:         cmp.Or(stringVal(web, "browser_binary"), "agent-browser"),
		WebBrowserHeaded:         true,
		WebBrowserPersistProfile: true,
		WebBrowserProfileDir:     stringVal(web, "browser_profile_dir"),
		WebBrowserAutoConnect:    boolVal(web, "browser_auto_connect"),
		WebBrowserCDP:            stringVal(web, "browser_cdp"),
		PluginsEnabled:           cmp.Or(boolVal(plugins, "enabled"), true),
	}
	if _, ok := raw["show_thoughts"]; ok {
		out.ShowThoughts = boolVal(raw, "show_thoughts")
	}
	if _, ok := sandbox["require"]; ok {
		out.SandboxRequire = boolVal(sandbox, "require")
	}
	if _, ok := web["fetch_enabled"]; ok {
		out.WebFetchEnabled = boolVal(web, "fetch_enabled")
	}
	if _, ok := web["browser_max_sessions"]; ok {
		out.WebBrowserMaxSessions = intVal(web, "browser_max_sessions")
	}
	if _, ok := web["browser_enabled"]; ok {
		out.WebBrowserEnabled = boolVal(web, "browser_enabled")
	}
	if _, ok := web["browser_headed"]; ok {
		out.WebBrowserHeaded = boolVal(web, "browser_headed")
	}
	if _, ok := web["browser_persist_profile"]; ok {
		out.WebBrowserPersistProfile = boolVal(web, "browser_persist_profile")
	}
	if _, ok := plugins["enabled"]; ok {
		out.PluginsEnabled = boolVal(plugins, "enabled")
	}
	if out.Allow == nil {
		out.Allow = []string{}
	}
	if out.Ask == nil {
		out.Ask = []string{}
	}
	if out.Deny == nil {
		out.Deny = []string{}
	}
	if _, ok := perm["protected_paths"]; !ok {
		out.ProtectedPaths = slices.Clone(defaultProtectedPaths)
	}
	if out.ProtectedPaths == nil {
		out.ProtectedPaths = []string{}
	}
	if out.WriteRoots == nil {
		out.WriteRoots = []string{}
	}
	return out, nil
}

// SaveSettings writes the editable runtime settings into config.json while
// preserving unrelated fields.
func (s *Store) SaveSettings(in RuntimeSettings) error {
	mode := strings.ToLower(strings.TrimSpace(in.PermissionsMode))
	switch mode {
	case "auto", "plan", "yolo":
	default:
		return errors.New("permission mode must be auto, plan, or yolo")
	}
	sandboxMode := strings.TrimSpace(in.SandboxMode)
	switch sandboxMode {
	case "off", "read-only", "workspace-write":
	default:
		return errors.New("sandbox mode must be off, read-only, or workspace-write")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := readObject(s.path)
	if err != nil {
		return err
	}
	permObj := maps.Clone(mapOrEmpty(raw["permissions"]))
	permObj["mode"] = mode
	permObj["allow"] = nonNil(in.Allow)
	permObj["ask"] = nonNil(in.Ask)
	permObj["deny"] = nonNil(in.Deny)
	permObj["protected_paths"] = nonNil(in.ProtectedPaths)
	permObj["allow_private_net"] = in.AllowPrivateNet
	raw["permissions"] = permObj

	sandboxObj := maps.Clone(mapOrEmpty(raw["sandbox"]))
	sandboxObj["mode"] = sandboxMode
	sandboxObj["require"] = in.SandboxRequire
	sandboxObj["no_network"] = in.SandboxNoNetwork
	sandboxObj["write_roots"] = nonNil(in.WriteRoots)
	raw["sandbox"] = sandboxObj

	agentObj := maps.Clone(mapOrEmpty(raw["agent"]))
	agentObj["max_turns"] = in.MaxTurns
	agentObj["turn_timeout_sec"] = in.TurnTimeoutSec
	agentObj["max_cost_usd"] = in.MaxCostUSD
	agentObj["compact_threshold"] = in.CompactThreshold
	agentObj["max_parallel_agents"] = in.MaxParallelAgents
	agentObj["max_subagent_depth"] = in.MaxSubagentDepth
	agentObj["max_parallel_tools"] = in.MaxParallelTools
	raw["agent"] = agentObj
	raw["show_thoughts"] = in.ShowThoughts
	web, _ := raw["web"].(map[string]any)
	if web == nil {
		web = map[string]any{}
	}
	web["fetch_enabled"] = in.WebFetchEnabled
	web["search_provider"] = cmp.Or(strings.TrimSpace(in.WebSearchProvider), "duckduckgo")
	if in.WebBrowserMaxSessions < 0 {
		return errors.New("浏览器会话上限不能为负数")
	}
	web["browser_max_sessions"] = in.WebBrowserMaxSessions
	web["browser_enabled"] = in.WebBrowserEnabled
	web["browser_binary"] = strings.TrimSpace(in.WebBrowserBinary)
	web["browser_headed"] = in.WebBrowserHeaded
	web["browser_persist_profile"] = in.WebBrowserPersistProfile
	if p := strings.TrimSpace(in.WebBrowserProfileDir); p != "" {
		web["browser_profile_dir"] = p
	} else {
		delete(web, "browser_profile_dir")
	}
	if in.WebBrowserAutoConnect {
		web["browser_auto_connect"] = true
	} else {
		delete(web, "browser_auto_connect")
	}
	if cdp := strings.TrimSpace(in.WebBrowserCDP); cdp != "" {
		web["browser_cdp"] = cdp
	} else {
		delete(web, "browser_cdp")
	}
	raw["web"] = web
	plugins, _ := raw["plugins"].(map[string]any)
	if plugins == nil {
		plugins = map[string]any{}
	}
	plugins["enabled"] = in.PluginsEnabled
	raw["plugins"] = plugins
	return writeObject(s.path, raw)
}

func nonNil(v []string) []string {
	if v == nil {
		return []string{}
	}
	return v
}

type MCPServer struct {
	Name                string   `json:"name"`
	Enabled             bool     `json:"enabled"`
	Transport           string   `json:"transport"`
	Command             string   `json:"command"`
	Args                []string `json:"args"`
	URL                 string   `json:"url"`
	RequireConfirmation bool     `json:"requireConfirmation"`
	Deferred            bool     `json:"deferred"`
	Required            bool     `json:"required"`
	TimeoutSec          int      `json:"timeoutSec"`
	OAuth               bool     `json:"oauth,omitempty"`
	OAuthScopes         []string `json:"oauthScopes,omitempty"`
}

func mcpServersObject(raw map[string]any) map[string]any {
	m, _ := raw["mcp_servers"].(map[string]any)
	if m == nil {
		return map[string]any{}
	}
	return m
}

// MCPServers lists configured MCP servers (secrets like env/headers are not
// returned; the raw config editor can edit them).
func (s *Store) MCPServers() ([]MCPServer, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := readObject(s.path)
	if err != nil {
		return nil, err
	}
	servers := mcpServersObject(raw)
	names := make([]string, 0, len(servers))
	for name := range servers {
		names = append(names, name)
	}
	slices.Sort(names)
	out := make([]MCPServer, 0, len(names))
	for _, name := range names {
		entry, _ := servers[name].(map[string]any)
		out = append(out, mcpServerFromMap(name, entry))
	}
	return out, nil
}

func mcpServerFromMap(name string, entry map[string]any) MCPServer {
	args := []string{}
	if arr, ok := entry["args"].([]any); ok {
		for _, a := range arr {
			if s, ok := a.(string); ok {
				args = append(args, s)
			}
		}
	}
	oauth := false
	var scopes []string
	if oauthCfg, ok := entry["oauth"].(map[string]any); ok {
		oauth = boolVal(oauthCfg, "enabled")
		if arr, ok := oauthCfg["scopes"].([]any); ok {
			for _, sc := range arr {
				if str, ok := sc.(string); ok {
					scopes = append(scopes, str)
				}
			}
		}
	}
	return MCPServer{
		Name: name, Enabled: boolVal(entry, "enabled"), Transport: cmp.Or(stringVal(entry, "transport"), "stdio"),
		Command: stringVal(entry, "command"), Args: args, URL: stringVal(entry, "url"),
		RequireConfirmation: boolVal(entry, "require_confirmation"), Deferred: boolVal(entry, "deferred"),
		Required: boolVal(entry, "required"), TimeoutSec: intVal(entry, "timeout_sec"),
		OAuth: oauth, OAuthScopes: scopes,
	}
}

// SaveMCPServer creates or updates one MCP server, preserving env/headers/etc.
func (s *Store) SaveMCPServer(srv MCPServer) error {
	name := strings.TrimSpace(srv.Name)
	if !providerIDPattern.MatchString(name) {
		return errors.New("server name must use lowercase letters, numbers, dots, dashes or underscores")
	}
	transport := strings.ToLower(strings.TrimSpace(srv.Transport))
	if transport == "" {
		transport = "stdio"
	}
	switch transport {
	case "stdio", "http", "sse":
	default:
		return errors.New("transport must be stdio, http, or sse")
	}
	if transport == "stdio" && strings.TrimSpace(srv.Command) == "" {
		return errors.New("command is required for stdio MCP servers")
	}
	if transport != "stdio" {
		u, err := url.Parse(strings.TrimSpace(srv.URL))
		if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
			return errors.New("enter a valid http(s) URL")
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := readObject(s.path)
	if err != nil {
		return err
	}
	servers := mcpServersObject(raw)
	existing, _ := servers[name].(map[string]any)
	if existing == nil {
		existing = map[string]any{}
	}
	if srv.Required && !srv.Enabled {
		return errors.New("a required MCP server must stay enabled")
	}
	existing["enabled"] = srv.Enabled
	existing["transport"] = transport
	if transport == "stdio" {
		existing["command"] = strings.TrimSpace(srv.Command)
		existing["args"] = nonNil(srv.Args)
		delete(existing, "url")
	} else {
		existing["url"] = strings.TrimSpace(srv.URL)
		delete(existing, "command")
		delete(existing, "args")
	}
	if srv.RequireConfirmation {
		existing["require_confirmation"] = true
	} else {
		delete(existing, "require_confirmation")
	}
	if srv.Deferred {
		existing["deferred"] = true
	} else {
		delete(existing, "deferred")
	}
	if srv.Required {
		existing["required"] = true
	} else {
		delete(existing, "required")
	}
	if srv.TimeoutSec > 0 {
		existing["timeout_sec"] = srv.TimeoutSec
	} else {
		delete(existing, "timeout_sec")
	}
	if transport != "stdio" {
		if srv.OAuth {
			oauthCfg, _ := existing["oauth"].(map[string]any)
			if oauthCfg == nil {
				oauthCfg = map[string]any{}
			}
			oauthCfg["enabled"] = true
			if len(srv.OAuthScopes) > 0 {
				oauthCfg["scopes"] = srv.OAuthScopes
			} else {
				delete(oauthCfg, "scopes")
			}
			existing["oauth"] = oauthCfg
		} else if oauthCfg, ok := existing["oauth"].(map[string]any); ok {
			delete(oauthCfg, "enabled")
			if len(oauthCfg) == 0 {
				delete(existing, "oauth")
			} else {
				existing["oauth"] = oauthCfg
			}
		}
	}
	servers[name] = existing
	raw["mcp_servers"] = servers
	return writeObject(s.path, raw)
}

func (s *Store) DeleteMCPServer(name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := readObject(s.path)
	if err != nil {
		return err
	}
	servers := mcpServersObject(raw)
	if _, ok := servers[name]; !ok {
		return errors.New("MCP server not found")
	}
	delete(servers, name)
	raw["mcp_servers"] = servers
	return writeObject(s.path, raw)
}

func (s *Store) RawConfig() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		data, err = json.MarshalIndent(map[string]any{
			"default_provider": "deepseek",
			"profiles":         map[string]any{},
		}, "", "  ")
		data = append(data, '\n')
		return string(data), err
	}
	return string(data), err
}

func (s *Store) SaveRawConfig(text string) error {
	var probe map[string]any
	if err := json.Unmarshal([]byte(text), &probe); err != nil {
		return fmt.Errorf("invalid JSON: %w", err)
	}
	if probe == nil {
		return errors.New("config must be a JSON object")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := json.MarshalIndent(probe, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return writeAtomic(s.path, data, 0o600)
}

// DisabledSkills reads config.json's disabled_skills list.
func (s *Store) DisabledSkills() ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := readObject(s.path)
	if err != nil {
		return nil, err
	}
	return sliceStrings(raw["disabled_skills"]), nil
}

// ConfiguredSkillsDirs reads config.json's skills_dirs list.
func (s *Store) ConfiguredSkillsDirs() ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := readObject(s.path)
	if err != nil {
		return nil, err
	}
	return sliceStrings(raw["skills_dirs"]), nil
}

// SetSkillEnabled toggles a skill name in config.json's disabled_skills list
// without deleting its directory from disk.
func (s *Store) SetSkillEnabled(name string, enabled bool) ([]string, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return nil, errors.New("skill name is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := readObject(s.path)
	if err != nil {
		return nil, err
	}
	current := sliceStrings(raw["disabled_skills"])
	next := make([]string, 0, len(current)+1)
	for _, entry := range current {
		if strings.EqualFold(strings.TrimSpace(entry), trimmed) {
			continue
		}
		if e := strings.TrimSpace(entry); e != "" {
			next = append(next, e)
		}
	}
	if !enabled {
		next = append(next, trimmed)
	}
	slices.Sort(next)
	if len(next) == 0 {
		delete(raw, "disabled_skills")
	} else {
		raw["disabled_skills"] = next
	}
	if err := writeObject(s.path, raw); err != nil {
		return nil, err
	}
	return next, nil
}
