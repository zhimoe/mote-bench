package desktop

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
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
	OS               string `json:"os"`
	Git              string `json:"git"`
	Mote             string `json:"mote"`
	MoteSource       string `json:"moteSource"`
	MoteError        string `json:"moteError,omitempty"`
	Provider         string `json:"provider"`
	Model            string `json:"model"`
	APIKeyConfigured bool   `json:"apiKeyConfigured"`
	ApprovalMode     string `json:"approvalMode"`
	SandboxMode      string `json:"sandboxMode"`
	SandboxAvailable bool   `json:"sandboxAvailable"`
	ActiveTools      int    `json:"activeTools"`
	DeferredTools    int    `json:"deferredTools"`
	Skills           int    `json:"skills"`
	Plugins          int    `json:"plugins"`
	MCPServers       int    `json:"mcpServers"`
	Models           int    `json:"models"`
	Chrome           bool   `json:"chrome"`
	Workspace        string `json:"workspace,omitempty"`
	WorkspaceTrusted bool   `json:"workspaceTrusted"`
	ConfigPath       string `json:"configPath"`
	ConfigDir        string `json:"configDir"`
	DataDir          string `json:"dataDir"`
	BundledRuntime   bool   `json:"bundledRuntime"`
	BundledVersion   string `json:"bundledVersion,omitempty"`
	Updates          bool   `json:"updates"`
	ServerError      string `json:"serverError,omitempty"`
	ActiveWorkspaces int    `json:"activeWorkspaces"`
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

// HealthCheckItem represents one environment diagnostic result with an optional
// one-click remediation action.
type HealthCheckItem struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Status    string `json:"status"` // ok | warn | error
	Detail    string `json:"detail"`
	FixAction string `json:"fixAction,omitempty"`
	FixLabel  string `json:"fixLabel,omitempty"`
}

// HealthReport summarizes all environment checks for the one-click health panel.
type HealthReport struct {
	CheckedAt int64             `json:"checkedAt"`
	OKCount   int               `json:"okCount"`
	WarnCount int               `json:"warnCount"`
	ErrCount  int               `json:"errCount"`
	Items     []HealthCheckItem `json:"items"`
}

func profileLockFiles(profileDir string) []string {
	if strings.TrimSpace(profileDir) == "" {
		return nil
	}
	candidates := []string{"SingletonLock", "SingletonSocket", "SingletonCookie", "lockfile"}
	var found []string
	for _, name := range candidates {
		p := filepath.Join(profileDir, name)
		if _, err := os.Lstat(p); err == nil {
			found = append(found, p)
		}
	}
	return found
}

