package desktop

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"
	"uuid"

	"github.com/zhimoe/mote-bench/internal/mote"
	"github.com/zhimoe/mote-bench/internal/moteconfig"
	"github.com/zhimoe/mote-bench/internal/process"
)

var skillNamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,63}$`)

// --- providers / models -----------------------------------------------------

func (d *Desktop) Providers() (moteconfig.ProvidersState, error) {
	return d.config.Providers()
}

func (d *Desktop) recycleIdleServers() {
	if d.mote == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	for _, dir := range d.mote.ActiveWorkspaces() {
		if d.workspaceBusy(dir) {
			// Avoid killing an active turn mid-flight; hot-reload what we can.
			if srv := d.mote.Running(dir); srv != nil {
				_ = srv.Client().Reload(ctx)
			}
			continue
		}
		d.mote.CloseDir(dir)
	}
}

// SaveProvider persists a provider profile and recycles idle workspace servers so
// the new credentials/endpoints apply without killing active turns.
func (d *Desktop) SaveProvider(in moteconfig.ProviderInput) (moteconfig.ProvidersState, error) {
	if err := d.config.SaveProvider(in); err != nil {
		state, _ := d.config.Providers()
		return state, err
	}
	d.record("", "", "provider.save", in.ID, nil)
	d.recycleIdleServers()
	return d.config.Providers()
}

func (d *Desktop) SetDefaultProvider(id string) (moteconfig.ProvidersState, error) {
	if err := d.config.SetDefaultProvider(id); err != nil {
		state, _ := d.config.Providers()
		return state, err
	}
	d.record("", "", "provider.default", id, nil)
	d.recycleIdleServers()
	return d.config.Providers()
}

func (d *Desktop) TestProvider(ctx context.Context, in moteconfig.ProviderInput) moteconfig.ProviderTestResult {
	return d.config.TestProvider(ctx, in)
}

func (d *Desktop) ReadSettings() (moteconfig.RuntimeSettings, error) {
	return d.config.ReadSettings()
}

func (d *Desktop) SaveSettings(in moteconfig.RuntimeSettings) (moteconfig.RuntimeSettings, error) {
	if err := d.config.SaveSettings(in); err != nil {
		state, _ := d.config.ReadSettings()
		return state, err
	}
	d.record("", "", "settings.save", in.PermissionsMode+"/"+in.SandboxMode, nil)
	d.recycleIdleServers()
	return d.config.ReadSettings()
}

func (d *Desktop) RawConfig() (string, error) { return d.config.RawConfig() }

func (d *Desktop) SaveRawConfig(text string) (string, error) {
	if err := d.config.SaveRawConfig(text); err != nil {
		raw, _ := d.config.RawConfig()
		return raw, err
	}
	d.record("", "", "settings.raw", "", nil)
	d.recycleIdleServers()
	return d.config.RawConfig()
}

func (d *Desktop) RevealMoteConfig() error {
	return d.OpenPath(moteconfig.ConfigDir())
}

// --- MCP --------------------------------------------------------------------

type MCPServerView struct {
	moteconfig.MCPServer
	Connected    bool   `json:"connected"`
	ToolCount    int    `json:"toolCount"`
	StatusError  string `json:"statusError,omitempty"`
	InRuntime    bool   `json:"inRuntime"`
	AuthRequired bool   `json:"authRequired,omitempty"`
}

type MCPState struct {
	Servers    []MCPServerView `json:"servers"`
	RuntimeOK  bool            `json:"runtimeOk"`
	RuntimeErr string          `json:"runtimeError,omitempty"`
	ConfigPath string          `json:"configPath"`
}

func (d *Desktop) MCPState(ctx context.Context, dir string) (MCPState, error) {
	servers, err := d.config.MCPServers()
	if err != nil {
		return MCPState{}, err
	}
	state := MCPState{Servers: make([]MCPServerView, 0, len(servers)), ConfigPath: moteconfig.ConfigPath()}
	for _, s := range servers {
		state.Servers = append(state.Servers, MCPServerView{MCPServer: s})
	}
	if dir == "" {
		return state, nil
	}
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		state.RuntimeErr = err.Error()
		return state, nil
	}
	statuses, err := srv.Client().MCPStatus(ctx)
	if err != nil {
		state.RuntimeErr = err.Error()
		return state, nil
	}
	state.RuntimeOK = true
	byName := map[string]mote.MCPServerStatus{}
	for _, st := range statuses {
		byName[st.Name] = st
	}
	for i := range state.Servers {
		if st, ok := byName[state.Servers[i].Name]; ok {
			state.Servers[i].InRuntime = true
			state.Servers[i].Connected = st.Connected
			state.Servers[i].ToolCount = st.ToolCount
			state.Servers[i].StatusError = st.Error
			state.Servers[i].AuthRequired = st.AuthRequired
			if st.OAuth {
				state.Servers[i].OAuth = true
			}
		}
	}
	return state, nil
}

func (d *Desktop) reloadActiveServers(ctx context.Context) {
	if d.mote == nil {
		return
	}
	for _, dir := range d.mote.ActiveWorkspaces() {
		folder, err := d.folders.Get(dir)
		if err != nil {
			continue
		}
		srv, err := d.mote.Server(ctx, folder.Directory, folder.Trusted)
		if err != nil {
			continue
		}
		rctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		_ = srv.Client().Reload(rctx)
		cancel()
	}
}

func (d *Desktop) SaveMCPServer(ctx context.Context, srv moteconfig.MCPServer) error {
	if err := d.config.SaveMCPServer(srv); err != nil {
		return err
	}
	d.record("", "", "mcp.save", srv.Name, nil)
	d.reloadActiveServers(ctx)
	return nil
}

func (d *Desktop) DeleteMCPServer(ctx context.Context, name string) error {
	if err := d.config.DeleteMCPServer(name); err != nil {
		return err
	}
	d.record("", "", "mcp.delete", name, nil)
	d.reloadActiveServers(ctx)
	return nil
}

func (d *Desktop) mcpAuthCommand(ctx context.Context, dir, name, action string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", errors.New("choose an MCP server")
	}
	if _, err := d.folders.Get(dir); err != nil {
		return "", err
	}
	info := d.mote.Locate(ctx)
	if !info.Available || info.Path == "" {
		return "", errors.New("Mote runtime is unavailable")
	}
	if strings.HasPrefix(name, "-") {
		return "", errors.New("invalid MCP server name")
	}
	runCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Minute)
	defer cancel()
	cmd := process.Command(runCtx, info.Path, "mcp", action, "--workspace", dir, "--", name)
	out, err := cmd.CombinedOutput()
	msg := strings.TrimSpace(string(out))
	if err != nil {
		if msg == "" {
			msg = err.Error()
		}
		return "", errors.New(msg)
	}
	d.record(dir, "", "mcp."+action, name, nil)
	d.reloadActiveServers(ctx)
	return msg, nil
}

// MCPRefresh reconnects active Mote servers so MCP state reloads.
func (d *Desktop) MCPRefresh(ctx context.Context, dir string) error {
	if _, err := d.folders.Get(dir); err != nil {
		return err
	}
	d.reloadActiveServers(ctx)
	return nil
}

// MCPLogin runs the Mote OAuth authorization flow for a remote MCP server.
func (d *Desktop) MCPLogin(ctx context.Context, dir, name string) (string, error) {
	return d.mcpAuthCommand(ctx, dir, name, "login")
}

// MCPLogout revokes stored OAuth credentials for a remote MCP server.
func (d *Desktop) MCPLogout(ctx context.Context, dir, name string) (string, error) {
	return d.mcpAuthCommand(ctx, dir, name, "logout")
}

// --- skills -----------------------------------------------------------------

type SkillRecord struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Dir         string `json:"dir"`
	Path        string `json:"path"`
	Source      string `json:"source"` // user | workspace | shared | configured
	Scope       string `json:"scope"`  // user | workspace | shared | configured
	Editable    bool   `json:"editable"`
	Loaded      bool   `json:"loaded"`
	Enabled     bool   `json:"enabled"`
	Content     string `json:"content"`
}

type ExternalSkillItem struct {
	Dir          string `json:"dir"`
	Name         string `json:"name"`
	Description  string `json:"description"`
	Path         string `json:"path"`
	Exists       bool   `json:"exists"`
	ConflictName string `json:"conflictName,omitempty"`
}

type ImportSkillsResult struct {
	Imported []string `json:"imported"`
	Skipped  []string `json:"skipped"`
	Errors   []string `json:"errors"`
}

type SkillsLibrary struct {
	Skills           []SkillRecord `json:"skills"`
	UserDir          string        `json:"userDir"`
	WorkspaceDir     string        `json:"workspaceDir"`
	WorkspaceTrusted bool          `json:"workspaceTrusted"`
	RuntimeError     string        `json:"runtimeError,omitempty"`
}

func skillNameFromContent(content, fallback string) (string, string) {
	trimmed := strings.TrimPrefix(content, "\ufeff")
	trimmed = strings.ReplaceAll(trimmed, "\r\n", "\n")
	name, desc := fallback, ""
	if strings.HasPrefix(trimmed, "---\n") {
		rest := trimmed[4:]
		if idx := strings.Index(rest, "\n---"); idx >= 0 {
			head := rest[:idx]
			for _, line := range strings.Split(head, "\n") {
				key, value, ok := strings.Cut(line, ":")
				if !ok {
					continue
				}
				value = strings.TrimSpace(value)
				value = strings.Trim(value, `"'`)
				switch strings.TrimSpace(key) {
				case "name":
					if value != "" {
						name = value
					}
				case "description":
					desc = value
				}
			}
		}
	}
	return name, desc
}

