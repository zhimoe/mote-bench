import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  FolderOpen,
  FolderTree,
  GitBranch,
  MessageSquareText,
  Moon,
  ScrollText,
  Search,
  Settings as SettingsIcon,
  Sun,
  Terminal,
  Blocks,
  Workflow,
} from "lucide-react";
import { call, on } from "./bridge";
import { composePromptWithAttachments, uploadPickedAttachments } from "./lib/attachments";
import { cx, normalizePermissionMode } from "./lib/format";
import { goalStatusMeta, isGoalRunning, supportsGoalCapability } from "./lib/goal";
import {
  applySessionEvent,
  emptyRuntime,
  lastAssistantSnippet,
  messageFromPrompt,
  reconcilePendingUser,
  runtimeFromSnapshot,
  type RuntimeState,
} from "./lib/runtime";
import {
  MAX_OPEN_TABS,
  getOtherTabKeys,
  pickMostRecentTab,
  pruneTabsByRecency,
  touchTab,
} from "./lib/tabs";
import type {
  AttachmentMeta,
  CustomCommandView,
  Folder,
  GoalRequest,
  History as HistoryT,
  ImageAttachment,
  Message,
  ModelsReport,
  OpenTab,
  PendingInteraction,
  PlanItem,
  PromptRequest,
  ProvidersState,
  RuntimeSettings,
  Session,
  SessionState,
  SkillRecord,
  UsageReport,
  WatchEvent,
  WorkspaceInfo,
  WorkspaceStatus,
} from "./types";
import { ChatView } from "./components/ChatView";
import { Composer } from "./components/Composer";
import { CommandPalette } from "./components/CommandPalette";
import { DraftHero, MoteOrb } from "./components/DraftHero";
import { SettingsModal, type SettingsTab } from "./components/Settings";
import { Sidebar, type SidebarView } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TerminalDrawer } from "./components/TerminalDrawer";
import { TopBar } from "./components/TopBar";
import { RightPanel, type RightPanelTab } from "./components/RightPanel";
import { ConfirmHost, Modal, Spinner, Toaster, confirmAction, toast, toastError, TooltipLayer } from "./components/ui";

type ThemeMode = "dark" | "light" | "system";
type Accent = "red" | "blue" | "emerald" | "amber" | "rose";
type SessionStatusKind = "running" | "attention" | "done";

interface DraftConfig {
  model?: { provider: string; id: string };
  effort?: string;
  mode?: string;
  env?: "local" | "worktree";
  baseBranch?: string;
}

function usePersisted<T>(key: string, initial: T) {
  const [state, setState] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw != null ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const ref = useRef<T>(state);
  ref.current = state;
  const set = useCallback(
    (updater: T | ((prev: T) => T)) => {
      const next = typeof updater === "function" ? (updater as (p: T) => T)(ref.current) : updater;
      ref.current = next;
      setState(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* ignore quota errors */
      }
    },
    [key],
  );
  return [state, set, ref] as const;
}

function sameDir(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase();
}

function sKey(dir: string, id: string): string {
  return dir + "\u0000" + id;
}

function errText(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) return String((e as any).message);
  return String(e);
}

function describeError(e: unknown): string {
  const msg = errText(e);
  const lower = msg.toLowerCase();
  if (lower.includes("no api key") || lower.includes("missing api key")) {
    return `${msg} — 请打开“设置 → 提供商与模型”配置提供商。`;
  }
  return msg;
}

function deriveTitle(text: string): string {
  const first = text.trim().split("\n")[0].replace(/\s+/g, " ").trim();
  if (!first) return "新建任务";
  return first.length > 72 ? first.slice(0, 72).trimEnd() + "…" : first;
}

