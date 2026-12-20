package desktop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/zhimoe/mote-bench/internal/moteconfig"
)

func TestBrowserProfileRemovalGuard(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)

	for _, bad := range []string{"", "/", home, filepath.Join(home, ".config", "mote"), filepath.Join(home, ".ssh"), filepath.Join(home, "random-dir")} {
		if !isUnsafeProfileRemovalTarget(bad, "") {
			t.Errorf("expected unsafe removal target for %q", bad)
		}
	}
	if isUnsafeProfileRemovalTarget(filepath.Join(home, ".local", "share", "mote", "browser-profile"), "") {
		t.Error("expected default browser-profile path to be safe to clear")
	}
	custom := filepath.Join(home, "my-sso-chrome")
	if isUnsafeProfileRemovalTarget(custom, custom) {
		t.Error("expected explicit custom browser profile path to be safe to clear")
	}
}

func TestPreviewAttachmentKinds(t *testing.T) {
	svg, err := previewAttachment("chart.svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>`))
	if err != nil || svg.Kind != "svg" || svg.Text == "" || !strings.HasPrefix(svg.DataURL, "data:image/svg+xml;base64,") {
		t.Fatalf("svg preview = %+v %v", svg, err)
	}
	mmd, err := previewAttachment("flow.mmd", []byte("flowchart LR\nA-->B\n"))
	if err != nil || mmd.Kind != "mermaid" || !strings.Contains(mmd.Text, "A-->B") {
		t.Fatalf("mermaid preview = %+v %v", mmd, err)
	}
	fixture := filepath.Join("..", "..", "desktop-eval", "fixtures", "sample.xlsx")
	if raw, rerr := os.ReadFile(fixture); rerr == nil {
		xlsx, err := previewAttachment("sample.xlsx", raw)
		if err != nil || xlsx.Kind != "spreadsheet" || len(xlsx.Sheets) == 0 {
			t.Fatalf("xlsx preview = %+v %v", xlsx, err)
		}
	}
}

func TestScanAndImportClaudeSkillsAndToggle(t *testing.T) {
	tmp := t.TempDir()
	cfgDir := filepath.Join(tmp, "mote-config")
	dataDir := filepath.Join(tmp, "mote-data")
	claudeDir := filepath.Join(tmp, "claude-skills")
	t.Setenv("MOTE_CONFIG_DIR", cfgDir)
	t.Setenv("MOTE_DATA_DIR", dataDir)
	t.Setenv("MOTE_CLAUDE_SKILLS_DIR", claudeDir)

	store, err := moteconfig.Open()
	if err != nil {
		t.Fatal(err)
	}
	d := &Desktop{config: store, dataDir: dataDir}

	// Create a regular skill and a symlinked skill in fake ~/.claude/skills.
	writeSkill := func(root, folder, name, desc, body string) {
		t.Helper()
		dir := filepath.Join(root, folder)
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
		content := "---\nname: " + name + "\ndescription: " + desc + "\n---\n\n" + body + "\n"
		if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	writeSkill(claudeDir, "alpha", "alpha", "Alpha desc", "Alpha body")
	extTarget := filepath.Join(tmp, "external-beta")
	writeSkill(extTarget, "beta", "beta", "Beta desc", "Beta body")
	if err := os.Symlink(filepath.Join(extTarget, "beta"), filepath.Join(claudeDir, "beta")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	// Pre-seed conflicting alpha skill in ~/.config/mote/skills.
	writeSkill(filepath.Join(cfgDir, "skills"), "alpha", "alpha", "Old alpha", "Old body")

	items, err := d.ScanClaudeSkills()
	if err != nil || len(items) != 2 {
		t.Fatalf("ScanClaudeSkills = %+v %v", items, err)
	}
	if !items[0].Exists || items[0].Name != "alpha" || items[1].Exists || items[1].Name != "beta" {
		t.Fatalf("unexpected scan conflict flags: %+v", items)
	}

	// Without overwrite, alpha is skipped and beta is imported.
	res, err := d.ImportClaudeSkills(t.Context(), "", []string{"alpha", "beta"}, false)
	if err != nil || len(res.Imported) != 1 || res.Imported[0] != "beta" || len(res.Skipped) != 1 || res.Skipped[0] != "alpha" {
		t.Fatalf("import no-overwrite = %+v %v", res, err)
	}
	if data, _ := os.ReadFile(filepath.Join(cfgDir, "skills", "alpha", "SKILL.md")); !strings.Contains(string(data), "Old body") {
		t.Fatalf("alpha should not be overwritten: %s", data)
	}

	// With overwrite, alpha is replaced.
	res2, err := d.ImportClaudeSkills(t.Context(), "", []string{"alpha"}, true)
	if err != nil || len(res2.Imported) != 1 || res2.Imported[0] != "alpha" {
		t.Fatalf("import overwrite = %+v %v", res2, err)
	}
	if data, _ := os.ReadFile(filepath.Join(cfgDir, "skills", "alpha", "SKILL.md")); !strings.Contains(string(data), "Alpha body") {
		t.Fatalf("alpha should be overwritten: %s", data)
	}

	// Toggle alpha off: stays visible in library with Enabled=false and stays on disk.
	lib, err := d.SetSkillEnabled(t.Context(), "", "alpha", false)
	if err != nil {
		t.Fatalf("SetSkillEnabled: %v", err)
	}
	foundOff := false
	for _, sk := range lib.Skills {
		if sk.Name == "alpha" {
			foundOff = true
			if sk.Enabled || sk.Loaded {
				t.Fatalf("expected alpha disabled & unloaded: %+v", sk)
			}
		}
	}
	if !foundOff {
		t.Fatalf("disabled skill disappeared from SkillsLibrary: %+v", lib.Skills)
	}
}