func validSkillDirName(name string) bool {
	return skillNamePattern.MatchString(name) && name != "." && name != ".."
}

func scanSkillsDir(root, scope string, editable bool) []SkillRecord {
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil
	}
	out := make([]SkillRecord, 0, len(entries))
	for _, entry := range entries {
		dirName := entry.Name()
		full := filepath.Join(root, dirName)
		if info, err := os.Stat(full); err != nil || !info.IsDir() {
			continue
		}
		path := filepath.Join(full, "SKILL.md")
		data, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		content := string(data)
		name, desc := skillNameFromContent(content, dirName)
		out = append(out, SkillRecord{
			Name: name, Description: desc, Dir: dirName, Path: path, Source: scope, Scope: scope,
			Editable: editable && validSkillDirName(dirName), Enabled: true, Content: content,
		})
	}
	return out
}

func (d *Desktop) editableSkillRoot(dir, scope string) (string, error) {
	switch scope {
	case "user":
		return filepath.Join(moteconfig.ConfigDir(), "skills"), nil
	case "workspace":
		folder, err := d.folders.Get(dir)
		if err != nil {
			return "", err
		}
		return filepath.Join(folder.Directory, ".mote", "skills"), nil
	default:
		return "", errors.New("skills can only be changed in the user or workspace scope")
	}
}

// SkillsLibrary merges what Mote currently has loaded with editable skill
// folders on disk.
func (d *Desktop) SkillsLibrary(ctx context.Context, dir string) (SkillsLibrary, error) {
	userRoot := filepath.Join(moteconfig.ConfigDir(), "skills")
	out := SkillsLibrary{
		UserDir: userRoot, WorkspaceTrusted: false, Skills: []SkillRecord{},
	}
	if dir != "" {
		if folder, err := d.folders.Get(dir); err == nil {
			out.WorkspaceDir = filepath.Join(folder.Directory, ".mote", "skills")
			out.WorkspaceTrusted = folder.Trusted
		}
	}
	byPath := map[string]int{}
	add := func(rec SkillRecord) {
		if idx, ok := byPath[rec.Path]; ok {
			// Runtime entries are authoritative for loaded name/description.
			if rec.Loaded && !out.Skills[idx].Loaded {
				out.Skills[idx].Loaded = true
				out.Skills[idx].Name = rec.Name
				out.Skills[idx].Description = rec.Description
			}
			return
		}
		byPath[rec.Path] = len(out.Skills)
		out.Skills = append(out.Skills, rec)
	}
	for _, rec := range scanSkillsDir(userRoot, "user", true) {
		add(rec)
	}
	// ~/.agents/skills is the shared cross-agent skill library Mote also scans.
	// List it directly so skills stay visible even before a workspace server runs.
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		for _, rec := range scanSkillsDir(filepath.Join(home, ".agents", "skills"), "shared", false) {
			add(rec)
		}
	}
	if out.WorkspaceDir != "" {
		for _, rec := range scanSkillsDir(out.WorkspaceDir, "workspace", true) {
			add(rec)
		}
	}
	// Also scan materialized built-in skills and configured skills_dirs so
	// disabled skills remain visible in Settings and can be re-enabled.
	builtinRoot := filepath.Join(moteconfig.DataDir(), "builtin-skills")
	if entries, err := os.ReadDir(builtinRoot); err == nil {
		slices.SortFunc(entries, func(a, b os.DirEntry) int {
			return strings.Compare(b.Name(), a.Name())
		})
		for _, e := range entries {
			if e.IsDir() {
				for _, rec := range scanSkillsDir(filepath.Join(builtinRoot, e.Name()), "configured", false) {
					add(rec)
				}
				break
			}
		}
	}
	if cfgDirs, err := d.config.ConfiguredSkillsDirs(); err == nil {
		for _, rawDir := range cfgDirs {
			for _, rec := range scanSkillsDir(expandHomePath(rawDir), "configured", false) {
				add(rec)
			}
		}
	}
	disabledSet := map[string]bool{}
	if disabled, err := d.config.DisabledSkills(); err == nil {
		for _, name := range disabled {
			if n := strings.ToLower(strings.TrimSpace(name)); n != "" {
				disabledSet[n] = true
			}
		}
	}
	if dir != "" {
		srv, err := d.serverFor(ctx, dir)
		if err != nil {
			out.RuntimeError = err.Error()
		} else if runtimeSkills, err := srv.Client().Skills(ctx); err != nil {
			out.RuntimeError = err.Error()
		} else {
			for _, rs := range runtimeSkills {
				clean := filepath.Clean(rs.Path)
				scope := "configured"
				editable := false
				if strings.HasPrefix(clean, filepath.Clean(userRoot)+string(filepath.Separator)) {
					scope = "user"
					editable = true
				} else if out.WorkspaceDir != "" && strings.HasPrefix(clean, filepath.Clean(out.WorkspaceDir)+string(filepath.Separator)) {
					scope = "workspace"
					editable = true
				} else if rs.Source == "user" {
					scope = "shared"
				} else if rs.Source == "builtin" {
					scope = "configured"
				} else if rs.Source == "workspace" {
					scope = "workspace"
				}
				content := ""
				if data, err := os.ReadFile(clean); err == nil && len(data) <= 256<<10 {
					content = string(data)
				}
				rec := SkillRecord{
					Name: rs.Name, Description: rs.Description, Dir: filepath.Base(filepath.Dir(clean)),
					Path: clean, Source: scope, Scope: scope, Editable: editable, Loaded: true, Enabled: true, Content: content,
				}
				if idx, ok := byPath[clean]; ok {
					out.Skills[idx].Loaded = true
					out.Skills[idx].Name = rec.Name
					out.Skills[idx].Description = rec.Description
					if out.Skills[idx].Content == "" {
						out.Skills[idx].Content = rec.Content
					}
				} else {
					add(rec)
				}
			}
		}
	}
	for i := range out.Skills {
		nameLower := strings.ToLower(strings.TrimSpace(out.Skills[i].Name))
		dirLower := strings.ToLower(strings.TrimSpace(out.Skills[i].Dir))
		enabled := !disabledSet[nameLower] && !disabledSet[dirLower]
		out.Skills[i].Enabled = enabled
		if !enabled {
			out.Skills[i].Loaded = false
		}
	}
	slices.SortFunc(out.Skills, func(a, b SkillRecord) int {
		if a.Scope != b.Scope {
			// user first, then workspace, then shared/configured
			rank := map[string]int{"user": 0, "workspace": 1, "shared": 2, "configured": 3}
			return rank[a.Scope] - rank[b.Scope]
		}
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	return out, nil
}

func yamlQuote(s string) string {
	s = strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(s), "\r", " "), "\n", " ")
	return strconv.Quote(s)
}

