import React, { useEffect, useRef } from "react";
import {
  Command,
  GitBranch,
  PanelLeft,
  PanelRight,
  Plus,
  SquareTerminal,
  X,
} from "lucide-react";
import { cx } from "../lib/format";
import type { OpenTab } from "../types";

export interface TopBarProps {
  tabs: Array<OpenTab & { resolvedTitle: string; status?: "running" | "attention" | "done" | null }>;
  activeKey: string;
  onActivate: (key: string) => void;
  onClose: (key: string) => void;
  onNewTask: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  rightOpen: boolean;
  onToggleRight: () => void;
  branch?: string;
  changesCount: number;
  onOpenChanges: () => void;
  terminalOpen: boolean;
  onToggleTerminal: () => void;
  onOpenPalette: () => void;
  isMac: boolean;
}

export function TopBar(props: TopBarProps) {
  const {
    tabs,
    activeKey,
    onActivate,
    onClose,
    onNewTask,
    sidebarOpen,
    onToggleSidebar,
    rightOpen,
    onToggleRight,
    branch,
    changesCount,
    onOpenChanges,
    terminalOpen,
    onToggleTerminal,
    onOpenPalette,
    isMac,
  } = props;
  const stripRef = useRef<HTMLDivElement>(null);
  const activeTabRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    activeTabRef.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [activeKey, tabs.length]);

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
          return (
            <button
              key={tab.key}
              ref={active ? activeTabRef : undefined}
              type="button"
              role="tab"
              aria-selected={active}
              className={cx("tab", active && "active", tab.draft && "draft")}
              title={tab.resolvedTitle}
              onClick={() => onActivate(tab.key)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onClose(tab.key);
                }
              }}
            >
              <span className={cx("tab-dot", tab.status || (tab.draft ? "draft" : "idle"))} aria-hidden="true" />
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
        {branch && (
          <button type="button" className="topbar-branch" title="查看当前分支的更改" onClick={onOpenChanges}>
            <GitBranch size={13} />
            <span className="truncate">{branch}</span>
            {changesCount > 0 && <span className="topbar-changes">{changesCount}</span>}
          </button>
        )}
        <div className="topbar-tools">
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
    </header>
  );
}