// RunHealthCheck inspects Mote runtime, model connectivity, Chrome & agent-browser,
// persistent profile lock state, and private network permissions.
func (d *Desktop) RunHealthCheck(ctx context.Context, dir string, testModel bool) HealthReport {
	items := make([]HealthCheckItem, 0, 6)
	add := func(it HealthCheckItem) {
		items = append(items, it)
	}

	state := d.MoteStatus(ctx, dir)
	settings, _ := d.config.ReadSettings()
	providers, _ := d.config.Providers()

	// 1. Mote runtime
	if state.Available {
		add(HealthCheckItem{
			ID:     "runtime",
			Title:  "Mote 核心运行时",
			Status: "ok",
			Detail: fmt.Sprintf("已就绪（%s · %s）", state.Version, state.Source),
		})
	} else {
		item := HealthCheckItem{
			ID:     "runtime",
			Title:  "Mote 核心运行时",
			Status: "error",
			Detail: state.Error,
		}
		if item.Detail == "" {
			item.Detail = "未找到可用的 Mote 运行时"
		}
		if state.Archive {
			item.FixAction = "reinstall_runtime"
			item.FixLabel = "重新解压内置运行时"
		}
		add(item)
	}

	// 2. Default model & connectivity
	var defProv *moteconfig.ProviderView
	for i := range providers.Providers {
		if providers.Providers[i].ID == settings.DefaultProvider {
			defProv = &providers.Providers[i]
			break
		}
	}
	if defProv == nil {
		add(HealthCheckItem{
			ID:     "model",
			Title:  "默认模型与连通性",
			Status: "error",
			Detail: fmt.Sprintf("未找到默认提供商 %q，请在「提供商与模型」中配置", settings.DefaultProvider),
		})
	} else if !defProv.Configured {
		add(HealthCheckItem{
			ID:     "model",
			Title:  "默认模型与连通性",
			Status: "warn",
			Detail: fmt.Sprintf("%s（%s）尚未配置 API Key", defProv.DisplayName, defProv.Model),
		})
	} else if testModel {
		res := d.config.TestProvider(ctx, moteconfig.ProviderInput{
			ID:        defProv.ID,
			Kind:      defProv.Kind,
			BaseURL:   defProv.BaseURL,
			Model:     defProv.Model,
			APIKeyEnv: defProv.APIKeyEnv,
		})
		if res.OK {
			add(HealthCheckItem{
				ID:     "model",
				Title:  "默认模型与连通性",
				Status: "ok",
				Detail: fmt.Sprintf("%s（%s）连通正常 · %dms", defProv.DisplayName, defProv.Model, res.LatencyMS),
			})
		} else {
			add(HealthCheckItem{
				ID:     "model",
				Title:  "默认模型与连通性",
				Status: "error",
				Detail: fmt.Sprintf("%s（%s）连通失败：%s", defProv.DisplayName, defProv.Model, res.Message),
			})
		}
	} else {
		add(HealthCheckItem{
			ID:     "model",
			Title:  "默认模型与连通性",
			Status: "ok",
			Detail: fmt.Sprintf("%s（%s）凭据已配置（点击「一键体检」可实测连通性）", defProv.DisplayName, defProv.Model),
		})
	}

	// 3. Chrome & agent-browser
	chrome := findChrome()
	abBin := resolveAgentBrowser(settings.WebBrowserBinary)
	switch {
	case chrome != "" && abBin != "":
		add(HealthCheckItem{
			ID:     "chrome",
			Title:  "Chrome 与浏览器引擎",
			Status: "ok",
			Detail: chrome,
		})
	case chrome == "":
		add(HealthCheckItem{
			ID:     "chrome",
			Title:  "Chrome 与浏览器引擎",
			Status: "error",
			Detail: "未检测到 Chrome / Edge / Brave，请先安装 Google Chrome",
		})
	default:
		add(HealthCheckItem{
			ID:     "chrome",
			Title:  "Chrome 与浏览器引擎",
			Status: "error",
			Detail: "已检测到 Chrome，但未找到 agent-browser 可执行文件",
		})
	}

	// 4. Browser persistence & headed defaults
	if settings.WebBrowserAutoConnect && strings.TrimSpace(settings.WebBrowserCDP) == "" {
		add(HealthCheckItem{
			ID:        "browser_config",
			Title:     "浏览器登录态配置",
			Status:    "warn",
			Detail:    "当前开启了「自动连接已打开的 Chrome」，若日常 Chrome 未开启远程调试会导致连接失败；建议改用独立持久化 Profile",
			FixAction: "fix_browser_defaults",
			FixLabel:  "切换为推荐配置",
		})
	} else if !settings.WebBrowserEnabled || !settings.WebBrowserHeaded || !settings.WebBrowserPersistProfile {
		add(HealthCheckItem{
			ID:        "browser_config",
			Title:     "浏览器登录态配置",
			Status:    "warn",
			Detail:    "未同时开启「有头模式 + 持久化登录态」，跨会话访问需要扫码的系统可能会反复登录",
			FixAction: "fix_browser_defaults",
			FixLabel:  "一键开启推荐配置",
		})
	} else {
		add(HealthCheckItem{
			ID:     "browser_config",
			Title:  "浏览器登录态配置",
			Status: "ok",
			Detail: "已启用有头模式 + 独立持久化 Profile（含自动会话恢复）",
		})
	}

	// 5. Chrome Profile lock state
	profileDir := moteconfig.ResolveBrowserProfileDir(settings.WebBrowserProfileDir)
	locks := profileLockFiles(profileDir)
	if len(locks) > 0 {
		add(HealthCheckItem{
			ID:        "profile_lock",
			Title:     "浏览器 Profile 锁状态",
			Status:    "warn",
			Detail:    fmt.Sprintf("检测到 %d 个锁文件（Chrome 正在运行或异常退出残留）；若浏览器启动报错可一键释放（保留登录态）", len(locks)),
			FixAction: "unlock_profile",
			FixLabel:  "一键释放锁",
		})
	} else {
		add(HealthCheckItem{
			ID:     "profile_lock",
			Title:  "浏览器 Profile 锁状态",
			Status: "ok",
			Detail: fmt.Sprintf("无锁冲突 · %s", profileDir),
		})
	}

	// 6. Private network & browser permission
	if settings.AllowPrivateNet {
		add(HealthCheckItem{
			ID:     "private_net",
			Title:  "私有网络与浏览器权限",
			Status: "ok",
			Detail: "已允许访问内网地址与浏览器工具",
		})
	} else {
		add(HealthCheckItem{
			ID:        "private_net",
			Title:     "私有网络与浏览器权限",
			Status:    "error",
			Detail:    "当前已禁用私有网络与浏览器访问，Agent 无法调用浏览器或访问公司内网",
			FixAction: "enable_private_net",
			FixLabel:  "一键开启权限",
		})
	}

	report := HealthReport{
		CheckedAt: time.Now().UnixMilli(),
		Items:     items,
	}
	for _, it := range items {
		switch it.Status {
		case "ok":
			report.OKCount++
		case "warn":
			report.WarnCount++
		default:
			report.ErrCount++
		}
	}
	return report
}

