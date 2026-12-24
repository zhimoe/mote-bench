package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo"

	"github.com/zhimoe/mote-bench/internal/desktop"
	"github.com/zhimoe/mote-bench/internal/workspace"
)

// TestMain keeps the MyGo event loop on the main OS thread. Opt in on a
// desktop with no other MoteBench instance running:
//
//	MYGO_E2E=1 go test -run TestDesktopE2E -count=1 .
func TestMain(m *testing.M) {
	if os.Getenv("MYGO_E2E") != "1" {
		os.Exit(m.Run())
	}
	// The compiled eval binary lives outside go-build, so point MyGo at the
	// repository resources directory the way `go run` and `go test` do.
	if wd, err := os.Getwd(); err == nil {
		res := filepath.Join(wd, "resources")
		if info, statErr := os.Stat(res); statErr == nil && info.IsDir() {
			mygo.App.SetPath(mygo.PathResources, res)
		}
	}
	code := make(chan int, 1)
	mygo.App.WhenReady(func() {
		go func() {
			code <- m.Run()
			mygo.App.Quit()
		}()
	})
	dir, err := os.MkdirTemp("", "mote-bench-e2e-")
	if err != nil {
		panic(err)
	}
	check := func(err error) {
		if err != nil {
			panic(err)
		}
	}
	scenario := os.Getenv("DESKTOP_EVAL_CASE")
	if scenario == "resume" {
		// Reuse only a retained test fixture. Never auto-remove an input directory.
		check(os.Remove(dir))
		dir = os.Getenv("DESKTOP_EVAL_RESUME")
		marker, err := os.ReadFile(filepath.Join(dir, ".desktop-eval"))
		check(err)
		if string(marker) != "interrupted" {
			panic("invalid resume fixture")
		}
	}
	if scenario == "interrupt" {
		check(os.WriteFile(filepath.Join(dir, ".desktop-eval"), []byte("interrupted"), 0600))
	}
	cfgDir := filepath.Join(dir, "config")
	dataDir := filepath.Join(dir, "mote-data")
	check(os.MkdirAll(cfgDir, 0o700))
	check(os.MkdirAll(dataDir, 0o700))
	check(os.Setenv("MOTE_BENCH_DATA_DIR", filepath.Join(dir, "app")))
	check(os.Setenv("MOTE_CONFIG_DIR", cfgDir))
	check(os.Setenv("MOTE_DATA_DIR", dataDir))
	check(os.Setenv("MOCK_MODEL_KEY", "test-key"))
	// Keep Claude skill scanning isolated from the developer machine.
	check(os.Setenv("MOTE_CLAUDE_SKILLS_DIR", filepath.Join(dir, "claude-skills")))
	if scenario == "skills" {
		for _, skill := range []struct{ dir, name, desc, body string }{
			{"claude-import", "claude-import", "Imported from Claude Code", "Claude import body"},
			{"code-review", "code-review", "Conflicting Claude copy", "Conflicting body"},
		} {
			skillDir := filepath.Join(dir, "claude-skills", skill.dir)
			check(os.MkdirAll(skillDir, 0o700))
			content := "---\nname: " + skill.name + "\ndescription: " + skill.desc + "\n---\n\n" + skill.body + "\n"
			check(os.WriteFile(filepath.Join(skillDir, "SKILL.md"), []byte(content), 0o600))
		}
	}
	if os.Getenv("MOTE_E2E_BUNDLED") == "1" {
		check(os.Unsetenv("MOTE_BENCH_MOTE"))
	} else {
		bin := integrationMoteBinForE2E()
		if bin == "" {
			fmt.Fprintln(os.Stderr, "E2E: no mote binary found; set MOTE_BENCH_MOTE")
			os.Exit(1)
		}
		check(os.Setenv("MOTE_BENCH_MOTE", bin))
	}

	mock := desktopEvalServer(scenario)
	cfg := map[string]any{
		"default_provider": "mock",
		"profiles": map[string]any{
			"mock": map[string]any{
				"provider": "openai", "base_url": mock.URL + "/v1", "model": "mock-model",
				"api_key_env": "MOCK_MODEL_KEY", "max_tokens": 1024, "context_window": 128000,
			},
		},
		"permissions": map[string]any{"mode": "auto", "allow": []string{"publish_artifact"}, "ask": []string{"run_command(echo approved-ok)"}, "deny": []string{}, "protected_paths": []string{}},
		"sandbox":     map[string]any{"mode": "workspace-write", "require": true},
		"plugins":     map[string]any{"enabled": false},
	}
	if scenario == "setup" {
		delete(cfg, "profiles")
		delete(cfg, "default_provider")
		check(os.Setenv("EVAL_MODEL_URL", mock.URL+"/v1"))
	}
	raw, _ := json.MarshalIndent(cfg, "", "  ")
	check(os.WriteFile(filepath.Join(cfgDir, "config.json"), raw, 0o600))

	ws := filepath.Join(dir, "demo")
	check(os.MkdirAll(filepath.Join(ws, "src"), 0o700))
	check(os.Setenv("EVAL_WORKSPACE", ws))
	if scenario != "resume" {
		check(os.WriteFile(filepath.Join(ws, "README.md"), []byte("# E2E workspace\n\nThis is the real desktop flow.\n"), 0o600))
		check(os.WriteFile(filepath.Join(ws, "src", "main.go"), []byte("package main\n\nfunc main() { println(\"hello\") }\n"), 0o600))
		check(os.WriteFile(filepath.Join(ws, "AGENTS.md"), []byte("# Rules\nBe precise.\n"), 0o600))
		for _, args := range [][]string{{"init", "-q"}, {"config", "user.email", "t@example.invalid"}, {"config", "user.name", "E2E"}, {"add", "."}, {"commit", "-q", "-m", "initial"}} {
			cmd := exec.Command("git", append([]string{"-C", ws}, args...)...)
			if out, err := cmd.CombinedOutput(); err != nil {
				panic(string(out) + err.Error())
			}
		}
	}
	store, err := workspace.Open(filepath.Join(dir, "app"))
	check(err)
	folder, err := store.Add(ws)
	check(err)
	check(store.SetTrusted(folder.Directory, true))
	if scenario == "parallel" {
		other := filepath.Join(dir, "普通 文件夹")
		check(os.MkdirAll(other, 0700))
		_, err := store.AddTrusted(other)
		check(err)
	}
	opts := desktop.Options{Session: mygo.NewEphemeralSession()}
	if scenario == "artifact" {
		opts.SaveArtifactDialog = func(opts mygo.SaveDialogOptions) (string, error) {
			return filepath.Join(dir, "saved-"+filepath.Base(opts.DefaultPath)), nil
		}
	}
	check(os.WriteFile(filepath.Join(dir, "app", "preferences.json"), []byte(`{"language":"zh-CN"}`), 0o600))

	runDesktop(opts)
	mock.Close()
	if scenario != "resume" && os.Getenv("MOTE_E2E_KEEP") != "1" {
		_ = os.RemoveAll(dir)
	} else {
		fmt.Println("kept", dir)
	}
	select {
	case status := <-code:
		os.Exit(status)
	default:
		os.Exit(1)
	}
}