// SaveSkill writes SKILL.md into the user or workspace skill folder.
func (d *Desktop) SaveSkill(ctx context.Context, dir, scope, name, description, body string) (SkillRecord, error) {
	name = strings.TrimSpace(name)
	if !validSkillDirName(name) {
		return SkillRecord{}, errors.New("skill name must use lowercase letters, numbers, dots, dashes or underscores")
	}
	root, err := d.editableSkillRoot(dir, scope)
	if err != nil {
		return SkillRecord{}, err
	}
	dirName := name
	// Preserve the existing folder when editing a skill whose frontmatter name differs from its folder.
	existing := scanSkillsDir(root, scope, true)
	for _, rec := range existing {
		if rec.Name == name || rec.Dir == name {
			dirName = rec.Dir
			break
		}
	}
	if !validSkillDirName(dirName) {
		return SkillRecord{}, errors.New("invalid skill folder name")
	}
	body = strings.TrimSpace(strings.ReplaceAll(body, "\r\n", "\n"))
	front := "---\nname: " + yamlQuote(name) + "\ndescription: " + yamlQuote(description) + "\n---\n\n" + body + "\n"
	skillDir := filepath.Join(root, dirName)
	if err := os.MkdirAll(skillDir, 0o700); err != nil {
		return SkillRecord{}, err
	}
	path := filepath.Join(skillDir, "SKILL.md")
	if err := writeFileAtomic(path, []byte(front), 0o600); err != nil {
		return SkillRecord{}, err
	}
	d.record(dir, "", "skill.save", scope+"/"+name, nil)
	d.reloadActiveServers(ctx)
	return SkillRecord{
		Name: name, Description: strings.TrimSpace(description), Dir: dirName, Path: path,
		Source: scope, Scope: scope, Editable: true, Loaded: true, Enabled: true, Content: front,
	}, nil
}

// SetSkillEnabled persists a skill's enabled/disabled flag in config.json and
// restarts active Mote servers so disabled skills stop consuming prompt budget.
func (d *Desktop) SetSkillEnabled(ctx context.Context, dir, name string, enabled bool) (SkillsLibrary, error) {
	if _, err := d.config.SetSkillEnabled(name, enabled); err != nil {
		return SkillsLibrary{}, err
	}
	d.record(dir, "", "skill.toggle", fmt.Sprintf("%s=%v", name, enabled), nil)
	if d.mote != nil {
		d.recycleIdleServers()
	}
	return d.SkillsLibrary(ctx, dir)
}

func claudeSkillsDir() string {
	if v := strings.TrimSpace(os.Getenv("MOTE_CLAUDE_SKILLS_DIR")); v != "" {
		return v
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return ""
	}
	return filepath.Join(home, ".claude", "skills")
}

