/* Command palette — fuzzy search over commands, sessions, full-text hits, files, and workspaces. */

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AtSign,
  BookOpen,
  Check,
  Clock,
  CornerDownLeft,
  Cpu,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCompareArrows,
  MessageSquare,
  Monitor,
  Moon,
  Package,
  PanelRight,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Users,
  X,
} from "lucide-react";
import { call } from "../bridge";
import type { SearchMatch, Session, SessionSearchHit, ThemeMode, WorkspaceInfo } from "../types";
import { basename, cx, dirname, fileKind, relativeTime } from "../lib/format";
import { Kbd, Spinner, toast, toastError } from "./ui";

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  /** Active workspace directory. */
  dir: string;
  platform: string;
  theme: ThemeMode;
  /** Sessions of the current workspace. */
  sessions: Session[];
  workspaces: WorkspaceInfo[];
  activeDir: string;
  activeSessionId: string;
  onSelectSession: (dir: string, id: string) => void;
  onNewTask: () => void;
  onSwitchWorkspace: (dir: string) => void;
  onAddWorkspace: () => void;
  onOpenSettings: (tab?: string) => void;
  onOpenPanel: (tab: "context" | "changes" | "files" | "artifacts" | "agents") => void;
  onToggleTerminal: () => void;
  onSetTheme: (theme: ThemeMode) => void;
  onNewWorktree: () => void;
  onRefreshAll: () => void;
  onReopenClosedTab?: () => void;
  /**
   * Optional: open a file picked from search results (e.g. in the Files panel).
   * When omitted, selecting a file copies an `@path` mention to the clipboard instead.
   */
  onOpenFile?: (path: string) => void;
}

/* ------------------------------------------------------------------ fuzzy matcher */

function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 1;
  if (!t) return 0;
  const idx = t.indexOf(q);
  if (idx >= 0) {
    const boundary = idx === 0 || /[\s/\-_.:]/.test(t[idx - 1]);
    const bonus = idx === 0 ? 30 : boundary ? 18 : 0;
    return 120 + bonus - Math.min(idx, 40) + Math.min(20, q.length * 2);
  }
  // Subsequence match with contiguity + word-boundary bonuses.
  let qi = 0;
  let score = 0;
  let streak = 0;
  let prev = -2;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] !== q[qi]) continue;
    const boundary = i === 0 || /[\s/\-_.:]/.test(t[i - 1]);
    streak = i === prev + 1 ? streak + 1 : 0;
    score += 3 + Math.min(streak, 4) * 3 + (boundary ? 9 : 0);
    prev = i;
    qi += 1;
  }
  return qi === q.length ? Math.max(1, score) : 0;
}

/** Every whitespace-separated token must match at least one text (substring or subsequence). */
function matchQuery(query: string, texts: Array<string | undefined | null>): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const tokens = q.split(/\s+/).filter(Boolean);
  let total = 0;
  for (const token of tokens) {
    let best = 0;
    for (const text of texts) {
      if (!text) continue;
      const score = fuzzyScore(token, text);
      if (score > best) best = score;
    }
    if (best === 0) return 0;
    total += best;
  }
  const whole = fuzzyScore(q, texts[0] || "");
  return total + Math.floor(whole * 0.25);
}

/* ------------------------------------------------------------------ helpers */

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function domId(key: string): string {
  return "cmdk-opt-" + key.replace(/[^a-zA-Z0-9_-]/g, "_");
}

const KIND_GROUPS: Record<string, string> = {
  ts: "ts",
  tsx: "ts",
  js: "js",
  jsx: "js",
  json: "cfg",
  yml: "cfg",
  toml: "cfg",
  cfg: "cfg",
  md: "md",
  txt: "md",
  csv: "md",
  css: "css",
  scss: "css",
  html: "markup",
  xml: "markup",
  svg: "markup",
  py: "code",
  go: "code",
  rs: "code",
  sh: "code",
  sql: "code",
};

function kindGroup(kind: string): string {
  return KIND_GROUPS[kind] || "default";
}

function kindLabel(kind: string): string {
  if (kind === "json") return "{}";
  if (kind === "file") return "TXT";
  return kind.toUpperCase().slice(0, 3);
}

