import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  Command,
  Copy,
  Download,
  FolderOpen,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
} from "lucide-react";
import { call } from "../../bridge";
import { cx, modKey } from "../../lib/format";
import type { CustomCommandView, ExternalSkillItem, SkillRecord, SkillsLibrary } from "../../types";
import {
  Button,
  EmptyState,
  Field,
  Hint,
  IconButton,
  Markdown,
  Modal,
  SearchInput,
  Spinner,
  Toggle,
  confirmAction,
  toast,
  toastError,
  useLocalState,
} from "../ui";

const SLUG_RE = /^[a-z0-9][a-z0-9._-]*$/;

const SKILL_BODY_PLACEHOLDER = `## 适用场景

当……时使用此技能

## 步骤

1. 第一步
2. 第二步

## 备注

- 添加示例、命令或防护规则。`;

type ScopeFilter = "all" | "user" | "workspace" | "shared";

const FILTERS: Array<{ value: ScopeFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "user", label: "用户" },
  { value: "workspace", label: "工作区" },
  { value: "shared", label: "共享" },
];

function errMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (error && typeof error === "object" && "message" in error) {
    const m = String((error as { message?: unknown }).message ?? "").trim();
    if (m) return m;
  }
  return fallback;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy copy */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

interface ParsedSkill {
  name: string;
  description: string;
  body: string;
  hasFrontmatter: boolean;
}

/** Minimal YAML frontmatter reader for SKILL.md / command files. */
function parseFrontmatter(content: string): ParsedSkill {
  const text = (content ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") {
    return { name: "", description: "", body: text, hasFrontmatter: false };
  }
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t === "---" || t === "...") {
      end = i;
      break;
    }
  }
  if (end < 0) return { name: "", description: "", body: text, hasFrontmatter: false };

  const fields: Record<string, string> = {};
  for (let i = 1; i < end; i++) {
    const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const key = m[1].toLowerCase();
    let value = m[2].trim();
    if (value === "|" || value === ">" || value === "|-" || value === ">-" || value === "|+" || value === ">+") {
      const folded = value.startsWith(">");
      const block: string[] = [];
      let j = i + 1;
      while (j < end) {
        const raw = lines[j];
        if (raw.startsWith(" ") || raw.startsWith("\t")) {
          block.push(raw.replace(/^\s{1,4}/, ""));
          j++;
        } else if (raw.trim() === "") {
          block.push("");
          j++;
        } else {
          break;
        }
      }
      i = j - 1;
      value = folded ? block.join(" ").replace(/\s+/g, " ").trim() : block.join("\n").trim();
    } else if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value
        .slice(1, -1)
        .replace(/\\(["\\])/g, "$1")
        .replace(/\\n/g, "\n");
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1).replace(/''/g, "'");
    }
    fields[key] = value;
  }
  const body = lines.slice(end + 1).join("\n").replace(/^\n+/, "");
  return {
    name: fields.name ?? "",
    description: fields.description ?? "",
    body,
    hasFrontmatter: true,
  };
}

function stripFrontmatter(content: string): string {
  return parseFrontmatter(content).body;
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .replace(/-{2,}/g, "-");
  return slug || "skill";
}