// ScanClaudeSkills inspects ~/.claude/skills (following directory symlinks) and
// reports conflicts with skills already installed in ~/.config/mote/skills.
func (d *Desktop) ScanClaudeSkills() ([]ExternalSkillItem, error) {
	srcRoot := claudeSkillsDir()
	if srcRoot == "" {
		return []ExternalSkillItem{}, nil
	}
	entries, err := os.ReadDir(srcRoot)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []ExternalSkillItem{}, nil
		}
		return nil, err
	}
	destRoot := filepath.Join(moteconfig.ConfigDir(), "skills")
	existing := scanSkillsDir(destRoot, "user", true)
	existingByDir := map[string]string{}
	existingByName := map[string]string{}
	for _, rec := range existing {
		existingByDir[strings.ToLower(rec.Dir)] = rec.Name
		existingByName[strings.ToLower(rec.Name)] = rec.Name
	}

	out := make([]ExternalSkillItem, 0, len(entries))
	for _, entry := range entries {
		dirName := entry.Name()
		full := filepath.Join(srcRoot, dirName)
		info, err := os.Stat(full)
		if err != nil || !info.IsDir() {
			continue
		}
		skillPath := filepath.Join(full, "SKILL.md")
		data, err := os.ReadFile(skillPath)
		if err != nil {
			continue
		}
		name, desc := skillNameFromContent(string(data), dirName)
		conflict := existingByDir[strings.ToLower(dirName)]
		if conflict == "" {
			conflict = existingByName[strings.ToLower(name)]
		}
		out = append(out, ExternalSkillItem{
			Dir:          dirName,
			Name:         name,
			Description:  strings.TrimSpace(desc),
			Path:         skillPath,
			Exists:       conflict != "",
			ConflictName: conflict,
		})
	}
	slices.SortFunc(out, func(a, b ExternalSkillItem) int {
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	return out, nil
}

// ImportClaudeSkills copies selected skills from ~/.claude/skills into
// ~/.config/mote/skills, honoring the overwrite flag on name/folder collisions.
func (d *Desktop) ImportClaudeSkills(ctx context.Context, dir string, folders []string, overwrite bool) (ImportSkillsResult, error) {
	res := ImportSkillsResult{Imported: []string{}, Skipped: []string{}, Errors: []string{}}
	srcRoot := claudeSkillsDir()
	if srcRoot == "" {
		return res, errors.New("未找到用户主目录")
	}
	destRoot := filepath.Join(moteconfig.ConfigDir(), "skills")
	if err := os.MkdirAll(destRoot, 0o700); err != nil {
		return res, err
	}
	for _, folder := range folders {
		folder = strings.TrimSpace(folder)
		if !validSkillDirName(folder) {
			res.Errors = append(res.Errors, folder+": 非法的技能目录名")
			continue
		}
		src := filepath.Join(srcRoot, folder)
		relSrc, err := filepath.Rel(srcRoot, src)
		if err != nil || !filepath.IsLocal(relSrc) {
			res.Errors = append(res.Errors, folder+": 非法的源路径")
			continue
		}
		realSrc, err := filepath.EvalSymlinks(src)
		if err != nil {
			res.Errors = append(res.Errors, folder+": 无法解析技能目录")
			continue
		}
		if info, err := os.Stat(realSrc); err != nil || !info.IsDir() {
			res.Errors = append(res.Errors, folder+": 不是有效目录")
			continue
		}
		if _, err := os.Stat(filepath.Join(realSrc, "SKILL.md")); err != nil {
			res.Errors = append(res.Errors, folder+": 缺少 SKILL.md")
			continue
		}
		dest := filepath.Join(destRoot, folder)
		if _, err := os.Stat(dest); err == nil {
			if !overwrite {
				res.Skipped = append(res.Skipped, folder)
				continue
			}
			if err := os.RemoveAll(dest); err != nil {
				res.Errors = append(res.Errors, folder+": 无法覆盖旧目录："+err.Error())
				continue
			}
		}
		if err := copySkillDirBounded(realSrc, dest); err != nil {
			_ = os.RemoveAll(dest)
			res.Errors = append(res.Errors, folder+": "+err.Error())
			continue
		}
		res.Imported = append(res.Imported, folder)
	}
	if len(res.Imported) > 0 {
		d.record(dir, "", "skill.import", strings.Join(res.Imported, ","), nil)
		d.reloadActiveServers(ctx)
	}
	return res, nil
}

func copySkillDirBounded(src, dest string) error {
	const (
		maxFiles = 200
		maxBytes = 16 << 20
	)
	var files int
	var totalBytes int64
	return filepath.WalkDir(src, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		if entry.IsDir() {
			if entry.Name() == ".git" || entry.Name() == "node_modules" {
				return filepath.SkipDir
			}
			return os.MkdirAll(filepath.Join(dest, rel), 0o700)
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		files++
		if files > maxFiles {
			return fmt.Errorf("技能目录文件数量超过上限（%d）", maxFiles)
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		totalBytes += info.Size()
		if totalBytes > maxBytes {
			return errors.New("技能目录总大小超过 16 MiB 上限")
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		target := filepath.Join(dest, rel)
		if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
			return err
		}
		mode := os.FileMode(0o600)
		if info.Mode().Perm()&0o111 != 0 {
			mode = 0o700
		}
		return os.WriteFile(target, data, mode)
	})
}

// DeleteSkill removes a skill folder from the user or workspace scope.
func (d *Desktop) DeleteSkill(ctx context.Context, dir, scope, folderName string) error {
	if !validSkillDirName(folderName) {
		return errors.New("invalid skill folder name")
	}
	root, err := d.editableSkillRoot(dir, scope)
	if err != nil {
		return err
	}
	target := filepath.Join(root, folderName)
	rel, err := filepath.Rel(root, target)
	if err != nil || !filepath.IsLocal(rel) {
		return errors.New("invalid skill path")
	}
	if _, err := os.Stat(target); err != nil {
		return errors.New("skill not found")
	}
	if err := os.RemoveAll(target); err != nil {
		return err
	}
	d.record(dir, "", "skill.delete", scope+"/"+folderName, nil)
	d.reloadActiveServers(ctx)
	return nil
}

// --- rules (global + workspace instructions) --------------------------------

type RuleFile struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	Exists  bool   `json:"exists"`
	Size    int    `json:"size"`
	Content string `json:"content"`
}

type RulesState struct {
	GlobalPath       string     `json:"globalPath"`
	GlobalContent    string     `json:"globalContent"`
	GlobalConfigured bool       `json:"globalConfigured"`
	UseCustomFile    bool       `json:"useCustomFile"`
	WorkspaceDir     string     `json:"workspaceDir"`
	WorkspaceTrusted bool       `json:"workspaceTrusted"`
	WorkspaceFiles   []RuleFile `json:"workspaceFiles"`
	MaxProjectBytes  int        `json:"maxProjectBytes"`
}

func expandHomePath(p string) string {
	p = strings.TrimSpace(p)
	if p == "~" {
		if h, err := os.UserHomeDir(); err == nil {
			return h
		}
		return p
	}
	if strings.HasPrefix(p, "~/") {
		if h, err := os.UserHomeDir(); err == nil {
			return filepath.Join(h, p[2:])
		}
	}
	return p
}

func (d *Desktop) systemPromptFile() (string, error) {
	raw, err := d.config.RawConfig()
	if err != nil {
		return "", err
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return "", nil
	}
	agent, _ := parsed["agent"].(map[string]any)
	p, _ := agent["system_prompt_file"].(string)
	return strings.TrimSpace(p), nil
}

const (
	memoriesStartMarker = "<!-- mote-bench:memories:start -->"
	memoriesEndMarker   = "<!-- mote-bench:memories:end -->"
)

func stripMemoriesBlock(text string) string {
	start := strings.Index(text, memoriesStartMarker)
	if start < 0 {
		return text
	}
	end := strings.Index(text[start:], memoriesEndMarker)
	if end < 0 {
		return text
	}
	end = start + end + len(memoriesEndMarker)
	rest := text[:start] + text[end:]
	return strings.TrimRight(rest, "\n") + "\n"
}

func (d *Desktop) resolveGlobalRulesTarget() (string, error) {
	defaultGlobal := filepath.Join(moteconfig.ConfigDir(), "AGENTS.md")
	configured, err := d.systemPromptFile()
	if err != nil {
		return "", err
	}
	if configured == "" {
		return defaultGlobal, nil
	}
	return expandHomePath(configured), nil
}

func (d *Desktop) ensureSystemPromptFile(target string) error {
	raw, err := d.config.RawConfig()
	if err != nil {
		return err
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return err
	}
	agent, _ := parsed["agent"].(map[string]any)
	if agent == nil {
		agent = map[string]any{}
	}
	agent["system_prompt_file"] = target
	parsed["agent"] = agent
	encoded, err := json.MarshalIndent(parsed, "", "  ")
	if err != nil {
		return err
	}
	return d.config.SaveRawConfig(string(encoded) + "\n")
}

func (d *Desktop) RulesState(ctx context.Context, dir string) (RulesState, error) {
	defaultGlobal := filepath.Join(moteconfig.ConfigDir(), "AGENTS.md")
	configured, err := d.systemPromptFile()
	if err != nil {
		return RulesState{}, err
	}
	state := RulesState{GlobalPath: defaultGlobal, WorkspaceFiles: []RuleFile{}, MaxProjectBytes: 32 * 1024}
	if configured == "" {
		state.GlobalPath = defaultGlobal
		state.GlobalConfigured = false
	} else {
		expanded := expandHomePath(configured)
		state.GlobalPath = expanded
		state.GlobalConfigured = true
		state.UseCustomFile = filepath.Clean(expanded) != filepath.Clean(defaultGlobal)
	}
	if data, err := os.ReadFile(state.GlobalPath); err == nil {
		state.GlobalContent = stripMemoriesBlock(string(data))
	}
	if dir != "" {
		if folder, err := d.folders.Get(dir); err == nil {
			state.WorkspaceDir = folder.Directory
			state.WorkspaceTrusted = folder.Trusted
			for _, name := range []string{"MOTE.md", "AGENTS.md", "AGENTS.override.md", "CLAUDE.md"} {
				p := filepath.Join(folder.Directory, name)
				rf := RuleFile{Name: name, Path: p}
				if info, err := os.Stat(p); err == nil && info.Mode().IsRegular() {
					rf.Exists = true
					rf.Size = int(info.Size())
					if data, err := os.ReadFile(p); err == nil && len(data) <= 512<<10 {
						rf.Content = string(data)
					}
				}
				state.WorkspaceFiles = append(state.WorkspaceFiles, rf)
			}
		}
	}
	return state, nil
}

// SaveGlobalRules writes the user-wide rules file and wires Mote's
// agent.system_prompt_file so every workspace inherits it.
func (d *Desktop) SaveGlobalRules(ctx context.Context, text string) error {
	target, err := d.resolveGlobalRulesTarget()
	if err != nil {
		return err
	}
	if !isWithinDir(moteconfig.ConfigDir(), target) {
		return errors.New("refusing to write global rules outside Mote config directory")
	}
	base := strings.TrimRight(stripMemoriesBlock(text), "\n")
	mems, merr := d.readMemories()
	if merr != nil {
		mems = nil
	}
	combined := base
	if block := renderMemoriesBlock(mems); block != "" {
		if combined != "" {
			combined += "\n\n"
		}
		combined += block
	}
	if combined != "" {
		combined += "\n"
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
		return err
	}
	if err := writeFileAtomic(target, []byte(combined), 0o600); err != nil {
		return err
	}
	if err := d.ensureSystemPromptFile(target); err != nil {
		return err
	}
	d.record("", "", "rules.global.save", "", nil)
	// system_prompt_file lives in config.json and is read at process start;
	// recycle idle workspace servers so active turns are not killed mid-flight.
	d.recycleIdleServers()
	return nil
}

// --- memories (managed memories injected into the global rules file) --------

// Memory is one durable personal memory stored in memories.json and injected
// dynamically by Mote (ranked by importance) across all sessions.
type Memory struct {
	ID         string `json:"id"`
	Text       string `json:"text"`
	Category   string `json:"category,omitempty"`
	Importance int    `json:"importance,omitzero"`
	Enabled    bool   `json:"enabled"`
	Source     string `json:"source,omitempty"`
	CreatedAt  int64  `json:"createdAt,omitempty"`
	UpdatedAt  int64  `json:"updatedAt,omitempty"`
}

func effectiveMemoryImportance(v int) int {
	switch {
	case v >= 3:
		return 3
	case v == 1:
		return 1
	default:
		return 2
	}
}

func normalizeMemoryCategory(cat, text string) string {
	switch strings.ToLower(strings.TrimSpace(cat)) {
	case "url":
		return "url"
	case "preference":
		return "preference"
	case "workflow":
		return "workflow"
	case "fact":
		return "fact"
	default:
		lower := strings.ToLower(text)
		if strings.Contains(lower, "http://") || strings.Contains(lower, "https://") {
			return "url"
		}
		return "fact"
	}
}

func sortMemories(list []Memory) {
	slices.SortStableFunc(list, func(a, b Memory) int {
		if c := cmp.Compare(effectiveMemoryImportance(b.Importance), effectiveMemoryImportance(a.Importance)); c != 0 {
			return c
		}
		if c := cmp.Compare(b.UpdatedAt, a.UpdatedAt); c != 0 {
			return c
		}
		return cmp.Compare(a.ID, b.ID)
	})
}

var secretMemoryPattern = regexp.MustCompile(`(?i)(?:sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}|bearer\s+[a-z0-9._-]{16,}|(?:password|passwd|pwd|api[_-]?key|secret|token|cookie|otp)\s*[:=]\s*\S+|(?:密码|口令|验证码|秘钥|密钥)\s*[：:=]\s*\S+)`)

func memoriesPath() string { return filepath.Join(moteconfig.ConfigDir(), "memories.json") }

func resolveProjectMemoryRoot(workspace string) string {
	ws := strings.TrimSpace(workspace)
	if ws == "" {
		return ""
	}
	abs, err := filepath.Abs(ws)
	if err != nil {
		abs = filepath.Clean(ws)
	}
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		abs = resolved
	}
	abs = filepath.Clean(abs)
	for dir := abs; ; {
		gitPath := filepath.Join(dir, ".git")
		if info, err := os.Stat(gitPath); err == nil {
			if info.IsDir() {
				return dir
			}
			if mainRoot := resolveWorktreeMainRoot(dir, gitPath); mainRoot != "" {
				return mainRoot
			}
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return abs
}

func resolveWorktreeMainRoot(worktreeDir, dotGitFile string) string {
	info, err := os.Stat(dotGitFile)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 4096 {
		return ""
	}
	raw, err := os.ReadFile(dotGitFile)
	if err != nil {
		return ""
	}
	var gitDir string
	for line := range strings.SplitSeq(string(raw), "\n") {
		if rest, ok := strings.CutPrefix(strings.TrimSpace(line), "gitdir:"); ok {
			gitDir = strings.TrimSpace(rest)
			break
		}
	}
	if gitDir == "" {
		return ""
	}
	if !filepath.IsAbs(gitDir) {
		gitDir = filepath.Join(worktreeDir, gitDir)
	}
	gitDir = filepath.Clean(gitDir)
	if resolved, err := filepath.EvalSymlinks(gitDir); err == nil {
		gitDir = resolved
	}
	if rawCommon, err := os.ReadFile(filepath.Join(gitDir, "commondir")); err == nil {
		if relCommon := strings.TrimSpace(string(rawCommon)); relCommon != "" {
			commonDir := relCommon
			if !filepath.IsAbs(commonDir) {
				commonDir = filepath.Join(gitDir, commonDir)
			}
			commonDir = filepath.Clean(commonDir)
			if resolved, err := filepath.EvalSymlinks(commonDir); err == nil {
				commonDir = resolved
			}
			if filepath.Base(commonDir) == ".git" {
				return filepath.Clean(filepath.Dir(commonDir))
			}
		}
	}
	worktreesDir := filepath.Dir(gitDir)
	dotGitDir := filepath.Dir(worktreesDir)
	if filepath.Base(worktreesDir) == "worktrees" && filepath.Base(dotGitDir) == ".git" {
		return filepath.Clean(filepath.Dir(dotGitDir))
	}
	return ""
}

func projectMemorySlug(base string) string {
	var b strings.Builder
	lastDash := false
	for _, r := range base {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_':
			b.WriteRune(r)
			lastDash = false
		case (r == '-' || r == '.') && b.Len() > 0 && !lastDash:
			b.WriteByte('-')
			lastDash = true
		default:
			if b.Len() > 0 && !lastDash {
				b.WriteByte('-')
				lastDash = true
			}
		}
		if b.Len() >= 32 {
			break
		}
	}
	slug := strings.Trim(b.String(), "-.")
	if slug == "" {
		return "project"
	}
	return slug
}

func projectMemoriesPath(workspace string) string {
	root := resolveProjectMemoryRoot(workspace)
	if root == "" {
		return ""
	}
	hashInput := filepath.ToSlash(root)
	if runtime.GOOS == "windows" {
		hashInput = strings.ToLower(hashInput)
	}
	sum := sha256.Sum256([]byte(hashInput))
	key := fmt.Sprintf("%s-%x", projectMemorySlug(filepath.Base(root)), sum[:8])
	return filepath.Join(moteconfig.ConfigDir(), "projects", key, "memories.json")
}

func readMemoriesAt(path string) ([]Memory, error) {
	if path == "" {
		return []Memory{}, nil
	}
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return []Memory{}, nil
	}
	if err != nil {
		return nil, err
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return []Memory{}, nil
	}
	var list []Memory
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, err
	}
	if list == nil {
		list = []Memory{}
	}
	return list, nil
}