func integrationMoteBinForE2E() string {
	candidates := []string{os.Getenv("MOTE_BENCH_MOTE"), filepath.Join("..", "mote", "bin", "mote")}
	for _, c := range candidates {
		if c == "" {
			continue
		}
		if abs, err := filepath.Abs(c); err == nil {
			if info, err := os.Stat(abs); err == nil && !info.IsDir() {
				return abs
			}
		}
	}
	return ""
}

func TestDesktopE2E(t *testing.T) {
	if os.Getenv("MYGO_E2E") != "1" {
		t.Skip("requires desktop")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 90*time.Second)
	defer cancel()
	var page *mygo.Page
	wait := func(expr string, what string) {
		t.Helper()
		for deadline := time.Now().Add(12 * time.Second); time.Now().Before(deadline) && ctx.Err() == nil; {
			if page == nil {
				if windows := mygo.Windows(); len(windows) > 0 {
					page = windows[0].Page()
				}
			}
			if page != nil {
				if v, err := page.EvalContext(ctx, expr); err == nil && v == true {
					return
				}
			}
			time.Sleep(150 * time.Millisecond)
		}
		if page != nil {
			if text, err := page.EvalContext(ctx, `document.body.innerText`); err == nil {
				t.Logf("page text: %v", text)
			}
			if html, err := page.EvalContext(ctx, `document.body.innerHTML.slice(0,2000)`); err == nil {
				t.Logf("page html: %v", html)
			}
		}
		t.Fatal("timed out waiting for", what)
	}
	eval := func(js string) {
		t.Helper()
		if runtime.GOOS != "darwin" {
			js = strings.ReplaceAll(js, "metaKey: true", "ctrlKey: true")
		}
		if _, err := page.EvalContext(ctx, js); err != nil {
			t.Fatal(err)
		}
	}
	outputDir := os.Getenv("DESKTOP_EVAL_OUTPUT")
	screenshot := func(name string) {
		if outputDir == "" {
			return
		}
		t.Helper()
		wins := mygo.Windows()
		if len(wins) == 0 {
			return
		}
		png, err := wins[0].CapturePage()
		if err != nil {
			t.Logf("capture %s: %v", name, err)
			return
		}
		_ = os.MkdirAll(outputDir, 0o755)
		_ = os.WriteFile(filepath.Join(outputDir, "e2e-"+name+".png"), png, 0o644)
	}

	t.Cleanup(func() {
		if t.Failed() {
			screenshot("failure-" + filepath.Base(os.Getenv("DESKTOP_EVAL_CASE")))
		}
	})
	wait(`!!document.querySelector('.composer .composer-input')`, "composer")
	wait(`document.body.innerText.includes("demo")`, "workspace name in sidebar")
	wait(`!!document.querySelector('.draft-hero')`, "welcome draft hero")
	if name := os.Getenv("DESKTOP_EVAL_CASE"); name != "" && name != "smoke" {
		runDesktopCase(t, name, eval, wait)
		if name == "interrupt" {
			win := mygo.Windows()[0]
			win.Close()
			for until := time.Now().Add(3 * time.Second); win.IsVisible() && time.Now().Before(until); {
				time.Sleep(50 * time.Millisecond)
			}
			if win.IsVisible() {
				t.Fatal("window did not hide")
			}
			win.Show()
			wait(`!!document.querySelector(".composer-stop")`, "still running after window closed and reopened")
		}
		return
	}
	// macOS traffic lights (mygo --mygo-titlebar-* variables) must not overlap the workspace switcher.
	wait(`(() => {
		const s = getComputedStyle(document.documentElement);
		const left = parseFloat(s.getPropertyValue("--mygo-titlebar-inset-left")) || 0;
		const bottom = parseFloat(s.getPropertyValue("--mygo-titlebar-controls-bottom")) || 0;
		const r = document.querySelector('.ws-switch')?.getBoundingClientRect();
		if (!r) return false;
		if (left > 0 && r.left < left) return false;
		if (bottom > 0 && r.top < bottom && r.left < left) return false;
		return true;
	})()`, "titlebar controls clear of workspace switcher")
	wait(`!document.querySelector('.rp-pane.is-active') || document.querySelector('.rp-pane.is-active').innerText.length > 0`, "context empty state")
	screenshot("welcome")

	// Type a prompt into the welcome composer and send it.
	eval(`(() => {
		const el = document.querySelector('.composer .composer-input');
		const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
		setter.call(el, 'Say hello to the E2E test');
		el.dispatchEvent(new Event('input', { bubbles: true }));
	})()`)
	time.Sleep(200 * time.Millisecond)
	eval(`document.querySelector('.composer .composer-send').click()`)

	wait(`document.querySelector('.chat') && !document.querySelector('.chat-draft')`, "session chat view")
	wait(`document.querySelector('.chat-scroll')?.innerText.includes("all systems nominal")`, "mock assistant reply")
	wait(`document.querySelector('.composer') && !document.querySelector('.chat-draft')`, "composer in session")
	wait(`document.querySelector('.topbar-tabs')?.innerText.length > 0`, "session tab")
	wait(`document.querySelector('.sidebar-body')?.innerText.includes("Say hello")`, "session in sidebar")
	wait(`document.querySelector('.rp') !== null`, "right panel")

	// Approval/plan cards from the mock? Real runtime emits none for plain text.
	// Wait for the watcher to become connected after the turn completes.
	wait(`document.querySelector('.statusbar')?.dataset.connection === "connected"`, "watcher connected")
	screenshot("chat")

	// Open Changes panel and verify working tree view renders.
	eval(`Array.from(document.querySelectorAll('.rp-tab')).find(b => b.textContent.includes('变更'))?.click()`)
	wait(`document.querySelector('.rp-pane.is-active')?.innerText.includes('工作区')`, "changes panel")
	wait(`document.querySelector('.rp-pane.is-active')?.innerText.includes('README.md') || document.querySelector('.rp-pane.is-active')?.innerText.length > 50`, "changes content")
	screenshot("changes")

	// Open Files panel and open README.md via Quick Open.
	eval(`Array.from(document.querySelectorAll('.rp-tab')).find(b => b.textContent.includes('文件'))?.click()`)
	wait(`document.querySelector('.rp-pane.is-active')?.innerText.includes('资源管理器')`, "files panel")
	time.Sleep(600 * time.Millisecond)
	eval(`(() => {
		const pane = document.querySelector('.rp-pane.is-active');
		const el = Array.from(pane.querySelectorAll('button')).find(b => b.textContent.trim() === 'README.md');
		if (el) el.click();
	})()`)
	wait(`!!document.querySelector('.rp-pane.is-active .cm-content')`, "editor mounted")
	wait(`document.querySelector('.rp-pane.is-active .cm-content')?.innerText.includes('E2E workspace')`, "README content in editor")
	screenshot("files-editor")

	// Open the integrated terminal and verify a real PTY shell prompt arrives.
	eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true }))`)
	wait(`!!document.querySelector('.term-drawer .xterm-rows')`, "terminal xterm mounted")
	wait(`((document.querySelector('.term-drawer .xterm-rows')?.innerText || '').includes('❯') || (document.querySelector('.term-drawer .xterm-rows')?.innerText || '').trim().length > 8)`, "terminal shell prompt")
	wait(`document.querySelector('.term-drawer') && getComputedStyle(document.querySelector('.term-drawer')).display !== 'none'`, "terminal visible")
	// xterm sizes columns with OffscreenCanvas, but WKWebView draws DOM rows.
	wait(`(() => {
	  const rows = document.querySelector(".term-drawer .xterm-rows");
	  const style = getComputedStyle(rows);
	  const probe = document.createElement("span");
	  probe.style.cssText = "position:absolute;white-space:pre;letter-spacing:normal";
	  rows.appendChild(probe);
	  const width = text => {
	    probe.textContent = text.repeat(32);
	    return probe.getBoundingClientRect().width / 32;
	  };
	  const narrow = width("i"), wide = width("W");
	  probe.remove();
	  const cell = wide + (parseFloat(style.letterSpacing) || 0);
	  return narrow > 0 && Math.abs(narrow - wide) < 0.1 && Math.abs(cell - wide) <= 1;
	})()`, "terminal monospace glyphs and cell width agree")
	screenshot("terminal")
	eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true }))`)
	time.Sleep(250 * time.Millisecond)

	// Open Settings via shortcut and check Providers.
	eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`)
	wait(`!!document.querySelector('.settings-nav-item')`, "settings modal")
	eval(`Array.from(document.querySelectorAll('.settings-nav-item')).find(b => b.textContent.includes('提供商'))?.click()`)
	wait(`document.querySelector('.settings-dialog')?.innerText.includes("mock")`, "mock provider listed")
	eval(`Array.from(document.querySelectorAll('.settings-nav-item')).find(b => b.textContent.includes('规则'))?.click()`)
	wait(`document.querySelector('.settings-dialog')?.innerText.includes("AGENTS.md")`, "rules page")
	screenshot("settings")

	// Close settings, reload, verify the session transcript restores from disk.
	eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
	time.Sleep(300 * time.Millisecond)
	eval(`window.__beforeReload = true; location.reload()`)
	wait(`!window.__beforeReload && document.querySelector('.chat-scroll')?.innerText.includes("all systems nominal")`, "restored transcript after reload")

}
