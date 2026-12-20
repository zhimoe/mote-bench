package desktop

import (
	"context"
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

	"github.com/zhimoe/mote-bench/internal/mote"
	"github.com/zhimoe/mote-bench/internal/moteconfig"
	"github.com/zhimoe/mote-bench/internal/process"
)

var skillNamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,63}$`)

// --- providers / models -----------------------------------------------------

func (d *Desktop) Providers() (moteconfig.ProvidersState, error) {
	return d.config.Providers()
}

// SaveProvider persists a provider profile and recycles workspace servers so
// the new credentials/endpoints apply immediately.
func (d *Desktop) SaveProvider(in moteconfig.ProviderInput) (moteconfig.ProvidersState, error) {
	if err := d.config.SaveProvider(in); err != nil {
		return d.config.Providers()
	}
	d.record("", "", "provider.save", in.ID, nil)
	d.mote.CloseAll()
	return d.config.Providers()
}

func (d *Desktop) SetDefaultProvider(id string) (moteconfig.ProvidersState, error) {
	if err := d.config.SetDefaultProvider(id); err != nil {
		return d.config.Providers()
	}
	d.mote.CloseAll()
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
		return d.config.ReadSettings()
	}
	d.record("", "", "settings.save", in.PermissionsMode+"/"+in.SandboxMode, nil)
	d.mote.CloseAll()
	return d.config.ReadSettings()
}

func (d *Desktop) RawConfig() (string, error) { return d.config.RawConfig() }

func (d *Desktop) SaveRawConfig(text string) (string, error) {
	if err := d.config.SaveRawConfig(text); err != nil {
		return d.config.RawConfig()
	}
	d.record("", "", "settings.raw", "", nil)
	d.mote.CloseAll()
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
	runCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Minute)
	defer cancel()
	cmd := process.Command(runCtx, info.Path, "mcp", action, "--workspace", dir, name)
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
	Content     string `json:"content"`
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
		if !entry.IsDir() {
			continue
		}
		dirName := entry.Name()
		path := filepath.Join(root, dirName, "SKILL.md")
		data, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		content := string(data)
		name, desc := skillNameFromContent(content, dirName)
		out = append(out, SkillRecord{
			Name: name, Description: desc, Dir: dirName, Path: path, Source: scope, Scope: scope,
			Editable: editable && validSkillDirName(dirName), Content: content,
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
					Path: clean, Source: scope, Scope: scope, Editable: editable, Loaded: true, Content: content,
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
		Source: scope, Scope: scope, Editable: true, Loaded: true, Content: front,
	}, nil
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
	// recycle workspace servers so the new global rules take effect.
	if d.mote != nil {
		d.mote.CloseAll()
	}
	return nil
}

// --- memories (managed memories injected into the global rules file) --------

// Memory is one durable instruction that MoteBench appends to the global rules
// so every workspace inherits it.
type Memory struct {
	ID        string `json:"id"`
	Text      string `json:"text"`
	Enabled   bool   `json:"enabled"`
	CreatedAt int64  `json:"createdAt,omitempty"`
	UpdatedAt int64  `json:"updatedAt,omitempty"`
}

func memoriesPath() string { return filepath.Join(moteconfig.ConfigDir(), "memories.json") }

func (d *Desktop) readMemories() ([]Memory, error) {
	raw, err := os.ReadFile(memoriesPath())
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

func (d *Desktop) writeMemories(list []Memory) error {
	if list == nil {
		list = []Memory{}
	}
	data, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return writeFileAtomic(memoriesPath(), data, 0o600)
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

// Memories lists all managed memories.
func (d *Desktop) Memories() ([]Memory, error) {
	return d.readMemories()
}

// SaveMemory creates or updates a memory and syncs it into global rules.
func (d *Desktop) SaveMemory(mem Memory) (Memory, error) {
	mem.Text = strings.TrimSpace(mem.Text)
	if mem.Text == "" {
		return Memory{}, errors.New("memory text is empty")
	}
	list, err := d.readMemories()
	if err != nil {
		return Memory{}, err
	}
	now := time.Now().UnixMilli()
	if mem.ID == "" {
		mem.ID = fmt.Sprintf("mem-%d", now)
		mem.CreatedAt = now
	}
	mem.UpdatedAt = now
	found := false
	for i := range list {
		if list[i].ID == mem.ID {
			if list[i].CreatedAt != 0 {
				mem.CreatedAt = list[i].CreatedAt
			}
			list[i] = mem
			found = true
			break
		}
	}
	if !found {
		list = append(list, mem)
	}
	if err := d.writeMemories(list); err != nil {
		return Memory{}, err
	}
	if err := d.syncMemoriesToRules(list); err != nil {
		return Memory{}, err
	}
	d.record("", "", "memory.save", mem.ID, nil)
	if d.mote != nil {
		d.mote.CloseAll()
	}
	return mem, nil
}

// DeleteMemory removes a memory by ID.
func (d *Desktop) DeleteMemory(id string) error {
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
	if d.mote != nil {
		d.mote.CloseAll()
	}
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

// skillDirRoots lists all skill directories Mote scans (for display in the UI).
func skillDirRoots() []string {
	home, _ := os.UserHomeDir()
	roots := []string{filepath.Join(moteconfig.ConfigDir(), "skills")}
	if home != "" {
		roots = append(roots, filepath.Join(home, ".agents", "skills"))
	}
	return roots
}

var _ = fmt.Sprintf

// InstallBundledSkills seeds the user's Mote skill library with the skills
// shipped in the app's resources the first time the app runs. Later edits or
// deletions by the user are preserved (the marker prevents re-seeding).
func (d *Desktop) InstallBundledSkills(resources string) error {
	if resources == "" || d.dataDir == "" {
		return nil
	}
	marker := filepath.Join(d.dataDir, ".bundled-skills-v1")
	if _, err := os.Stat(marker); err == nil {
		return nil
	}
	var roots []string
	for _, dir := range []string{
		filepath.Join(resources, runtime.GOOS+"-"+runtime.GOARCH, "skills"),
		filepath.Join(resources, "skills"),
	} {
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			roots = append(roots, dir)
		}
	}
	destRoot := filepath.Join(moteconfig.ConfigDir(), "skills")
	if err := os.MkdirAll(destRoot, 0o700); err != nil {
		return err
	}
	for _, root := range roots {
		entries, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			name := entry.Name()
			src := filepath.Join(root, name)
			if _, err := os.Stat(filepath.Join(src, "SKILL.md")); err != nil {
				continue
			}
			dest := filepath.Join(destRoot, name)
			if _, err := os.Stat(dest); err == nil {
				continue
			}
			if err := copyDir(src, dest); err != nil {
				return err
			}
		}
	}
	return os.WriteFile(marker, []byte("1\n"), 0o600)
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