func writeMemoriesAt(path string, list []Memory) error {
	if list == nil {
		list = []Memory{}
	}
	data, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return writeFileAtomic(path, data, 0o600)
}

func (d *Desktop) readMemories() ([]Memory, error) {
	return readMemoriesAt(memoriesPath())
}

func (d *Desktop) writeMemories(list []Memory) error {
	return writeMemoriesAt(memoriesPath(), list)
}

func renderMemoriesBlock(mems []Memory) string {
	var lines []string
	for _, m := range mems {
		if !m.Enabled {
			continue
		}
		text := strings.TrimSpace(m.Text)
		if text == "" {
			continue
		}
		for _, line := range strings.Split(text, "\n") {
			lines = append(lines, "- "+strings.TrimSpace(line))
		}
	}
	if len(lines) == 0 {
		return ""
	}
	return memoriesStartMarker + "\n## 长期记忆（MoteBench）\n" + strings.Join(lines, "\n") + "\n" + memoriesEndMarker
}

func (d *Desktop) syncMemoriesToRules(list []Memory) error {
	target, err := d.resolveGlobalRulesTarget()
	if err != nil {
		return err
	}
	base := ""
	if data, err := os.ReadFile(target); err == nil {
		base = strings.TrimRight(stripMemoriesBlock(string(data)), "\n")
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	combined := base
	if block := renderMemoriesBlock(list); block != "" {
		if combined != "" {
			combined += "\n\n"
		}
		combined += block
	}
	if combined != "" {
		combined += "\n"
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
		return err
	}
	if err := writeFileAtomic(target, []byte(combined), 0o600); err != nil {
		return err
	}
	return d.ensureSystemPromptFile(target)
}

// Memories lists all managed memories ranked by importance.
func (d *Desktop) Memories() ([]Memory, error) {
	list, err := d.readMemories()
	if err != nil {
		return nil, err
	}
	for i := range list {
		list[i].Category = normalizeMemoryCategory(list[i].Category, list[i].Text)
		list[i].Importance = effectiveMemoryImportance(list[i].Importance)
	}
	sortMemories(list)
	return list, nil
}

// SaveMemory creates or updates a memory and syncs it into global rules.
func (d *Desktop) SaveMemory(mem Memory) (Memory, error) {
	mem.Text = strings.TrimSpace(mem.Text)
	if mem.Text == "" {
		return Memory{}, errors.New("memory text is empty")
	}
	if secretMemoryPattern.MatchString(mem.Text) {
		return Memory{}, errors.New("refused to save secret/credential-like content in memory")
	}
	mem.Category = normalizeMemoryCategory(mem.Category, mem.Text)
	if mem.Importance <= 0 {
		if mem.Category == "url" {
			mem.Importance = 3
		} else {
			mem.Importance = 2
		}
	}
	mem.Importance = effectiveMemoryImportance(mem.Importance)
	d.memMu.Lock()
	defer d.memMu.Unlock()
	list, err := d.readMemories()
	if err != nil {
		return Memory{}, err
	}
	now := time.Now().UnixMilli()
	if mem.ID == "" {
		mem.ID = "mem-" + uuid.New().String()
		mem.CreatedAt = now
	}
	mem.UpdatedAt = now
	found := false
	for i := range list {
		if list[i].ID == mem.ID {
			if list[i].CreatedAt != 0 {
				mem.CreatedAt = list[i].CreatedAt
			}
			if strings.TrimSpace(mem.Source) == "" {
				mem.Source = cmp.Or(list[i].Source, "user")
			}
			list[i] = mem
			found = true
			break
		}
	}
	if !found {
		if strings.TrimSpace(mem.Source) == "" {
			mem.Source = "user"
		}
		list = append(list, mem)
	}
	sortMemories(list)
	if err := d.writeMemories(list); err != nil {
		return Memory{}, err
	}
	if err := d.syncMemoriesToRules(list); err != nil {
		return Memory{}, err
	}
	d.record("", "", "memory.save", mem.ID, nil)
	d.reloadActiveServers(context.Background())
	return mem, nil
}

// DeleteMemory removes a memory by ID.
func (d *Desktop) DeleteMemory(id string) error {
	d.memMu.Lock()
	defer d.memMu.Unlock()
	list, err := d.readMemories()
	if err != nil {
		return err
	}
	next := make([]Memory, 0, len(list))
	for _, m := range list {
		if m.ID != id {
			next = append(next, m)
		}
	}
	if len(next) == len(list) {
		return errors.New("memory not found")
	}
	if err := d.writeMemories(next); err != nil {
		return err
	}
	if err := d.syncMemoriesToRules(next); err != nil {
		return err
	}
	d.record("", "", "memory.delete", id, nil)
	d.reloadActiveServers(context.Background())
	return nil
}

// ProjectMemories lists project-isolated memories for dir's canonical Git/project root.
func (d *Desktop) ProjectMemories(dir string) ([]Memory, error) {
	path := projectMemoriesPath(dir)
	if path == "" {
		return []Memory{}, nil
	}
	d.memMu.Lock()
	list, err := readMemoriesAt(path)
	d.memMu.Unlock()
	if err != nil {
		return nil, err
	}
	for i := range list {
		list[i].Category = normalizeMemoryCategory(list[i].Category, list[i].Text)
		list[i].Importance = effectiveMemoryImportance(list[i].Importance)
	}
	sortMemories(list)
	return list, nil
}

// SaveProjectMemory creates or updates a project-isolated memory entry for dir.
func (d *Desktop) SaveProjectMemory(dir string, mem Memory) (Memory, error) {
	path := projectMemoriesPath(dir)
	if path == "" {
		return Memory{}, errors.New("project memory requires an active workspace")
	}
	mem.Text = strings.TrimSpace(mem.Text)
	if mem.Text == "" {
		return Memory{}, errors.New("memory text is empty")
	}
	if len([]rune(mem.Text)) > 500 {
		return Memory{}, errors.New("memory text is too long (max 500 characters)")
	}
	if secretMemoryPattern.MatchString(mem.Text) {
		return Memory{}, errors.New("refused to save secret/credential-like content in memory")
	}
	mem.Category = normalizeMemoryCategory(mem.Category, mem.Text)
	if mem.Importance <= 0 {
		if mem.Category == "url" {
			mem.Importance = 3
		} else {
			mem.Importance = 2
		}
	}
	mem.Importance = effectiveMemoryImportance(mem.Importance)
	d.memMu.Lock()
	defer d.memMu.Unlock()
	list, err := readMemoriesAt(path)
	if err != nil {
		return Memory{}, err
	}
	now := time.Now().UnixMilli()
	if mem.ID == "" {
		mem.ID = "mem-" + uuid.New().String()
		mem.CreatedAt = now
	}
	mem.UpdatedAt = now
	found := false
	for i := range list {
		if list[i].ID == mem.ID {
			if list[i].CreatedAt != 0 {
				mem.CreatedAt = list[i].CreatedAt
			}
			if strings.TrimSpace(mem.Source) == "" {
				mem.Source = cmp.Or(list[i].Source, "user")
			}
			list[i] = mem
			found = true
			break
		}
	}
	if !found {
		if strings.TrimSpace(mem.Source) == "" {
			mem.Source = "user"
		}
		list = append(list, mem)
	}
	sortMemories(list)
	if err := writeMemoriesAt(path, list); err != nil {
		return Memory{}, err
	}
	d.record(dir, "", "memory.project.save", mem.ID, nil)
	d.reloadActiveServers(context.Background())
	return mem, nil
}

// DeleteProjectMemory removes a project-isolated memory entry for dir by ID.
func (d *Desktop) DeleteProjectMemory(dir, id string) error {
	path := projectMemoriesPath(dir)
	if path == "" {
		return errors.New("project memory requires an active workspace")
	}
	d.memMu.Lock()
	defer d.memMu.Unlock()
	list, err := readMemoriesAt(path)
	if err != nil {
		return err
	}
	next := make([]Memory, 0, len(list))
	for _, m := range list {
		if m.ID != id {
			next = append(next, m)
		}
	}
	if len(next) == len(list) {
		return errors.New("project memory not found")
	}
	if err := writeMemoriesAt(path, next); err != nil {
		return err
	}
	d.record(dir, "", "memory.project.delete", id, nil)
	d.reloadActiveServers(context.Background())
	return nil
}

func validWorkspaceRuleName(name string) bool {
	switch name {
	case "MOTE.md", "AGENTS.md", "AGENTS.override.md", "CLAUDE.md":
		return true
	}
	return false
}

func (d *Desktop) SaveWorkspaceRule(ctx context.Context, dir, name, text string) error {
	if !validWorkspaceRuleName(name) {
		return errors.New("unsupported workspace rule file")
	}
	folder, err := d.folders.Get(dir)
	if err != nil {
		return err
	}
	target := filepath.Join(folder.Directory, name)
	if err := writeFileAtomic(target, []byte(text), 0o644); err != nil {
		return err
	}
	d.record(dir, "", "rules.workspace.save", name, nil)
	d.reloadActiveServers(ctx)
	return nil
}

func (d *Desktop) DeleteWorkspaceRule(ctx context.Context, dir, name string) error {
	if !validWorkspaceRuleName(name) {
		return errors.New("unsupported workspace rule file")
	}
	folder, err := d.folders.Get(dir)
	if err != nil {
		return err
	}
	target := filepath.Join(folder.Directory, name)
	if err := os.Remove(target); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	d.record(dir, "", "rules.workspace.delete", name, nil)
	d.reloadActiveServers(ctx)
	return nil
}

func writeFileAtomic(path string, data []byte, mode os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".mote-bench-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(mode); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, path)
}

// --- custom commands (global .mote/commands) --------------------------------

type CustomCommandView struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Content     string `json:"content"`
	Path        string `json:"path"`
	Scope       string `json:"scope,omitempty"`
	Editable    bool   `json:"editable,omitempty"`
}

