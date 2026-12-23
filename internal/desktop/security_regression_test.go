package desktop

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/zhimoe/mote-bench/internal/audit"
	"github.com/zhimoe/mote-bench/internal/moteconfig"
	"github.com/zhimoe/mote-bench/internal/terminal"
	"github.com/zhimoe/mote-bench/internal/workspace"
)

func TestDesktopSecurityAndErrorPropagation(t *testing.T) {
	cfgDir := t.TempDir()
	t.Setenv("MOTE_CONFIG_DIR", cfgDir)
	dataDir := t.TempDir()

	folders, err := workspace.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	wsDir := t.TempDir()
	if _, err := folders.AddTrusted(wsDir); err != nil {
		t.Fatal(err)
	}
	cfgStore, err := moteconfig.Open()
	if err != nil {
		t.Fatal(err)
	}
	aud := audit.Open(dataDir)
	d := &Desktop{
		dataDir:   dataDir,
		audit:     aud,
		config:    cfgStore,
		folders:   folders,
		terminals: terminal.NewManager(nil, nil),
	}
	defer d.terminals.CloseAll()

	// SaveSettings / SaveRawConfig / SaveProvider must propagate validation errors.
	if _, err := d.SaveSettings(moteconfig.RuntimeSettings{PermissionsMode: "bogus", SandboxMode: "workspace-write"}); err == nil {
		t.Fatal("SaveSettings swallowed invalid permission mode error")
	}
	if _, err := d.SaveRawConfig("{not valid json"); err == nil {
		t.Fatal("SaveRawConfig swallowed invalid JSON error")
	}
	if _, err := d.SaveProvider(moteconfig.ProviderInput{ID: "bad id!"}); err == nil {
		t.Fatal("SaveProvider swallowed invalid provider ID error")
	}

	// OpenPath must reject files and directories outside allowed roots.
	outsideDir := t.TempDir()
	outsideFile := filepath.Join(outsideDir, "evil.sh")
	if err := os.WriteFile(outsideFile, []byte("#!/bin/sh\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := d.OpenPath(outsideFile); err == nil {
		t.Fatal("OpenPath accepted an executable file")
	}
	if err := d.OpenPath(outsideDir); err == nil {
		t.Fatal("OpenPath accepted a directory outside allowlist")
	}

	// SaveGlobalRules must refuse writing when agent.system_prompt_file escapes ConfigDir.
	outsideRules := filepath.Join(outsideDir, "pwned.md")
	if err := os.WriteFile(filepath.Join(cfgDir, "config.json"), []byte(`{"agent":{"system_prompt_file":`+`"`+filepath.ToSlash(outsideRules)+`"`+`}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := d.SaveGlobalRules(t.Context(), "rules"); err == nil {
		t.Fatal("SaveGlobalRules wrote outside Mote config directory")
	}
	if _, err := os.Stat(outsideRules); !os.IsNotExist(err) {
		t.Fatal("SaveGlobalRules created file outside config dir")
	}

	// TerminalOpen must reject unregistered workspaces.
	if _, err := d.TerminalOpen(outsideDir, 80, 24); err == nil {
		t.Fatal("TerminalOpen accepted an unregistered directory")
	}

	// SetModel failure must be recorded in audit log with Outcome == "error".
	if _, err := d.SetModel(t.Context(), outsideDir, "s1", "openai", "gpt-5"); err == nil {
		t.Fatal("SetModel accepted an unregistered directory")
	}
	page, err := aud.Query(audit.Filter{Search: "model.set"})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Entries) == 0 || page.Entries[0].Outcome != "error" {
		t.Fatalf("audit entries for failed SetModel = %+v, want outcome=error", page.Entries)
	}
}
