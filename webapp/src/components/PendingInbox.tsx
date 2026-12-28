import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bell,
  Bot,
  FolderOpen,
  HelpCircle,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from "lucide-react";
import { clockTime, cx } from "../lib/format";
import type { PendingInteraction } from "../types";
import { Spinner, toastError } from "./ui";

export interface PendingInboxProps {
  items: PendingInteraction[];
  onNavigate: (directory: string, sessionId: string) => void;
  onApprove: (item: PendingInteraction, approved: boolean) => Promise<void>;
}

export function PendingInbox({ items, onNavigate, onApprove }: PendingInboxProps) {
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const count = items.length;

  const handleDecision = async (item: PendingInteraction, approved: boolean) => {
    if (busyId) return;
    setBusyId(item.id);
    try {
      await onApprove(item, approved);
    } catch (e) {
      toastError(e);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="pending-inbox-wrap" ref={wrapRef}>
      <button
        type="button"
        className={cx("topbar-tool pending-inbox-btn", open && "active", count > 0 && "has-items")}
        title={count > 0 ? `有 ${count} 项待审批/待回答` : "待处理事项（全部工作区与后台子代理）"}
        aria-label="待处理事项"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Bell size={15} />
        {count > 0 && <span className="pending-inbox-badge">{count > 99 ? "99+" : count}</span>}
      </button>

      {open && (
        <div className="pending-inbox-pop" role="dialog" aria-label="全局待处理事项">
          <div className="pending-inbox-head">
            <span>待处理事项</span>
            <span className="badge badge-plain">{count}</span>
          </div>

          {count === 0 ? (
            <div className="pending-inbox-empty">
              当前没有等待审批或回答的任务。后台子代理和已切换标签页的授权请求都会汇总到这里。
            </div>
          ) : (
            <div className="pending-inbox-list">
              {items.map((item) => {
                const targetSession = item.parent_session_id || item.session_id;
                const dir = item.directory || item.workspace || "";
                const isApproval = item.kind === "approval";
                const isBusy = busyId === item.id;
                return (
                  <div key={item.id} className="pending-inbox-item">
                    <div className="pending-inbox-meta">
                      <span className={cx("pending-inbox-kind", isApproval ? "is-approval" : "is-ask")}>
                        {isApproval ? <ShieldAlert size={12} /> : <HelpCircle size={12} />}
                        {isApproval ? item.tool_name || "审批" : "询问"}
                      </span>
                      {item.workspace_name && (
                        <span className="pending-inbox-ws truncate" title={dir}>
                          <FolderOpen size={11} />
                          {item.workspace_name}
                        </span>
                      )}
                      {item.agent_profile && (
                        <span className="badge badge-accent">
                          <Bot size={10} /> {item.agent_profile}
                        </span>
                      )}
                      {item.expires_at && (
                        <span className="pending-inbox-exp mono" title={item.expires_at}>
                          截止 {clockTime(item.expires_at)}
                        </span>
                      )}
                    </div>

                    <div className="pending-inbox-summary">
                      {isApproval ? item.summary || `允许执行 ${item.tool_name || "工具"}？` : item.question || "需要回答问题"}
                    </div>

                    {item.session_title && (
                      <div className="pending-inbox-session truncate">来源：{item.session_title}</div>
                    )}

                    <div className="pending-inbox-actions">
                      {dir && targetSession && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => {
                            setOpen(false);
                            onNavigate(dir, targetSession);
                          }}
                        >
                          <ArrowUpRight size={12} />
                          定位会话
                        </button>
                      )}
                      {isApproval && (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={isBusy}
                            onClick={() => void handleDecision(item, false)}
                          >
                            {isBusy ? <Spinner /> : <ShieldX size={12} />}
                            拒绝
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={isBusy}
                            onClick={() => void handleDecision(item, true)}
                          >
                            {isBusy ? <Spinner /> : <ShieldCheck size={12} />}
                            批准
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