func (d *Desktop) commandRoot(dir, scope string) (string, error) {
	switch scope {
	case "user":
		return filepath.Join(moteconfig.ConfigDir(), "commands"), nil
	case "workspace":
		folder, err := d.folders.Get(dir)
		if err != nil {
			return "", err
		}
		if !folder.Trusted {
			return "", errors.New("trust this workspace before editing project commands")
		}
		return filepath.Join(folder.Directory, ".mote", "commands"), nil
	default:
		return "", errors.New("commands can only be saved in the user or workspace scope")
	}
}

func scanCommandsDir(root, scope string) []CustomCommandView {
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil
	}
	out := make([]CustomCommandView, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".md") {
			continue
		}
		path := filepath.Join(root, e.Name())
		data, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		content := string(data)
		name, desc := skillNameFromContent(content, strings.TrimSuffix(e.Name(), filepath.Ext(e.Name())))
		out = append(out, CustomCommandView{Name: name, Description: desc, Content: content, Path: path, Scope: scope, Editable: true})
	}
	return out
}

func (d *Desktop) CustomCommands(ctx context.Context, dir string) ([]CustomCommandView, error) {
	out := []CustomCommandView{}
	roots := []string{filepath.Join(moteconfig.ConfigDir(), "commands")}
	scopes := []string{"user"}
	if dir != "" {
		if folder, err := d.folders.Get(dir); err == nil && folder.Trusted {
			roots = append(roots, filepath.Join(folder.Directory, ".mote", "commands"))
			scopes = append(scopes, "workspace")
		}
	}
	seen := map[string]bool{}
	for i, root := range roots {
		for _, cmd := range scanCommandsDir(root, scopes[i]) {
			if seen[cmd.Name] {
				continue
			}
			seen[cmd.Name] = true
			out = append(out, cmd)
		}
	}
	slices.SortFunc(out, func(a, b CustomCommandView) int { return strings.Compare(a.Name, b.Name) })
	return out, nil
}