// FixHealthIssue executes a safe one-click remediation for a reported health issue.
func (d *Desktop) FixHealthIssue(ctx context.Context, action string) (string, error) {
	switch strings.TrimSpace(action) {
	case "enable_private_net":
		settings, err := d.config.ReadSettings()
		if err != nil {
			return "", err
		}
		settings.AllowPrivateNet = true
		if _, err := d.SaveSettings(settings); err != nil {
			return "", err
		}
		return "已开启私有网络与浏览器权限", nil
	case "fix_browser_defaults":
		settings, err := d.config.ReadSettings()
		if err != nil {
			return "", err
		}
		settings.WebBrowserEnabled = true
		settings.WebBrowserHeaded = true
		settings.WebBrowserPersistProfile = true
		settings.WebBrowserAutoConnect = false
		if _, err := d.SaveSettings(settings); err != nil {
			return "", err
		}
		return "已恢复推荐浏览器配置（有头模式 + 持久化 Profile）", nil
	case "unlock_profile":
		settings, err := d.config.ReadSettings()
		if err != nil {
			return "", err
		}
		profileDir := moteconfig.ResolveBrowserProfileDir(settings.WebBrowserProfileDir)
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
		time.Sleep(350 * time.Millisecond)
		removed := 0
		for _, lockPath := range profileLockFiles(profileDir) {
			if err := os.Remove(lockPath); err == nil {
				removed++
			}
		}
		d.record("", "", "health.unlockProfile", profileDir, nil)
		if remaining := profileLockFiles(profileDir); len(remaining) > 0 {
			return "", errors.New("仍有 Chrome 窗口占用 Profile，请先关闭工作台 Chrome 窗口后再点一次释放")
		}
		if removed > 0 {
			return fmt.Sprintf("已释放浏览器 Profile 锁（保留所有登录态，清理 %d 个残留锁文件）", removed), nil
		}
		return "已关闭残留浏览器会话并确认 Profile 无锁冲突", nil
	case "reinstall_runtime":
		if _, err := d.InstallMote(ctx); err != nil {
			return "", err
		}
		return "已重新解压内置 Mote 运行时", nil
	default:
		return "", fmt.Errorf("未知修复操作：%s", action)
	}
}
