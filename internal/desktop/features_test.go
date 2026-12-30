package desktop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/zhimoe/mote-bench/internal/moteconfig"
	"github.com/zhimoe/mote-bench/internal/workspace"
)

func TestMemoriesSyncIntoGlobalRules(t *testing.T) {
	cfgDir := filepath.Join(t.TempDir(), "config")
	t.Setenv("MOTE_CONFIG_DIR", cfgDir)
	cfg, err := moteconfig.Open()
	if err != nil {
		t.Fatal(err)
	}
	store, err := workspace.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	d := &Desktop{folders: store, config: cfg}
	if err := d.SaveGlobalRules(t.Context(), "# 全局规则\n\n保持简洁。\n"); err != nil {
		t.Fatal(err)
	}
	mem, err := d.SaveMemory(Memory{Text: "提交前运行测试", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(cfgDir, "AGENTS.md"))
	if err != nil {
		t.Fatal(err)
	}
	text := string(raw)
	if !strings.Contains(text, "保持简洁") || !strings.Contains(text, memoriesStartMarker) || !strings.Contains(text, "- 提交前运行测试") {
		t.Fatalf("rules file = %q", text)
	}
	state, err := d.RulesState(t.Context(), "")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(state.GlobalContent, memoriesStartMarker) || !strings.Contains(state.GlobalContent, "保持简洁") {
		t.Fatalf("GlobalContent should exclude managed memories block: %q", state.GlobalContent)
	}
	if err := d.SaveGlobalRules(t.Context(), state.GlobalContent+"\n新增规则。\n"); err != nil {
		t.Fatal(err)
	}
	raw, _ = os.ReadFile(filepath.Join(cfgDir, "AGENTS.md"))
	if !strings.Contains(string(raw), "- 提交前运行测试") || !strings.Contains(string(raw), "新增规则") {
		t.Fatalf("rules after save = %q", raw)
	}
	if err := d.DeleteMemory(mem.ID); err != nil {
		t.Fatal(err)
	}
	raw, _ = os.ReadFile(filepath.Join(cfgDir, "AGENTS.md"))
	if strings.Contains(string(raw), memoriesStartMarker) || strings.Contains(string(raw), "提交前运行测试") {
		t.Fatalf("memories still present after delete: %q", raw)
	}
}

func TestProjectMemoriesIsolationAndWorktreeSharing(t *testing.T) {
	cfgDir := filepath.Join(t.TempDir(), "config")
	t.Setenv("MOTE_CONFIG_DIR", cfgDir)
	cfg, err := moteconfig.Open()
	if err != nil {
		t.Fatal(err)
	}
	store, err := workspace.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	d := &Desktop{folders: store, config: cfg}

	base := t.TempDir()
	repoA := filepath.Join(base, "repo-a")
	repoAWT := filepath.Join(base, "repo-a-wt")
	repoB := filepath.Join(base, "repo-b")
	if err := os.MkdirAll(filepath.Join(repoA, ".git", "worktrees", "wt1"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repoA, ".git", "worktrees", "wt1", "commondir"), []byte("../..\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(repoAWT, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repoAWT, ".git"), []byte("gitdir: "+filepath.Join(repoA, ".git", "worktrees", "wt1")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(repoB, ".git"), 0o755); err != nil {
		t.Fatal(err)
	}

	saved, err := d.SaveProjectMemory(repoA, Memory{Text: "构建前必须生成前端资源", Category: "workflow", Importance: 3, Enabled: true})
	if err != nil {
		t.Fatalf("SaveProjectMemory: %v", err)
	}
	if _, err := d.SaveProjectMemory(repoA, Memory{Text: "password=hunter2", Enabled: true}); err == nil {
		t.Fatal("expected secret-like project memory to be rejected")
	}

	wtList, err := d.ProjectMemories(repoAWT)
	if err != nil || len(wtList) != 1 || wtList[0].ID != saved.ID {
		t.Fatalf("expected worktree to share project memory: list=%+v err=%v", wtList, err)
	}
	bList, err := d.ProjectMemories(repoB)
	if err != nil || len(bList) != 0 {
		t.Fatalf("expected repoB project memories to be isolated: list=%+v err=%v", bList, err)
	}
	globalList, err := d.Memories()
	if err != nil || len(globalList) != 0 {
		t.Fatalf("expected global memories untouched: list=%+v err=%v", globalList, err)
	}
	if err := d.DeleteProjectMemory(repoAWT, saved.ID); err != nil {
		t.Fatalf("DeleteProjectMemory: %v", err)
	}
	if rem, _ := d.ProjectMemories(repoA); len(rem) != 0 {
		t.Fatalf("expected 0 project memories after delete, got %+v", rem)
	}
}

func TestCustomCommandCRUD(t *testing.T) {
	cfgDir := filepath.Join(t.TempDir(), "config")
	t.Setenv("MOTE_CONFIG_DIR", cfgDir)
	store, err := workspace.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	repo := gitRepository(t)
	parent, err := store.Add(repo)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SetTrusted(parent.Directory, true); err != nil {
		t.Fatal(err)
	}
	d := &Desktop{folders: store}
	saved, err := d.SaveCustomCommand(t.Context(), parent.Directory, "workspace", "review", "审查更改", "检查未提交更改")
	if err != nil {
		t.Fatal(err)
	}
	if saved.Scope != "workspace" || !saved.Editable {
		t.Fatalf("saved = %+v", saved)
	}
	list, err := d.CustomCommands(t.Context(), parent.Directory)
	if err != nil || len(list) != 1 || list[0].Name != "review" || !strings.Contains(list[0].Content, "检查未提交更改") {
		t.Fatalf("CustomCommands = %+v, %v", list, err)
	}
	if err := d.DeleteCustomCommand(t.Context(), parent.Directory, "workspace", "review"); err != nil {
		t.Fatal(err)
	}
	list, _ = d.CustomCommands(t.Context(), parent.Directory)
	if len(list) != 0 {
		t.Fatalf("commands after delete = %+v", list)
	}
}