// SaveCustomCommand creates or updates a markdown slash command.
func (d *Desktop) SaveCustomCommand(ctx context.Context, dir, scope, name, description, body string) (CustomCommandView, error) {
	name = strings.TrimSpace(name)
	if !validSkillDirName(name) {
		return CustomCommandView{}, errors.New("command name must use lowercase letters, numbers, dots, dashes or underscores")
	}
	root, err := d.commandRoot(dir, scope)
	if err != nil {
		return CustomCommandView{}, err
	}
	fileName := name + ".md"
	for _, existing := range scanCommandsDir(root, scope) {
		if existing.Name == name {
			fileName = filepath.Base(existing.Path)
			break
		}
	}
	body = strings.TrimSpace(strings.ReplaceAll(body, "\r\n", "\n"))
	front := "---\nname: " + yamlQuote(name) + "\ndescription: " + yamlQuote(description) + "\n---\n\n" + body + "\n"
	if err := os.MkdirAll(root, 0o700); err != nil {
		return CustomCommandView{}, err
	}
	path := filepath.Join(root, fileName)
	if err := writeFileAtomic(path, []byte(front), 0o600); err != nil {
		return CustomCommandView{}, err
	}
	d.record(dir, "", "command.save", scope+"/"+name, nil)
	d.reloadActiveServers(ctx)
	return CustomCommandView{Name: name, Description: strings.TrimSpace(description), Content: front, Path: path, Scope: scope, Editable: true}, nil
}

