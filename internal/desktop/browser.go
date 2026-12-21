package desktop

import (
	"context"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/zhimoe/mote-bench/internal/mote"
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
		if canonicalPathForGuard(custom) == target && base != "" && base != "." {
			return false
		}
	}
	return true
}

// BrowserStatus reports Chrome, agent-browser, and persistent profile status for the settings UI.
func (d *Desktop) BrowserStatus(ctx context.Context) (BrowserStatus, error) {
	settings, _ := d.config.ReadSettings()
	bin := settings.WebBrowserBinary
	if bin == "" {
		bin = "agent-browser"
	}
	result, err := d.mote.BrowserControl(ctx, "status", "")
	if err != nil {
		return BrowserStatus{}, err
	}
	profileDir, resolved := result.ProfileDir, result.ResolvedBin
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
	}, nil
}

// LaunchBrowserForLogin leaves Chrome ownership with the shared profile manager.
func (d *Desktop) LaunchBrowserForLogin(ctx context.Context, targetURL string) error {
	_, err := d.mote.BrowserControl(ctx, "login", strings.TrimSpace(targetURL))
	d.record("", "", "browser.launchLogin", "", err)
	return err
}

func (d *Desktop) ClearBrowserProfile(ctx context.Context, confirmedPath string) error {
	result, err := d.mote.BrowserControl(ctx, "status", "")
	if err != nil {
		return err
	}
	dir := result.ProfileDir
	if confirmedPath != dir || isUnsafeProfileRemovalTarget(dir, confirmedPath) {
		return fmt.Errorf("出于安全保护，拒绝删除路径 %q", dir)
	}
	_, err = d.mote.BrowserControl(ctx, "clear", dir)
	d.record("", "", "browser.clearProfile", dir, err)
	return err
}

func (d *Desktop) BrowserPreview(ctx context.Context, target string) (mote.BrowserResult, error) {
	return d.mote.BrowserControl(ctx, "preview", target)
}
