import React from "react";
import { Circle, GitBranch, Lock, ShieldCheck, Unplug } from "lucide-react";
import { cx, modeLabel } from "../lib/format";
import type { RuntimeState } from "../lib/runtime";
import type { MoteState, WorkspaceStatus } from "../types";

export function StatusBar({
  workspaceName,
  status,
  runtime,
  modelLabel,
  mode,
  moteState,
  onOpenChanges,
  onOpenSettings,
}: {
  workspaceName: string;
  status: WorkspaceStatus | null;
  runtime: RuntimeState | null;
  modelLabel: string;
  mode: string;
  moteState: MoteState | null;
  onOpenChanges: () => void;
  onOpenSettings: () => void;
}) {
  const conn = runtime?.connection || "idle";
  const connLabel =
    conn === "connected" ? "已连接" : conn === "connecting" ? "正在连接…" : conn === "reconnecting" ? "正在重新连接…" : conn === "error" ? "已离线" : "";
  return (
    <footer className="statusbar">
      <div className="statusbar-left">
        <button type="button" className="statusbar-item statusbar-ws" onClick={onOpenSettings} title="工作区设置">
          <span className="statusbar-ws-dot" />
          <span className="truncate">{workspaceName || "无工作区"}</span>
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
        {connLabel && runtime?.sessionId && (
          <span className={cx("statusbar-item statusbar-conn", conn)} title={runtime.connectionMessage || (conn === "connected" ? "已连接" : conn === "connecting" ? "正在连接…" : conn === "reconnecting" ? "正在重新连接…" : conn === "error" ? "已离线" : connLabel)}>
            <span className="statusbar-conn-dot" />
            {connLabel}
          </span>
        )}
        {modelLabel && runtime?.sessionId && (
          <span className="statusbar-item" title="当前模型">
            <span className="mono truncate">{modelLabel}</span>
          </span>
        )}
        {runtime?.sessionId && (
          <span className={cx("statusbar-item statusbar-mode", `mode-${mode || "auto"}`)} title="权限模式">
            <ShieldCheck size={12} />
            {modeLabel(mode)}
          </span>
        )}
        {moteState?.version && (
          <span className="statusbar-item statusbar-version" title={`Mote ${moteState.version} · ${moteState.source || "runtime"}`}>
            <Circle size={7} fill={moteState.available ? "var(--green)" : "var(--red)"} strokeWidth={0} />
            Mote {moteState.version}
          </span>
        )}
      </div>
    </footer>
  );
}
