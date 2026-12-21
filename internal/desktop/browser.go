package desktop

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/zhimoe/mote-bench/internal/moteconfig"
)

func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

// BrowserStatus describes everything the settings page needs to explain how
// Mote's browser tool will run.
type BrowserStatus struct {
	Chrome           string `json:"chrome"`
	ConfiguredBin    string `json:"configuredBin"`
	ResolvedBin      string `json:"resolvedBin,omitempty"`
	BinaryAvailable  bool   `json:"binaryAvailable"`
	Enabled          bool   `json:"enabled"`
	Headed           bool   `json:"headed"`
	PersistProfile   bool   `json:"persistProfile"`
	AutoConnect      bool   `json:"autoConnect"`
	CDP              string `json:"cdp,omitempty"`
	ProfileDir       string `json:"profileDir"`
	ProfileExists    bool   `json:"profileExists"`
	ProfileSizeBytes int64  `json:"profileSizeBytes"`
}

func findChrome() string {
	var candidates []string
	switch runtime.GOOS {
	case "darwin":
		candidates = []string{
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Chromium.app/Contents/MacOS/Chromium",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
			"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
		}
		if home, err := os.UserHomeDir(); err == nil {
			candidates = append(candidates, filepath.Join(home, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"))
		}
	case "windows":
		for _, base := range []string{os.Getenv("PROGRAMFILES"), os.Getenv("PROGRAMFILES(X86)"), os.Getenv("LOCALAPPDATA")} {
			if base == "" {
				continue
			}
			candidates = append(candidates,
				filepath.Join(base, "Google", "Chrome", "Application", "chrome.exe"),
				filepath.Join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
				filepath.Join(base, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
				filepath.Join(base, "Chromium", "Application", "chrome.exe"),
			)
		}
	default:
		for _, name := range []string{"google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"} {
			if path, err := exec.LookPath(name); err == nil {
				return path
			}
		}
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate
		}
	}
	return ""
}

func resolveAgentBrowser(configured string) string {
	if configured == "" {
		configured = "agent-browser"
	}
	if filepath.IsAbs(configured) || len(configured) > 1 && configured[1] == ':' {
		if fileExists(configured) {
			return configured
		}
		return ""
	}
	if path, err := exec.LookPath(configured); err == nil {
		return path
	}
	// Check MoteBench's bundled helper tools folder as a fallback.
	if toolsDir := bundledToolsDir(resourcesDir()); toolsDir != "" {
		exe := configured
		if runtime.GOOS == "windows" && filepath.Ext(exe) == "" {
			exe += ".exe"
		}
		candidate := filepath.Join(toolsDir, exe)
		if fileExists(candidate) {
			return candidate
		}
	}
	return ""
}

func profileDirStats(dir string) (bool, int64) {
	if dir == "" {
		return false, 0
	}
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		return false, 0
	}
	var total int64
	seen := 0
	_ = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if d.IsDir() {
			return nil
		}
		seen++
		if seen > 4000 {
			return filepath.SkipAll
		}
		if fi, err := d.Info(); err == nil && fi.Mode().IsRegular() {
			total += fi.Size()
		}
		return nil
	})
	return true, total
}

func canonicalPathForGuard(p string) string {
	if abs, err := filepath.Abs(p); err == nil {
		p = abs
	}
	p = filepath.Clean(p)
	var tail []string
	cur := p
	for {
		if real, err := filepath.EvalSymlinks(cur); err == nil {
			for i := len(tail) - 1; i >= 0; i-- {
				real = filepath.Join(real, tail[i])
			}
			return filepath.Clean(real)
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return p
		}
		tail = append(tail, filepath.Base(cur))
		cur = parent
	}
}

func isUnsafeProfileRemovalTarget(dir, customConfigured string) bool {
	if strings.TrimSpace(dir) == "" {
		return true
	}
	target := canonicalPathForGuard(dir)
	if target == filepath.Clean(string(filepath.Separator)) || filepath.Dir(target) == target {
		return true
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		h := canonicalPathForGuard(home)
		if target == h {
			return true
		}
		for _, rel := range []string{".ssh", ".aws", ".gnupg", filepath.Join(".config", "mote")} {
			sec := canonicalPathForGuard(filepath.Join(h, rel))
			if target == sec || strings.HasPrefix(target, sec+string(filepath.Separator)) {
				return true
			}
		}
	}
	base := strings.ToLower(filepath.Base(target))
	if strings.Contains(base, "browser-profile") {
		return false
	}
	if custom := strings.TrimSpace(customConfigured); custom != "" {
		if canonicalPathForGuard(moteconfig.ResolveBrowserProfileDir(custom)) == target && base != "" && base != "." {
			return false
		}
	}
	return true
}

// persistentProfileSessionName matches Mote's deterministic agent-browser
// session name for a persistent Chrome profile so login windows opened from
// Settings can be reused seamlessly by chat turns without SingletonLock errors.
func persistentProfileSessionName(profileDir string) string {
	canon := canonicalPathForGuard(profileDir)
	if runtime.GOOS == "windows" {
		canon = strings.ToLower(canon)
	}
	hash := sha256.Sum256([]byte("profile:" + canon))
	return "mote-prof-" + hex.EncodeToString(hash[:12])
}

