import React from "react";
import { Circle, Gauge, GitBranch, Lock } from "lucide-react";
import { cx, formatCost, formatNumber } from "../lib/format";
import type { RuntimeState } from "../lib/runtime";
import type { MoteState, Usage, WorkspaceStatus } from "../types";

export function StatusBar({
  workspaceName,
  workspaceDir,
  status,
  runtime,
  usage,
  usageTurns,
  worktree,
  moteState,
  onOpenChanges,
  onOpenWorkspace,
  onOpenSettings,
}: {
  workspaceName: string;
  workspaceDir: string;
  status: WorkspaceStatus | null;
  runtime: RuntimeState | null;
  usage?: Usage | null;
  usageTurns?: number;
  worktree?: boolean;
  moteState: MoteState | null;
  onOpenChanges: () => void;
  onOpenWorkspace: () => void;
  onOpenSettings: () => void;
}) {
  const inputTokens = usage?.input_tokens || 0;
  const outputTokens = usage?.output_tokens || 0;
  const cacheRead = usage?.cache_read_tokens || 0;
  const cacheWrite = usage?.cache_write_tokens || 0;
  const hasUsage = inputTokens + outputTokens > 0 || (usage?.cost_usd || 0) > 0;
  const conn = runtime?.connection || "idle";
  const connLabel =
    conn === "connecting" ? "正在连接…" : conn === "reconnecting" ? "正在重新连接…" : conn === "error" ? "已离线" : "";
  return (
    <footer className="statusbar" data-connection={conn}>
      <div className="statusbar-left">
        <button
          type="button"
          className="statusbar-item statusbar-ws"
          onClick={onOpenWorkspace}
          title={workspaceDir ? `切换工作区：${workspaceDir}` : "工作区"}
        >
          <span className="statusbar-ws-dot" />
          <span className="truncate">{workspaceName || "无工作区"}</span>
          {worktree && <span className="statusbar-ws-tag">工作树</span>}
        </button>
        {status?.git && (
          <button type="button" className="statusbar-item" onClick={onOpenChanges} title="查看更改">
            <GitBranch size={12} />
            <span className="truncate">{status.branch || "未关联分支"}</span>
            {status.changes > 0 && <span className="statusbar-changes">{status.changes}</span>}
          </button>
        )}
        {status?.projectConfig && !status.trusted && (
          <span className="statusbar-item statusbar-warn" title="项目规则、技能、MCP 与插件已禁用">
            <Lock size={11} /> 未信任
          </span>
        )}
      </div>
      <div className="statusbar-right">
        {hasUsage && (
          <span
            className="statusbar-item statusbar-usage"
            title={`本会话累计用量${usageTurns ? `（${usageTurns} 轮）` : ""}：输入 ${formatNumber(inputTokens)} · 输出 ${formatNumber(outputTokens)}${cacheRead ? ` · 缓存读取 ${formatNumber(cacheRead)}` : ""}${cacheWrite ? ` · 缓存写入 ${formatNumber(cacheWrite)}` : ""}${(usage?.cost_usd || 0) > 0 ? ` · 费用 ${formatCost(usage?.cost_usd)}` : ""}`}
          >
            <Gauge size={12} />
            <span className="statusbar-usage-label">会话</span>
            <span className="mono">↑{formatNumber(inputTokens)} ↓{formatNumber(outputTokens)}</span>
            {(usage?.cost_usd || 0) > 0 && <span className="mono">{formatCost(usage?.cost_usd)}</span>}
          </span>
        )}
        {runtime?.sessionId && connLabel && (
          <span
            className={cx("statusbar-item statusbar-conn", conn)}
            title={runtime.connectionMessage || connLabel}
          >
            <span className="statusbar-conn-dot" />
            {connLabel}
          </span>
        )}
        {moteState?.version && (
          <button
            type="button"
            className="statusbar-item statusbar-version"
            title={`Mote ${moteState.version} · ${moteState.source || "runtime"} · 关于与诊断`}
            onClick={onOpenSettings}
          >
            <Circle size={7} fill={moteState.available ? "var(--green)" : "var(--red)"} strokeWidth={0} />
            Mote {moteState.version}
          </button>
        )}
      </div>
    </footer>
  );
}
