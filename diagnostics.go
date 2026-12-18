package main

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"os"
	"runtime"
	"strings"
	"time"

	"github.com/egoist/mygo"

	"github.com/zhimoe/mote-bench/internal/moteconfig"
	"github.com/zhimoe/mote-bench/internal/process"
)

// Diagnostics is intentionally allowlisted. Never include raw environment,
// credentials, transcripts, or stderr in the exported support bundle.
type Diagnostics struct {
	OS                 string `json:"os"`
	Git                string `json:"git"`
	Mote               string `json:"mote"`
	MoteSource         string `json:"moteSource"`
	MoteError          string `json:"moteError,omitempty"`
	Provider           string `json:"provider"`
	Model              string `json:"model"`
	APIKeyConfigured   bool   `json:"apiKeyConfigured"`
	ApprovalMode       string `json:"approvalMode"`
	SandboxMode        string `json:"sandboxMode"`
	SandboxAvailable   bool   `json:"sandboxAvailable"`
	ActiveTools        int    `json:"activeTools"`
	DeferredTools      int    `json:"deferredTools"`
	Skills             int    `json:"skills"`
	Plugins            int    `json:"plugins"`
	MCPServers         int    `json:"mcpServers"`
	Models             int    `json:"models"`
	Chrome             bool   `json:"chrome"`
	Workspace          string `json:"workspace,omitempty"`
	WorkspaceTrusted   bool   `json:"workspaceTrusted"`
	ConfigPath         string `json:"configPath"`
	ConfigDir          string `json:"configDir"`
	DataDir            string `json:"dataDir"`
	BundledRuntime     bool   `json:"bundledRuntime"`
	BundledVersion     string `json:"bundledVersion,omitempty"`
	Updates            bool   `json:"updates"`
	ServerError        string `json:"serverError,omitempty"`
	ActiveWorkspaces   int    `json:"activeWorkspaces"`
}

func (d *Desktop) Diagnostics(ctx context.Context, dir string) Diagnostics {
	version := func(name string) string {
		if name == "" {
			return ""
		}
		child, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		out, err := process.Command(child, name, "--version").Output()
		if err != nil {
			return ""
		}
		v := strings.TrimSpace(string(out))
		if len(v) > 120 || strings.ContainsAny(v, "/\\\n") {
			return ""
		}
		return v
	}
	state := d.MoteStatus(ctx, dir)
	settings, _ := d.config.ReadSettings()
	providers, _ := d.config.Providers()
	out := Diagnostics{
		OS: runtime.GOOS + "/" + runtime.GOARCH, Git: version("git"),
		Mote: state.Version, MoteSource: state.Source, MoteError: state.Error,
		Provider: settings.DefaultProvider, Model: "", APIKeyConfigured: false,
		ApprovalMode: settings.PermissionsMode, SandboxMode: settings.SandboxMode,
		Models: len(providers.Providers), Skills: 0,
		Chrome: state.Chrome != "", Workspace: dir,
		ConfigPath: moteconfig.ConfigPath(), ConfigDir: moteconfig.ConfigDir(), DataDir: moteconfig.DataDir(),
		BundledRuntime: state.BundledVersion != "", BundledVersion: state.BundledVersion,
		Updates: mygo.Updater.Enabled(), ServerError: state.ServerError,
		ActiveWorkspaces: len(state.ActiveWorkspaces),
	}
	for _, p := range providers.Providers {
		if p.ID == settings.DefaultProvider {
			out.Provider = p.ID
			out.Model = p.Model
			out.APIKeyConfigured = p.Configured
			if p.Keyless {
				out.APIKeyConfigured = true
			}
		}
	}
	if state.Doctor != nil {
		out.Provider = state.Doctor.Provider
		out.Model = state.Doctor.Model
		out.APIKeyConfigured = state.Doctor.APIKeyConfigured
		out.ApprovalMode = state.Doctor.ApprovalMode
		if mode, ok := state.Doctor.Sandbox["mode"].(string); ok && mode != "" {
			out.SandboxMode = mode
		}
		out.SandboxAvailable, _ = state.Doctor.Sandbox["available"].(bool)
		out.ActiveTools = state.Doctor.ActiveTools
		out.DeferredTools = state.Doctor.DeferredTools
		out.Skills = state.Doctor.SkillsCount
		out.Plugins = len(state.Doctor.Plugins)
		out.MCPServers = len(state.Doctor.MCPServers)
		out.WorkspaceTrusted = state.Doctor.TrustedWorkspace
	} else if dir != "" {
		out.WorkspaceTrusted = d.folders.Trusted(dir)
	}
	return out
}

func (d *Desktop) ExportDiagnostics(ctx context.Context, dir string) (string, error) {
	path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: mygo.CallerWindow(ctx), DefaultPath: "mote-bench-diagnostics.zip"})
	if err != nil || path == "" {
		return "", err
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return "", err
	}
	z := zip.NewWriter(f)
	write := func(name string, value any) error {
		w, err := z.Create(name)
		if err != nil {
			return err
		}
		enc := json.NewEncoder(w)
		enc.SetIndent("", "  ")
		return enc.Encode(value)
	}
	err = write("diagnostics.json", d.Diagnostics(ctx, dir))
	if err == nil {
		state := d.MoteStatus(ctx, dir)
		err = write("runtime.json", map[string]any{
			"available": state.Available, "version": state.Version, "source": state.Source,
			"bundledVersion": state.BundledVersion, "archive": state.Archive,
			"serverRunning": state.ServerRunning, "capabilities": state.Capabilities, "doctor": state.Doctor,
		})
	}
	if err == nil {
		settings, _ := d.config.ReadSettings()
		err = write("settings-summary.json", settings)
	}
	return path, errors.Join(err, z.Close(), f.Close())
}

func (d *Desktop) CheckUpdate(ctx context.Context, expected string) (string, error) {
	if !mygo.Updater.Enabled() {
		return "", errors.New("signed update feed is not configured for this build")
	}
	update, err := mygo.Updater.Check(ctx)
	if err != nil || update == nil {
		return "", err
	}
	if expected != "" {
		if expected != update.Version {
			return "", errors.New("update changed, check again")
		}
		if err := update.Install(ctx, nil); err != nil {
			return "", err
		}
		d.Relaunch()
	}
	return update.Version, nil
}