/* ------------------------------------------------------------------ result models */

interface Cmd {
  id: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  hint?: string;
  keywords: string[];
  active?: boolean;
  run: () => void;
}

interface SessionResult {
  id: string;
  title: string;
  snippet?: string;
  updatedAt: string;
  model?: string;
  provider?: string;
  isActive: boolean;
  fullText?: boolean;
}

type GroupId = "commands" | "sessions" | "files" | "workspaces";

type FlatItem =
  | { key: string; groupId: GroupId; kind: "command"; cmd: Cmd }
  | { key: string; groupId: GroupId; kind: "session"; session: SessionResult }
  | { key: string; groupId: GroupId; kind: "file"; match: SearchMatch }
  | { key: string; groupId: GroupId; kind: "workspace"; ws: WorkspaceInfo };

interface ResultGroup {
  id: GroupId;
  label: string;
  items: FlatItem[];
  pending?: boolean;
  searchingLabel?: string;
}

const NO_SESSION_HITS: SessionSearchHit[] = [];
const NO_FILE_HITS: SearchMatch[] = [];

/* ------------------------------------------------------------------ component */

export function CommandPalette(props: CommandPaletteProps) {
  const {
    open,
    onClose,
    dir,
    platform,
    theme,
    sessions,
    workspaces,
    activeDir,
    activeSessionId,
    onSelectSession,
    onNewTask,
    onSwitchWorkspace,
    onAddWorkspace,
    onOpenSettings,
    onOpenPanel,
    onToggleTerminal,
    onSetTheme,
    onNewWorktree,
    onRefreshAll,
    onReopenClosedTab,
    onOpenFile,
  } = props;

  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // Full-text session hits, tagged with the query they belong to so stale results never render.
  const [sessionSearch, setSessionSearch] = useState<{ q: string; hits: SessionSearchHit[] }>({
    q: "",
    hits: NO_SESSION_HITS,
  });
  const [searchingSessions, setSearchingSessions] = useState(false);
  const [fileSearch, setFileSearch] = useState<{ q: string; matches: SearchMatch[] }>({
    q: "",
    matches: NO_FILE_HITS,
  });
  const [searchingFiles, setSearchingFiles] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const sessionSeqRef = useRef(0);
  const fileSeqRef = useRef(0);

  const trimmed = query.trim();

  /* ----- lifecycle: reset + focus on open, clear on close */

  useEffect(() => {
    setQuery("");
    setSelectedKey(null);
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  // Invalidate in-flight searches if the palette is ever unmounted.
  useEffect(
    () => () => {
      sessionSeqRef.current += 1;
      fileSeqRef.current += 1;
    },
    [],
  );

  /* ----- debounced session full-text search */

  useEffect(() => {
    const seq = ++sessionSeqRef.current;
    if (!open || trimmed.length < 2) {
      setSearchingSessions(false);
      return;
    }
    setSessionSearch({ q: trimmed, hits: NO_SESSION_HITS });
    setSearchingSessions(true);
    const timer = window.setTimeout(() => {
      call("SearchSessions", dir, trimmed)
        .then((hits) => {
          if (seq !== sessionSeqRef.current) return;
          setSessionSearch({ q: trimmed, hits: Array.isArray(hits) ? hits : NO_SESSION_HITS });
          setSearchingSessions(false);
        })
        .catch(() => {
          if (seq !== sessionSeqRef.current) return;
          setSearchingSessions(false);
        });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [open, dir, trimmed]);

  /* ----- debounced file search */

  useEffect(() => {
    const seq = ++fileSeqRef.current;
    if (!open || trimmed.length < 1) {
      setSearchingFiles(false);
      return;
    }
    setFileSearch({ q: trimmed, matches: NO_FILE_HITS });
    setSearchingFiles(true);
    const timer = window.setTimeout(() => {
      call("SearchFiles", dir, trimmed, 12)
        .then((matches) => {
          if (seq !== fileSeqRef.current) return;
          setFileSearch({
            q: trimmed,
            matches: Array.isArray(matches) ? matches.slice(0, 12) : NO_FILE_HITS,
          });
          setSearchingFiles(false);
        })
        .catch(() => {
          if (seq !== fileSeqRef.current) return;
          setSearchingFiles(false);
        });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [open, dir, trimmed]);

  const sessionHits = sessionSearch.q === trimmed ? sessionSearch.hits : NO_SESSION_HITS;
  const fileHits = fileSearch.q === trimmed ? fileSearch.matches : NO_FILE_HITS;
  const sessionsPending = open && trimmed.length >= 2 && (searchingSessions || sessionSearch.q !== trimmed);
  const filesPending = open && trimmed.length >= 1 && (searchingFiles || fileSearch.q !== trimmed);

  /* ----- commands */

  const isMac = platform === "darwin";
  const keyNewTask = isMac ? "⌘N" : "Ctrl+N";
  const keyTerminal = isMac ? "⌘J" : "Ctrl+J";
  const keySettings = isMac ? "⌘," : "Ctrl+,";

  const commands: Cmd[] = [
    {
      id: "new-task",
      title: "新建任务",
      subtitle: "在当前工作区开始一段新对话",
      icon: <Plus />,
      hint: keyNewTask,
      keywords: ["new", "task", "chat", "session", "create", "conversation", "prompt"],
      run: () => onNewTask(),
    },
    {
      id: "new-worktree",
      title: "新建工作树任务…",
      subtitle: "在全新的 Git 工作树中隔离此任务",
      icon: <GitBranch />,
      keywords: ["new", "worktree", "git", "branch", "task", "isolate", "checkout"],
      run: () => onNewWorktree(),
    },
    ...(onReopenClosedTab
      ? [
          {
            id: "reopen-closed-tab",
            title: "重新打开关闭的标签页",
            subtitle: "恢复最近关闭的会话或草稿标签",
            icon: <Plus />,
            hint: isMac ? "⌘⇧T" : "Ctrl+Shift+T",
            keywords: ["reopen", "closed", "tab", "undo", "restore", "恢复", "关闭"],
            run: () => onReopenClosedTab(),
          },
        ]
      : []),
    {
      id: "toggle-terminal",
      title: "切换终端",
      subtitle: "显示或隐藏集成终端",
      icon: <Terminal />,
      hint: keyTerminal,
      keywords: ["terminal", "shell", "console", "drawer", "bash", "zsh", "toggle"],
      run: () => onToggleTerminal(),
    },
    {
      id: "open-settings",
      title: "打开设置",
      subtitle: "偏好设置、外观与运行时",
      icon: <Settings />,
      hint: keySettings,
      keywords: ["settings", "preferences", "config", "configuration", "options"],
      run: () => onOpenSettings(),
    },
    {
      id: "providers",
      title: "提供商与模型",
      subtitle: "API 密钥、接口地址与默认模型",
      icon: <Cpu />,
      keywords: ["providers", "models", "api", "key", "llm", "endpoint", "openai", "anthropic", "deepseek"],
      run: () => onOpenSettings("providers"),
    },
    {
      id: "permissions",
      title: "权限与沙箱",
      subtitle: "审批模式、允许 / 拒绝规则与沙箱隔离",
      icon: <ShieldCheck />,
      keywords: ["permissions", "sandbox", "approval", "allow", "deny", "security", "policy"],
      run: () => onOpenSettings("permissions"),
    },
    {
      id: "rules",
      title: "规则（全局与工作区）",
      subtitle: "AGENTS.md 指令与项目规则",
      icon: <BookOpen />,
      keywords: ["rules", "agents", "instructions", "global", "workspace", "guidelines", "memory"],
      run: () => onOpenSettings("rules"),
    },
    {
      id: "memories",
      title: "记忆",
      subtitle: "跨会话保存的长期偏好与约定",
      icon: <Sparkles />,
      keywords: ["memories", "memory", "remember", "preferences", "记忆", "长期"],
      run: () => onOpenSettings("memories"),
    },
    {
      id: "skills",
      title: "技能",
      subtitle: "浏览并编辑可复用的技能手册",
      icon: <Sparkles />,
      keywords: ["skills", "library", "playbooks", "capabilities", "workflows"],
      run: () => onOpenSettings("skills"),
    },
    {
      id: "mcp",
      title: "MCP 服务器",
      subtitle: "连接 Model Context Protocol 工具服务器",
      icon: <Plug />,
      keywords: ["mcp", "servers", "tools", "model context protocol", "connections"],
      run: () => onOpenSettings("mcp"),
    },
    {
      id: "automations",
      title: "自动化任务",
      subtitle: "定时提示词与周期性运行",
      icon: <Clock />,
      keywords: ["automations", "schedules", "cron", "tasks", "jobs", "recurring", "timer"],
      run: () => onOpenSettings("automations"),
    },
    {
      id: "extensions",
      title: "扩展与浏览器",
      subtitle: "插件、自定义命令与浏览器自动化",
      icon: <Puzzle />,
      keywords: ["extensions", "browser", "plugins", "chrome", "commands", "addons"],
      run: () => onOpenSettings("extensions"),
    },
    {
      id: "panel-context",
      title: "打开上下文面板",
      subtitle: "工作区上下文与会话用量",
      icon: <PanelRight />,
      keywords: ["context", "panel", "right panel", "usage", "tokens", "info"],
      run: () => onOpenPanel("context"),
    },
    {
      id: "panel-changes",
      title: "审查更改",
      subtitle: "工作区与会话差异",
      icon: <GitCompareArrows />,
      keywords: ["changes", "diff", "git", "review", "status", "patch"],
      run: () => onOpenPanel("changes"),
    },
    {
      id: "panel-files",
      title: "浏览文件",
      subtitle: "打开工作区文件浏览器",
      icon: <FolderOpen />,
      keywords: ["files", "browse", "explorer", "tree", "open", "project"],
      run: () => onOpenPanel("files"),
    },
    {
      id: "panel-artifacts",
      title: "查看产物",
      subtitle: "当前会话生成的输出文件",
      icon: <Package />,
      keywords: ["artifacts", "outputs", "generated", "files", "downloads"],
      run: () => onOpenPanel("artifacts"),
    },
    {
      id: "panel-agents",
      title: "查看子代理",
      subtitle: "检查分派的智能体运行记录",
      icon: <Users />,
      keywords: ["subagents", "agents", "delegated", "workers", "panel"],
      run: () => onOpenPanel("agents"),
    },
    {
      id: "theme-dark",
      title: "深色主题",
      subtitle: "外观 · 始终使用深色",
      icon: <Moon />,
      keywords: ["appearance", "theme", "dark", "mode", "color", "night", "obsidian"],
      active: theme === "dark",
      run: () => onSetTheme("dark"),
    },
    {
      id: "theme-light",
      title: "浅色主题",
      subtitle: "外观 · 始终使用浅色",
      icon: <Sun />,
      keywords: ["appearance", "theme", "light", "mode", "color", "day", "porcelain"],
      active: theme === "light",
      run: () => onSetTheme("light"),
    },
    {
      id: "theme-system",
      title: "跟随系统主题",
      subtitle: "外观 · 跟随操作系统",
      icon: <Monitor />,
      keywords: ["appearance", "theme", "system", "auto", "mode", "color", "os"],
      active: theme === "system",
      run: () => onSetTheme("system"),
    },
    {
      id: "add-workspace",
      title: "添加工作区…",
      subtitle: "打开另一个项目文件夹",
      icon: <FolderPlus />,
      keywords: ["workspace", "folder", "add", "open", "project", "directory"],
      run: () => onAddWorkspace(),
    },
    {
      id: "refresh",
      title: "刷新工作区",
      subtitle: "重新加载会话、文件与 Git 状态",
      icon: <RefreshCw />,
      keywords: ["refresh", "reload", "sync", "update", "rescan"],
      run: () => onRefreshAll(),
    },
  ];

  let commandScored: Array<{ cmd: Cmd; score: number }>;
  if (!trimmed) {
    commandScored = commands.map((cmd) => ({ cmd, score: 1 }));
  } else {
    const q = trimmed.toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    commandScored = commands
      .map((cmd) => {
        const texts = [cmd.title, cmd.subtitle, ...cmd.keywords].filter(Boolean) as string[];
        const titleOnly = matchQuery(trimmed, [cmd.title]);
        // Substring or every-token substring is a strong signal; otherwise only
        // accept a fuzzy match when it clearly matches the title (e.g. initials).
        const substringHit =
          texts.some((t) => t.toLowerCase().includes(q)) ||
          tokens.every((tok) => texts.some((t) => t.toLowerCase().includes(tok)));
        if (!substringHit && titleOnly < 24) return { cmd, score: 0 };
        return { cmd, score: matchQuery(trimmed, texts) + titleOnly * 2 };
      })
      .filter((x) => x.score > 0);
    // Array.prototype.sort is stable, so equal scores keep the declared order.
    commandScored.sort((a, b) => b.score - a.score);
  }

  /* ----- sessions (local matches + full-text hits) */

  const sessionResults = buildSessionResults(sessions, trimmed, sessionHits, activeSessionId);

  /* ----- files */

  const fileMatches = trimmed.length >= 1 ? fileHits.slice(0, 12) : [];

  /* ----- workspaces */

  const orderedWorkspaces = [...workspaces].sort((a, b) => {
    const aActive = a.directory === activeDir ? 0 : 1;
    const bActive = b.directory === activeDir ? 0 : 1;
    return aActive - bActive || (a.name || "").localeCompare(b.name || "");
  });

  let workspaceScored: Array<{ ws: WorkspaceInfo; score: number }>;
  if (!trimmed) {
    workspaceScored = orderedWorkspaces.slice(0, 4).map((ws) => ({ ws, score: 1 }));
  } else {
    workspaceScored = orderedWorkspaces
      .map((ws) => ({
        ws,
        score: matchQuery(trimmed, [
          ws.name || basename(ws.directory),
          ws.directory,
          ws.status?.branch || ws.branch || "",
        ]),
      }))
      .filter((x) => x.score > 0);
    workspaceScored.sort((a, b) => b.score - a.score);
    workspaceScored = workspaceScored.slice(0, 5);
  }

  /* ----- assemble groups + flat list for keyboard navigation */

  const groups: ResultGroup[] = [];

  const commandItems: FlatItem[] = commandScored.map(({ cmd }) => ({
    key: `cmd:${cmd.id}`,
    groupId: "commands",
    kind: "command",
    cmd,
  }));
  if (commandItems.length > 0) {
    groups.push({ id: "commands", label: "命令", items: commandItems });
  }

  const sessionItems: FlatItem[] = sessionResults.map((session) => ({
    key: `ses:${session.id}`,
    groupId: "sessions",
    kind: "session",
    session,
  }));
  if (sessionItems.length > 0 || sessionsPending) {
    groups.push({
      id: "sessions",
      label: "会话",
      items: sessionItems,
      pending: sessionsPending,
      searchingLabel: "正在搜索会话…",
    });
  }

  // Keys must stay stable for the same match while other async groups arrive.
  const fileItems: FlatItem[] = fileMatches.map((match, i) => ({
    key: `file:${match.kind}:${match.path}:${match.line ?? ""}:${i}`,
    groupId: "files",
    kind: "file",
    match,
  }));
  if (trimmed.length >= 1 && (fileItems.length > 0 || filesPending)) {
    groups.push({
      id: "files",
      label: "文件",
      items: fileItems,
      pending: filesPending,
      searchingLabel: "正在搜索文件…",
    });
  }

  const workspaceItems: FlatItem[] = workspaceScored.map(({ ws }) => ({
    key: `ws:${ws.directory}`,
    groupId: "workspaces",
    kind: "workspace",
    ws,
  }));
  if (workspaceItems.length > 0) {
    groups.push({ id: "workspaces", label: "工作区", items: workspaceItems });
  }

  const flat: FlatItem[] = groups.flatMap((g) => g.items);
  const anyPending = groups.some((g) => g.pending);

  let selectedIndex = -1;
  if (flat.length > 0) {
    selectedIndex = selectedKey != null ? flat.findIndex((it) => it.key === selectedKey) : -1;
    if (selectedIndex < 0) selectedIndex = 0;
  }
  const currentKey = selectedIndex >= 0 ? flat[selectedIndex].key : null;

  /* ----- keep the selected row in view */

  useEffect(() => {
    if (!open || !currentKey) return;
    const el = listRef.current?.querySelector<HTMLElement>('.cmdk-item[data-selected="true"]');
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [open, currentKey]);

  /* ----- actions */

  function openFileMatch(match: SearchMatch) {
    const path = match.path || "";
    if (!path) return;
    onClose();
    if (onOpenFile) {
      onOpenFile(path);
      return;
    }
    const mention = `@${path}`;
    void copyText(mention).then((ok) => {
      if (ok) toast(`已复制 ${mention} — 可粘贴到提示词中`, "success");
      else toastError(new Error("剪贴板不可用"), "无法复制文件引用");
    });
  }

  function runItem(item: FlatItem) {
    if (item.kind === "command") {
      onClose();
      item.cmd.run();
    } else if (item.kind === "session") {
      onClose();
      onSelectSession(dir, item.session.id);
    } else if (item.kind === "workspace") {
      onClose();
      onSwitchWorkspace(item.ws.directory);
    } else {
      openFileMatch(item.match);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing) return;
    switch (e.key) {
      case "Escape": {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        break;
      }
      case "ArrowDown":
      case "ArrowUp": {
        e.preventDefault();
        if (flat.length === 0) return;
        const delta = e.key === "ArrowDown" ? 1 : -1;
        const cur = selectedIndex < 0 ? 0 : selectedIndex;
        const next = (cur + delta + flat.length) % flat.length;
        setSelectedKey(flat[next].key);
        break;
      }
      case "Enter": {
        e.preventDefault();
        if (selectedIndex >= 0 && flat[selectedIndex]) runItem(flat[selectedIndex]);
        break;
      }
      case "Tab": {
        if (flat.length === 0) break;
        e.preventDefault();
        const withItems = groups.filter((g) => g.items.length > 0);
        if (withItems.length === 0) break;
        const curGroup = selectedIndex >= 0 ? flat[selectedIndex].groupId : withItems[0].id;
        const gi = withItems.findIndex((g) => g.id === curGroup);
        const step = e.shiftKey ? -1 : 1;
        const target = withItems[(gi + step + withItems.length) % withItems.length];
        const item = e.shiftKey ? target.items[target.items.length - 1] : target.items[0];
        if (item) setSelectedKey(item.key);
        break;
      }
      default:
        break;
    }
  }

  /* ----- renderers */

  function renderCommandBody(cmd: Cmd) {
    return (
      <>
        <span className={cx("cmdk-icon", cmd.active && "is-on")}>{cmd.icon}</span>
        <span className="cmdk-main">
          <span className="cmdk-title">{cmd.title}</span>
          {cmd.subtitle && <span className="cmdk-sub">{cmd.subtitle}</span>}
        </span>
        <span className="cmdk-meta">
          {cmd.active && (
            <span className="cmdk-check" aria-label="当前">
              <Check />
            </span>
          )}
          {cmd.hint && (
            <span className="cmdk-hint">
              <Kbd>{cmd.hint}</Kbd>
            </span>
          )}
        </span>
      </>
    );
  }

  function renderSessionBody(s: SessionResult) {
    return (
      <>
        <span className={cx("cmdk-icon", s.isActive && "is-on")}>
          <MessageSquare />
        </span>
        <span className="cmdk-main">
          <span className="cmdk-titlerow">
            <span className="cmdk-title">{s.title}</span>
            {s.isActive && (
              <span className="cmdk-active">
                <span className="cmdk-dot" />
                当前
              </span>
            )}
          </span>
          {s.snippet && <span className="cmdk-sub cmdk-hit">{s.snippet}</span>}
        </span>
        <span className="cmdk-meta">
          {s.model && (
            <span className="cmdk-model" title={s.provider ? `${s.provider} · ${s.model}` : s.model}>
              {s.model}
            </span>
          )}
          {s.updatedAt && <span className="cmdk-time">{relativeTime(s.updatedAt)}</span>}
        </span>
      </>
    );
  }

  function renderFileBody(m: SearchMatch) {
    const path = m.path || "";
    const base = basename(path);
    const dirPart = dirname(path);
    const kind = fileKind(base);
    const snippet = (m.text || "").trim();
    const showSub = snippet.length > 0 && snippet !== path && snippet !== base;
    const showLine = m.kind === "content" && m.line != null;
    return (
      <>
        <span className="cmdk-kind" data-kind={kindGroup(kind)} aria-hidden="true">
          {kindLabel(kind)}
        </span>
        <span className="cmdk-main">
          <span className="cmdk-file-path">
            {dirPart && <span className="cmdk-file-dir">{dirPart}/</span>}
            <span className="cmdk-file-base">{base}</span>
            {showLine && <span className="cmdk-line">:{m.line}</span>}
          </span>
          {showSub && <span className="cmdk-snippet">{snippet}</span>}
        </span>
        <span className="cmdk-meta">
          <span className={cx("cmdk-file-action", onOpenFile && "is-open")}>
            {onOpenFile ? <CornerDownLeft /> : <AtSign />}
            {onOpenFile ? "打开" : "引用"}
          </span>
        </span>
      </>
    );
  }

  function renderWorkspaceBody(ws: WorkspaceInfo) {
    const isActive = ws.directory === activeDir;
    const trusted = ws.status?.trusted ?? ws.trusted ?? false;
    const branch = ws.status?.branch || ws.branch || "";
    const isGit = Boolean(ws.status?.git || branch);
    return (
      <>
        <span className={cx("cmdk-icon", isActive && "is-on")}>{isGit ? <GitBranch /> : <Folder />}</span>
        <span className="cmdk-main">
          <span className="cmdk-titlerow">
            <span className="cmdk-title">{ws.name || basename(ws.directory)}</span>
            {isActive && (
              <span className="cmdk-active">
                <span className="cmdk-dot" />
                当前
              </span>
            )}
          </span>
          <span className="cmdk-sub cmdk-path">{ws.directory}</span>
        </span>
        <span className="cmdk-meta">
          {branch && (
            <span className="cmdk-branch" title={`分支 ${branch}`}>
              <GitBranch />
              <span>{branch}</span>
            </span>
          )}
          <span
            className={cx("cmdk-trust", trusted ? "is-trusted" : "is-untrusted")}
            title={trusted ? "已信任的工作区" : "未信任的工作区 — 使用工具前会请求批准"}
            aria-label={trusted ? "已信任的工作区" : "未信任的工作区"}
          />
        </span>
      </>
    );
  }

  function renderBody(item: FlatItem) {
    switch (item.kind) {
      case "command":
        return renderCommandBody(item.cmd);
      case "session":
        return renderSessionBody(item.session);
      case "file":
        return renderFileBody(item.match);
      case "workspace":
        return renderWorkspaceBody(item.ws);
    }
  }

  /* ----- portal target */

  if (!open) return null;
  const portal = typeof document !== "undefined" ? document.getElementById("portal-root") || document.body : null;
  if (!portal) return null;

  const activeDescendant = currentKey ? domId(currentKey) : undefined;

  return createPortal(
    <div
      className="cmdk-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cmdk-panel"
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        onKeyDown={handleKeyDown}
      >
        <div className="cmdk-search">
          <Search className="cmdk-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            className="cmdk-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedKey(null);
            }}
            placeholder="搜索命令、会话、文件…"
            spellCheck={false}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-listbox"
            aria-autocomplete="list"
            aria-activedescendant={activeDescendant}
            aria-label="搜索命令、会话与文件"
          />
          {query && (
            <button
              type="button"
              className="cmdk-clear"
              aria-label="清除搜索"
              title="清除搜索"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuery("");
                setSelectedKey(null);
                inputRef.current?.focus();
              }}
            >
              <X />
            </button>
          )}
          <button
            type="button"
            className="cmdk-esc"
            aria-label="关闭命令面板"
            title="关闭"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onClose}
          >
            <Kbd>ESC</Kbd>
          </button>
        </div>

        <div
          className="cmdk-list"
          ref={listRef}
          id="cmdk-listbox"
          role="listbox"
          aria-label="搜索结果"
        >
          {groups.map((group) => {
            const hasItems = group.items.length > 0;
            const showPlaceholder = !hasItems && Boolean(group.pending);
            return (
              <div key={group.id} className="cmdk-group" role="group" aria-label={group.label}>
                <div className="cmdk-group-head">
                  <span className="cmdk-group-label">{group.label}</span>
                  <span className="cmdk-group-rule" aria-hidden="true" />
                  {group.pending && <Spinner className="cmdk-spinner" />}
                </div>
                {hasItems &&
                  group.items.map((item) => {
                    const selected = item.key === currentKey;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        id={domId(item.key)}
                        role="option"
                        aria-selected={selected}
                        data-selected={selected ? "true" : "false"}
                        tabIndex={-1}
                        className="cmdk-item"
                        onMouseMove={() => {
                          if (!selected) setSelectedKey(item.key);
                        }}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => runItem(item)}
                      >
                        {renderBody(item)}
                      </button>
                    );
                  })}
                {showPlaceholder && (
                  <div className="cmdk-searching">
                    <Spinner className="cmdk-spinner" />
                    <span>{group.searchingLabel || "正在搜索…"}</span>
                  </div>
                )}
              </div>
            );
          })}

          {flat.length === 0 && !anyPending && (
            <div className="cmdk-empty">
              <div className="cmdk-empty-icon" aria-hidden="true">
                <Search />
              </div>
              <div className="cmdk-empty-title">没有找到“{trimmed}”的结果</div>
              <div className="cmdk-empty-desc">
                换一个关键词，或按名称搜索命令、会话、文件与工作区。
              </div>
            </div>
          )}
        </div>

        <div className="cmdk-footer">
          <div className="cmdk-hints">
            <span className="cmdk-hint">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
              <span>导航</span>
            </span>
            <span className="cmdk-hint">
              <Kbd>↵</Kbd>
              <span>选择</span>
            </span>
            <span className="cmdk-hint">
              <Kbd>Tab</Kbd>
              <span>切换分组</span>
            </span>
            <span className="cmdk-hint cmdk-hint-optional">
              <Kbd>esc</Kbd>
              <span>关闭</span>
            </span>
          </div>
          <div className="cmdk-brand">
            <span className="cmdk-brand-mark" aria-hidden="true" />
            MoteBench
          </div>
        </div>
      </div>
    </div>,
    portal,
  );
}

/* ------------------------------------------------------------------ session merging */

function buildSessionResults(
  sessions: Session[],
  query: string,
  hits: SessionSearchHit[],
  activeSessionId: string,
): SessionResult[] {
  const sorted = [...sessions].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const out: SessionResult[] = [];
  const seen = new Map<string, SessionResult>();

  if (!query) {
    for (const s of sorted.slice(0, 5)) {
      const r: SessionResult = {
        id: s.id,
        title: s.title || "未命名会话",
        updatedAt: s.updated_at || "",
        model: s.model,
        provider: s.provider,
        isActive: s.id === activeSessionId,
      };
      out.push(r);
      seen.set(r.id, r);
    }
    return out;
  }

  const scored: Array<{ r: SessionResult; score: number }> = [];
  for (const s of sorted) {
    const score = matchQuery(query, [s.title || "未命名会话"]);
    if (score <= 0) continue;
    const r: SessionResult = {
      id: s.id,
      title: s.title || "未命名会话",
      updatedAt: s.updated_at || "",
      model: s.model,
      provider: s.provider,
      isActive: s.id === activeSessionId,
    };
    scored.push({ r, score });
  }
  scored.sort((a, b) => b.score - a.score || (b.r.updatedAt || "").localeCompare(a.r.updatedAt || ""));
  for (const { r } of scored) {
    out.push(r);
    seen.set(r.id, r);
  }

  // Merge full-text hits; attach snippets to existing local matches and dedupe by session id.
  for (const hit of hits) {
    if (!hit || !hit.sessionId) continue;
    const existing = seen.get(hit.sessionId);
    if (existing) {
      if (hit.snippet && !existing.snippet) {
        existing.snippet = hit.snippet;
        existing.fullText = true;
      }
      continue;
    }
    const src = byId.get(hit.sessionId);
    const r: SessionResult = {
      id: hit.sessionId,
      title: src?.title || hit.title || "未命名会话",
      snippet: hit.snippet || undefined,
      updatedAt: hit.updatedAt || src?.updated_at || "",
      model: src?.model,
      provider: src?.provider,
      isActive: hit.sessionId === activeSessionId,
      fullText: true,
    };
    out.push(r);
    seen.set(r.id, r);
  }

  return out.slice(0, 8);
}
