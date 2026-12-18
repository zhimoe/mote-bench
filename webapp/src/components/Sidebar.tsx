import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  Copy,
  Ellipsis,
  FileCode2,
  FilePlus2,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitFork,
  GitBranch,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { call } from "../bridge";
import { basename, cx, fileKind, relativeTime, shortPath } from "../lib/format";
import type { Folder, SearchMatch, Session, SessionSearchHit, WorkspaceInfo, WorkspaceStatus } from "../types";
import { Modal, toast, toastError, confirmAction, EmptyState } from "./ui";
import { MoteOrb } from "./DraftHero";

export type SidebarView = "sessions" | "search";

export interface SidebarProps {
  activeDir: string;
  workspaces: WorkspaceInfo[];
  activeFolder: Folder | null;
  activeStatus: WorkspaceStatus | null;
  sessions: Session[];
  sessionsLoading: boolean;
  sessionsError?: string;
  activeSessionId: string;
  statusByKey: Record<string, "running" | "attention" | "done">;
  view: SidebarView;
  onViewChange: (view: SidebarView) => void;
  onSelectSession: (dir: string, id: string) => void;
  onNewTask: () => void;
  onSelectWorkspace: (dir: string) => void;
  onAddWorkspace: () => void;
  onRenameWorkspace: (dir: string, name: string) => Promise<void>;
  onRemoveWorkspace: (dir: string) => Promise<void>;
  onNewWorktree: () => Promise<void>;
  onTrustWorkspace: (dir: string, trusted: boolean) => Promise<void>;
  onRenameSession: (dir: string, id: string, title: string) => Promise<void>;
  onDeleteSession: (dir: string, id: string) => Promise<void>;
  onForkSession: (dir: string, id: string) => Promise<void>;
  onOpenFile: (path: string) => void;
  pinnedKeys: string[];
  archivedKeys: string[];
  onTogglePin: (dir: string, id: string) => void;
  onToggleArchive: (dir: string, id: string) => void;
  openWorkspaceSignal?: number;
}

function statusKey(dir: string, id: string) {
  return dir + "\u0000" + id;
}

function groupSessions(sessions: Session[]): Array<{ label: string; items: Session[] }> {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const weekAgo = startOfToday - 7 * 86_400_000;
  const groups: Record<string, Session[]> = { "今天": [], "昨天": [], "过去 7 天": [], "更早": [] };
  for (const s of sessions) {
    const t = new Date(s.updated_at).getTime();
    if (t >= startOfToday) groups["今天"].push(s);
    else if (t >= startOfYesterday) groups["昨天"].push(s);
    else if (t >= weekAgo) groups["过去 7 天"].push(s);
    else groups["更早"].push(s);
  }
  return Object.entries(groups)
    .filter(([, items]) => items.length > 0)
    .map(([label, items]) => ({ label, items }));
}

