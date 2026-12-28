import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Command,
  GitFork,
  PanelLeft,
  PanelRight,
  Plus,
  SquareTerminal,
  X,
  XCircle,
} from "lucide-react";
import { cx } from "../lib/format";
import type { OpenTab, PendingInteraction } from "../types";
import { PendingInbox } from "./PendingInbox";

export interface TopBarProps {
  tabs: Array<OpenTab & { resolvedTitle: string; status?: "running" | "attention" | "done" | null; worktree?: boolean; worktreeBranch?: string }>;
  activeKey: string;
  onActivate: (key: string) => void;
  onClose: (key: string) => void;
  onCloseOthers: (key: string) => void;
  onNewTask: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  rightOpen: boolean;
  onToggleRight: () => void;
  terminalOpen: boolean;
  onToggleTerminal: () => void;
  onOpenPalette: () => void;
  pendingItems?: PendingInteraction[];
  onNavigatePending?: (dir: string, sessionId: string) => void;
  onApprovePending?: (item: PendingInteraction, approved: boolean) => Promise<void>;
  isMac: boolean;
}

export function TopBar(props: TopBarProps) {
  const {
    tabs,
    activeKey,
    onActivate,
    onClose,
    onCloseOthers,
    onNewTask,
    sidebarOpen,
    onToggleSidebar,
    rightOpen,
    onToggleRight,
    terminalOpen,
    onToggleTerminal,
    onOpenPalette,
    pendingItems,
    onNavigatePending,
    onApprovePending,
    isMac,
  } = props;
  const stripRef = useRef<HTMLDivElement>(null);
  const activeTabRef = useRef<HTMLButtonElement>(null);
  const [ctxMenu, setCtxMenu] = useState<{ key: string; x: number; y: number } | null>(null);

  useEffect(() => {
    activeTabRef.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [activeKey, tabs.length]);

  useEffect(() => {
    if (!ctxMenu) return;
    if (!tabs.some((t) => t.key === ctxMenu.key)) {
      setCtxMenu(null);
      return;
    }
    const close = () => setCtxMenu(null);
    const onDown = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.(".tab-context-menu")) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const stripEl = stripRef.current;
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    stripEl?.addEventListener("scroll", close);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      stripEl?.removeEventListener("scroll", close);
    };
  }, [ctxMenu, tabs]);

  // Vertical wheel scrolls the tab strip horizontally.
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
        el.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const mod = isMac ? "⌘" : "Ctrl";
  const hasCtxTab = Boolean(ctxMenu && tabs.some((t) => t.key === ctxMenu.key));

  return (
    <header className="topbar drag-region">
      <div className="topbar-left no-drag">
        <button
          type="button"
          className={cx("icon-btn topbar-sidebar-toggle", sidebarOpen && "active")}
          title={`切换侧边栏 (${mod}B)`}
          aria-label="切换侧边栏"
          onClick={onToggleSidebar}
        >
          <PanelLeft size={16} />
        </button>
      </div>

      <div className="topbar-tabs no-drag" ref={stripRef} role="tablist">
        {tabs.map((tab) => {
          const active = tab.key === activeKey;
          const menuOpen = ctxMenu?.key === tab.key;
          return (
            <button
              key={tab.key}
              ref={active ? activeTabRef : undefined}
              type="button"
              role="tab"
              aria-selected={active}
              className={cx("tab", active && "active", tab.draft && "draft", menuOpen && "menu-open")}
              title={tab.resolvedTitle}
              onClick={() => onActivate(tab.key)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const menuWidth = 184;
                const menuHeight = 84;
                const x = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8));
                const y = Math.max(8, Math.min(e.clientY, window.innerHeight - menuHeight - 8));
                setCtxMenu({ key: tab.key, x, y });
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onClose(tab.key);
                }
              }}
            >
              <span className={cx("tab-dot", tab.status || (tab.draft ? "draft" : "idle"))} aria-hidden="true" />
              {tab.worktree && (
                <span className="tab-env-badge" title={`工作树${tab.worktreeBranch ? ` · ${tab.worktreeBranch}` : ""}`}>
                  <GitFork size={11} />
                </span>
              )}
              <span className="tab-title truncate">{tab.resolvedTitle}</span>
              <span
                role="button"
                tabIndex={-1}
                className="tab-close"
                aria-label="关闭标签页"
                title={`关闭标签页 (${mod}W)`}
                onClick={(e) => {
                  e.stopPropagation();
                  onClose(tab.key);
                }}
              >
                <X size={12} />
              </span>
            </button>
          );
        })}
        <button type="button" className="tab-new" title={`新建任务 (${mod}N)`} aria-label="新建任务" onClick={onNewTask}>
          <Plus size={15} />
        </button>
      </div>

      <div className="topbar-right no-drag">
        <div className="topbar-tools">
          {onNavigatePending && onApprovePending && (
            <PendingInbox
              items={pendingItems || []}
              onNavigate={onNavigatePending}
              onApprove={onApprovePending}
            />
          )}
          <button
            type="button"
            className={cx("topbar-tool", terminalOpen && "active")}
            title={`集成终端 (${mod}J)`}
            aria-label="集成终端"
            onClick={onToggleTerminal}
          >
            <SquareTerminal size={16} />
          </button>
          <button
            type="button"
            className={cx("topbar-tool", rightOpen && "active")}
            title={`工具面板：上下文 / 变更 / 文件 / 产物 / 子代理 (${mod}⇧E)`}
            aria-label="切换工具面板"
            onClick={onToggleRight}
          >
            <PanelRight size={16} />
          </button>
        </div>
        <button type="button" className="topbar-palette" title={`命令面板 (${mod}K)`} aria-label="命令面板" onClick={onOpenPalette}>
          <Command size={14} />
          <span className="topbar-palette-key">{mod}K</span>
        </button>
      </div>

      {ctxMenu &&
        hasCtxTab &&
        createPortal(
          <div
            className="menu ctx-float-menu tab-context-menu"
            role="menu"
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                const key = ctxMenu.key;
                setCtxMenu(null);
                onClose(key);
              }}
            >
              <X size={14} />
              <span>关闭标签页</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              disabled={tabs.length <= 1}
              onClick={() => {
                const key = ctxMenu.key;
                setCtxMenu(null);
                onCloseOthers(key);
              }}
            >
              <XCircle size={14} />
              <span>关闭其他标签页</span>
            </button>
          </div>,
          document.body,
        )}
    </header>
  );
}