function isMacPlatform(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

const ONBOARDING_FEATURES = [
  { icon: <MessageSquareText size={18} />, title: "并行智能体会话", desc: "运行、排队、插话并随时回顾任务，实时查看思考与工具时间线。" },
  { icon: <GitBranch size={18} />, title: "像资深工程师一样审查", desc: "工作区 Diff、逐块暂存、会话快照、提交与拉取请求。" },
  { icon: <FolderTree size={18} />, title: "内置文件浏览器与编辑器", desc: "无需离开任务即可浏览、搜索、预览并编辑工作区文件。" },
  { icon: <Terminal size={18} />, title: "集成终端", desc: "多标签 PTY Shell，可调高度抽屉，紧邻你的智能体。" },
  { icon: <Blocks size={18} />, title: "技能、MCP 与规则", desc: "管理 SKILL.md 技能库、MCP 服务器、全局与工作区指令。" },
  { icon: <Workflow size={18} />, title: "自动化与工作树", desc: "Cron 定时提示词、隔离工作树任务、检查点与回退。" },
];

export default function App() {
  /* ------------------------------- appearance ------------------------------ */
  const [theme, setTheme] = usePersisted<ThemeMode>("mote.theme", "light");
  const [accent, setAccent] = usePersisted<Accent>("mote.accent", "red");
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)").matches : true,
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => setSystemDark(mq.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  const effectiveTheme: "dark" | "light" = theme === "system" ? (systemDark ? "dark" : "light") : theme;
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = effectiveTheme;
    root.dataset.accent = accent;
  }, [effectiveTheme, accent]);

  // Keep native chrome (macOS traffic lights, menus, dialogs) in step with the app theme.
  useEffect(() => {
    call("SetNativeTheme", theme).catch(() => {});
  }, [theme]);

  /* --------------------------------- layout -------------------------------- */
  const [sidebarOpen, setSidebarOpen] = usePersisted<boolean>("mote.sidebarOpen", true);
  const [sidebarView, setSidebarView] = useState<SidebarView>("sessions");
  const [rightOpen, setRightOpen] = usePersisted<boolean>("mote.rightOpen", true);
  const [rightTab, setRightTab] = usePersisted<RightPanelTab>("mote.rightTab", "context");
  const [terminalOpen, setTerminalOpen] = usePersisted<boolean>("mote.terminalOpen", false);
  const [termHeight, setTermHeight] = usePersisted<number>("mote.termHeight", 270);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("appearance");
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  const [worktreeName, setWorktreeName] = useState("");
  const [worktreeBusy, setWorktreeBusy] = useState(false);
  const [welcomePrefill, setWelcomePrefill] = useState("");
  const [welcomePrefillNonce, setWelcomePrefillNonce] = useState(0);
  const [workspaceMenuNonce, setWorkspaceMenuNonce] = useState(0);
  const [composerInject, setComposerInject] = useState<{ text: string; nonce: number }>({ text: "", nonce: 0 });
  const [activeSessionUsage, setActiveSessionUsage] = useState<UsageReport | null>(null);

  /* ---------------------------------- data --------------------------------- */
  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>([]);
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;

  const [activeDir, setActiveDir, activeDirRef] = usePersisted<string>("mote.activeDir", "");
  const [tabs, setTabs, tabsRef] = usePersisted<OpenTab[]>("mote.tabs", []);
  const [activeKey, setActiveKey, activeKeyRef] = usePersisted<string>("mote.activeKey", "");
  const [, setClosedTabs, closedTabsRef] = usePersisted<OpenTab[]>("mote.closedTabs", []);
  const tabClockRef = useRef<number>(0);
  const nextTabTime = useCallback(() => {
    const maxExisting = tabsRef.current.reduce((acc, t) => Math.max(acc, t.lastActivatedAt || 0), 0);
    const next = Math.max(Date.now(), tabClockRef.current + 1, maxExisting + 1);
    tabClockRef.current = next;
    return next;
  }, [tabsRef]);
  const [pinnedKeys, setPinnedKeys] = usePersisted<string[]>("mote.pinnedSessions", []);
  const [archivedKeys, setArchivedKeys] = usePersisted<string[]>("mote.archivedSessions", []);

  const [sessionsByDir, setSessionsByDir] = useState<Record<string, Session[]>>({});
  const sessionsByDirRef = useRef(sessionsByDir);
  sessionsByDirRef.current = sessionsByDir;
  const [loadingDirs, setLoadingDirs] = useState<Record<string, boolean>>({});
  const [sessionsError, setSessionsError] = useState<Record<string, string>>({});

  const [providers, setProviders] = useState<ProvidersState | null>(null);
  const providersRef = useRef(providers);
  providersRef.current = providers;
  const [catalog, setCatalog] = useState<ModelsReport | null>(null);
  const [moteState, setMoteState] = useState<any | null>(null);
  const [platform, setPlatform] = useState<string>(() => (isMacPlatform() ? "darwin" : "other"));
  const [settingsDefaults, setSettingsDefaults] = useState<RuntimeSettings | null>(null);
  const [commands, setCommands] = useState<CustomCommandView[]>([]);
  const [skills, setSkills] = useState<SkillRecord[]>([]);

  const [runtimes, setRuntimes] = useState<Record<string, RuntimeState>>({});
  const runtimesRef = useRef(runtimes);
  const updateRuntimes = useCallback((updater: (prev: Record<string, RuntimeState>) => Record<string, RuntimeState>) => {
    const next = updater(runtimesRef.current);
    runtimesRef.current = next;
    setRuntimes(next);
  }, []);
  const historySeqRef = useRef<Record<string, number>>({});

  const [statusByKey, setStatusByKey] = useState<Record<string, SessionStatusKind>>({});
  const [pendingItems, setPendingItems] = useState<PendingInteraction[]>([]);
  const [draftConfigs, setDraftConfigs, draftConfigsRef] = usePersisted<Record<string, DraftConfig>>("mote.draftConfigs", {});

  const catalogReq = useRef(0);
  const sessionsReqMap = useRef<Record<string, number>>({});
  const initialized = useRef(false);
  const stoppingRef = useRef<() => void>(() => {});

  /* ------------------------------- data loaders ----------------------------- */

  const fetchSessions = useCallback(async (dir: string, opts?: { silent?: boolean }): Promise<Session[]> => {
    if (!dir) return [];
    const req = (sessionsReqMap.current[dir] || 0) + 1;
    sessionsReqMap.current[dir] = req;
    if (!opts?.silent) setLoadingDirs((prev) => ({ ...prev, [dir]: true }));
    try {
      const list = await call("Sessions", dir, "");
      if (sessionsReqMap.current[dir] !== req) return list;
      setSessionsByDir((prev) => ({ ...prev, [dir]: list || [] }));
      setSessionsError((prev) => {
        if (!(dir in prev)) return prev;
        const next = { ...prev };
        delete next[dir];
        return next;
      });
      return list || [];
    } catch (e) {
      if (!opts?.silent) setSessionsError((prev) => ({ ...prev, [dir]: errText(e) }));
      return [];
    } finally {
      if (sessionsReqMap.current[dir] === req) setLoadingDirs((prev) => ({ ...prev, [dir]: false }));
    }
  }, []);

  const fetchCatalog = useCallback(async (dir: string, sessionId: string) => {
    if (!dir) {
      setCatalog(null);
      return;
    }
    const req = ++catalogReq.current;
    try {
      const report = await call("ModelsCatalog", dir, sessionId || "");
      if (req !== catalogReq.current) return;
      setCatalog(report);
    } catch {
      if (req === catalogReq.current) setCatalog(null);
    }
  }, []);

  const fetchProviders = useCallback(async () => {
    try {
      const p = await call("Providers");
      setProviders(p);
    } catch {
      /* keep previous */
    }
  }, []);

  const fetchMoteState = useCallback(async (dir: string) => {
    try {
      const state = await call("MoteStatus", dir || "");
      setMoteState(state);
    } catch (e) {
      setMoteState((prev: any) => prev || { available: false, error: errText(e), configDir: "", configPath: "", credentialsPath: "", dataDir: "", sessionDb: "", skillsDir: "", archive: false, language: "en", platform: "other", activeWorkspaces: [], serverRunning: false });
    }
  }, []);

  const commandsReqRef = useRef(0);
  const fetchCommands = useCallback(async (dir: string) => {
    const seq = ++commandsReqRef.current;
    if (!dir) {
      setCommands([]);
      setSkills([]);
      return;
    }
    try {
      const list = await call("CustomCommands", dir);
      if (commandsReqRef.current !== seq) return;
      setCommands(list || []);
    } catch {
      if (commandsReqRef.current === seq) setCommands([]);
    }
    try {
      const lib = await call("SkillsLibrary", dir);
      if (commandsReqRef.current !== seq) return;
      setSkills((lib?.skills || []).filter((s) => s.enabled !== false));
    } catch {
      if (commandsReqRef.current === seq) setSkills([]);
    }
  }, []);

  const fetchWorkspaces = useCallback(async (): Promise<WorkspaceInfo[]> => {
    try {
      const infos = await call("WorkspaceInfos");
      const list = infos || [];
      setWorkspaces(list);
      return list;
    } catch {
      return workspacesRef.current;
    }
  }, []);

  const refreshPending = useCallback(async () => {
    try {
      const items = await call("PendingInteractions");
      setPendingItems(Array.isArray(items) ? items : []);
    } catch {
      /* best-effort across running servers */
    }
  }, []);

  /* ------------------------------ runtime loading --------------------------- */

  const runtimeReqRef = useRef<Record<string, number>>({});

  const loadRuntime = useCallback(
    async (dir: string, sessionId: string, key: string, opts?: { optimistic?: Message | null; keepExisting?: boolean }) => {
      const seq = (runtimeReqRef.current[key] || 0) + 1;
      runtimeReqRef.current[key] = seq;
      const prev = runtimesRef.current[key];
      if (!opts?.keepExisting) {
        updateRuntimes((p) => ({
          ...p,
          [key]: prev?.loaded ? { ...prev, connection: prev.connection === "idle" ? "connecting" : prev.connection } : { ...emptyRuntime(dir, sessionId), loading: true },
        }));
      }
      try {
        const [history, state, goal] = await Promise.all([
          call("History", dir, sessionId),
          call("SessionState", dir, sessionId),
          call("GoalStatus", dir, sessionId).catch(() => null),
        ]);
        if (runtimeReqRef.current[key] !== seq || !tabsRef.current.some((t) => t.key === key)) return;
        const fresh = runtimeFromSnapshot(dir, sessionId, history, state, opts?.optimistic || null, goal);
        const existing = runtimesRef.current[key];
        if (existing?.plan?.length) fresh.plan = existing.plan;
        fresh.connection = existing?.connection === "connected" ? "reconnecting" : "connecting";
        updateRuntimes((p) => ({ ...p, [key]: fresh }));
        await call("WatchSession", dir, sessionId, history.lastSeq);
        if (runtimeReqRef.current[key] !== seq || !tabsRef.current.some((t) => t.key === key)) {
          void call("UnwatchSession", dir, sessionId).catch(() => {});
          return;
        }
        // ensure the session appears in the sidebar even if list refresh was in flight
        if (!(sessionsByDirRef.current[dir] || []).some((s) => s.id === sessionId)) {
          void fetchSessions(dir, { silent: true });
        }
      } catch (e) {
        if (runtimeReqRef.current[key] !== seq || !tabsRef.current.some((t) => t.key === key)) return;
        updateRuntimes((p) => {
          const cur = p[key] || emptyRuntime(dir, sessionId);
          if (cur.loaded) {
            return { ...p, [key]: { ...cur, connection: "error", connectionMessage: errText(e) } };
          }
          return { ...p, [key]: { ...cur, loading: false, loaded: false, error: errText(e) } };
        });
      }
    },
    [fetchSessions, updateRuntimes],
  );

  /* ------------------------------- workspace ops ---------------------------- */

  const selectWorkspace = useCallback(
    (dir: string) => {
      setActiveDir(dir);
      const tabInDir = pickMostRecentTab(tabsRef.current.filter((t) => sameDir(t.directory, dir)));
      if (tabInDir) {
        const ts = nextTabTime();
        setTabs((prev) => touchTab(prev, tabInDir.key, ts));
        setActiveKey(tabInDir.key);
      } else {
        setActiveKey("");
      }
    },
    [nextTabTime, setActiveDir, setActiveKey, setTabs],
  );

  const addWorkspace = useCallback(async () => {
    try {
      const folder = await call("PickWorkspace");
      if (!folder?.directory) return;
      await fetchWorkspaces();
      setActiveKey("");
      setActiveDir(folder.directory);
      void fetchSessions(folder.directory);
      if (folder.trusted) {
        toast("已添加工作区，默认信任其项目规则与技能（可在工作区菜单撤销）", "success");
      }
    } catch (e) {
      toastError(e);
    }
  }, [fetchSessions, fetchWorkspaces, setActiveDir, setActiveKey]);

  const renameWorkspace = useCallback(
    async (dir: string, name: string) => {
      await call("RenameWorkspace", dir, name);
      await fetchWorkspaces();
    },
    [fetchWorkspaces],
  );

  const removeWorkspace = useCallback(
    async (dir: string) => {
      const folder = workspacesRef.current.find((w) => sameDir(w.directory, dir));
      if (folder?.worktreeOf) {
        await call("RemoveWorktree", dir);
      } else {
        await call("RemoveWorkspace", dir);
      }
      // drop tabs of that workspace
      const doomed = tabsRef.current.filter((t) => sameDir(t.directory, dir));
      for (const t of doomed) {
        if (t.sessionId) void call("UnwatchSession", t.directory, t.sessionId).catch(() => {});
      }
      const remainingTabs = tabsRef.current.filter((t) => !sameDir(t.directory, dir));
      setTabs(remainingTabs);
      updateRuntimes((p) => {
        const n = { ...p };
        for (const t of doomed) delete n[t.key];
        return n;
      });
      const infos = await fetchWorkspaces();
      const nextDir = infos[0]?.directory || "";
      const nextTab = pickMostRecentTab(remainingTabs.filter((t) => sameDir(t.directory, nextDir))) || pickMostRecentTab(remainingTabs);
      if (nextTab) {
        const ts = nextTabTime();
        setTabs(touchTab(remainingTabs, nextTab.key, ts));
      }
      setActiveDir(nextTab ? nextTab.directory : nextDir);
      setActiveKey(nextTab ? nextTab.key : "");
      toast("工作区已移除", "success");
    },
    [fetchWorkspaces, nextTabTime, setActiveDir, setActiveKey, setTabs, updateRuntimes],
  );

  const setWorkspaceTrust = useCallback(
    async (dir: string, trusted: boolean) => {
      const ok = await confirmAction({
        title: trusted ? "信任此工作区？" : "撤销项目信任？",
        message: trusted
          ? "Mote 将加载此文件夹中的项目规则（MOTE.md / AGENTS.md）、技能、命令、MCP 服务器、插件与 .mote/config.json。请只信任你了解的项目仓库。"
          : "此工作区的项目规则、技能、命令、MCP 服务器与插件将停止加载。",
        confirmLabel: trusted ? "信任工作区" : "撤销信任",
        danger: !trusted,
      });
      if (!ok) return;
      try {
        await call("SetWorkspaceTrust", dir, trusted);
        await fetchWorkspaces();
        if (sameDir(dir, activeDirRef.current)) {
          void fetchSessions(dir, { silent: true });
          void fetchCommands(dir);
          void fetchCatalog(dir, tabsRef.current.find((t) => t.key === activeKeyRef.current)?.sessionId || "");
          void fetchMoteState(dir);
        }
        toast(trusted ? "已信任工作区" : "已撤销信任", "success");
      } catch (e) {
        toastError(e);
      }
    },
    [fetchCatalog, fetchCommands, fetchMoteState, fetchSessions, fetchWorkspaces],
  );

  const newWorktree = useCallback(() => {
    if (!activeDirRef.current) {
      toast("请先添加一个工作区", "info");
      return;
    }
    setWorktreeName("");
    setWorktreeOpen(true);
  }, []);

  const submitWorktree = useCallback(async () => {
    const name = worktreeName.trim();
    if (!name || !activeDirRef.current) return;
    setWorktreeBusy(true);
    try {
      const folder = await call("NewWorktreeTask", activeDirRef.current, name);
      await fetchWorkspaces();
      setWorktreeOpen(false);
      setActiveKey("");
      setActiveDir(folder.directory);
      void fetchSessions(folder.directory);
      toast(`工作树已就绪：${folder.branch || "新分支"}`, "success");
    } catch (e) {
      toastError(e);
    } finally {
      setWorktreeBusy(false);
    }
  }, [fetchSessions, fetchWorkspaces, setActiveDir, setActiveKey, worktreeName]);

  const activeTabSessionId = useCallback((): string => {
    return tabsRef.current.find((t) => t.key === activeKeyRef.current)?.sessionId || "";
  }, []);

  /* --------------------------------- tabs ---------------------------------- */

  const cleanupRemovedTabs = useCallback(
    (removed: OpenTab[], opts?: { recordClosed?: boolean }) => {
      if (removed.length === 0) return;
      const removedKeys = new Set(removed.map((t) => t.key));
      for (const tab of removed) {
        if (tab.sessionId) void call("UnwatchSession", tab.directory, tab.sessionId).catch(() => {});
      }
      if (opts?.recordClosed !== false) {
        setClosedTabs((prev) => [...prev.filter((t) => !removedKeys.has(t.key)), ...removed.map((t) => ({ ...t }))].slice(-20));
      }
      updateRuntimes((p) => {
        let changed = false;
        const n = { ...p };
        for (const k of removedKeys) {
          if (k in n) {
            delete n[k];
            changed = true;
          }
        }
        return changed ? n : p;
      });
      setDraftConfigs((p) => {
        let changed = false;
        const n = { ...p };
        for (const k of removedKeys) {
          if (k in n) {
            delete n[k];
            changed = true;
          }
        }
        return changed ? n : p;
      });
    },
    [setClosedTabs, setDraftConfigs, updateRuntimes],
  );

  const commitTabsWithLimit = useCallback(
    (nextTabs: OpenTab[], keepKey?: string) => {
      const { kept, evicted } = pruneTabsByRecency(nextTabs, MAX_OPEN_TABS, keepKey);
      setTabs(kept);
      if (evicted.length > 0) cleanupRemovedTabs(evicted, { recordClosed: true });
    },
    [cleanupRemovedTabs, setTabs],
  );

  const newTask = useCallback(() => {
    const dir = activeDirRef.current || workspacesRef.current[0]?.directory || "";
    if (!dir) {
      void addWorkspace();
      return;
    }
    const key = `draft:${Math.random().toString(36).slice(2, 10)}`;
    const tab: OpenTab = { key, directory: dir, sessionId: "", draft: true, title: "新建任务", lastActivatedAt: nextTabTime() };
    commitTabsWithLimit([...tabsRef.current, tab], key);
    setActiveKey(key);
    if (!sameDir(dir, activeDirRef.current)) setActiveDir(dir);
  }, [addWorkspace, commitTabsWithLimit, nextTabTime, setActiveDir, setActiveKey]);

  const activateTab = useCallback(
    (key: string) => {
      const tab = tabsRef.current.find((t) => t.key === key);
      if (!tab) return;
      const ts = nextTabTime();
      setTabs((prev) => touchTab(prev, key, ts));
      setActiveKey(key);
      if (!sameDir(tab.directory, activeDirRef.current)) setActiveDir(tab.directory);
    },
    [nextTabTime, setActiveDir, setActiveKey, setTabs],
  );

  const closeTabs = useCallback(
    (keys: string[], opts?: { preferredActiveKey?: string }) => {
      if (keys.length === 0) return;
      const keySet = new Set(keys);
      const list = tabsRef.current;
      const doomed = list.filter((t) => keySet.has(t.key));
      if (doomed.length === 0) return;
      const remaining = list.filter((t) => !keySet.has(t.key));
      const activeWasClosed = Boolean(activeKeyRef.current && keySet.has(activeKeyRef.current));
      let next: OpenTab | null = null;
      if (activeWasClosed) {
        if (opts?.preferredActiveKey) {
          next = remaining.find((t) => t.key === opts.preferredActiveKey) || null;
        }
        if (!next) {
          const oldIdx = list.findIndex((t) => t.key === activeKeyRef.current);
          next = remaining[oldIdx] || remaining[oldIdx - 1] || remaining[remaining.length - 1] || null;
        }
      }
      if (activeWasClosed && next) {
        const ts = nextTabTime();
        setTabs(touchTab(remaining, next.key, ts));
        setActiveKey(next.key);
        if (!sameDir(next.directory, activeDirRef.current)) setActiveDir(next.directory);
      } else if (activeWasClosed) {
        setTabs(remaining);
        setActiveKey("");
      } else {
        setTabs(remaining);
      }
      cleanupRemovedTabs(doomed, { recordClosed: true });
    },
    [cleanupRemovedTabs, nextTabTime, setActiveDir, setActiveKey, setTabs],
  );

  const closeTab = useCallback(
    (key: string) => {
      closeTabs([key]);
    },
    [closeTabs],
  );

  const closeOtherTabs = useCallback(
    (key: string) => {
      closeTabs(getOtherTabKeys(tabsRef.current, key), { preferredActiveKey: key });
    },
    [closeTabs],
  );

  const openSession = useCallback(
    (dir: string, id: string, meta?: Session) => {
      const existing = tabsRef.current.find((t) => t.sessionId === id && sameDir(t.directory, dir));
      if (existing) {
        const ts = nextTabTime();
        setTabs((prev) => touchTab(prev, existing.key, ts));
        setActiveKey(existing.key);
        if (!sameDir(existing.directory, activeDirRef.current)) setActiveDir(existing.directory);
        const existingRt = runtimesRef.current[existing.key];
        if (!existingRt?.loaded && !existingRt?.loading) void loadRuntime(existing.directory, id, existing.key);
        return;
      }
      const tab: OpenTab = { key: id, directory: dir, sessionId: id, draft: false, meta, title: meta?.title, lastActivatedAt: nextTabTime() };
      commitTabsWithLimit([...tabsRef.current.filter((t) => t.key !== id), tab], id);
      setActiveKey(id);
      if (!sameDir(dir, activeDirRef.current)) setActiveDir(dir);
      void loadRuntime(dir, id, id);
    },
    [commitTabsWithLimit, loadRuntime, nextTabTime, setActiveDir, setActiveKey, setTabs],
  );

  const reopenClosedTab = useCallback(() => {
    const stack = closedTabsRef.current;
    const tab = stack[stack.length - 1];
    if (!tab) {
      toast("没有可重新打开的标签页", "info");
      return;
    }
    setClosedTabs(stack.slice(0, -1));
    if (!workspacesRef.current.some((w) => sameDir(w.directory, tab.directory))) {
      toast("该标签页所属的工作区已被移除", "error");
      return;
    }
    if (tab.draft || !tab.sessionId) {
      const restored: OpenTab = { ...tab, draft: true, lastActivatedAt: nextTabTime() };
      commitTabsWithLimit([...tabsRef.current.filter((t) => t.key !== tab.key), restored], tab.key);
      setActiveKey(tab.key);
      if (!sameDir(tab.directory, activeDirRef.current)) setActiveDir(tab.directory);
      return;
    }
    openSession(tab.directory, tab.sessionId, tab.meta);
  }, [commitTabsWithLimit, nextTabTime, openSession, setActiveDir, setActiveKey, setClosedTabs]);

  /* ------------------------------ session ops ------------------------------- */

  const renameSession = useCallback(
    async (dir: string, id: string, title: string) => {
      await call("Rename", dir, id, title);
      setTabs((prev) => prev.map((t) => (t.sessionId === id && sameDir(t.directory, dir) ? { ...t, title, meta: t.meta ? { ...t.meta, title } : t.meta } : t)));
      await fetchSessions(dir, { silent: true });
    },
    [fetchSessions, setTabs],
  );

  const deleteSession = useCallback(
    async (dir: string, id: string) => {
      await call("Delete", dir, id);
      const tab = tabsRef.current.find((t) => t.sessionId === id && sameDir(t.directory, dir));
      if (tab) {
        closeTab(tab.key);
      } else {
        void call("UnwatchSession", dir, id).catch(() => {});
      }
      setSessionsByDir((prev) => ({ ...prev, [dir]: (prev[dir] || []).filter((s) => s.id !== id) }));
      const key = sKey(dir, id);
      setPinnedKeys((prev) => prev.filter((k) => k !== key));
      setArchivedKeys((prev) => prev.filter((k) => k !== key));
      setClosedTabs((prev) => prev.filter((t) => !(t.sessionId === id && sameDir(t.directory, dir))));
      await fetchSessions(dir, { silent: true });
    },
    [closeTab, fetchSessions, setArchivedKeys, setClosedTabs, setPinnedKeys],
  );

  const forkSession = useCallback(
    async (dir: string, id: string) => {
      const forked = await call("Fork", dir, id, "", "");
      toast("会话已分叉", "success");
      await fetchSessions(dir, { silent: true });
      openSession(dir, forked.id, forked);
    },
    [fetchSessions, openSession],
  );

  /* ------------------------------- send / turns ----------------------------- */

  const sendExisting = useCallback(
    async (tab: OpenTab, req: PromptRequest): Promise<boolean> => {
      const dir = tab.directory;
      const id = tab.sessionId;
      const key = tab.key;
      const rt = runtimesRef.current[key];
      const wasBusy = Boolean(rt?.busy);
      const mode = req.queueMode === "steer" ? "steer" : "enqueue";
      const text = req.text.trim();
      const picked = req.files || [];
      if (mode === "steer" && (!text || picked.length || req.images?.length)) {
        toastError("插话仅支持文本");
        return false;
      }
      let attachments: AttachmentMeta[] = [];
      if (picked.length) {
        try {
          attachments = await uploadPickedAttachments(dir, id, picked, { skipUpload: (rt?.mode || tab.meta?.permission_mode) === "plan" });
        } catch (e) {
          toastError(describeError(e));
          return false;
        }
      }
      const baseText = text || (req.images?.length ? "请检查附件中的图片。" : "请查看附件。");
      const payloadText = composePromptWithAttachments(baseText, attachments);
      const optimistic = !wasBusy ? messageFromPrompt(id, payloadText, req.images) : null;

      if (!wasBusy) {
        updateRuntimes((p) => {
          const cur = p[key];
          if (!cur) return p;
          return {
            ...p,
            [key]: {
              ...cur,
              pendingUser: [...(cur.pendingUser || []), optimistic as Message],
              busy: true,
              stopping: false,
              segments: [],
              streamingUsage: null,
              startedAt: Date.now(),
              lastError: undefined,
              interrupted: false,
            },
          };
        });
      }
      try {
        const result = await call("Prompt", dir, id, {
          text: payloadText,
          images: req.images,
          queueMode: mode,
        });
        const cur = runtimesRef.current[key];
        if (!cur || !cur.loaded) {
          void loadRuntime(dir, id, key, optimistic ? { optimistic, keepExisting: true } : { keepExisting: true });
        } else if (cur.connection === "idle" || cur.connection === "error") {
          void call("WatchSession", dir, id, cur.lastSeq).catch(() => {});
        }
        updateRuntimes((p) => {
          const c = p[key];
          if (!c) return p;
          return { ...p, [key]: { ...c, activeTurnId: result?.turnId || c.activeTurnId } };
        });
        return true;
      } catch (e) {
        updateRuntimes((p) => {
          const c = p[key];
          if (!c) return p;
          const next = { ...c };
          if (!wasBusy && optimistic) {
            next.pendingUser = (c.pendingUser || []).filter((m) => m.id !== optimistic.id);
            next.busy = false;
            next.stopping = false;
            next.startedAt = undefined;
          }
          return { ...p, [key]: next };
        });
        toastError(describeError(e));
        return false;
      }
    },
    [loadRuntime, updateRuntimes],
  );

  const createAndSend = useCallback(
    async (baseDir: string, req: PromptRequest, opts?: DraftConfig): Promise<boolean> => {
      const rawText = req.text.trim();
      const picked = req.files || [];
      const draftTab = tabsRef.current.find((t) => t.draft && t.key === activeKeyRef.current && sameDir(t.directory, baseDir));
      let dir = baseDir;
      if (opts?.env === "worktree") {
        try {
          const folder = await call("NewWorktreeWithBase", baseDir, deriveTitle(rawText || picked[0]?.name || ""), opts.baseBranch || "");
          dir = folder.directory;
          await fetchWorkspaces();
        } catch (e) {
          toastError(e, "无法创建工作树");
          return false;
        }
      }
      let session: Session;
      try {
        session = await call("Create", dir, deriveTitle(rawText || picked[0]?.name || ""));
      } catch (e) {
        toastError(describeError(e));
        return false;
      }
      let attachments: AttachmentMeta[] = [];
      if (picked.length) {
        const readOnly = (opts?.mode || session.permission_mode) === "plan";
        try {
          if (opts?.mode && opts.mode !== session.permission_mode) {
            await call("SetMode", dir, session.id, opts.mode);
          }
          attachments = await uploadPickedAttachments(dir, session.id, picked, { skipUpload: readOnly });
        } catch (e) {
          toastError(describeError(e));
          await call("Delete", dir, session.id).catch(() => {});
          return false;
        }
      }
      const baseText = rawText || (picked.length ? "请查看附件。" : req.images?.length ? "请检查附件中的图片。" : "");
      const payloadText = composePromptWithAttachments(baseText, attachments);
      // Keep the draft mounted until the runtime accepts the first message.
      try {
        await call("Prompt", dir, session.id, {
          text: payloadText,
          images: req.images,
          queueMode: "enqueue",
          model: opts?.model || undefined,
          mode: opts?.mode || undefined,
          effort: opts?.effort || undefined,
        });
      } catch (e) {
        toastError(describeError(e));
        await call("Delete", dir, session.id).catch(() => {});
        void fetchSessions(dir, { silent: true });
        return false;
      }
      const optimistic = messageFromPrompt(session.id, payloadText, req.images);
      const oldKey = draftTab?.key || "";
      const newTab: OpenTab = {
        key: session.id,
        directory: dir,
        sessionId: session.id,
        draft: false,
        meta: session,
        title: session.title,
        lastActivatedAt: nextTabTime(),
      };
      if (draftTab) {
        commitTabsWithLimit(
          tabsRef.current.map((t) => (t.key === draftTab.key ? newTab : t)),
          newTab.key,
        );
      } else {
        commitTabsWithLimit([...tabsRef.current.filter((t) => t.key !== newTab.key), newTab], newTab.key);
      }
      if (oldKey) {
        setDraftConfigs((prev) => {
          if (!(oldKey in prev)) return prev;
          const n = { ...prev };
          delete n[oldKey];
          return n;
        });
        updateRuntimes((p) => {
          if (!(oldKey in p)) return p;
          const n = { ...p };
          delete n[oldKey];
          return n;
        });
      }
      setActiveKey(session.id);
      if (!sameDir(dir, activeDirRef.current)) setActiveDir(dir);
      const init: RuntimeState = {
        ...emptyRuntime(dir, session.id),
        loading: false,
        loaded: true,
        busy: true,
        pendingUser: [optimistic],
        connection: "connecting",
        startedAt: Date.now(),
        model: opts?.model ? { provider: opts.model.provider, model: opts.model.id } : null,
        mode: opts?.mode || "",
        thinkingLevel: opts?.effort || "",
      };
      updateRuntimes((p) => ({ ...p, [session.id]: init }));
      setSessionsByDir((prev) => ({ ...prev, [dir]: [session, ...(prev[dir] || []).filter((s) => s.id !== session.id)] }));
      void fetchSessions(dir, { silent: true });
      await loadRuntime(dir, session.id, session.id, { optimistic, keepExisting: true });
      return true;
    },
    [commitTabsWithLimit, fetchSessions, fetchWorkspaces, loadRuntime, nextTabTime, setActiveDir, setActiveKey, updateRuntimes],
  );

  const handleSend = useCallback(
    async (tabKey: string, req: PromptRequest): Promise<boolean> => {
      const tab = tabsRef.current.find((t) => t.key === tabKey);
      if (!tab) return false;
      if (tab.draft || !tab.sessionId) {
        const cfg = draftConfigsRef.current[tabKey] || {};
        return createAndSend(
          tab.directory,
          { text: req.text, images: req.images, files: req.files, queueMode: "enqueue" },
          { model: cfg.model, mode: cfg.mode, effort: cfg.effort, env: cfg.env, baseBranch: cfg.baseBranch },
        );
      }
      return sendExisting(tab, req);
    },
    [createAndSend, sendExisting],
  );

  const handleWelcomeSend = useCallback(
    async (req: PromptRequest): Promise<boolean> => {
      const dir = activeDirRef.current;
      if (!dir) return false;
      const cfgKey = `welcome:${dir}`;
      const cfg = draftConfigsRef.current[cfgKey] || {};
      const ok = await createAndSend(
        dir,
        { text: req.text, images: req.images, files: req.files, queueMode: "enqueue" },
        { model: cfg.model, mode: cfg.mode, effort: cfg.effort, env: cfg.env, baseBranch: cfg.baseBranch },
      );
      if (ok) {
        setDraftConfigs((p) => {
          if (!(cfgKey in p)) return p;
          const n = { ...p };
          delete n[cfgKey];
          return n;
        });
      }
      return ok;
    },
    [createAndSend],
  );

  const refreshGoal = useCallback(
    async (dir: string, sid: string, key: string) => {
      try {
        const goal = await call("GoalStatus", dir, sid);
        updateRuntimes((p) => {
          const cur = p[key];
          if (!cur) return p;
          const running = isGoalRunning(goal);
          return {
            ...p,
            [key]: {
              ...cur,
              goal: goal || null,
              busy: running ? true : cur.activeTurnId ? cur.busy : false,
              stopping: running ? cur.stopping : false,
              interrupted: cur.interrupted || goal?.status === "interrupted",
            },
          };
        });
        return goal;
      } catch {
        return null;
      }
    },
    [updateRuntimes],
  );

  const startGoalExisting = useCallback(
    async (tab: OpenTab, req: GoalRequest): Promise<boolean> => {
      const dir = tab.directory;
      const id = tab.sessionId;
      const key = tab.key;
      const goalText = req.goal.trim();
      if (!goalText) {
        toastError("请输入要达成的目标");
        return false;
      }
      updateRuntimes((p) => {
        const cur = p[key];
        if (!cur) return p;
        return {
          ...p,
          [key]: {
            ...cur,
            busy: true,
            stopping: false,
            segments: [],
            streamingUsage: null,
            startedAt: Date.now(),
            lastError: undefined,
            interrupted: false,
          },
        };
      });
      try {
        const res = await call("StartGoal", dir, id, {
          goal: goalText,
          verify: req.verify,
          max_cycles: req.max_cycles,
          max_cost_usd: req.max_cost_usd,
        });
        const cur = runtimesRef.current[key];
        if (!cur || !cur.loaded) {
          void loadRuntime(dir, id, key, { keepExisting: true });
        } else if (cur.connection === "idle" || cur.connection === "error") {
          void call("WatchSession", dir, id, cur.lastSeq).catch(() => {});
        }
        updateRuntimes((p) => {
          const c = p[key];
          if (!c) return p;
          return { ...p, [key]: { ...c, activeTurnId: res?.run_id || c.activeTurnId } };
        });
        void refreshGoal(dir, id, key);
        return true;
      } catch (e) {
        updateRuntimes((p) => {
          const c = p[key];
          if (!c) return p;
          return { ...p, [key]: { ...c, busy: false, stopping: false, startedAt: undefined } };
        });
        toastError(describeError(e));
        return false;
      }
    },
    [loadRuntime, refreshGoal, updateRuntimes],
  );

  const createAndStartGoal = useCallback(
    async (baseDir: string, req: GoalRequest, opts?: DraftConfig): Promise<boolean> => {
      const goalText = req.goal.trim();
      if (!goalText) {
        toastError("请输入要达成的目标");
        return false;
      }
      const draftTab = tabsRef.current.find((t) => t.draft && t.key === activeKeyRef.current && sameDir(t.directory, baseDir));
      let dir = baseDir;
      if (opts?.env === "worktree") {
        try {
          const folder = await call("NewWorktreeWithBase", baseDir, deriveTitle(goalText), opts.baseBranch || "");
          dir = folder.directory;
          await fetchWorkspaces();
        } catch (e) {
          toastError(e, "无法创建工作树");
          return false;
        }
      }
      let session: Session;
      try {
        session = await call("Create", dir, deriveTitle(goalText));
      } catch (e) {
        toastError(describeError(e));
        return false;
      }
      try {
        await call("StartGoal", dir, session.id, {
          goal: goalText,
          verify: req.verify,
          max_cycles: req.max_cycles,
          max_cost_usd: req.max_cost_usd,
          model: opts?.model || undefined,
          mode: opts?.mode || undefined,
          effort: opts?.effort || undefined,
        });
      } catch (e) {
        toastError(describeError(e));
        await call("Delete", dir, session.id).catch(() => {});
        void fetchSessions(dir, { silent: true });
        return false;
      }
      const oldKey = draftTab?.key || "";
      const newTab: OpenTab = {
        key: session.id,
        directory: dir,
        sessionId: session.id,
        draft: false,
        meta: session,
        title: session.title,
        lastActivatedAt: nextTabTime(),
      };
      if (draftTab) {
        commitTabsWithLimit(
          tabsRef.current.map((t) => (t.key === draftTab.key ? newTab : t)),
          newTab.key,
        );
      } else {
        commitTabsWithLimit([...tabsRef.current.filter((t) => t.key !== newTab.key), newTab], newTab.key);
      }
      if (oldKey) {
        setDraftConfigs((prev) => {
          if (!(oldKey in prev)) return prev;
          const n = { ...prev };
          delete n[oldKey];
          return n;
        });
        updateRuntimes((p) => {
          if (!(oldKey in p)) return p;
          const n = { ...p };
          delete n[oldKey];
          return n;
        });
      }
      setActiveKey(session.id);
      if (!sameDir(dir, activeDirRef.current)) setActiveDir(dir);
      const init: RuntimeState = {
        ...emptyRuntime(dir, session.id),
        loading: false,
        loaded: true,
        busy: true,
        connection: "connecting",
        startedAt: Date.now(),
        model: opts?.model ? { provider: opts.model.provider, model: opts.model.id } : null,
        mode: opts?.mode || "",
        thinkingLevel: opts?.effort || "",
      };
      updateRuntimes((p) => ({ ...p, [session.id]: init }));
      setSessionsByDir((prev) => ({ ...prev, [dir]: [session, ...(prev[dir] || []).filter((s) => s.id !== session.id)] }));
      void fetchSessions(dir, { silent: true });
      await loadRuntime(dir, session.id, session.id, { keepExisting: true });
      return true;
    },
    [commitTabsWithLimit, fetchSessions, fetchWorkspaces, loadRuntime, nextTabTime, setActiveDir, setActiveKey, updateRuntimes],
  );

  const handleStartGoal = useCallback(
    async (tabKey: string, req: GoalRequest): Promise<boolean> => {
      const tab = tabsRef.current.find((t) => t.key === tabKey);
      if (!tab) return false;
      if (tab.draft || !tab.sessionId) {
        const cfg = draftConfigsRef.current[tabKey] || {};
        return createAndStartGoal(tab.directory, req, {
          model: cfg.model,
          mode: cfg.mode,
          effort: cfg.effort,
          env: cfg.env,
          baseBranch: cfg.baseBranch,
        });
      }
      return startGoalExisting(tab, req);
    },
    [createAndStartGoal, startGoalExisting],
  );

  const handleWelcomeStartGoal = useCallback(
    async (req: GoalRequest): Promise<boolean> => {
      const dir = activeDirRef.current;
      if (!dir) return false;
      const cfgKey = `welcome:${dir}`;
      const cfg = draftConfigsRef.current[cfgKey] || {};
      const ok = await createAndStartGoal(dir, req, {
        model: cfg.model,
        mode: cfg.mode,
        effort: cfg.effort,
        env: cfg.env,
        baseBranch: cfg.baseBranch,
      });
      if (ok) {
        setDraftConfigs((p) => {
          if (!(cfgKey in p)) return p;
          const n = { ...p };
          delete n[cfgKey];
          return n;
        });
      }
      return ok;
    },
    [createAndStartGoal],
  );

  const handleStopGoal = useCallback(() => {
    const tab = tabsRef.current.find((t) => t.key === activeKeyRef.current);
    if (!tab?.sessionId) return;
    const key = tab.key;
    updateRuntimes((p) => {
      const c = p[key];
      if (!c) return p;
      return { ...p, [key]: { ...c, stopping: true } };
    });
    call("StopGoal", tab.directory, tab.sessionId)
      .then((stopped) => {
        if (!stopped) {
          return call("Cancel", tab.directory, tab.sessionId);
        }
        void refreshGoal(tab.directory, tab.sessionId, key);
      })
      .catch((e) => {
        updateRuntimes((p) => {
          const c = p[key];
          if (!c) return p;
          return { ...p, [key]: { ...c, stopping: false } };
        });
        toastError(e);
      });
  }, [refreshGoal, updateRuntimes]);

  const handleStop = useCallback(() => {
    const tab = tabsRef.current.find((t) => t.key === activeKeyRef.current);
    if (!tab?.sessionId) return;
    if (isGoalRunning(runtimesRef.current[tab.key]?.goal)) {
      handleStopGoal();
      return;
    }
    const key = tab.key;
    updateRuntimes((p) => {
      const c = p[key];
      if (!c) return p;
      return { ...p, [key]: { ...c, stopping: true } };
    });
    call("Cancel", tab.directory, tab.sessionId)
      .catch((e) => {
        updateRuntimes((p) => {
          const c = p[key];
          if (!c) return p;
          return { ...p, [key]: { ...c, stopping: false } };
        });
        toastError(e);
      });
  }, [handleStopGoal, updateRuntimes]);
  stoppingRef.current = handleStop;

  /* --------------------------- selections & actions ------------------------- */

  const activeTabForConfig = useCallback(() => {
    return tabsRef.current.find((t) => t.key === activeKeyRef.current) || null;
  }, []);

  const selectModel = useCallback(
    async (provider: string, model: string) => {
      const tab = activeTabForConfig();
      const cfgKey = tab?.key || `welcome:${activeDirRef.current}`;
      if (!tab || tab.draft) {
        setDraftConfigs((p) => ({ ...p, [cfgKey]: { ...(p[cfgKey] || {}), model: { provider, id: model } } }));
        void fetchCatalog(activeDirRef.current, "");
        return;
      }
      try {
        await call("SetModel", tab.directory, tab.sessionId, provider, model);
        updateRuntimes((p) => {
          const c = p[tab.key];
          if (!c) return p;
          return { ...p, [tab.key]: { ...c, model: { provider, model } } };
        });
        toast(`已切换模型：${model}`, "success", 1800);
      } catch (e) {
        toastError(describeError(e));
      }
    },
    [activeTabForConfig, fetchCatalog, updateRuntimes],
  );

  const selectEffort = useCallback(
    async (level: string) => {
      const tab = activeTabForConfig();
      const cfgKey = tab?.key || `welcome:${activeDirRef.current}`;
      if (!tab || tab.draft) {
        setDraftConfigs((p) => ({ ...p, [cfgKey]: { ...(p[cfgKey] || {}), effort: level } }));
        return;
      }
      try {
        const applied = await call("SetEffort", tab.directory, tab.sessionId, level);
        updateRuntimes((p) => {
          const c = p[tab.key];
          if (!c) return p;
          return { ...p, [tab.key]: { ...c, thinkingLevel: applied || level } };
        });
        toast(`推理强度：${applied || level || "默认"}`, "success", 1600);
      } catch (e) {
        toastError(e);
      }
    },
    [activeTabForConfig, updateRuntimes],
  );

  const selectMode = useCallback(
    async (mode: string) => {
      const tab = activeTabForConfig();
      const cfgKey = tab?.key || `welcome:${activeDirRef.current}`;
      if (!tab || tab.draft) {
        setDraftConfigs((p) => ({ ...p, [cfgKey]: { ...(p[cfgKey] || {}), mode } }));
        return;
      }
      try {
        const applied = await call("SetMode", tab.directory, tab.sessionId, mode);
        updateRuntimes((p) => {
          const c = p[tab.key];
          if (!c) return p;
          return { ...p, [tab.key]: { ...c, mode: applied || mode } };
        });
        setSessionsByDir((prev) => ({
          ...prev,
          [tab.directory]: (prev[tab.directory] || []).map((s) => (s.id === tab.sessionId ? { ...s, permission_mode: applied || mode } : s)),
        }));
        toast(`权限模式：${applied || mode}`, "success", 1600);
      } catch (e) {
        toastError(e);
      }
    },
    [activeTabForConfig, updateRuntimes],
  );

  const selectDraftEnv = useCallback(
    (env: "local" | "worktree", baseBranch?: string) => {
      const tab = activeTabForConfig();
      const cfgKey = tab?.key || `welcome:${activeDirRef.current}`;
      setDraftConfigs((p) => ({
        ...p,
        [cfgKey]: { ...(p[cfgKey] || {}), env, baseBranch: baseBranch ?? (env === "worktree" ? p[cfgKey]?.baseBranch : undefined) },
      }));
    },
    [activeTabForConfig],
  );

  const selectDraftBaseBranch = useCallback(
    (baseBranch: string) => {
      const tab = activeTabForConfig();
      const cfgKey = tab?.key || `welcome:${activeDirRef.current}`;
      setDraftConfigs((p) => ({ ...p, [cfgKey]: { ...(p[cfgKey] || {}), baseBranch } }));
    },
    [activeTabForConfig],
  );

  const updateActivePlan = useCallback(
    (plan: PlanItem[]) => {
      const tab = activeTabForConfig();
      if (!tab) return;
      updateRuntimes((p) => {
        const c = p[tab.key];
        if (!c) return p;
        return { ...p, [tab.key]: { ...c, plan } };
      });
    },
    [activeTabForConfig, updateRuntimes],
  );

  const injectComposer = useCallback((text: string) => {
    if (!text.trim()) return;
    setComposerInject((prev) => ({ text, nonce: prev.nonce + 1 }));
  }, []);

  const approvePlan = useCallback(
    async (plan: PlanItem[], note?: string) => {
      const tab = activeTabForConfig();
      if (!tab?.sessionId) return;
      const lines = plan.map((p, i) => `${i + 1}. [${p.status || "pending"}] ${p.title || "未命名步骤"}`).join("\n");
      if (!lines) return;
      const text = `计划已批准，请按以下计划开始实现：\n${lines}${note?.trim() ? `\n\n补充说明：${note.trim()}` : ""}`;
      try {
        const applied = await call("SetMode", tab.directory, tab.sessionId, "auto");
        updateRuntimes((p) => {
          const c = p[tab.key];
          if (!c) return p;
          return { ...p, [tab.key]: { ...c, mode: applied || "auto" } };
        });
        await sendExisting(tab, { text, queueMode: "enqueue" });
      } catch (e) {
        toastError(e, "无法开始实现计划");
      }
    },
    [activeTabForConfig, sendExisting, updateRuntimes],
  );

  const togglePinned = useCallback(
    (dir: string, id: string) => {
      const key = sKey(dir, id);
      setPinnedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
    },
    [setPinnedKeys],
  );

  const toggleArchived = useCallback(
    (dir: string, id: string) => {
      const key = sKey(dir, id);
      setArchivedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
    },
    [setArchivedKeys],
  );

  const slashAction = useCallback(
    async (action: string) => {
      const tab = activeTabForConfig();
      if (!tab?.sessionId) {
        if (["compact", "export", "fork"].includes(action)) {
          toast("发送第一条消息创建会话后即可使用该命令", "info");
        }
        return;
      }
      try {
        if (action === "compact") {
          const ok = await confirmAction({
            title: "压缩当前会话的上下文？",
            message: "Mote 会将较早的消息总结为更紧凑的上下文，对话记录仍保持可见。",
            confirmLabel: "压缩上下文",
          });
          if (!ok) return;
          await call("Compact", tab.directory, tab.sessionId);
          toast("上下文已压缩", "success");
          void loadRuntime(tab.directory, tab.sessionId, tab.key);
        } else if (action === "export") {
          const path = await call("ExportSession", tab.directory, tab.sessionId, "markdown");
          if (path) toast(`会话已导出到 ${path}`, "success");
        } else if (action === "fork") {
          await forkSession(tab.directory, tab.sessionId);
        } else if (action === "refresh") {
          void loadRuntime(tab.directory, tab.sessionId, tab.key);
        }
      } catch (e) {
        toastError(e);
      }
    },
    [activeTabForConfig, forkSession, loadRuntime],
  );

  const respondApproval = useCallback(
    async (approvalId: string, approved: boolean, always: boolean) => {
      const tab = activeTabForConfig();
      if (!tab?.sessionId) return;
      await call("AnswerApproval", tab.directory, tab.sessionId, approvalId, approved, always);
      updateRuntimes((p) => {
        const c = p[tab.key];
        if (!c) return p;
        return { ...p, [tab.key]: { ...c, approvals: c.approvals.filter((a) => a.approvalId !== approvalId) } };
      });
      setPendingItems((prev) => prev.filter((item) => item.id !== approvalId));
      void refreshPending();
    },
    [activeTabForConfig, refreshPending, updateRuntimes],
  );

  const approvePendingItem = useCallback(
    async (item: PendingInteraction, approved: boolean) => {
      const dir = item.directory || item.workspace || "";
      const sid = item.parent_session_id || item.session_id;
      if (!dir || !sid) return;
      await call("AnswerApproval", dir, sid, item.id, approved, false);
      setPendingItems((prev) => prev.filter((p) => p.id !== item.id));
      updateRuntimes((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [k, rt] of Object.entries(prev)) {
          if (rt.approvals.some((a) => a.approvalId === item.id)) {
            next[k] = { ...rt, approvals: rt.approvals.filter((a) => a.approvalId !== item.id) };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      void refreshPending();
    },
    [refreshPending, updateRuntimes],
  );

  const respondAsk = useCallback(
    async (askId: string, answer: string) => {
      const tab = activeTabForConfig();
      if (!tab?.sessionId) return;
      await call("AnswerAsk", tab.directory, tab.sessionId, askId, answer);
      updateRuntimes((p) => {
        const c = p[tab.key];
        if (!c) return p;
        return { ...p, [tab.key]: { ...c, asks: c.asks.filter((a) => a.askId !== askId) } };
      });
      setPendingItems((prev) => prev.filter((item) => item.id !== askId));
      void refreshPending();
    },
    [activeTabForConfig, refreshPending, updateRuntimes],
  );

  const withdrawQueue = useCallback(
    async (itemId: string) => {
      const tab = activeTabForConfig();
      if (!tab?.sessionId) return;
      const removed = await call("RemoveQueueItem", tab.directory, tab.sessionId, itemId);
      updateRuntimes((p) => {
        const c = p[tab.key];
        if (!c) return p;
        return {
          ...p,
          [tab.key]: {
            ...c,
            queue: {
              steering: c.queue.steering.filter((q) => q.id !== itemId),
              followup: c.queue.followup.filter((q) => q.id !== itemId),
            },
          },
        };
      });
      if (!removed) void loadRuntime(tab.directory, tab.sessionId, tab.key, { keepExisting: true });
    },
    [activeTabForConfig, loadRuntime, updateRuntimes],
  );

  const clearQueue = useCallback(async () => {
    const tab = activeTabForConfig();
    if (!tab?.sessionId) return;
    await call("ClearQueue", tab.directory, tab.sessionId);
    updateRuntimes((p) => {
      const c = p[tab.key];
      if (!c) return p;
      return { ...p, [tab.key]: { ...c, queue: { steering: [], followup: [] } } };
    });
  }, [activeTabForConfig, updateRuntimes]);

  const reloadActiveRuntime = useCallback(() => {
    const tab = activeTabForConfig();
    if (!tab?.sessionId) return;
    void loadRuntime(tab.directory, tab.sessionId, tab.key);
    void fetchSessions(tab.directory, { silent: true });
    void fetchWorkspaces();
    void fetchCatalog(tab.directory, tab.sessionId);
  }, [activeTabForConfig, fetchCatalog, fetchSessions, fetchWorkspaces, loadRuntime]);

  /* ------------------------------ watch events ------------------------------ */

  const finalizeTurn = useCallback(
    async (dir: string, sid: string, key: string, ev: any, isActive: boolean) => {
      const payload = ev.payload || {};
      const err = typeof payload.error === "string" ? payload.error : "";
      const stop = typeof payload.stop_reason === "string" ? payload.stop_reason : "";
      const seq = (historySeqRef.current[key] || 0) + 1;
      historySeqRef.current[key] = seq;
      let history: HistoryT | null = null;
      try {
        history = await call("History", dir, sid);
      } catch {
        history = null;
      }
      updateRuntimes((p) => {
        if ((historySeqRef.current[key] || 0) !== seq) return p;
        const rt = p[key];
        if (!rt) return p;
        const next: RuntimeState = { ...rt };
        if (history) {
          const persisted = history.messages || [];
          next.messages = persisted;
          next.pendingUser = reconcilePendingUser(rt.pendingUser || [], persisted);
          next.lastSeq = history.lastSeq;
          if (!rt.busy) {
            next.segments = [];
            next.pendingUser = [];
            next.awaitingDoneReload = false;
            next.plan = rt.plan;
          }
        } else if (!rt.busy) {
          next.awaitingDoneReload = false;
        }
        return { ...p, [key]: next };
      });
      void fetchSessions(dir, { silent: true });
      void fetchWorkspaces();
      const cur = runtimesRef.current[key];
      const sessionTitle = cur?.sessionId
        ? sessionsByDirRef.current[dir]?.find((s) => s.id === sid)?.title || "会话"
        : "会话";
      if (!isActive) {
        const kind: SessionStatusKind = err ? "attention" : "done";
        setStatusByKey((prev) => ({ ...prev, [sKey(dir, sid)]: kind }));
        const snippet = history ? lastAssistantSnippet(history.messages) : "";
        const body = err || snippet || (stop === "cancelled" ? "回合已取消" : "回合已完成");
        void call("Notify", sessionTitle, body, dir, sid).catch(() => {});
      } else {
        setStatusByKey((prev) => {
          const k = sKey(dir, sid);
          if (!(k in prev)) return prev;
          const n = { ...prev };
          delete n[k];
          return n;
        });
      }
    },
    [fetchSessions, fetchWorkspaces, updateRuntimes],
  );

  useEffect(() => {
    const offWatch = on("sessionEvent", (wev: WatchEvent) => {
      const dir = wev.directory;
      const sid = wev.sessionId;
      if (!dir || !sid) return;
      let key = "";
      for (const [k, rt] of Object.entries(runtimesRef.current)) {
        if (rt.sessionId === sid && sameDir(rt.directory, dir)) {
          key = k;
          break;
        }
      }
      if (!key) return;
      if (wev.kind === "status") {
        const status = wev.status === "connected" ? "connected" : wev.status === "connecting" ? "connecting" : wev.status === "error" ? "error" : wev.status === "reconnecting" ? "reconnecting" : "idle";
        updateRuntimes((p) => {
          const rt = p[key];
          if (!rt) return p;
          return { ...p, [key]: { ...rt, connection: status, connectionMessage: wev.message } };
        });
        return;
      }
      if (wev.kind === "resync") {
        const seq = (runtimeReqRef.current[key] || 0) + 1;
        runtimeReqRef.current[key] = seq;
        Promise.all([
          call("History", dir, sid),
          call("SessionState", dir, sid),
          call("GoalStatus", dir, sid).catch(() => null),
        ])
          .then(([history, state, goal]) => {
            if (runtimeReqRef.current[key] !== seq || !tabsRef.current.some((t) => t.key === key)) return;
            const fresh = runtimeFromSnapshot(dir, sid, history, state, null, goal);
            fresh.plan = runtimesRef.current[key]?.plan || [];
            fresh.connection = "connected";
            updateRuntimes((p) => ({ ...p, [key]: fresh }));
          })
          .catch(() => {});
        return;
      }
      const ev = wev.event;
      if (!ev) return;
      const cur = runtimesRef.current[key];
      if (!cur) return;
      const nextRt = applySessionEvent(cur, ev);
      updateRuntimes((p) => {
        if (!p[key]) return p;
        return { ...p, [key]: nextRt };
      });
      const activeTab = tabsRef.current.find((t) => t.key === activeKeyRef.current);
      const isActive = Boolean(activeTab && activeTab.sessionId === sid && sameDir(activeTab.directory, dir));

      if (ev.type === "turn_start") {
        setStatusByKey((prev) => {
          const sk = sKey(dir, sid);
          const n = { ...prev };
          if (isActive) delete n[sk];
          else n[sk] = "running";
          return n;
        });
        void fetchSessions(dir, { silent: true });
      } else if (ev.type === "approval_required" || ev.type === "ask_required") {
        void refreshPending();
        if (!isActive) {
          setStatusByKey((prev) => ({ ...prev, [sKey(dir, sid)]: "attention" }));
          const title = sessionsByDirRef.current[dir]?.find((s) => s.id === sid)?.title || "会话";
          const agentTag = ev.payload?.agent_profile ? `（子代理 ${String(ev.payload.agent_profile)}）` : "";
          const body =
            ev.type === "approval_required"
              ? `需要审批${agentTag}：${String(ev.payload?.tool_name || "工具")}`
              : String(ev.payload?.question || "智能体有问题需要确认");
          void call("Notify", title, body, dir, sid).catch(() => {});
        }
      } else if (ev.type === "approval_resolved" || ev.type === "ask_resolved") {
        void refreshPending();
      } else if (ev.type === "notice" && (ev.payload?.kind === "goal" || ev.payload?.kind === "goal_finished")) {
        void refreshGoal(dir, sid, key).then((goal) => {
          if (ev.payload?.kind !== "goal_finished") return;
          void call("History", dir, sid)
            .then((history) => {
              updateRuntimes((p) => {
                const rt = p[key];
                if (!rt) return p;
                return { ...p, [key]: { ...rt, messages: history.messages || rt.messages, lastSeq: history.lastSeq, busy: false, stopping: false } };
              });
            })
            .catch(() => {});
          void fetchSessions(dir, { silent: true });
          void fetchWorkspaces();
          if (!isActive) {
            const success = Boolean(ev.payload?.success || goal?.status === "completed");
            const kind: SessionStatusKind = success ? "done" : "attention";
            setStatusByKey((prev) => ({ ...prev, [sKey(dir, sid)]: kind }));
            const title = sessionsByDirRef.current[dir]?.find((s) => s.id === sid)?.title || "目标任务";
            const statusText = goalStatusMeta(goal?.status || String(ev.payload?.status || "")).label;
            const body = goal?.last_error ? `${statusText}：${goal.last_error}` : `目标${statusText}`;
            void call("Notify", title, body, dir, sid).catch(() => {});
          }
        });
      } else if (ev.type === "done") {
        const goalActive = isGoalRunning(runtimesRef.current[key]?.goal);
        if (goalActive) {
          void refreshGoal(dir, sid, key);
        }
        void finalizeTurn(dir, sid, key, ev, isActive || goalActive);
      }
    });

    const offCommand = on("command", (action: string) => {
      if (action === "new") newTask();
      else if (action === "schedules") {
        setSettingsTab("automations");
        setSettingsOpen(true);
      } else if (action === "commands") setPaletteOpen(true);
      else if (action === "settings") {
        setSettingsTab("appearance");
        setSettingsOpen(true);
      }
    });
    const offOpen = on("openSession", (ref: { directory: string; session: string }) => {
      if (ref?.directory && ref?.session) openSession(ref.directory, ref.session);
    });
    const offDrop = on("imageDrop", (items: ImageAttachment[]) => {
      window.dispatchEvent(new CustomEvent("mote:add-images", { detail: items }));
    });
    const offAttachmentDrop = on("attachmentDrop", (items: unknown[]) => {
      window.dispatchEvent(new CustomEvent("mote:add-attachments", { detail: items }));
    });
    return () => {
      offWatch?.();
      offCommand?.();
      offOpen?.();
      offDrop?.();
      offAttachmentDrop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll global pending approvals/asks across running workspaces (catches evicted tabs & background subagents).
  useEffect(() => {
    if (workspaces.length === 0) {
      setPendingItems([]);
      return;
    }
    void refreshPending();
    const timer = window.setInterval(() => {
      void refreshPending();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [workspaces.length, refreshPending]);

  // Badge count for background task completions/questions & global pending interactions.
  useEffect(() => {
    const statusCount = Object.values(statusByKey).filter((k) => k === "attention" || k === "done").length;
    const count = Math.max(statusCount, pendingItems.length);
    void call("Badge", count).catch(() => {});
  }, [statusByKey, pendingItems.length]);

  /* --------------------------------- startup -------------------------------- */

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    (async () => {
      call("Platform")
        .then((p) => setPlatform(p || "darwin"))
        .catch(() => {});
      void fetchProviders();
      call("ReadSettings")
        .then((s) => setSettingsDefaults(s))
        .catch(() => {});
      const infos = await fetchWorkspaces();
      const dirSet = new Set(infos.map((i) => i.directory));

      // Restore session tabs whose workspace and session still exist.
      const savedTabs = tabsRef.current.filter((t) => dirSet.has(t.directory) && (t.sessionId || t.draft));
      const dirsToLoad = Array.from(new Set([...savedTabs.map((t) => t.directory), activeDirRef.current].filter((d) => d && dirSet.has(d))));
      let restoredSessions: Record<string, Session[]> = {};
      for (const d of dirsToLoad) {
        const list = await fetchSessions(d, { silent: true });
        restoredSessions[d] = list;
      }
      const validTabs = savedTabs
        .filter((t) => t.draft || (restoredSessions[t.directory] || []).some((s) => s.id === t.sessionId))
        .map((t) => (t.draft ? t : { ...t, key: t.sessionId, draft: false }));
      const savedActive = activeKeyRef.current;
      const activeTab = validTabs.find((t) => t.key === savedActive) || null;
      const { kept: prunedTabs } = pruneTabsByRecency(validTabs, MAX_OPEN_TABS, activeTab?.key);
      const restoredTabs = activeTab ? touchTab(prunedTabs, activeTab.key, nextTabTime()) : prunedTabs;
      setTabs(restoredTabs);
      let chosenDir = "";
      if (activeTab) chosenDir = activeTab.directory;
      else if (activeDirRef.current && dirSet.has(activeDirRef.current)) chosenDir = activeDirRef.current;
      else chosenDir = infos[0]?.directory || "";
      setActiveDir(chosenDir);
      setActiveKey(activeTab ? activeTab.key : "");
      if (chosenDir) {
        if (!restoredSessions[chosenDir]) void fetchSessions(chosenDir);
        void fetchCatalog(chosenDir, activeTab?.sessionId || "");
        void fetchMoteState(chosenDir);
        void fetchCommands(chosenDir);
      }
      for (const tab of restoredTabs) {
        if (tab.draft) continue;
        void loadRuntime(tab.directory, tab.sessionId, tab.key);
      }
      call("TakePendingNotification")
        .then((pending) => {
          if (pending?.directory && pending?.session) {
            openSession(pending.directory, pending.session);
          }
        })
        .catch(() => {});
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // React to active workspace changes.
  useEffect(() => {
    if (!activeDir) return;
    if (!sessionsByDirRef.current[activeDir] && !loadingDirs[activeDir]) void fetchSessions(activeDir, { silent: true });
    void fetchMoteState(activeDir);
    void fetchCommands(activeDir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDir]);

  // React to active tab changes: load runtime if needed, refresh catalog, clear unread status.
  useEffect(() => {
    const tab = tabsRef.current.find((t) => t.key === activeKey);
    if (!tab) {
      if (activeDirRef.current) void fetchCatalog(activeDirRef.current, "");
      return;
    }
    if (!sameDir(tab.directory, activeDirRef.current)) setActiveDir(tab.directory);
    if (tab.sessionId && !tab.draft) {
      const rt = runtimesRef.current[tab.key];
      if (!rt || (!rt.loaded && !rt.loading)) void loadRuntime(tab.directory, tab.sessionId, tab.key);
      setStatusByKey((prev) => {
        const sk = sKey(tab.directory, tab.sessionId);
        if (!(sk in prev)) return prev;
        const n = { ...prev };
        delete n[sk];
        return n;
      });
    }
    void fetchCatalog(tab.directory, tab.sessionId || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  /* ------------------------------ derived values ---------------------------- */

  const activeTab = tabs.find((t) => t.key === activeKey) || null;
  const activeRuntime = activeTab ? runtimes[activeTab.key] || null : null;
  const activeDirSessions = sessionsByDir[activeDir] || [];
  const activeFolder = workspaces.find((w) => sameDir(w.directory, activeDir)) || null;
  const activeStatus: WorkspaceStatus | null = activeFolder?.status || null;
  const sessionDir = activeTab?.directory || activeDir;
  const activeSession: Session | null = activeTab?.sessionId
    ? (sessionsByDir[sessionDir] || []).find((s) => s.id === activeTab.sessionId) || activeTab.meta || null
    : null;
  const composerKey = activeTab?.key || `welcome:${activeDir}`;
  const draftCfg = draftConfigs[composerKey] || {};
  const isDraftComposer = !activeTab || activeTab.draft;

  const draftDisplayModel = draftCfg.model
    ? { provider: draftCfg.model.provider, model: draftCfg.model.id }
    : catalog?.active
      ? { provider: catalog.active.provider, model: catalog.active.model }
      : null;
  const currentModel: { provider: string; model: string } | null = isDraftComposer
    ? draftDisplayModel
    : activeRuntime?.model ||
      (activeSession ? { provider: activeSession.provider, model: activeSession.model } : null) ||
      (catalog?.active ? { provider: catalog.active.provider, model: catalog.active.model } : null);
  const currentEffort = isDraftComposer
    ? draftCfg.effort ?? catalog?.active?.thinking_level ?? ""
    : activeRuntime?.thinkingLevel ?? catalog?.active?.thinking_level ?? "";
  const currentMode = normalizePermissionMode(
    isDraftComposer
      ? draftCfg.mode || settingsDefaults?.permissionsMode
      : activeRuntime?.mode || activeSession?.permission_mode || settingsDefaults?.permissionsMode,
  );
  // Cumulative session usage for the status bar (unified with ContextPanel).
  useEffect(() => {
    const tab = activeTab;
    if (!tab?.sessionId) {
      setActiveSessionUsage(null);
      return;
    }
    let alive = true;
    call("SessionUsage", tab.directory, tab.sessionId)
      .then((u) => {
        if (alive) setActiveSessionUsage(u || null);
      })
      .catch(() => {
        if (alive) setActiveSessionUsage(null);
      });
    return () => {
      alive = false;
    };
  }, [activeTab?.key, activeTab?.sessionId, activeTab?.directory, activeRuntime?.busy, activeRuntime?.lastDurationMs, activeSession?.updated_at]);

  const runtimeAvailable = moteState ? Boolean(moteState.available) && !moteState.serverError : null;
  const runtimeError = moteState?.serverError || moteState?.error || "";
  const goalSupported = supportsGoalCapability(moteState?.capabilities);

  const topTabs = useMemo(
    () =>
      tabs.map((t) => {
        const sess = t.sessionId ? (sessionsByDir[t.directory] || []).find((s) => s.id === t.sessionId) || t.meta : null;
        const st = t.sessionId
          ? statusByKey[sKey(t.directory, t.sessionId)] ||
            (runtimes[t.key]?.busy || isGoalRunning(runtimes[t.key]?.goal) ? "running" : null)
          : statusByKey[sKey(t.directory, "draft:" + t.key)] || null;
        const folder = workspaces.find((w) => sameDir(w.directory, t.directory));
        return {
          ...t,
          resolvedTitle: t.draft ? t.title || "新建任务" : sess?.title || t.title || "会话",
          status: st,
          worktree: Boolean(folder?.worktreeOf),
          worktreeBranch: folder?.branch || "",
        };
      }),
    [tabs, sessionsByDir, statusByKey, runtimes, workspaces],
  );

  const sessionStatusForSidebar = useMemo(() => {
    const out: Record<string, SessionStatusKind> = {};
    for (const [k, v] of Object.entries(statusByKey)) out[k] = v;
    const tab = activeTab;
    if (tab?.sessionId && (runtimes[tab.key]?.busy || isGoalRunning(runtimes[tab.key]?.goal))) {
      out[sKey(tab.directory, tab.sessionId)] = "running";
    }
    return out;
  }, [statusByKey, activeTab, runtimes]);

  const syntheticState: SessionState | null = useMemo(() => {
    if (!activeSession || !activeRuntime) return null;
    return {
      session_id: activeSession.id,
      busy: activeRuntime.busy,
      active_turn_id: activeRuntime.activeTurnId,
      last_seq: activeRuntime.lastSeq,
      draft: "",
      provider: activeRuntime.model?.provider || activeSession.provider,
      model: activeRuntime.model?.model || activeSession.model,
      thinking_level: activeRuntime.thinkingLevel,
      mode: normalizePermissionMode(activeRuntime.mode || activeSession.permission_mode),
      steering: activeRuntime.queue.steering,
      followup: activeRuntime.queue.followup,
      pending_approvals: [],
      pending_asks: [],
      latest_run: activeRuntime.interrupted ? { turn_id: "", session_id: activeSession.id, status: "interrupted", created_at: "" } : undefined,
      last_turn: activeRuntime.lastDurationMs ? { turn_id: "", stop_reason: activeRuntime.lastStopReason || "", finished_at: "", duration_ms: activeRuntime.lastDurationMs } : undefined,
    };
  }, [activeSession, activeRuntime]);

  /* ------------------------------ UI callbacks ------------------------------ */

  const openPanel = useCallback(
    (tab: RightPanelTab) => {
      setRightTab(tab);
      setRightOpen(true);
    },
    [setRightOpen, setRightTab],
  );

  const openSettings = useCallback((tab?: string) => {
    setSettingsTab(((tab as SettingsTab) || "appearance") as SettingsTab);
    setSettingsOpen(true);
  }, []);

  const handleTrustActive = useCallback(() => {
    if (activeDirRef.current) void setWorkspaceTrust(activeDirRef.current, true);
  }, [setWorkspaceTrust]);

  const handleDataChanged = useCallback(() => {
    void fetchWorkspaces();
    if (activeDirRef.current) {
      void fetchSessions(activeDirRef.current, { silent: true });
      void fetchCatalog(activeDirRef.current, activeTabSessionId());
      void fetchMoteState(activeDirRef.current);
      void fetchCommands(activeDirRef.current);
    }
    void fetchProviders();
    call("ReadSettings")
      .then((s) => setSettingsDefaults(s))
      .catch(() => {});
    const tab = tabsRef.current.find((t) => t.key === activeKeyRef.current);
    if (tab?.sessionId) {
      // Watchers reconnect automatically after a server recycle; reload snapshot as a nudge.
      window.setTimeout(() => {
        if (tabsRef.current.some((t) => t.key === tab.key)) {
          void loadRuntime(tab.directory, tab.sessionId, tab.key, { keepExisting: true });
        }
      }, 600);
    }
  }, [activeTabSessionId, fetchCatalog, fetchCommands, fetchMoteState, fetchSessions, fetchProviders, fetchWorkspaces, loadRuntime]);

  const openFileInEditor = useCallback(
    (path: string) => {
      setRightTab("files");
      setRightOpen(true);
      const fire = () => {
        window.dispatchEvent(new CustomEvent("mote:open-file", { detail: { directory: activeDirRef.current, path } }));
      };
      window.setTimeout(fire, 70);
      window.setTimeout(fire, 300);
    },
    [setRightOpen, setRightTab],
  );

  /* ------------------------------ keyboard --------------------------------- */

  useEffect(() => {
    const isMac = platform === "darwin" || isMacPlatform();
    const handler = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const key = e.key.toLowerCase();
      if (paletteOpen) {
        if (mod && key === "k") {
          e.preventDefault();
          setPaletteOpen(false);
        }
        return;
      }
      if (!mod) {
        if (e.key === "Escape" && !settingsOpen && !worktreeOpen) {
          const tab = tabsRef.current.find((t) => t.key === activeKeyRef.current);
          const rt = tab ? runtimesRef.current[tab.key] : null;
          if (tab && (rt?.busy || isGoalRunning(rt?.goal))) {
            e.preventDefault();
            stoppingRef.current();
          }
        }
        return;
      }
      if (settingsOpen) {
        if (e.key === ",") {
          e.preventDefault();
          setSettingsOpen(false);
        }
        return;
      }
      if (key === "k") {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (e.shiftKey && key === "t") {
        e.preventDefault();
        reopenClosedTab();
      } else if (key === "n" && !e.shiftKey) {
        e.preventDefault();
        newTask();
      } else if (key === "b" && !e.shiftKey) {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if ((key === "j" || e.key === "`") && !e.shiftKey) {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      } else if (e.key === ",") {
        e.preventDefault();
        openSettings();
      } else if (e.shiftKey && key === "g") {
        e.preventDefault();
        openPanel("changes");
      } else if (e.shiftKey && key === "f") {
        e.preventDefault();
        openPanel("files");
      } else if (e.shiftKey && key === "e") {
        e.preventDefault();
        setRightOpen((v) => !v);
      } else if (key === "w" && !e.shiftKey) {
        e.preventDefault();
        if (activeKeyRef.current) closeTab(activeKeyRef.current);
      } else if (!e.shiftKey && !e.altKey && ["1", "2", "3", "4"].includes(key)) {
        e.preventDefault();
        if (key === "1") {
          setSidebarOpen(true);
          setSidebarView("sessions");
        } else if (key === "2") {
          openPanel("files");
        } else if (key === "3") {
          setSidebarOpen(true);
          setSidebarView("search");
        } else if (key === "4") {
          openPanel("changes");
        }
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [platform, paletteOpen, settingsOpen, worktreeOpen, closeTab, newTask, openPanel, openSettings, reopenClosedTab, setRightOpen, setSidebarOpen, setTerminalOpen]);

  /* --------------------------------- render --------------------------------- */

  const isMac = platform === "darwin" || isMacPlatform();
  const noWorkspace = workspaces.length === 0;

  return (
    <div className={cx("app-shell", isMac && "is-mac")}>
      <div className="app-body">
      <nav className="rail drag-region" aria-label="主导航">
        <div className="rail-drag" />
        <div className="rail-group no-drag">
          <button
            type="button"
            className={cx("rail-btn", sidebarOpen && sidebarView === "sessions" && "active")}
            title={`会话 (${isMac ? "⌘1" : "Ctrl+1"})`}
            aria-label="会话"
            onClick={() => {
              setSidebarView("sessions");
              setSidebarOpen(true);
            }}
          >
            <MessageSquareText size={19} />
            {Object.values(statusByKey).some((v) => v === "attention" || v === "done") && <span className="rail-dot" />}
          </button>
          <button
            type="button"
            className={cx("rail-btn", sidebarOpen && sidebarView === "search" && "active")}
            title={`搜索工作区 (${isMac ? "⌘3" : "Ctrl+3"})`}
            aria-label="搜索工作区"
            onClick={() => {
              setSidebarView("search");
              setSidebarOpen(true);
            }}
          >
            <Search size={18} />
          </button>
          <div className="rail-sep" />
          <button type="button" className="rail-btn" title="技能与 MCP" aria-label="技能与 MCP" onClick={() => openSettings("skills")}>
            <Blocks size={18} />
          </button>
          <button type="button" className="rail-btn" title="规则" aria-label="规则" onClick={() => openSettings("rules")}>
            <ScrollText size={18} />
          </button>
          <button type="button" className="rail-btn" title="自动化任务" aria-label="自动化任务" onClick={() => openSettings("automations")}>
            <Clock size={18} />
          </button>
        </div>
        <div className="rail-spacer" />
        <div className="rail-bottom no-drag">
          <button
            type="button"
            className="rail-btn"
            title={effectiveTheme === "dark" ? "切换为浅色主题" : "切换为深色主题"}
            aria-label="切换主题"
            onClick={() => setTheme(effectiveTheme === "dark" ? "light" : "dark")}
          >
            {effectiveTheme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button type="button" className={cx("rail-btn", settingsOpen && "active")} title={`设置 (${isMac ? "⌘," : "Ctrl+,"})`} aria-label="设置" onClick={() => openSettings()}>
            <SettingsIcon size={18} />
          </button>
        </div>
      </nav>

      {sidebarOpen && (
        <Sidebar
          activeDir={activeDir}
          workspaces={workspaces}
          activeFolder={activeFolder as Folder | null}
          activeStatus={activeStatus}
          sessions={activeDirSessions}
          sessionsLoading={Boolean(loadingDirs[activeDir])}
          sessionsError={sessionsError[activeDir]}
          activeSessionId={activeSession?.id || ""}
          statusByKey={sessionStatusForSidebar}
          view={sidebarView}
          onViewChange={setSidebarView}
          onSelectSession={openSession}
          onNewTask={newTask}
          onSelectWorkspace={selectWorkspace}
          onAddWorkspace={() => void addWorkspace()}
          onRenameWorkspace={renameWorkspace}
          onRemoveWorkspace={removeWorkspace}
          onNewWorktree={async () => newWorktree()}
          onTrustWorkspace={setWorkspaceTrust}
          onRenameSession={renameSession}
          onDeleteSession={deleteSession}
          onForkSession={forkSession}
          onOpenFile={openFileInEditor}
          pinnedKeys={pinnedKeys}
          archivedKeys={archivedKeys}
          onTogglePin={togglePinned}
          onToggleArchive={toggleArchived}
          openWorkspaceSignal={workspaceMenuNonce}
        />
      )}

      <div className="main-col">
        <TopBar
          tabs={topTabs}
          activeKey={activeKey}
          onActivate={activateTab}
          onClose={closeTab}
          onCloseOthers={closeOtherTabs}
          onNewTask={newTask}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
          rightOpen={rightOpen}
          onToggleRight={() => setRightOpen((v) => !v)}
          terminalOpen={terminalOpen}
          onToggleTerminal={() => setTerminalOpen((v) => !v)}
          onOpenPalette={() => setPaletteOpen(true)}
          pendingItems={pendingItems}
          onNavigatePending={(dir, sid) => openSession(dir, sid)}
          onApprovePending={approvePendingItem}
          isMac={isMac}
        />

        <div className="main-body">
          <div className="center-col">
            <div className="center-content">
              {noWorkspace && !activeTab ? (
                <div className="onboarding">
                  <div className="onboarding-glow" />
                  <div className="onboarding-card">
                    <MoteOrb size={54} className="glow" />
                    <h1>欢迎使用 MoteBench</h1>
                    <p className="onboarding-lead">
                      为开发者打造的原生智能体桌面。打开项目即可开始并行会话、审查代码变更、管理技能与 MCP 服务器，并随时唤出终端。
                    </p>
                    <button type="button" className="btn btn-primary btn-lg" onClick={() => void addWorkspace()}>
                      <FolderOpen size={16} /> 打开文件夹…
                    </button>
                    <div className="onboarding-features">
                      {ONBOARDING_FEATURES.map((f) => (
                        <div key={f.title} className="onboarding-feature">
                          <span className="onboarding-feature-icon">{f.icon}</span>
                          <div>
                            <strong>{f.title}</strong>
                            <span>{f.desc}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : activeTab ? (
                <ChatView
                  key={activeTab.key}
                  tabKey={activeTab.key}
                  dir={activeTab.directory}
                  session={activeSession}
                  sessionId={activeTab.sessionId}
                  draft={activeTab.draft}
                  runtime={activeRuntime}
                  catalog={catalog}
                  providers={providers}
                  currentModel={currentModel}
                  effort={currentEffort}
                  mode={currentMode}
                  commands={commands}
                  skills={skills}
                  workspaceName={activeFolder?.name || "工作区"}
                  workspaceStatus={activeStatus}
                  runtimeAvailable={runtimeAvailable}
                  runtimeError={runtimeError}
                  goalSupported={goalSupported}
                  onSend={(req) => handleSend(activeTab.key, req)}
                  onStartGoal={(req) => handleStartGoal(activeTab.key, req)}
                  onStop={handleStop}
                  onStopGoal={handleStopGoal}
                  onSelectModel={selectModel}
                  onSelectEffort={selectEffort}
                  onSelectMode={selectMode}
                  onSlashAction={slashAction}
                  onRespondApproval={respondApproval}
                  onRespondAsk={respondAsk}
                  onWithdrawQueue={withdrawQueue}
                  onClearQueue={clearQueue}
                  onForked={(forked) => {
                    const dir = forked.workspace || activeTab.directory;
                    void fetchSessions(dir, { silent: true });
                    openSession(dir, forked.id, forked);
                  }}
                  onRuntimeReload={reloadActiveRuntime}
                  onOpenSettings={openSettings}
                  onTrust={handleTrustActive}
                  onOpenPanel={openPanel}
                  injectText={composerInject.text}
                  injectNonce={composerInject.nonce}
                  onApprovePlan={approvePlan}
                  onPlanChange={updateActivePlan}
                  draftEnv={draftCfg.env || "local"}
                  draftBaseBranch={draftCfg.baseBranch || ""}
                  onSelectDraftEnv={selectDraftEnv}
                  onSelectDraftBaseBranch={selectDraftBaseBranch}
                />
              ) : activeDir ? (
                <div className="chat chat-draft welcome">
                  <div className="chat-scroll">
                    <div className="chat-draft-inner">
                      <DraftHero
                        workspaceName={activeFolder?.name}
                        workspaceStatus={activeStatus}
                        onTrust={handleTrustActive}
                        onPickSuggestion={(prompt) => {
                          setWelcomePrefill(prompt);
                          setWelcomePrefillNonce((n) => n + 1);
                        }}
                      />
                      <div className="draft-composer">
                        <Composer
                          key={activeDir}
                          dir={activeDir}
                          sessionId=""
                          busy={false}
                          catalog={catalog}
                          providers={providers}
                          currentModel={currentModel}
                          effort={currentEffort}
                          mode={currentMode}
                          commands={commands}
                          skills={skills}
                          hero
                          autoFocus
                          prefill={welcomePrefill}
                          prefillNonce={welcomePrefillNonce}
                          goalSupported={goalSupported}
                          onSend={(req) => handleWelcomeSend(req)}
                          onStartGoal={(req) => handleWelcomeStartGoal(req)}
                          onStop={() => {}}
                          onSelectModel={selectModel}
                          onSelectEffort={selectEffort}
                          onSelectMode={selectMode}
                          onSlashAction={slashAction}
                          onOpenProviders={() => openSettings("providers")}
                          injectText={composerInject.text}
                          injectNonce={composerInject.nonce}
                          draftEnv={draftCfg.env || "local"}
                          draftBaseBranch={draftCfg.baseBranch || ""}
                          onSelectDraftEnv={selectDraftEnv}
                          onSelectDraftBaseBranch={selectDraftBaseBranch}
                        />
                      </div>
                      {activeDirSessions.length > 0 && (
                        <div className="welcome-recent">
                          <div className="section-label">继续之前的会话</div>
                          <div className="welcome-recent-list">
                            {activeDirSessions.slice(0, 3).map((s) => (
                              <button key={s.id} type="button" className="welcome-recent-item" onClick={() => openSession(activeDir, s.id, s)}>
                                <span className="welcome-recent-dot" />
                                <span className="truncate">{s.title || "未命名会话"}</span>
                                {s.model && <span className="welcome-recent-model">{s.model}</span>}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="chat chat-centered">
                  <Spinner />
                </div>
              )}
            </div>
            <TerminalDrawer
              open={terminalOpen}
              onClose={() => setTerminalOpen(false)}
              dir={activeDir}
              theme={effectiveTheme}
              height={termHeight}
              onHeightChange={(h) => setTermHeight(h)}
              onInjectText={injectComposer}
            />
          </div>

          {rightOpen && activeDir && (
            <RightPanel
              dir={activeDir}
              session={activeSession}
              sessionState={syntheticState}
              goal={activeRuntime?.goal || null}
              stopping={Boolean(activeRuntime?.stopping)}
              messages={activeRuntime?.messages || []}
              plan={activeRuntime?.plan || []}
              busy={Boolean(activeRuntime?.busy || isGoalRunning(activeRuntime?.goal))}
              tab={rightTab}
              onTabChange={(tab) => setRightTab(tab)}
              onClose={() => setRightOpen(false)}
              onChanged={handleDataChanged}
              onOpenSession={(s) => openSession(s.workspace || activeDir, s.id, s)}
              onInjectText={injectComposer}
              onPlanChange={updateActivePlan}
              onApprovePlan={approvePlan}
              onStopGoal={handleStopGoal}
              onResumeGoal={activeTab ? (req) => void handleStartGoal(activeTab.key, req) : undefined}
            />
          )}
        </div>
      </div>
      </div>

      <StatusBar
        workspaceName={activeFolder?.name || "无工作区"}
        workspaceDir={activeDir}
        status={activeStatus}
        runtime={activeRuntime}
        usage={activeSessionUsage?.usage || null}
        usageTurns={activeSessionUsage?.turns || 0}
        worktree={Boolean(activeFolder?.worktreeOf)}
        moteState={moteState}
        onOpenChanges={() => openPanel("changes")}
        onOpenWorkspace={() => {
          const wasOpen = sidebarOpen;
          setSidebarOpen(true);
          setSidebarView("sessions");
          if (wasOpen) setWorkspaceMenuNonce((n) => n + 1);
          else window.setTimeout(() => setWorkspaceMenuNonce((n) => n + 1), 60);
        }}
        onOpenSettings={() => openSettings("about")}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        dir={activeDir}
        platform={platform}
        theme={theme}
        sessions={activeDirSessions}
        workspaces={workspaces}
        activeDir={activeDir}
        activeSessionId={activeSession?.id || ""}
        onSelectSession={(dir, id) => openSession(dir, id)}
        onNewTask={newTask}
        onSwitchWorkspace={selectWorkspace}
        onAddWorkspace={() => void addWorkspace()}
        onOpenSettings={openSettings}
        onOpenPanel={openPanel}
        onToggleTerminal={() => setTerminalOpen((v) => !v)}
        onSetTheme={(t) => setTheme(t)}
        onNewWorktree={newWorktree}
        onRefreshAll={handleDataChanged}
        onOpenFile={openFileInEditor}
        onReopenClosedTab={reopenClosedTab}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        dir={activeDir}
        theme={theme}
        accent={accent}
        onChangeTheme={(t) => setTheme(t)}
        onChangeAccent={(a) => setAccent(a)}
        onClose={() => setSettingsOpen(false)}
        onDataChanged={handleDataChanged}
        onTrustWorkspace={setWorkspaceTrust}
      />

      <Modal
        open={worktreeOpen}
        onClose={() => !worktreeBusy && setWorktreeOpen(false)}
        title="新建工作树任务"
        subtitle="基于新分支创建一个隔离的 Git 工作树，让当前任务不影响你现有的工作区。"
        icon={<GitBranch size={18} />}
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost" disabled={worktreeBusy} onClick={() => setWorktreeOpen(false)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" disabled={worktreeBusy || !worktreeName.trim()} onClick={() => void submitWorktree()}>
              {worktreeBusy ? <span className="spinner" style={{ width: 13, height: 13 }} /> : <GitBranch size={14} />}
              创建工作树
            </button>
          </>
        }
      >
        <div className="field">
          <span className="field-label">任务 / 分支名称</span>
          <input
            className="input"
            autoFocus
            placeholder="例如 refactor-auth"
            value={worktreeName}
            onChange={(e) => setWorktreeName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && worktreeName.trim() && !worktreeBusy) void submitWorktree();
            }}
          />
          <span className="field-hint">
            将基于最新提交创建类似 <span className="mono">mote/{worktreeName.trim() ? worktreeName.trim().replace(/\s+/g, "-").toLowerCase() : "task"}</span> 的分支并添加为工作区。
          </span>
        </div>
      </Modal>

      <TooltipLayer />
      <Toaster />
      <ConfirmHost />
    </div>
  );
}
