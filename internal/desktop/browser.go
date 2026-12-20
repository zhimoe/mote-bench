package desktop

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

// BrowserStatus describes everything the settings page needs to explain how
// Mote's browser tool will run.
type BrowserStatus struct {
	Chrome          string `json:"chrome"`
	ConfiguredBin   string `json:"configuredBin"`
	ResolvedBin     string `json:"resolvedBin,omitempty"`
	BinaryAvailable bool   `json:"binaryAvailable"`
	Enabled         bool   `json:"enabled"`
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
	return ""
}

// BrowserStatus reports Chrome and agent-browser availability for the settings UI.
func (d *Desktop) BrowserStatus(ctx context.Context) BrowserStatus {
	settings, _ := d.config.ReadSettings()
	bin := settings.WebBrowserBinary
	if bin == "" {
		bin = "agent-browser"
	}
	resolved := resolveAgentBrowser(bin)
	return BrowserStatus{
		Chrome: findChrome(), ConfiguredBin: bin, ResolvedBin: resolved,
		BinaryAvailable: resolved != "", Enabled: settings.WebBrowserEnabled,
	}
}