function highlight(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="search-mark">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export function Sidebar(props: SidebarProps) {
  const {
    activeDir,
    workspaces,
    activeFolder,
    activeStatus,
    sessions,
    sessionsLoading,
    sessionsError,
    activeSessionId,
    statusByKey,
    view,
    onViewChange,
    onSelectSession,
    onNewTask,
    onSelectWorkspace,
    onAddWorkspace,
    onRenameWorkspace,
    onRemoveWorkspace,
    onNewWorktree,
    onTrustWorkspace,
    onRenameSession,
    onDeleteSession,
    onForkSession,
    onOpenFile,
    pinnedKeys,
    archivedKeys,
    onTogglePin,
    onToggleArchive,
    openWorkspaceSignal,
  } = props;

  const [wsOpen, setWsOpen] = useState(false);
  const [wsRename, setWsRename] = useState<{ dir: string; name: string } | null>(null);
  const [wsRenameValue, setWsRenameValue] = useState("");
  const [sessionQuery, setSessionQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "running" | "attention" | "done" | "archived">("all");
  const [hits, setHits] = useState<SessionSearchHit[]>([]);
  const [hitsLoading, setHitsLoading] = useState(false);
  const [hitsQuery, setHitsQuery] = useState("");
  const [menu, setMenu] = useState<{ session: Session; x: number; y: number } | null>(null);
  const [renameSession, setRenameSession] = useState<{ dir: string; id: string; title: string } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [fileQuery, setFileQuery] = useState("");
  const [fileResults, setFileResults] = useState<SearchMatch[] | null>(null);
  const [fileSearching, setFileSearching] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const wsWrapRef = useRef<HTMLDivElement>(null);
  const lastWsSignal = useRef(openWorkspaceSignal ?? 0);

  useEffect(() => {
    const signal = openWorkspaceSignal ?? 0;
    if (signal === lastWsSignal.current) return;
    lastWsSignal.current = signal;
    setWsOpen(true);
  }, [openWorkspaceSignal]);
  const sessionsRequest = useRef(0);
  const filesRequest = useRef(0);

  // Close workspace popover on outside click.
  useEffect(() => {
    if (!wsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (wsWrapRef.current && !wsWrapRef.current.contains(e.target as Node)) setWsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setWsOpen(false);
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [wsOpen]);

  // Close session menu on outside click / scroll / escape.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onDown = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest?.(".session-menu")) return;
      close();
    };
    document.addEventListener("mousedown", onDown, true);
    window.addEventListener("resize", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("resize", close);
      document.removeEventListener("keydown", close);
    };
  }, [menu]);

  // Debounced full-text session search.
  useEffect(() => {
    const q = sessionQuery.trim();
    if (q.length < 2) {
      setHits([]);
      setHitsQuery("");
      setHitsLoading(false);
      return;
    }
    const req = ++sessionsRequest.current;
    setHitsLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const result = await call("SearchSessions", activeDir, q);
        if (req !== sessionsRequest.current) return;
        setHits(result || []);
        setHitsQuery(q);
      } catch {
        if (req === sessionsRequest.current) {
          setHits([]);
          setHitsQuery(q);
        }
      } finally {
        if (req === sessionsRequest.current) setHitsLoading(false);
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [sessionQuery, activeDir]);

  // Focus search input when switching to search view.
  useEffect(() => {
    if (view === "search") requestAnimationFrame(() => fileInputRef.current?.focus());
  }, [view]);

  // Debounced workspace file search.
  useEffect(() => {
    if (view !== "search") return;
    const q = fileQuery.trim();
    if (!q) {
      setFileResults(null);
      setFileSearching(false);
      return;
    }
    const req = ++filesRequest.current;
    setFileSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const result = await call("SearchFiles", activeDir, q, 120);
        if (req !== filesRequest.current) return;
        setFileResults(result || []);
      } catch (e) {
        if (req === filesRequest.current) {
          setFileResults([]);
          toastError(e);
        }
      } finally {
        if (req === filesRequest.current) setFileSearching(false);
      }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [fileQuery, activeDir, view]);

  const q = sessionQuery.trim().toLowerCase();
  const pinnedSet = useMemo(() => new Set(pinnedKeys), [pinnedKeys]);
  const archivedSet = useMemo(() => new Set(archivedKeys), [archivedKeys]);
  const filtered = useMemo(() => {
    const scoped = sessions.filter((s) => {
      const key = statusKey(activeDir, s.id);
      const archived = archivedSet.has(key);
      if (statusFilter === "archived") return archived;
      if (archived) return false;
      if (statusFilter === "all") return true;
      return statusByKey[key] === statusFilter;
    });
    if (!q) return scoped;
    return scoped.filter((s) => s.title.toLowerCase().includes(q) || s.model.toLowerCase().includes(q) || s.provider.toLowerCase().includes(q));
  }, [sessions, q, statusFilter, archivedSet, statusByKey, activeDir]);
  const pinnedSessions = useMemo(
    () => (statusFilter === "archived" ? [] : filtered.filter((s) => pinnedSet.has(statusKey(activeDir, s.id)))),
    [filtered, pinnedSet, statusFilter, activeDir],
  );
  const unpinned = useMemo(
    () => filtered.filter((s) => !pinnedSet.has(statusKey(activeDir, s.id))),
    [filtered, pinnedSet, activeDir],
  );
  const groups = useMemo(() => (q ? [] : groupSessions(unpinned)), [unpinned, q]);
  const filterCounts = useMemo(() => {
    const counts = { all: 0, running: 0, attention: 0, done: 0, archived: 0 };
    for (const s of sessions) {
      const key = statusKey(activeDir, s.id);
      if (archivedSet.has(key)) {
        counts.archived++;
        continue;
      }
      counts.all++;
      const st = statusByKey[key];
      if (st === "running" || st === "attention" || st === "done") counts[st]++;
    }
    return counts;
  }, [sessions, activeDir, archivedSet, statusByKey]);

  const hitSessions = useMemo(() => {
    if (!q || q.length < 2) return [];
    return hits.map((hit) => ({ hit, session: sessions.find((s) => s.id === hit.sessionId) || null }));
  }, [hits, sessions, q]);

  const switchWorkspace = (dir: string) => {
    setWsOpen(false);
    onSelectWorkspace(dir);
  };

  const openSessionMenu = (e: React.MouseEvent, session: Session) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const menuHeight = 250;
    const y = Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 12);
    const x = Math.min(rect.right - 184, window.innerWidth - 196);
    setMenu({ session, x: Math.max(8, x), y: Math.max(8, y) });
  };

  const askDeleteSession = async (session: Session) => {
    setMenu(null);
    const ok = await confirmAction({
      title: "删除会话？",
      message: `“${session.title}”及其对话记录将从当前工作区移除，此操作无法撤销。`,
      confirmLabel: "删除会话",
      danger: true,
    });
    if (!ok) return;
    try {
      await onDeleteSession(activeDir, session.id);
      toast("会话已删除", "success");
    } catch (e) {
      toastError(e);
    }
  };

  const askTogglePin = (session: Session) => {
    setMenu(null);
    const pinned = pinnedSet.has(statusKey(activeDir, session.id));
    onTogglePin(activeDir, session.id);
    toast(pinned ? "已取消置顶" : "已置顶会话", "success", 1400);
  };

  const askToggleArchive = (session: Session) => {
    setMenu(null);
    const archived = archivedSet.has(statusKey(activeDir, session.id));
    onToggleArchive(activeDir, session.id);
    toast(archived ? "已取消归档" : "会话已归档", "success", 1400);
  };

  const openRenameSession = (session: Session) => {
    setMenu(null);
    setRenameSession({ dir: activeDir, id: session.id, title: session.title });
    setRenameValue(session.title);
  };

  const submitRenameSession = async () => {
    if (!renameSession) return;
    const title = renameValue.trim();
    if (!title) return;
    try {
      await onRenameSession(renameSession.dir, renameSession.id, title);
      toast("会话已重命名", "success");
      setRenameSession(null);
    } catch (e) {
      toastError(e);
    }
  };

  const statusFor = (session: Session): "running" | "attention" | "done" | null => {
    return statusByKey[statusKey(activeDir, session.id)] || null;
  };

  const renderSessionRow = (session: Session, snippet?: string) => {
    const active = session.id === activeSessionId && view === "sessions";
    const status = statusFor(session);
    return (
      <div key={session.id} className={cx("session-row", active && "active")}>
        <button type="button" className="session-main" onClick={() => onSelectSession(activeDir, session.id)} title={session.title}>
          <span className={cx("session-status", status || "idle")} aria-hidden="true" />
          <span className="session-content">
            <span className="session-title">{highlight(session.title || "未命名会话", sessionQuery)}</span>
            {snippet ? (
              <span className="session-snippet">{highlight(snippet, sessionQuery)}</span>
            ) : (
              <span className="session-meta">
                <span>{relativeTime(session.updated_at)}</span>
                {session.model && (
                  <>
                    <span className="session-meta-dot">·</span>
                    <span className="truncate">{session.model}</span>
                  </>
                )}
              </span>
            )}
          </span>
        </button>
        <button type="button" className="session-more icon-btn sm" aria-label="会话操作" title="会话操作" onClick={(e) => openSessionMenu(e, session)}>
          <Ellipsis size={15} />
        </button>
      </div>
    );
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-head" ref={wsWrapRef}>
        <button
          type="button"
          className={cx("ws-switch", wsOpen && "open")}
          onClick={() => setWsOpen((v) => !v)}
          aria-expanded={wsOpen}
          title="切换工作区"
        >
          <span className="ws-avatar">{(activeFolder?.name || "M").slice(0, 1).toUpperCase()}</span>
          <span className="ws-switch-text">
            <span className="ws-name truncate">{activeFolder?.name || "无工作区"}</span>
            <span className="ws-sub">
              {activeFolder?.worktreeOf ? (
                <>
                  <GitFork size={11} /> 工作树
                </>
              ) : activeStatus?.git ? (
                <>
                  <GitBranch size={11} />
                  <span className="truncate">{activeStatus.branch || "未关联分支"}</span>
                  {activeStatus.changes > 0 && <span className="ws-changes">{activeStatus.changes}</span>}
                </>
              ) : (
                <span className="truncate">{shortPath(activeDir, "")}</span>
              )}
            </span>
          </span>
          <ChevronDown size={15} className="ws-caret" />
        </button>

        {wsOpen && (
          <div className="ws-menu">
            <div className="menu-label">工作区</div>
            <div className="ws-menu-list">
              {workspaces.length === 0 && <div className="ws-menu-empty">暂无工作区</div>}
              {workspaces.map((ws) => {
                const active = ws.directory === activeDir;
                return (
                  <button
                    type="button"
                    key={ws.directory}
                    className={cx("ws-menu-item", active && "active")}
                    onClick={() => switchWorkspace(ws.directory)}
                  >
                    <span className="ws-avatar sm">{(ws.name || "W").slice(0, 1).toUpperCase()}</span>
                    <span className="ws-menu-item-text">
                      <span className="ws-menu-item-name truncate">
                        {ws.name}
                        {ws.worktreeOf && <span className="ws-tag">工作树</span>}
                      </span>
                      <span className="ws-menu-item-sub truncate">{ws.directory}</span>
                    </span>
                    {ws.status?.changes > 0 && <span className="ws-change-badge" title={`${ws.status.changes} 处未提交的更改`}>{ws.status.changes}</span>}
                    {active && <Check size={14} className="ws-check" />}
                  </button>
                );
              })}
            </div>
            <div className="menu-sep" />
            <button type="button" className="menu-item" onClick={() => { setWsOpen(false); onAddWorkspace(); }}>
              <FolderPlus size={15} /> 添加工作区…
            </button>
            {activeFolder && (
              <>
                <button type="button" className="menu-item" onClick={() => { setWsOpen(false); void onNewWorktree().catch(toastError); }}>
                  <GitFork size={15} /> 新建工作树任务…
                </button>
                <button
                  type="button"
                  className="menu-item"
                  onClick={() => {
                    setWsOpen(false);
                    setWsRename({ dir: activeDir, name: activeFolder.name });
                    setWsRenameValue(activeFolder.name);
                  }}
                >
                  <Pencil size={15} /> 重命名工作区…
                </button>
                {activeStatus?.projectConfig && (
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      setWsOpen(false);
                      void onTrustWorkspace(activeDir, !activeStatus.trusted).catch(toastError);
                    }}
                  >
                    {activeStatus.trusted ? <ShieldOff size={15} /> : <ShieldCheck size={15} />}
                    {activeStatus.trusted ? "撤销项目信任" : "信任项目资源"}
                  </button>
                )}
                <div className="menu-sep" />
                <button
                  type="button"
                  className="menu-item danger"
                  onClick={async () => {
                    setWsOpen(false);
                    const isWorktree = Boolean(activeFolder.worktreeOf);
                    const ok = await confirmAction({
                      title: isWorktree ? "移除工作树？" : "移除工作区？",
                      message: isWorktree
                        ? `“${activeFolder.name}”的工作树目录将被删除，其分支与提交仍保留在仓库中。`
                        : `“${activeFolder.name}”将从 MoteBench 中移除，磁盘上的文件不会受影响。`,
                      confirmLabel: isWorktree ? "移除工作树" : "移除工作区",
                      danger: true,
                    });
                    if (!ok) return;
                    try {
                      await onRemoveWorkspace(activeDir);
                    } catch (e) {
                      toastError(e);
                    }
                  }}
                >
                  <Trash2 size={15} /> {activeFolder.worktreeOf ? "移除工作树" : "移除工作区"}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {view === "sessions" ? (
        <>
          <div className="sidebar-actions">
            <button type="button" className="new-task-btn" onClick={onNewTask} title="新建任务">
              <span className="new-task-orb">
                <MoteOrb size={22} />
              </span>
              <span className="new-task-label">新建任务</span>
              <span className="new-task-plus">
                <Plus size={15} />
              </span>
            </button>
            <div className="sidebar-search">
              <Search size={14} className="sidebar-search-icon" />
              <input
                className="sidebar-search-input"
                value={sessionQuery}
                onChange={(e) => setSessionQuery(e.target.value)}
                placeholder={sessionsLoading ? "正在加载会话…" : "搜索会话…"}
                spellCheck={false}
              />
              {sessionQuery && (
                <button type="button" className="sidebar-search-clear" aria-label="清除搜索" onClick={() => setSessionQuery("")}>
                  <X size={13} />
                </button>
              )}
            </div>
            <div className="sidebar-filters" role="tablist" aria-label="按状态筛选会话">
              {(
                [
                  ["all", "全部"],
                  ["running", "运行中"],
                  ["attention", "待处理"],
                  ["done", "已完成"],
                  ["archived", "已归档"],
                ] as Array<[typeof statusFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === key}
                  className={cx("sidebar-filter", statusFilter === key && "active")}
                  onClick={() => setStatusFilter(key)}
                  title={`${label}（${filterCounts[key]}）`}
                >
                  {label}
                  {filterCounts[key] > 0 && <span className="sidebar-filter-count">{filterCounts[key]}</span>}
                </button>
              ))}
            </div>
          </div>

          <div className="sidebar-body">
            {sessionsError && !sessions.length ? (
              <div className="sidebar-error">
                <span className="badge badge-red">运行时离线</span>
                <p>{sessionsError}</p>
              </div>
            ) : sessionsLoading && !sessions.length ? (
              <div className="session-skeleton-list">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="session-skeleton">
                    <span className="skeleton-dot" />
                    <span className="skeleton-line" style={{ width: `${64 + i * 7}%` }} />
                  </div>
                ))}
              </div>
            ) : q ? (
              <>
                {pinnedSessions.length > 0 && (
                  <>
                    <div className="sidebar-group-label">
                      <span>已置顶</span>
                      <span className="sidebar-count">{pinnedSessions.length}</span>
                    </div>
                    <div className="session-group">{pinnedSessions.map((s) => renderSessionRow(s))}</div>
                  </>
                )}
                {q.length >= 2 && (
                  <div className="sidebar-group-label">
                    <span>最佳匹配</span>
                    {hitsLoading && <span className="spinner" style={{ width: 11, height: 11 }} />}
                  </div>
                )}
                {hitSessions.length > 0 && (
                  <div className="session-group">
                    {hitSessions.map(({ hit, session }) =>
                      session ? (
                        renderSessionRow(session, hit.snippet)
                      ) : (
                        <button type="button" key={hit.sessionId} className="session-row hit-orphan" onClick={() => onSelectSession(activeDir, hit.sessionId)}>
                          <span className="session-content">
                            <span className="session-title">{hit.title || "会话"}</span>
                            <span className="session-snippet">{hit.snippet}</span>
                          </span>
                        </button>
                      ),
                    )}
                  </div>
                )}
                <div className="sidebar-group-label">
                  <span>{q.length >= 2 ? "标题匹配" : "会话"}</span>
                  <span className="sidebar-count">{unpinned.length}</span>
                </div>
                <div className="session-group">
                  {unpinned
                    .filter((s) => !pinnedSet.has(statusKey(activeDir, s.id)) && !hitSessions.some((h) => h.session?.id === s.id))
                    .map((s) => renderSessionRow(s))}
                </div>
                {filtered.length === 0 && hitSessions.length === 0 && !hitsLoading && (
                  <div className="sidebar-empty-inline">
                    {sessionQuery ? `没有匹配“${sessionQuery}”的会话。` : "当前筛选下没有会话。"}
                  </div>
                )}
              </>
            ) : sessions.length === 0 ? (
              <EmptyState
                icon={<Sparkles size={20} />}
                title="暂无会话"
                description="开始一个任务后，它会出现在这里，随时都可以继续。"
                action={
                  <button type="button" className="btn btn-sm btn-soft" onClick={onNewTask}>
                    <Plus size={14} /> 新建任务
                  </button>
                }
              />
            ) : (
              <>
                {pinnedSessions.length > 0 && (
                  <div className="session-group-wrap">
                    <div className="sidebar-group-label">
                      <span>已置顶</span>
                      <span className="sidebar-count">{pinnedSessions.length}</span>
                    </div>
                    <div className="session-group">{pinnedSessions.map((s) => renderSessionRow(s))}</div>
                  </div>
                )}
                {groups.map((group) => (
                  <div key={group.label} className="session-group-wrap">
                    <div className="sidebar-group-label">
                      <span>{group.label}</span>
                      <span className="sidebar-count">{group.items.length}</span>
                    </div>
                    <div className="session-group">{group.items.map((s) => renderSessionRow(s))}</div>
                  </div>
                ))}
                {filtered.length === 0 && (
                  <div className="sidebar-empty-inline">
                    {statusFilter === "archived" ? "没有已归档的会话。" : "当前筛选下没有会话。"}
                  </div>
                )}
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="sidebar-actions">
            <div className="sidebar-search">
              <Search size={14} className="sidebar-search-icon" />
              <input
                ref={fileInputRef}
                className="sidebar-search-input"
                value={fileQuery}
                onChange={(e) => setFileQuery(e.target.value)}
                placeholder="搜索文件名与内容…"
                spellCheck={false}
              />
              {fileSearching && <span className="spinner sidebar-search-spin" style={{ width: 12, height: 12 }} />}
              {fileQuery && !fileSearching && (
                <button type="button" className="sidebar-search-clear" aria-label="清除搜索" onClick={() => { setFileQuery(""); setFileResults(null); fileInputRef.current?.focus(); }}>
                  <X size={13} />
                </button>
              )}
            </div>
          </div>
          <div className="sidebar-body">
            {!fileQuery.trim() ? (
              <div className="file-search-hint">
                <div className="file-search-hint-icon">
                  <Search size={18} />
                </div>
                <strong>搜索工作区</strong>
                <p>在 {activeFolder?.name || "此工作区"} 中按文件名查找或搜索文件内容。</p>
                <div className="file-search-tips">
                  <span>点击结果即可在编辑器中打开</span>
                </div>
              </div>
            ) : fileResults === null || fileSearching ? (
              <div className="sidebar-empty-inline">
                <span className="spinner" style={{ width: 13, height: 13, verticalAlign: "-2px", marginRight: 6 }} />
                正在搜索…
              </div>
            ) : fileResults.length === 0 ? (
              <div className="sidebar-empty-inline">没有匹配“{fileQuery.trim()}”的文件。</div>
            ) : (
              <>
                <div className="sidebar-group-label">
                  <span>搜索结果</span>
                  <span className="sidebar-count">{fileResults.length}</span>
                </div>
                <div className="file-result-list">
                  {fileResults.map((r, i) => {
                    const base = basename(r.path);
                    const dirPart = r.path.slice(0, Math.max(0, r.path.length - base.length));
                    return (
                      <button
                        type="button"
                        key={`${r.path}:${r.line ?? 0}:${i}`}
                        className="file-result"
                        onClick={() => onOpenFile(r.path)}
                        title={r.line ? `${r.path}:${r.line}` : r.path}
                      >
                        <span className={cx("file-result-icon", `fk-${fileKind(base)}`)}>
                          <FileCode2 size={15} />
                        </span>
                        <span className="file-result-text">
                          <span className="file-result-name truncate">
                            {highlight(base, fileQuery)}
                            {r.line ? <span className="file-result-line">:{r.line}</span> : null}
                          </span>
                          {r.kind === "content" ? (
                            <span className="file-result-snippet truncate">{highlight(r.text, fileQuery)}</span>
                          ) : (
                            <span className="file-result-snippet truncate">{dirPart || "文件名匹配"}</span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </>
      )}

      {menu && (
        <div className="session-menu" style={{ left: menu.x, top: menu.y }}>
          <button type="button" className="menu-item" onClick={() => askTogglePin(menu.session)}>
            {pinnedSet.has(statusKey(activeDir, menu.session.id)) ? <PinOff size={14} /> : <Pin size={14} />}
            {pinnedSet.has(statusKey(activeDir, menu.session.id)) ? "取消置顶" : "置顶会话"}
          </button>
          <button type="button" className="menu-item" onClick={() => askToggleArchive(menu.session)}>
            {archivedSet.has(statusKey(activeDir, menu.session.id)) ? <ArchiveRestore size={14} /> : <Archive size={14} />}
            {archivedSet.has(statusKey(activeDir, menu.session.id)) ? "取消归档" : "归档会话"}
          </button>
          <button type="button" className="menu-item" onClick={() => openRenameSession(menu.session)}>
            <Pencil size={14} /> 重命名
          </button>
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              const s = menu.session;
              setMenu(null);
              void onForkSession(activeDir, s.id).catch(toastError);
            }}
          >
            <GitFork size={14} /> 分叉会话
          </button>
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              const s = menu.session;
              setMenu(null);
              copyId(s.id);
            }}
          >
            <Copy size={14} /> 复制会话 ID
          </button>
          <div className="menu-sep" />
          <button type="button" className="menu-item danger" onClick={() => void askDeleteSession(menu.session)}>
            <Trash2 size={14} /> 删除
          </button>
        </div>
      )}

      <Modal
        open={Boolean(wsRename)}
        onClose={() => setWsRename(null)}
        title="重命名工作区"
        subtitle="只会修改它在 MoteBench 中显示的名称。"
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setWsRename(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!wsRenameValue.trim()}
              onClick={async () => {
                if (!wsRename) return;
                try {
                  await onRenameWorkspace(wsRename.dir, wsRenameValue.trim());
                  setWsRename(null);
                  toast("工作区已重命名", "success");
                } catch (e) {
                  toastError(e);
                }
              }}
            >
              保存名称
            </button>
          </>
        }
      >
        <input
          className="input"
          autoFocus
          value={wsRenameValue}
          onChange={(e) => setWsRenameValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && wsRenameValue.trim() && wsRename) {
              void onRenameWorkspace(wsRename.dir, wsRenameValue.trim()).then(() => {
                setWsRename(null);
                toast("工作区已重命名", "success");
              }, toastError);
            }
          }}
        />
      </Modal>

      <Modal
        open={Boolean(renameSession)}
        onClose={() => setRenameSession(null)}
        title="重命名会话"
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRenameSession(null)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" disabled={!renameValue.trim()} onClick={() => void submitRenameSession()}>
              保存
            </button>
          </>
        }
      >
        <input
          className="input"
          autoFocus
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && renameValue.trim()) void submitRenameSession();
          }}
        />
      </Modal>
    </aside>
  );
}

function copyId(id: string) {
  navigator.clipboard?.writeText(id).then(
    () => toast("会话 ID 已复制", "success", 1800),
    () => toastError("复制失败"),
  );
}