// DeleteCustomCommand removes a markdown slash command.
func (d *Desktop) DeleteCustomCommand(ctx context.Context, dir, scope, name string) error {
	if !validSkillDirName(name) {
		return errors.New("invalid command name")
	}
	root, err := d.commandRoot(dir, scope)
	if err != nil {
		return err
	}
	target := ""
	for _, existing := range scanCommandsDir(root, scope) {
		if existing.Name == name || strings.TrimSuffix(filepath.Base(existing.Path), filepath.Ext(existing.Path)) == name {
			target = existing.Path
			break
		}
	}
	if target == "" {
		target = filepath.Join(root, name+".md")
	}
	rel, err := filepath.Rel(root, target)
	if err != nil || !filepath.IsLocal(rel) {
		return errors.New("invalid command path")
	}
	if err := os.Remove(target); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	d.record(dir, "", "command.delete", scope+"/"+name, nil)
	d.reloadActiveServers(ctx)
	return nil
}

// v2 had a single marker, so missing legacy names are intentional deletions.
// Only migrate a legacy document when it matches a known shipped version.
var bundledV2 = map[string][]string{
	"browser-sop-creator": {"5931fbbf323849b3d36a8510c721a7031f0ce7a6f1296022d0408633a7b241ea", "062cdc9264d44d984b54b267a45c2b20d8ff5c6b5261d0aef33b34e47ca7ff99"},
	"code-review":         {"88321fcd1143a9ad94d07c90124ee41e9fe33b1f7e6a2f635801e51ff5fb1757"},
	"commit-and-pr":       {"ef9d7fe5c273dba49c2b66345a355d47b3e8c7375e9fb9e5cf50e45479fff5c6"},
	"data-analysis":       {"599c30bdad8aef7034f59b5589a4980735cc5f767d8bb1045cd4b075918f301d"},
	"project-init":        {"33ad74077306715412112ab6a28e9927ae395d8b31209a8c113a21eae9393d28"},
	"scheduled-tasks":     {"977ce545a1885da04a7b1b8196d098b9940a33b9979b6cb975b70e63abafe04a"},
	"skill-creator":       {"254f4b26f1b85de3c8f539cff65c70881a161a93b3f71b6240c2a901d3897e4b"},
	"systematic-debug":    {"325329675f0dc74c4d319cf1db11b2100007935844c08108a6247bec9bdf8d26"},
	"web-ui-verify":       {"cc38a335ef747f144064e13480cff8e7220dccd5cf3f393b991b68f73d199af1", "093f6a0e7eaf262715149bb8c26a3add9906576b823e2d3c496a808e164af66d"},
}

func skillDigest(data []byte) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.ReplaceAll(string(data), "\r\n", "\n"))))
}

// InstallBundledSkills tracks the last installed SKILL.md for each name.
// New skills are copied as a directory. Upgrades touch only unmodified guides,
// leaving user resources, disabled settings and deleted skills alone.
func (d *Desktop) InstallBundledSkills(resources string) error {
	if resources == "" || d.dataDir == "" {
		return nil
	}
	manifest := filepath.Join(d.dataDir, ".bundled-skills-v3.json")
	installed := map[string]string{}
	raw, err := os.ReadFile(manifest)
	if err == nil {
		if err := json.Unmarshal(raw, &installed); err != nil || installed == nil {
			return errors.New("invalid bundled skills manifest")
		}
	} else if !os.IsNotExist(err) {
		return err
	} else if _, err := os.Stat(filepath.Join(d.dataDir, ".bundled-skills-v2")); err == nil {
		for name := range bundledV2 {
			installed[name] = "legacy"
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	destRoot := filepath.Join(moteconfig.ConfigDir(), "skills")
	seen := map[string]bool{}
	for _, root := range []string{filepath.Join(resources, runtime.GOOS+"-"+runtime.GOARCH, "skills"), filepath.Join(resources, "skills")} {
		entries, err := os.ReadDir(root)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		for _, entry := range entries {
			name := entry.Name()
			if !entry.IsDir() || seen[name] || !skillNamePattern.MatchString(name) {
				continue
			}
			src := filepath.Join(root, name)
			guide, err := os.ReadFile(filepath.Join(src, "SKILL.md"))
			if os.IsNotExist(err) {
				continue
			}
			if err != nil {
				return err
			}
			seen[name] = true
			dest := filepath.Join(destRoot, name)
			old, known := installed[name]
			next := skillDigest(guide)
			if old == next {
				continue
			}
			info, err := os.Lstat(dest)
			if os.IsNotExist(err) {
				if known {
					continue
				}
				if err := copyDir(src, dest); err != nil {
					return err
				}
				installed[name] = next
				continue
			}
			if err != nil {
				return err
			}
			if !info.IsDir() {
				continue
			}
			file := filepath.Join(dest, "SKILL.md")
			info, err = os.Lstat(file)
			if os.IsNotExist(err) {
				installed[name] = "user"
				continue
			}
			if err != nil {
				return err
			}
			if !info.Mode().IsRegular() {
				continue
			}
			current, err := os.ReadFile(file)
			if err != nil {
				return err
			}
			digest := skillDigest(current)
			if digest == next {
				installed[name] = next
				continue
			}
			if old != digest && !(old == "legacy" && slices.Contains(bundledV2[name], digest)) {
				installed[name] = "user"
				continue
			}
			if err := writeFileAtomic(file, guide, 0600); err != nil {
				return err
			}
			installed[name] = next
		}
	}
	if len(seen) == 0 {
		return nil
	}
	data, err := json.Marshal(installed)
	if err != nil {
		return err
	}
	if string(data) == string(raw) {
		return nil
	}
	return writeFileAtomic(manifest, data, 0600)
}

func copyDir(src, dest string) error {
	return filepath.WalkDir(src, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dest, rel)
		if entry.IsDir() {
			return os.MkdirAll(target, 0o700)
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
			return err
		}
		return os.WriteFile(target, data, 0o600)
	})
}
