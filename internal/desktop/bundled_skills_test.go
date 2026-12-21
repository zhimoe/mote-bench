package desktop

import (
	"os"
	"path/filepath"
	"testing"
)

func TestBundledSkillsUpgrade(t *testing.T) {
	root := t.TempDir()
	cfg := t.TempDir()
	t.Setenv("MOTE_CONFIG_DIR", cfg)
	d := Desktop{dataDir: t.TempDir()}
	write := func(dir, name, body string) {
		t.Helper()
		if err := writeFileAtomic(filepath.Join(dir, "skills", name, "SKILL.md"), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	check := func(name, want string) {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(cfg, "skills", name, "SKILL.md"))
		if want == "" && os.IsNotExist(err) {
			return
		}
		if err != nil || string(b) != want {
			t.Fatalf("%s: %q %v", name, b, err)
		}
	}
	if err := os.WriteFile(filepath.Join(d.dataDir, ".bundled-skills-v2"), []byte("1"), 0600); err != nil {
		t.Fatal(err)
	}
	write(cfg, "web-ui-verify", "my edits")
	install := func() {
		t.Helper()
		if err := d.InstallBundledSkills(root); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"web-ui-verify", "browser-sop-creator", "browser-automation", "fresh"} {
		write(root, name, "v1")
	}
	install()
	check("web-ui-verify", "my edits")
	check("browser-sop-creator", "")
	check("browser-automation", "v1")
	write(root, "browser-automation", "v2")
	if err := os.RemoveAll(filepath.Join(cfg, "skills", "fresh")); err != nil {
		t.Fatal(err)
	}
	write(root, "fresh", "v2")
	install()
	check("browser-automation", "v2")
	check("fresh", "")
	write(cfg, "browser-automation", "local")
	write(root, "browser-automation", "v3")
	install()
	check("browser-automation", "local")
}