// BrowserStatus reports Chrome, agent-browser, and persistent profile status for the settings UI.
func (d *Desktop) BrowserStatus(ctx context.Context) BrowserStatus {
	settings, _ := d.config.ReadSettings()
	bin := settings.WebBrowserBinary
	if bin == "" {
		bin = "agent-browser"
	}
	resolved := resolveAgentBrowser(bin)
	profileDir := moteconfig.ResolveBrowserProfileDir(settings.WebBrowserProfileDir)
	exists, size := profileDirStats(profileDir)
	return BrowserStatus{
		Chrome:           findChrome(),
		ConfiguredBin:    bin,
		ResolvedBin:      resolved,
		BinaryAvailable:  resolved != "",
		Enabled:          settings.WebBrowserEnabled,
		Headed:           settings.WebBrowserHeaded,
		PersistProfile:   settings.WebBrowserPersistProfile,
		AutoConnect:      settings.WebBrowserAutoConnect,
		CDP:              settings.WebBrowserCDP,
		ProfileDir:       profileDir,
		ProfileExists:    exists,
		ProfileSizeBytes: size,
	}
}

// LaunchBrowserForLogin opens a visible Chrome window bound to the managed
// persistent profile so users can complete SSO/QR login ahead of time.
// Preferring agent-browser with the shared deterministic profile session means
// MoteBench chat turns can immediately reuse the open window without hitting
// Chrome's SingletonLock / exit-code-21 collision.
func (d *Desktop) LaunchBrowserForLogin(ctx context.Context, targetURL string) error {
	settings, err := d.config.ReadSettings()
	if err != nil {
		return err
	}
	rawURL := strings.TrimSpace(targetURL)
	if rawURL == "" {
		rawURL = "about:blank"
	} else {
		u, parseErr := url.Parse(rawURL)
		if parseErr != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return errors.New("请输入有效的 http:// 或 https:// 网址（或留空打开空白页）")
		}
		rawURL = u.String()
	}
	profileDir := moteconfig.ResolveBrowserProfileDir(settings.WebBrowserProfileDir)
	if err := os.MkdirAll(profileDir, 0o700); err != nil {
		return fmt.Errorf("无法创建浏览器 Profile 目录：%w", err)
	}
	chrome := findChrome()
	if bin := resolveAgentBrowser(settings.WebBrowserBinary); bin != "" {
		cctx, cancel := context.WithTimeout(ctx, 25*time.Second)
		defer cancel()
		sessName := persistentProfileSessionName(profileDir)
		args := []string{"--session", sessName, "--profile", profileDir, "--restore", "--headed", "open", rawURL}
		cmd := exec.CommandContext(cctx, bin, args...)
		hideHelperConsole(cmd)
		env := append([]string{}, os.Environ()...)
		env = append(env, "AGENT_BROWSER_NO_VERSION_CHECK=1")
		if chrome != "" {
			env = append(env, "AGENT_BROWSER_EXECUTABLE_PATH="+chrome)
		}
		cmd.Env = env
		out, runErr := cmd.CombinedOutput()
		if runErr == nil {
			d.record("", "", "browser.launchLogin", rawURL, nil)
			return nil
		}
		if chrome == "" {
			return fmt.Errorf("启动工作台浏览器失败：%w\n%s", runErr, strings.TrimSpace(string(out)))
		}
	}
	if chrome != "" {
		cmd := exec.Command(chrome,
			"--user-data-dir="+profileDir,
			"--no-first-run",
			"--no-default-browser-check",
			rawURL,
		)
		if err := startDedicatedProcess(cmd); err != nil {
			return fmt.Errorf("启动 Chrome 失败：%w", err)
		}
		go func() { _ = cmd.Wait() }()
		d.record("", "", "browser.launchLogin", rawURL, nil)
		return nil
	}
	return errors.New("未找到 Chrome 或 agent-browser，请先安装 Google Chrome")
}

// ClearBrowserProfile closes active agent browser sessions and wipes the
// managed persistent Chrome profile directory so saved SSO/Cookie state resets.
func (d *Desktop) ClearBrowserProfile(ctx context.Context) error {
	settings, err := d.config.ReadSettings()
	if err != nil {
		return err
	}
	profileDir := moteconfig.ResolveBrowserProfileDir(settings.WebBrowserProfileDir)
	if isUnsafeProfileRemovalTarget(profileDir, settings.WebBrowserProfileDir) {
		return fmt.Errorf("出于安全保护，拒绝删除路径 %q", profileDir)
	}
	// Close any login / shared persistent profile sessions gracefully first,
	// and clear saved agent-browser restore snapshots so old cookies do not replay.
	sessName := persistentProfileSessionName(profileDir)
	if bin := resolveAgentBrowser(settings.WebBrowserBinary); bin != "" {
		for _, s := range []string{sessName, "mote-login"} {
			cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
			cmd := exec.CommandContext(cctx, bin, "--session", s, "close")
			hideHelperConsole(cmd)
			_ = cmd.Run()
			cancel()
		}
	}
	clearAgentBrowserRestoreState(sessName)
	// Close active workspace runtimes so their browser daemons release profile locks.
	if d.mote != nil {
		d.mote.CloseAll()
	}
	time.Sleep(400 * time.Millisecond)
	if err := os.RemoveAll(profileDir); err != nil {
		return fmt.Errorf("清除登录态失败：%w（请先关闭工作台打开的 Chrome 窗口后再重试）", err)
	}
	d.record("", "", "browser.clearProfile", profileDir, nil)
	return nil
}

func clearAgentBrowserRestoreState(sessName string) {
	if sessName == "" {
		return
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return
	}
	sessionsDir := filepath.Join(home, ".agent-browser", "sessions")
	entries, err := os.ReadDir(sessionsDir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if name == sessName || strings.HasPrefix(name, sessName+".") || strings.HasPrefix(name, sessName+"-") {
			_ = os.RemoveAll(filepath.Join(sessionsDir, name))
		}
	}
}