function uniqueSkillName(base: string, taken: Set<string>): string {
  const root = `${slugify(base)}-copy`;
  if (!taken.has(root.toLowerCase())) return root;
  for (let i = 2; i < 100; i++) {
    const candidate = `${root}-${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${root}-${Date.now()}`;
}

function skillKey(skill: Pick<SkillRecord, "scope" | "dir" | "name">): string {
  return `${skill.scope}:${skill.dir || skill.name}`;
}

function scopeLabel(scope: string): string {
  switch (scope) {
    case "user":
      return "我的技能";
    case "workspace":
      return "工作区";
    case "shared":
      return "共享";
    case "configured":
      return "内置";
    default:
      return scope || "技能";
  }
}

function scopeTone(scope: string): "accent" | "green" | "blue" | "amber" {
  switch (scope) {
    case "user":
      return "accent";
    case "workspace":
      return "green";
    case "shared":
      return "blue";
    default:
      return "amber";
  }
}

function userCommandsDirFor(userSkillsDir: string): string {
  const clean = userSkillsDir.replace(/\/+$/, "");
  if (clean.endsWith("/skills")) return `${clean.slice(0, -"/skills".length)}/commands`;
  return clean ? `${clean}/commands` : "~/.config/mote/commands";
}

function workspaceCommandsDirFor(workspaceSkillsDir: string): string {
  const clean = workspaceSkillsDir.replace(/\/+$/, "");
  if (clean.endsWith("/.mote/skills")) return `${clean.slice(0, -"/skills".length)}/commands`;
  if (clean.endsWith("/skills")) return `${clean.slice(0, -"/skills".length)}/commands`;
  return clean ? `${clean}/.mote/commands` : ".mote/commands";
}

/* ------------------------------------------------------------------ panel */

export function SkillsPanel({
  dir,
  onTrustWorkspace,
}: {
  dir: string;
  onTrustWorkspace?: (dir: string, trusted: boolean) => Promise<void>;
}): JSX.Element {
  const [lib, setLib] = useState<SkillsLibrary | null>(null);
  const [trusting, setTrusting] = useState(false);
  const [commands, setCommands] = useState<CustomCommandView[] | null>(null);
  const [commandsError, setCommandsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editorVersion, setEditorVersion] = useState(0);

  const [search, setSearch] = useState("");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [cmdsOpen, setCmdsOpen] = useLocalState<boolean>("mote.skills.commandsOpen", true);
  const [cmdEditor, setCmdEditor] = useState<{ command: CustomCommandView | null } | null>(null);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const seqRef = useRef(0);

  const refreshCommands = useCallback(async () => {
    try {
      const list = await call("CustomCommands", dir);
      setCommands(Array.isArray(list) ? list : []);
      setCommandsError(null);
    } catch (err) {
      setCommandsError(errMessage(err, "无法加载自定义命令"));
    }
  }, [dir]);

  const loadAll = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    const [libRes, cmdRes] = await Promise.allSettled([call("SkillsLibrary", dir), call("CustomCommands", dir)]);
    if (seq !== seqRef.current) return;
    if (libRes.status === "fulfilled") {
      setLib(libRes.value);
      setLoadError(null);
    } else {
      setLoadError(errMessage(libRes.reason, "无法加载技能库"));
      toastError(libRes.reason, "无法加载技能库");
    }
    if (cmdRes.status === "fulfilled") {
      setCommands(Array.isArray(cmdRes.value) ? cmdRes.value : []);
      setCommandsError(null);
    } else {
      setCommands([]);
      setCommandsError(errMessage(cmdRes.reason, "无法加载自定义命令"));
    }
    setLoading(false);
  }, [dir]);

  useEffect(() => {
    setLib(null);
    setCommands(null);
    setSelectedKey(null);
    setCreating(false);
    setSearch("");
    setScopeFilter("all");
    setEditorVersion((n) => n + 1);
    void loadAll();
  }, [dir, loadAll]);

  const refreshLibrary = useCallback(async (): Promise<SkillsLibrary | null> => {
    const seq = ++seqRef.current;
    try {
      const next = await call("SkillsLibrary", dir);
      if (seq !== seqRef.current) return null;
      setLib(next);
      setLoadError(null);
      setEditorVersion((n) => n + 1);
      return next;
    } catch (err) {
      if (seq === seqRef.current) toastError(err, "无法刷新技能库");
      return null;
    }
  }, [dir]);

  const allSkills = useMemo(() => lib?.skills ?? [], [lib]);
  const selectedSkill = useMemo(
    () => allSkills.find((s) => skillKey(s) === selectedKey) ?? null,
    [allSkills, selectedKey],
  );

  const counts = useMemo(
    () => ({
      all: allSkills.length,
      user: allSkills.filter((s) => s.scope === "user").length,
      workspace: allSkills.filter((s) => s.scope === "workspace").length,
      shared: allSkills.filter((s) => s.scope === "shared" || s.scope === "configured").length,
    }),
    [allSkills],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allSkills.filter((s) => {
      if (scopeFilter === "user" && s.scope !== "user") return false;
      if (scopeFilter === "workspace" && s.scope !== "workspace") return false;
      if (scopeFilter === "shared" && s.scope !== "shared" && s.scope !== "configured") return false;
      if (!q) return true;
      return `${s.name} ${s.description} ${s.source} ${s.dir}`.toLowerCase().includes(q);
    });
  }, [allSkills, scopeFilter, search]);

  const groups = useMemo(() => {
    const order: Array<{ scope: string; label: string }> = [
      { scope: "user", label: "我的技能" },
      { scope: "workspace", label: "工作区" },
      { scope: "shared", label: "共享" },
      { scope: "configured", label: "内置" },
    ];
    const known = new Set(order.map((g) => g.scope));
    const result = order
      .map((g) => ({ ...g, items: filtered.filter((s) => s.scope === g.scope) }))
      .filter((g) => g.items.length > 0);
    const extras = filtered.filter((s) => !known.has(s.scope));
    if (extras.length) result.push({ scope: "__other", label: "其他", items: extras });
    return result;
  }, [filtered]);

  const userNames = useMemo(
    () => new Set(allSkills.filter((s) => s.scope === "user").map((s) => (s.name || s.dir).toLowerCase())),
    [allSkills],
  );
  const workspaceNames = useMemo(
    () => new Set(allSkills.filter((s) => s.scope === "workspace").map((s) => (s.name || s.dir).toLowerCase())),
    [allSkills],
  );

  const handleSkillSaved = async (saved: SkillRecord | null, prev: SkillRecord) => {
    const next = await refreshLibrary();
    if (!next) return;
    const desired = saved && saved.scope && saved.dir ? `${saved.scope}:${saved.dir}` : `${prev.scope}:${prev.dir}`;
    setSelectedKey(next.skills.some((s) => skillKey(s) === desired) ? desired : null);
  };

  const handleSkillDeleted = async () => {
    setSelectedKey(null);
    await refreshLibrary();
  };

  const handleToggleSkill = async (skill: SkillRecord, enabled: boolean) => {
    const key = skillKey(skill);
    if (togglingKey) return;
    setTogglingKey(key);
    try {
      const next = await call("SetSkillEnabled", dir, skill.name || skill.dir, enabled);
      setLib(next);
      setEditorVersion((n) => n + 1);
      toast(
        enabled
          ? `已启用技能 ${skill.name || skill.dir}`
          : `已禁用技能 ${skill.name || skill.dir}（目录保留，不占用 Prompt 预算）`,
        "success",
      );
    } catch (err) {
      toastError(err, "无法切换技能状态");
    } finally {
      setTogglingKey(null);
    }
  };

  const handleSkillCreated = async (saved: SkillRecord | null, scope: string, typedName: string) => {
    const next = await refreshLibrary();
    setCreating(false);
    if (!next) {
      setSelectedKey(null);
      return;
    }
    const candidates: string[] = [];
    if (saved?.scope && saved?.dir) candidates.push(`${saved.scope}:${saved.dir}`);
    if (saved?.scope && saved?.name) candidates.push(`${saved.scope}:${saved.name}`);
    candidates.push(`${scope}:${typedName}`);
    const match = candidates.find((k) => next.skills.some((s) => skillKey(s) === k));
    setSelectedKey(match ?? null);
  };

  const handleDuplicated = async (saved: SkillRecord | null, copyName: string) => {
    const next = await refreshLibrary();
    if (!next) return;
    const candidates: string[] = [];
    if (saved?.scope && saved?.dir) candidates.push(`${saved.scope}:${saved.dir}`);
    candidates.push(`user:${saved?.dir || copyName}`);
    const match = candidates.find((k) => next.skills.some((s) => skillKey(s) === k));
    if (match) setSelectedKey(match);
  };

  if (loading && !lib) {
    return (
      <div className="sp-panel">
        <div className="sp-loading">
          <Spinner /> 正在加载技能…
        </div>
      </div>
    );
  }

  if (loadError && !lib) {
    return (
      <div className="sp-panel">
        <div className="sp-error-state" role="alert">
          <div className="sp-error-icon">
            <AlertCircle size={18} />
          </div>
          <div className="sp-error-text">
            <strong>无法加载技能</strong>
            <span>{loadError}</span>
          </div>
          <Button variant="default" size="sm" onClick={() => void loadAll()}>
            <RefreshCw /> 重试
          </Button>
        </div>
      </div>
    );
  }

  if (!lib) return <div className="sp-panel" />;

  const userCommandsDir = userCommandsDirFor(lib.userDir || "~/.config/mote/skills");
  const workspaceCommandsDir = workspaceCommandsDirFor(lib.workspaceDir || "");

  return (
    <div className="sp-panel skills-panel">
      {lib.runtimeError && (
        <Hint tone="warn">
          加载技能时出现运行时警告：{lib.runtimeError}。你仍可查看和编辑技能文件。
        </Hint>
      )}
      {!lib.workspaceTrusted && lib.workspaceDir && (
        <div className="panel-trust-row">
          <Hint tone="warn">
            此工作区未受信任，因此未加载工作区技能（MOTE.md / .mote/skills / .agents/skills）。仅信任你了解的项目仓库。
          </Hint>
          {onTrustWorkspace && dir && (
            <Button
              size="sm"
              variant="soft"
              disabled={trusting}
              onClick={async () => {
                setTrusting(true);
                try {
                  await onTrustWorkspace(dir, true);
                  await refreshLibrary();
                  await refreshCommands();
                  toast("已信任工作区，工作区技能已加载", "success");
                } catch (e) {
                  toastError(e, "信任工作区失败");
                } finally {
                  setTrusting(false);
                }
              }}
            >
              {trusting ? <Spinner /> : <ShieldCheck size={13} />} 信任此工作区
            </Button>
          )}
        </div>
      )}

      <div className="skills-layout">
        <aside className="sp-card skills-pane skills-pane-list">
          <div className="skills-list-head">
            <div className="skills-list-top">
              <span className="sp-label">
                技能库 <span className="sp-label-count">{allSkills.length}</span>
              </span>
              <div className="skills-list-actions">
                <Button
                  size="sm"
                  variant="ghost"
                  title="从 ~/.claude/skills 扫描并一键导入"
                  onClick={() => setImportOpen(true)}
                >
                  <Download size={13} /> 导入
                </Button>
                <Button
                  size="sm"
                  variant="soft"
                  onClick={() => {
                    setCreating(true);
                    setSelectedKey(null);
                  }}
                >
                  <Plus /> 新建
                </Button>
              </div>
            </div>
            <SearchInput value={search} onChange={setSearch} placeholder="搜索技能…" icon={<Search />} />
            <div className="skills-chips" role="tablist" aria-label="按范围筛选技能">
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  role="tab"
                  aria-selected={scopeFilter === f.value}
                  className={cx("skills-chip", scopeFilter === f.value && "active")}
                  onClick={() => setScopeFilter(f.value)}
                >
                  {f.label}
                  <span className="skills-chip-count">{counts[f.value]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="skills-list" role="listbox" aria-label="技能">
            {groups.length === 0 ? (
              <div className="skills-list-empty">
                {allSkills.length === 0 ? (
                  <>尚无技能。创建一个技能来教会 Mote 可重复的工作流程。</>
                ) : (
                  <>没有技能匹配 {search.trim() ? `“${search.trim()}”` : "此筛选条件"}。</>
                )}
              </div>
            ) : (
              groups.map((group) => (
                <div key={group.scope} className="skills-group">
                  <div className="skills-group-label">
                    <span>{group.label}</span>
                    <span>{group.items.length}</span>
                  </div>
                  {group.items.map((skill) => {
                    const key = skillKey(skill);
                    const active = !creating && selectedKey === key;
                    const enabled = skill.enabled !== false;
                    return (
                      <div
                        key={key}
                        role="option"
                        tabIndex={0}
                        aria-selected={active}
                        className={cx("skills-row", `scope-${skill.scope}`, active && "active", !enabled && "is-disabled")}
                        onClick={() => {
                          setCreating(false);
                          setSelectedKey(key);
                        }}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setCreating(false);
                            setSelectedKey(key);
                          }
                        }}
                      >
                        <span className="skills-row-icon">
                          <BookOpen size={14} />
                        </span>
                        <span className="skills-row-main">
                          <span className="skills-row-name-line">
                            <span className="skills-row-name">{skill.name || skill.dir}</span>
                            {!enabled ? (
                              <span className="skills-pill-disabled" title="已禁用，不注入 Prompt 也不占 16 KiB 预算">
                                已禁用
                              </span>
                            ) : skill.loaded ? (
                              <span className="skills-pill-loaded" title="由 Mote 加载">
                                已加载
                              </span>
                            ) : null}
                            {!skill.editable && (
                              <span className="skills-row-lock" title="只读">
                                <Lock size={10} />
                              </span>
                            )}
                          </span>
                          <span className="skills-row-desc">{skill.description || "无描述"}</span>
                        </span>
                        <span
                          className="skills-row-toggle"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          <Toggle
                            checked={enabled}
                            disabled={togglingKey === key}
                            label={enabled ? `禁用 ${skill.name || skill.dir}` : `启用 ${skill.name || skill.dir}`}
                            onChange={(next) => void handleToggleSkill(skill, next)}
                          />
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </aside>

        <section className="sp-card skills-pane skills-pane-detail">
          {creating ? (
            <SkillCreateForm
              key="new-skill"
              dir={dir}
              lib={lib}
              userNames={userNames}
              workspaceNames={workspaceNames}
              onCancel={() => setCreating(false)}
              onSaved={handleSkillCreated}
            />
          ) : selectedSkill ? (
            selectedSkill.editable ? (
              <SkillEditor
                key={`${skillKey(selectedSkill)}:${editorVersion}`}
                dir={dir}
                skill={selectedSkill}
                toggling={togglingKey === skillKey(selectedSkill)}
                onToggle={(next) => void handleToggleSkill(selectedSkill, next)}
                onSaved={(saved) => handleSkillSaved(saved, selectedSkill)}
                onDeleted={handleSkillDeleted}
              />
            ) : (
              <SkillReadOnly
                key={`${skillKey(selectedSkill)}:${editorVersion}`}
                dir={dir}
                skill={selectedSkill}
                takenNames={userNames}
                toggling={togglingKey === skillKey(selectedSkill)}
                onToggle={(next) => void handleToggleSkill(selectedSkill, next)}
                onDuplicated={handleDuplicated}
              />
            )
          ) : (
            <div className="skills-empty-detail">
              <EmptyState
                icon={<Sparkles size={20} />}
                title={allSkills.length === 0 ? "尚无技能" : "选择一个技能"}
                description={
                  allSkills.length === 0
                    ? "技能可教会 Mote 可重复的工作流程。请在个人库或此工作区中创建一个。"
                    : "从库中选择一个技能以查看或编辑，或新建一个。"
                }
                action={
                  <Button
                    variant="soft"
                    onClick={() => {
                      setCreating(true);
                      setSelectedKey(null);
                    }}
                  >
                    <Plus /> 新建技能
                  </Button>
                }
              />
            </div>
          )}
        </section>
      </div>

      <section className="sp-card skills-commands">
        <button
          type="button"
          className="skills-cmd-toggle"
          onClick={() => setCmdsOpen((v) => !v)}
          aria-expanded={cmdsOpen}
        >
          <div className="sp-card-icon">
            <Command />
          </div>
          <div className="sp-card-titles">
            <div className="sp-card-title">
              自定义命令
              {commands && commands.length > 0 && <span className="sp-label-count">{commands.length}</span>}
            </div>
            <div className="sp-card-desc">
              通过 Markdown 文件定义、可使用 <code className="sp-code">/name</code> 调用的可复用提示词，支持新建、编辑与删除。
            </div>
          </div>
          <ChevronDown size={16} className={cx("skills-cmd-chevron", cmdsOpen && "open")} />
        </button>

        {cmdsOpen && (
          <div className="skills-cmd-body">
            <div className="skills-cmd-toolbar">
              <span className="skills-cmd-toolbar-hint">命令按作用域从用户与受信任工作区加载</span>
              <Button size="sm" variant="soft" onClick={() => setCmdEditor({ command: null })}>
                <Plus /> 新建命令
              </Button>
            </div>
            {commandsError ? (
              <Hint tone="warn">无法加载自定义命令：{commandsError}</Hint>
            ) : commands === null ? (
              <div className="skills-cmd-loading">
                <Spinner /> 正在加载命令…
              </div>
            ) : commands.length === 0 ? (
              <div className="skills-cmd-empty">
                <div className="skills-cmd-empty-title">
                  <Terminal size={14} /> 尚无自定义命令
                </div>
                <p>
                  Mote 从 <code className="sp-code">~/.config/mote/commands</code> 以及受信任工作区中的{" "}
                  <code className="sp-code">.mote/commands</code> 加载 Markdown 命令。放入一个带有{" "}
                  <code className="sp-code">name</code> 和 <code className="sp-code">description</code>{" "}
                  frontmatter 的 <code className="sp-code">.md</code> 文件即可添加。
                </p>
                <div className="skills-cmd-dirs">
                  <span className="skills-dir-chip" title={userCommandsDir}>
                    <FolderOpen size={12} />
                    <span className="mono">{userCommandsDir}</span>
                  </span>
                  <span className="skills-dir-chip" title={workspaceCommandsDir}>
                    <FolderOpen size={12} />
                    <span className="mono">{workspaceCommandsDir}</span>
                    {lib.workspaceDir && !lib.workspaceTrusted && <span className="skills-dir-note">需要信任</span>}
                  </span>
                </div>
              </div>
            ) : (
              <div className="skills-cmd-list">
                {commands.map((cmd) => (
                  <CommandCard
                    key={cmd.path || cmd.name}
                    command={cmd}
                    onEdit={() => setCmdEditor({ command: cmd })}
                    onDelete={async () => {
                      const scope = cmd.scope || "user";
                      const ok = await confirmAction({
                        title: `删除命令 /${cmd.name}？`,
                        message: `将删除 ${cmd.path}`,
                        confirmLabel: "删除命令",
                        danger: true,
                      });
                      if (!ok) return;
                      try {
                        await call("DeleteCustomCommand", dir, scope, cmd.name);
                        toast(`已删除 /${cmd.name}`, "success");
                        await refreshCommands();
                      } catch (err) {
                        toastError(err, "无法删除命令");
                      }
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {importOpen && (
        <ClaudeSkillsImportModal
          dir={dir}
          onClose={() => setImportOpen(false)}
          onImported={async () => {
            setImportOpen(false);
            await refreshLibrary();
          }}
        />
      )}

      {cmdEditor && (
        <CommandEditor
          key={cmdEditor.command?.path || "new-command"}
          dir={dir}
          command={cmdEditor.command}
          workspaceTrusted={lib.workspaceTrusted}
          onClose={() => setCmdEditor(null)}
          onSaved={async () => {
            setCmdEditor(null);
            await refreshCommands();
          }}
        />
      )}
    </div>
  );
}

function CommandEditor({
  dir,
  command,
  workspaceTrusted,
  onClose,
  onSaved,
}: {
  dir: string;
  command: CustomCommandView | null;
  workspaceTrusted: boolean;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}): JSX.Element {
  const parsed = parseFrontmatter(command?.content || "");
  const [scope, setScope] = useState(command?.scope === "workspace" ? "workspace" : "user");
  const [name, setName] = useState(command?.name || "");
  const [description, setDescription] = useState(command?.description || parsed.description || "");
  const [body, setBody] = useState(parsed.body || "");
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);

  const nameOk = SLUG_RE.test(name.trim());
  const bodyOk = body.trim().length > 0;
  const canSave = nameOk && bodyOk && !saving && (scope !== "workspace" || workspaceTrusted);

  const submit = async () => {
    setTouched(true);
    if (!canSave) return;
    setSaving(true);
    try {
      const saved = await call("SaveCustomCommand", dir, scope, name.trim(), description.trim(), body);
      toast(command ? `已更新 /${saved?.name || name.trim()}` : `已创建 /${saved?.name || name.trim()}`, "success");
      await onSaved();
    } catch (err) {
      toastError(err, command ? "无法更新命令" : "无法创建命令");
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => !saving && onClose()}
      title={command ? `编辑命令 /${command.name}` : "新建自定义命令"}
      subtitle="保存为 Markdown 文件并带有 name / description frontmatter，可立即在输入框通过 / 调用。"
      icon={<Command size={16} />}
      size="lg"
      footer={
        <>
          <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button type="button" variant="primary" disabled={!canSave} onClick={() => void submit()}>
            {saving ? <Spinner /> : <Save />} {saving ? "保存中…" : command ? "保存更改" : "创建命令"}
          </Button>
        </>
      }
    >
      <div className="sp-form">
        <div className="sp-form-row">
          <Field label="名称" error={touched && !nameOk ? "使用小写字母、数字和 . - _。" : undefined} hint="调用时写作 /名称">
            <input
              className="input input-mono"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="review"
              spellCheck={false}
              autoFocus={!command}
              disabled={Boolean(command)}
            />
          </Field>
          <Field label="作用域" hint={scope === "workspace" && !workspaceTrusted ? "请先信任此工作区。" : undefined}>
            <select className="select" value={scope} onChange={(e) => setScope(e.target.value)} disabled={Boolean(command)}>
              <option value="user">用户（~/.config/mote/commands）</option>
              <option value="workspace">工作区（.mote/commands）</option>
            </select>
          </Field>
        </div>
        <Field label="描述">
          <input
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="简要说明此命令的用途"
          />
        </Field>
        <Field
          label="命令内容"
          error={touched && !bodyOk ? "请输入命令内容。" : undefined}
          hint="调用 /名称 时会作为提示词填入输入框，可继续追加内容后发送。"
        >
          <textarea
            className="textarea input-mono"
            rows={9}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={"审查当前未提交的更改，找出潜在缺陷、风险与缺失测试。\n不要修改任何文件。"}
            spellCheck={false}
          />
        </Field>
      </div>
    </Modal>
  );
}

/* ----------------------------------------------------------- skill editor */

function SkillEditor({
  dir,
  skill,
  toggling,
  onToggle,
  onSaved,
  onDeleted,
}: {
  dir: string;
  skill: SkillRecord;
  toggling: boolean;
  onToggle: (enabled: boolean) => void;
  onSaved: (saved: SkillRecord | null) => Promise<void> | void;
  onDeleted: () => Promise<void> | void;
}): JSX.Element {
  const parsed = useMemo(() => parseFrontmatter(skill.content || ""), [skill.content]);
  const displayName = parsed.name || skill.name || skill.dir;
  const [baseline] = useState(() => ({
    description: parsed.description || skill.description || "",
    body: parsed.body || "",
  }));
  const [description, setDescription] = useState(baseline.description);
  const [body, setBody] = useState(baseline.body);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const dirty = description !== baseline.description || body !== baseline.body;
  const canSave = dirty && body.trim().length > 0 && !saving && !deleting;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const saved = await call("SaveSkill", dir, skill.scope, skill.name, description.trim(), body);
      toast(`${skill.name} 已保存`, "success");
      await onSaved(saved ?? null);
    } catch (err) {
      toastError(err, `无法保存 ${skill.name}`);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (saving || deleting) return;
    const scopeName = skill.scope === "workspace" ? "工作区" : "用户";
    const ok = await confirmAction({
      title: `删除“${skill.name}”？`,
      message: `这将从你的${scopeName}技能中移除 ${skill.dir} 文件夹。此操作无法撤销。`,
      confirmLabel: "删除技能",
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await call("DeleteSkill", dir, skill.scope, skill.dir);
      toast(`${skill.name} 已删除`, "success");
      await onDeleted();
    } catch (err) {
      toastError(err, `无法删除 ${skill.name}`);
      setDeleting(false);
    }
  };

  return (
    <form
      className="skills-detail"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      noValidate
    >
      <div className="skills-detail-head">
        <div className={cx("skills-detail-icon", `scope-${skill.scope}`)}>
          <BookOpen size={17} />
        </div>
        <div className="skills-detail-titles">
          <div className="skills-detail-name-row">
            <span className="skills-detail-name">{displayName}</span>
            <span className={cx("badge", `badge-${scopeTone(skill.scope)}`)}>{scopeLabel(skill.scope)}</span>
            {skill.enabled === false ? (
              <span className="badge badge-plain">已禁用</span>
            ) : skill.loaded ? (
              <span className="badge badge-green">
                <Check size={11} /> 已加载
              </span>
            ) : null}
          </div>
          <div className="skills-detail-path" title={skill.path}>
            {skill.path}
          </div>
        </div>
        <div className="skills-detail-toggle">
          <span className="skills-toggle-text">{skill.enabled === false ? "已禁用" : "启用"}</span>
          <Toggle
            checked={skill.enabled !== false}
            disabled={toggling}
            label={skill.enabled === false ? "启用技能" : "禁用技能"}
            onChange={onToggle}
          />
        </div>
      </div>

      <div className="skills-detail-body">
        <Field
          label="名称"
          extra={<span className="skills-field-note">来自 frontmatter</span>}
          hint="技能名称与磁盘上的文件夹保持一致。若要使用其他名称，请复制或新建技能。"
        >
          <input className="input input-mono skills-name-ro" value={displayName} readOnly spellCheck={false} />
        </Field>
        <Field label="描述" hint="显示在技能库中，并供 Mote 判断何时加载此技能。">
          <input
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="此技能能帮助 Mote 做什么"
          />
        </Field>
        <Field
          label="指令"
          extra={<span className="skills-field-note">Markdown · 自动生成 frontmatter</span>}
          error={dirty && body.trim().length === 0 ? "指令不能为空。" : undefined}
        >
          <textarea
            className="textarea sp-editor skills-editor-area"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (modKey(e) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                void save();
              }
            }}
            placeholder={SKILL_BODY_PLACEHOLDER}
            spellCheck={false}
          />
        </Field>
      </div>

      <div className="skills-detail-foot">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="skills-delete-btn"
          onClick={() => void remove()}
          disabled={saving || deleting}
        >
          {deleting ? <Spinner /> : <Trash2 />} {deleting ? "删除中…" : "删除"}
        </Button>
        <div className="skills-foot-right">
          {dirty && <span className="sp-dirty">未保存的更改</span>}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setDescription(baseline.description);
              setBody(baseline.body);
            }}
            disabled={!dirty || saving || deleting}
          >
            <RotateCcw /> 还原
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={!canSave}>
            {saving ? <Spinner /> : <Save />} {saving ? "保存中…" : "保存更改"}
          </Button>
        </div>
      </div>
    </form>
  );
}

/* ------------------------------------------------------ read-only viewer */

function SkillReadOnly({
  dir,
  skill,
  takenNames,
  toggling,
  onToggle,
  onDuplicated,
}: {
  dir: string;
  skill: SkillRecord;
  takenNames: Set<string>;
  toggling: boolean;
  onToggle: (enabled: boolean) => void;
  onDuplicated: (saved: SkillRecord | null, copyName: string) => Promise<void> | void;
}): JSX.Element {
  const parsed = useMemo(() => parseFrontmatter(skill.content || ""), [skill.content]);
  const [duplicating, setDuplicating] = useState(false);
  const body = (parsed.body || "").trim();
  const description = parsed.description || skill.description || "";

  const duplicate = async () => {
    if (duplicating) return;
    setDuplicating(true);
    try {
      const base = parsed.name || skill.name || skill.dir || "skill";
      const copyName = uniqueSkillName(base, takenNames);
      const saved = await call(
        "SaveSkill",
        dir,
        "user",
        copyName,
        description.trim(),
        parsed.body || skill.content || "",
      );
      toast(`已复制到“我的技能”，名称为 ${copyName}`, "success");
      await onDuplicated(saved ?? null, copyName);
    } catch (err) {
      toastError(err, "无法复制技能");
    } finally {
      setDuplicating(false);
    }
  };

  return (
    <div className="skills-detail">
      <div className="skills-detail-head">
        <div className={cx("skills-detail-icon", `scope-${skill.scope}`)}>
          <BookOpen size={17} />
        </div>
        <div className="skills-detail-titles">
          <div className="skills-detail-name-row">
            <span className="skills-detail-name">{skill.name || skill.dir}</span>
            <span className={cx("badge", `badge-${scopeTone(skill.scope)}`)}>{scopeLabel(skill.scope)}</span>
            {skill.enabled === false ? (
              <span className="badge badge-plain">已禁用</span>
            ) : skill.loaded ? (
              <span className="badge badge-green">
                <Check size={11} /> 已加载
              </span>
            ) : null}
            <span className="badge badge-plain">
              <Lock size={10} /> 只读
            </span>
          </div>
          <div className="skills-detail-path" title={skill.path}>
            {skill.path}
          </div>
        </div>
        <div className="skills-detail-toggle">
          <span className="skills-toggle-text">{skill.enabled === false ? "已禁用" : "启用"}</span>
          <Toggle
            checked={skill.enabled !== false}
            disabled={toggling}
            label={skill.enabled === false ? "启用技能" : "禁用技能"}
            onChange={onToggle}
          />
        </div>
      </div>

      <div className="skills-detail-body">
        <Hint tone="accent">
          由 Mote 或共享的 <code className="sp-code">~/.agents/skills</code> 管理 — 复制到用户范围后再编辑。
        </Hint>
        {description && <p className="skills-readonly-desc">{description}</p>}
        <div className="skills-reader">
          {body ? (
            <Markdown text={body} />
          ) : (
            <p className="skills-reader-empty">此技能没有可预览的内容。</p>
          )}
        </div>
      </div>

      <div className="skills-detail-foot">
        <span className="skills-readonly-label">
          <Lock size={12} /> 在技能库之外管理
        </span>
        <div className="skills-foot-right">
          <Button type="button" variant="soft" size="sm" onClick={() => void duplicate()} disabled={duplicating}>
            {duplicating ? <Spinner /> : <Copy />} {duplicating ? "复制中…" : "复制到我的技能"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* --------------------------------------------------------- create skill */

function SkillCreateForm({
  dir,
  lib,
  userNames,
  workspaceNames,
  onCancel,
  onSaved,
}: {
  dir: string;
  lib: SkillsLibrary;
  userNames: Set<string>;
  workspaceNames: Set<string>;
  onCancel: () => void;
  onSaved: (saved: SkillRecord | null, scope: string, name: string) => Promise<void> | void;
}): JSX.Element {
  const [scope, setScope] = useState<"user" | "workspace">("user");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState(false);

  const workspaceSkillsDir = lib.workspaceDir || (dir ? `${dir.replace(/\/+$/, "")}/.mote/skills` : ".mote/skills");
  const scopePath = scope === "workspace" ? workspaceSkillsDir : lib.userDir || "~/.config/mote/skills";
  const trimmedName = name.trim();

  const taken = scope === "workspace" ? workspaceNames : userNames;
  const nameError = !trimmedName
    ? "请输入技能名称。"
    : !SLUG_RE.test(trimmedName)
      ? "只能使用小写字母、数字和 . - _（需以字母或数字开头）。"
      : taken.has(trimmedName.toLowerCase())
        ? `此范围内已存在名为“${trimmedName}”的技能。请换一个名称。`
        : null;
  const bodyError = body.trim().length === 0 ? "请为此技能至少编写一条指令。" : null;

  const submit = async () => {
    setShowAll(true);
    if (saving) return;
    if (nameError || bodyError) return;
    setSaving(true);
    try {
      const saved = await call("SaveSkill", dir, scope, trimmedName, description.trim(), body);
      toast(`已创建 ${trimmedName}`, "success");
      await onSaved(saved ?? null, scope, trimmedName);
    } catch (err) {
      toastError(err, "无法创建技能");
    } finally {
      setSaving(false);
    }
  };

  const nameErrorVisible = (name.length > 0 || showAll) && nameError ? nameError : undefined;
  const bodyErrorVisible = showAll && bodyError ? bodyError : undefined;

  return (
    <form
      className="skills-detail"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      noValidate
    >
      <div className="skills-detail-head">
        <div className="skills-detail-icon accent">
          <Sparkles size={17} />
        </div>
        <div className="skills-detail-titles">
          <div className="skills-detail-name-row">
            <span className="skills-detail-name">新建技能</span>
            <span className="badge badge-accent">草稿</span>
          </div>
          <div className="skills-detail-path">尚未保存</div>
        </div>
      </div>

      <div className="skills-detail-body">
        <Field
          label="范围"
          hint={
            <span>
              保存到{" "}
              <code className="sp-code skills-scope-path" title={scopePath}>
                {scopePath}
              </code>
            </span>
          }
        >
          <select
            className="select"
            value={scope}
            onChange={(e) => setScope(e.target.value as "user" | "workspace")}
          >
            <option value="user">我的技能（用户）</option>
            <option value="workspace" disabled={!dir}>
              工作区（.mote/skills）
            </option>
          </select>
        </Field>
        {scope === "workspace" && !lib.workspaceTrusted && (
          <Hint tone="warn">
            工作区技能仅在信任此工作区时才会加载。你现在可以保存它，但在信任工作区之前 Mote 不会使用它。
          </Hint>
        )}
        <Field
          label="名称"
          error={nameErrorVisible}
          hint={
            nameErrorVisible
              ? undefined
              : "小写字母、数字和 . - _。用于文件夹名称和 frontmatter。"
          }
        >
          <input
            className="input input-mono"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="release-checklist"
            spellCheck={false}
            autoFocus
          />
        </Field>
        <Field label="描述" hint="简短说明，帮助 Mote 判断何时应用此技能。">
          <input
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="准备发布的分步检查清单"
          />
        </Field>
        <Field
          label="指令"
          error={bodyErrorVisible}
          extra={<span className="skills-field-note">Markdown · 自动生成 frontmatter</span>}
        >
          <textarea
            className="textarea sp-editor skills-editor-area"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={SKILL_BODY_PLACEHOLDER}
            spellCheck={false}
          />
        </Field>
        <div className="skills-fm">
          <div className="sp-label">自动生成的 frontmatter</div>
          <pre className="skills-fm-pre selectable">{`---\nname: ${trimmedName || "skill-name"}\ndescription: ${
            description.trim() || "简短描述"
          }\n---`}</pre>
        </div>
      </div>

      <div className="skills-detail-foot">
        <span className="skills-readonly-label">保存时写入 SKILL.md</span>
        <div className="skills-foot-right">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={saving}>
            取消
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={saving}>
            {saving ? <Spinner /> : <Plus />} {saving ? "创建中…" : "创建技能"}
          </Button>
        </div>
      </div>
    </form>
  );
}

/* ------------------------------------------------------- command cards */

function CommandCard({
  command,
  onEdit,
  onDelete,
}: {
  command: CustomCommandView;
  onEdit?: () => void;
  onDelete?: () => void | Promise<void>;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const body = useMemo(() => stripFrontmatter(command.content || ""), [command.content]);

  const copy = async () => {
    const ok = await copyText(`/${command.name}`);
    if (ok) {
      setCopied(true);
      toast(`已复制 /${command.name}`, "success");
      window.setTimeout(() => setCopied(false), 1600);
    } else {
      toastError("无法将命令复制到剪贴板");
    }
  };

  return (
    <div className={cx("skills-cmd", open && "open")}>
      <div className="skills-cmd-head">
        <code className="skills-cmd-name">/{command.name}</code>
        <div className="skills-cmd-main">
          <span className="skills-cmd-desc">{command.description || "无描述"}</span>
          <span className="skills-cmd-path" title={command.path}>
            {command.path}
          </span>
        </div>
        <div className="skills-cmd-actions">
          <Button type="button" variant="ghost" size="sm" onClick={() => void copy()}>
            {copied ? <Check /> : <Copy />} {copied ? "已复制" : "复制命令"}
          </Button>
          {command.editable !== false && onEdit && (
            <IconButton size="sm" label="编辑命令" onClick={onEdit}>
              <Pencil />
            </IconButton>
          )}
          {command.editable !== false && onDelete && (
            <IconButton size="sm" label="删除命令" danger onClick={() => void onDelete()}>
              <Trash2 />
            </IconButton>
          )}
          <IconButton
            size="sm"
            label={open ? "隐藏内容" : "预览内容"}
            active={open}
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
          >
            <ChevronDown className={cx("skills-cmd-preview-chevron", open && "open")} />
          </IconButton>
        </div>
      </div>
      {open && <pre className="skills-cmd-preview selectable">{body || "暂无内容。"}</pre>}
    </div>
  );
}

/* ------------------------------------------------- import ~/.claude/skills */

function ClaudeSkillsImportModal({
  dir,
  onClose,
  onImported,
}: {
  dir: string;
  onClose: () => void;
  onImported: () => Promise<void> | void;
}): JSX.Element {
  const [items, setItems] = useState<ExternalSkillItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [overwrite, setOverwrite] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    call("ScanClaudeSkills")
      .then((list) => {
        if (!alive) return;
        const arr = Array.isArray(list) ? list : [];
        setItems(arr);
        setSelected(new Set(arr.filter((x) => !x.exists).map((x) => x.dir)));
        setError(null);
      })
      .catch((e) => {
        if (!alive) return;
        setError(errMessage(e, "扫描 ~/.claude/skills 失败"));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const list = items || [];
  const conflictSelected = list.filter((it) => selected.has(it.dir) && it.exists);
  const allSelected = list.length > 0 && selected.size === list.length;

  const toggleItem = (folder: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(list.map((it) => it.dir)));
  };

  const submit = async () => {
    if (selected.size === 0 || importing) return;
    if (conflictSelected.length > 0 && overwrite) {
      const ok = await confirmAction({
        title: `覆盖 ${conflictSelected.length} 个重名技能？`,
        message: `将用 ~/.claude/skills 中的版本覆盖：${conflictSelected.map((c) => c.name).join("、")}。`,
        confirmLabel: "覆盖并导入",
        danger: true,
      });
      if (!ok) return;
    }
    setImporting(true);
    try {
      const res = await call("ImportClaudeSkills", dir, Array.from(selected), overwrite);
      const parts: string[] = [];
      if (res.imported.length) parts.push(`已导入 ${res.imported.length} 个`);
      if (res.skipped.length) parts.push(`跳过 ${res.skipped.length} 个重名`);
      if (res.errors.length) parts.push(`失败 ${res.errors.length} 个`);
      toast(parts.join("，") || "未导入任何技能", res.errors.length ? "error" : "success");
      await onImported();
    } catch (e) {
      toastError(e, "导入技能失败");
      setImporting(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => !importing && onClose()}
      title="从 ~/.claude/skills 导入"
      subtitle="扫描本机 Claude Code 技能目录（支持软链接），勾选后复制到 ~/.config/mote/skills。"
      icon={<Download size={16} />}
      size="lg"
      footer={
        <>
          <Button variant="ghost" disabled={importing} onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={importing || selected.size === 0 || loading}
            onClick={() => void submit()}
          >
            {importing ? <Spinner /> : <Download size={14} />}
            {importing ? "导入中…" : `导入所选（${selected.size}）`}
          </Button>
        </>
      }
    >
      {loading ? (
        <div className="sp-loading">
          <Spinner /> 正在扫描 ~/.claude/skills…
        </div>
      ) : error ? (
        <Hint tone="danger">{error}</Hint>
      ) : list.length === 0 ? (
        <EmptyState
          icon={<FolderOpen size={20} />}
          title="未发现可导入技能"
          description="~/.claude/skills 目录不存在，或其中没有包含 SKILL.md 的技能子目录。"
        />
      ) : (
        <div className="skills-import">
          <div className="skills-import-head">
            <label className="skills-import-check">
              <input type="checkbox" checked={allSelected} onChange={toggleAll} />
              <span>全选（{selected.size}/{list.length}）</span>
            </label>
            <label className="skills-import-check">
              <input
                type="checkbox"
                checked={overwrite}
                onChange={(e) => setOverwrite(e.target.checked)}
              />
              <span>覆盖重名技能</span>
            </label>
          </div>
          {conflictSelected.length > 0 && !overwrite && (
            <Hint tone="warn">
              已勾选 {conflictSelected.length} 个重名技能（{conflictSelected.map((c) => c.name).join("、")}），未开启覆盖时会自动跳过。
            </Hint>
          )}
          <div className="skills-import-list">
            {list.map((it) => {
              const checked = selected.has(it.dir);
              return (
                <label key={it.dir} className={cx("skills-import-row", checked && "selected")}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleItem(it.dir)}
                  />
                  <div className="skills-import-main">
                    <div className="skills-import-title">
                      <span className="mono">{it.name}</span>
                      {it.dir !== it.name && <span className="skills-import-dir">({it.dir})</span>}
                      {it.exists && <span className="badge badge-amber">已存在</span>}
                    </div>
                    <div className="skills-import-desc">{it.description || "无描述"}</div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}
