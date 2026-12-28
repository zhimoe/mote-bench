import { useCallback, useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import { Bot, ChevronDown, ChevronRight, Copy, FileDown, GitFork, RefreshCw, Send, Square, Wrench } from "lucide-react";
import { call } from "../../bridge";
import type { AgentReport, Message, Session } from "../../types";
import DiffView from "./DiffView";
import {
  Button,
  EmptyState,
  Hint,
  IconButton,
  Markdown,
  Spinner,
  toast,
  toastError,
} from "../ui";
import { cx, relativeTime } from "../../lib/format";
import {
  PanelLoading,
  PanelToolbar,
  PaneError,
  errText,
} from "./shared";

export interface AgentsPanelProps {
  dir: string;
  session: Session | null;
  busy: boolean;
  onChanged?: () => void;
}

function TranscriptMessage({ msg }: { msg: Message }) {
  const role = (msg.role || "").toLowerCase();

  if (role === "tool") {
    const name = msg.tool_result?.name || "tool";
    const content = msg.tool_result?.content ?? msg.content ?? "";
    const isError = !!msg.tool_result?.is_error;
    const status = msg.tool_result?.status;
    const exit = msg.tool_result?.exit_code;
    return (
      <details className={cx("agents-tool", isError && "is-error")}>
        <summary className="agents-tool-sum">
          <Wrench size={12} />
          <span className="mono truncate">{name}</span>
          {status && <span className="agents-tool-status">{status}</span>}
          {typeof exit === "number" && exit !== 0 && <span className="agents-tool-status">退出码 {exit}</span>}
          <ChevronRight size={12} className="agents-tool-chev" />
        </summary>
        <pre className="agents-tool-pre mono selectable">{content || "（无输出）"}</pre>
      </details>
    );
  }

  const text = msg.content || "";
  const calls = msg.tool_calls || [];

  if (role === "assistant") {
    return (
      <div className="agents-msg is-assistant">
        <div className="agents-msg-role">助手</div>
        {msg.thinking && (
          <details className="agents-thinking">
            <summary>推理过程</summary>
            <div className="agents-thinking-body selectable">{msg.thinking}</div>
          </details>
        )}
        {text && <Markdown text={text} className="agents-md" />}
        {calls.length > 0 && (
          <div className="agents-calls">
            {calls.map((c, i) => (
              <span key={c.id || i} className="agents-call-chip mono">
                <Wrench size={11} />
                {c.name}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (role === "user") {
    return (
      <div className="agents-msg is-user">
        <div className="agents-msg-role">用户</div>
        <div className="agents-user-text selectable">{text || "(empty)"}</div>
      </div>
    );
  }

  if (role === "system") {
    return (
      <div className="agents-msg is-system">
        <div className="agents-msg-role">系统</div>
        <div className="agents-user-text selectable">{text}</div>
      </div>
    );
  }

  if (!text) return null;
  return (
    <div className="agents-msg is-system">
      <div className="agents-msg-role">{role || "消息"}</div>
      <div className="agents-user-text selectable">{text}</div>
    </div>
  );
}

export function AgentsPanel({ dir, session, busy, onChanged }: AgentsPanelProps): JSX.Element {
  const sessionId = session?.id || "";

  const [agents, setAgents] = useState<Session[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [report, setReport] = useState<AgentReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  const [steerText, setSteerText] = useState("");
  const [steering, setSteering] = useState(false);
  const [steerError, setSteerError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [patchOpen, setPatchOpen] = useState(false);
  const [exportingPatch, setExportingPatch] = useState(false);

  const agentsSeq = useRef(0);
  const reportSeq = useRef(0);
  const selectedIdRef = useRef<string | null>(null);

  const loadReport = useCallback(
    async (agentId: string, mode: "initial" | "silent" = "initial") => {
      if (!dir || !sessionId || !agentId) return;
      const seq = ++reportSeq.current;
      if (mode === "initial") setReportLoading(true);
      setReportError(null);
      try {
        const rep = await call("AgentReport", dir, sessionId, agentId);
        if (seq !== reportSeq.current || selectedIdRef.current !== agentId) return;
        setReport(rep);
      } catch (e) {
        if (seq !== reportSeq.current || selectedIdRef.current !== agentId) return;
        setReportError(errText(e, "无法加载子代理记录"));
      } finally {
        if (seq === reportSeq.current) setReportLoading(false);
      }
    },
    [dir, sessionId],
  );

  const loadAgents = useCallback(
    async (mode: "initial" | "refresh" | "silent" = "refresh") => {
      if (!dir || !sessionId) return;
      const seq = ++agentsSeq.current;
      if (mode === "initial") setLoading(true);
      else if (mode === "refresh") setRefreshing(true);
      try {
        const list = await call("Agents", dir, sessionId);
        if (seq !== agentsSeq.current) return;
        const arr = Array.isArray(list) ? list : [];
        setAgents(arr);
        setError(null);
        const cur = selectedIdRef.current;
        if (cur && arr.some((a) => a.id === cur)) {
          void loadReport(cur, "silent");
        } else if (arr.length > 0) {
          selectedIdRef.current = arr[0].id;
          setSelectedId(arr[0].id);
          setReport(null);
          setReportError(null);
          setSteerError(null);
          setSteerText("");
          void loadReport(arr[0].id, "initial");
        } else {
          selectedIdRef.current = null;
          setSelectedId(null);
          setReport(null);
          setReportError(null);
          setReportLoading(false);
        }
      } catch (e) {
        if (seq !== agentsSeq.current) return;
        const msg = errText(e, "无法加载子代理");
        setError(msg);
        if (mode !== "silent") toastError(e, msg);
      } finally {
        if (seq === agentsSeq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [dir, sessionId, loadReport],
  );

  useEffect(() => {
    if (!sessionId) {
      setAgents(null);
      setLoading(false);
      return;
    }
    agentsSeq.current += 1;
    reportSeq.current += 1;
    selectedIdRef.current = null;
    setSelectedId(null);
    setReport(null);
    setReportError(null);
    setReportLoading(false);
    setSteerError(null);
    setSteerText("");
    setAgents(null);
    setError(null);
    setLoading(true);
    void loadAgents("initial");
    return () => {
      agentsSeq.current += 1;
      reportSeq.current += 1;
    };
  }, [dir, sessionId, loadAgents]);

  // Refresh when a turn completes — subagents may have spawned or finished.
  const prevBusyRef = useRef(busy);
  useEffect(() => {
    const was = prevBusyRef.current;
    prevBusyRef.current = busy;
    if (was && !busy && sessionId) void loadAgents("silent");
  }, [busy, sessionId, loadAgents]);

  const selectAgent = (id: string) => {
    if (selectedIdRef.current === id) return;
    selectedIdRef.current = id;
    setSelectedId(id);
    setReport(null);
    setReportError(null);
    setSteerError(null);
    setSteerText("");
    setPatchOpen(false);
    void loadReport(id, "initial");
  };

  const copyWorktreePatch = () => {
    const patch = report?.worktree?.patch || "";
    if (!patch) return;
    navigator.clipboard?.writeText(patch).then(
      () => toast("工作树补丁已复制到剪贴板", "success"),
      () => toastError("无法复制补丁"),
    );
  };

  const exportWorktreePatch = async () => {
    const patch = report?.worktree?.patch || "";
    if (!patch || !selectedAgent || exportingPatch) return;
    setExportingPatch(true);
    try {
      const name = `${(selectedAgent.agent_profile || "agent").replace(/[^a-zA-Z0-9_-]/g, "-")}-${selectedAgent.id.slice(0, 8)}.patch`;
      const path = await call("SaveTextFile", name, patch);
      if (path) toast(`补丁已保存到 ${path}`, "success");
    } catch (e) {
      toastError(e, "无法保存补丁文件");
    } finally {
      setExportingPatch(false);
    }
  };

  const sendSteer = async () => {
    const text = steerText.trim();
    if (!text || !session || !selectedId || steering) return;
    setSteering(true);
    setSteerError(null);
    try {
      await call("SteerAgent", dir, session.id, selectedId, text);
      setSteerText("");
      toast("已向子代理发送消息", "success");
      void loadReport(selectedId, "silent");
    } catch (e) {
      const msg = errText(e, "无法引导子代理");
      setSteerError(msg);
      toastError(e, msg);
    } finally {
      setSteering(false);
    }
  };

  const stopAgent = async () => {
    if (!session || !selectedId || stopping) return;
    setStopping(true);
    try {
      const stopped = await call("StopAgent", dir, session.id, selectedId);
      if (stopped) {
        toast("子代理已停止", "success");
        onChanged?.();
      } else {
        toast("子代理未在运行", "info");
      }
      await loadAgents("silent");
    } catch (e) {
      toastError(e, "无法停止子代理");
    } finally {
      setStopping(false);
    }
  };

  /* ----------------------------------------------------------------- render */

  if (!session) {
    return (
      <div className="agents-root">
        <PanelToolbar icon={<Bot size={14} />} title="子代理" />
        <div className="rp-empty-wrap">
          <EmptyState
            icon={<Bot />}
            title="暂无活动会话"
            description="在当前工作区发送消息即可开始任务。会话派生的子代理及其记录与控制按钮会显示在这里。"
          />
        </div>
      </div>
    );
  }

  const selectedAgent = selectedId ? agents?.find((a) => a.id === selectedId) || null : null;

  return (
    <div className="agents-root">
      <PanelToolbar
        icon={<Bot size={14} />}
        title="子代理"
        sub={agents && agents.length > 0 ? `${agents.length}` : undefined}
      >
        <IconButton
          size="sm"
          label="刷新子代理"
          disabled={refreshing || loading}
          onClick={() => void loadAgents("refresh")}
        >
          <RefreshCw size={14} className={refreshing ? "ctx-spin" : undefined} />
        </IconButton>
      </PanelToolbar>

      {loading && !agents ? (
        <PanelLoading label="正在加载子代理…" />
      ) : error && !agents ? (
        <PaneError message={error} onRetry={() => void loadAgents("refresh")} />
      ) : !agents || agents.length === 0 ? (
        <div className="agents-empty-wrap">
          <EmptyState
            icon={<Bot />}
            title="暂无子代理"
            description="通过 spawn_agent 工具派生的子代理会显示在这里。可以让主智能体分派任务以并行执行。"
          />
          <div className="agents-empty-info">
            <div className="agents-empty-row">
              <span className="agents-profile-chip">agent_profile</span>
              <span>每个子代理都拥有独立的配置、模型与上下文。</span>
            </div>
            <div className="agents-empty-row">
              <span className="badge badge-plain">引导</span>
              <span>子代理仍在运行时向它发送中途指导。</span>
            </div>
            <div className="agents-empty-row">
              <span className="badge badge-plain">停止</span>
              <span>取消正在运行的子代理，而不中断主会话。</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="agents-body">
          {error && (
            <div className="agents-inline-error">
              <Hint tone="danger">{error}</Hint>
            </div>
          )}

          <div className={cx("agents-list", selectedAgent && "has-report")}>
            {agents.map((a) => {
              const isSel = a.id === selectedId;
              const modelLine = [a.provider, a.model].filter(Boolean).join(" / ") || "默认模型";
              return (
                <div
                  key={a.id}
                  role="button"
                  tabIndex={0}
                  className={cx("agents-card", isSel && "selected")}
                  onClick={() => selectAgent(a.id)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      selectAgent(a.id);
                    }
                  }}
                >
                  <span className="agents-avatar">
                    <Bot size={16} />
                  </span>
                  <div className="agents-card-main">
                    <span className="agents-card-title truncate" title={a.title || "子代理"}>
                      {a.title || "子代理"}
                    </span>
                    <div className="agents-card-meta">
                      {a.agent_profile && <span className="agents-profile-chip">{a.agent_profile}</span>}
                      <span className="agents-meta-dim truncate" title={modelLine}>
                        {modelLine}
                      </span>
                      <span className="agents-meta-dot">·</span>
                      <span className="agents-meta-dim">{relativeTime(a.updated_at) || "刚刚"}</span>
                    </div>
                  </div>
                  <span className="badge agents-status-badge">子代理</span>
                </div>
              );
            })}
          </div>

          {selectedAgent && (
            <div className="agents-report">
              <div className="agents-report-head">
                <span className="agents-avatar sm">
                  <Bot size={14} />
                </span>
                <div className="agents-report-title-wrap">
                  <span className="agents-report-title truncate" title={selectedAgent.title || "子代理"}>
                    {selectedAgent.title || "子代理"}
                  </span>
                  <span className="agents-report-sub truncate">
                    {[
                      selectedAgent.agent_profile,
                      selectedAgent.provider && selectedAgent.model
                        ? `${selectedAgent.provider} / ${selectedAgent.model}`
                        : selectedAgent.model,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "子代理"}
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="danger"
                  className="agents-stop-btn"
                  disabled={stopping}
                  title="停止此子代理"
                  onClick={() => void stopAgent()}
                >
                  {stopping ? <Spinner /> : <Square size={12} />}
                  停止
                </Button>
                <IconButton
                  size="sm"
                  label="重新加载记录"
                  disabled={reportLoading}
                  onClick={() => selectedAgent && void loadReport(selectedAgent.id, "initial")}
                >
                  <RefreshCw size={13} className={reportLoading ? "ctx-spin" : undefined} />
                </IconButton>
              </div>

              <div className="agents-transcript">
                {report?.worktree && (
                  <div className={cx("agents-wt-card", report.worktree.isolated && "is-isolated")}>
                    <div className="agents-wt-head">
                      <span className={cx("badge", report.worktree.isolated ? "badge-accent" : "badge-plain")}>
                        {report.worktree.isolated && <GitFork size={11} />}
                        {report.worktree.isolated ? "隔离工作树" : "共享工作区"}
                      </span>
                      {report.worktree.base_commit && (
                        <span className="agents-wt-chip mono" title={`基线提交 ${report.worktree.base_commit}`}>
                          基线 {report.worktree.base_commit.slice(0, 8)}
                        </span>
                      )}
                      {report.worktree.isolated && (
                        <span className="agents-wt-chip">
                          {report.worktree.running
                            ? "运行中"
                            : report.worktree.worktree_alive
                              ? "工作树存活"
                              : report.worktree.merged
                                ? "已合并"
                                : "已归档（不可续跑）"}
                        </span>
                      )}
                    </div>
                    {report.worktree.recovery_note && (
                      <div className="agents-wt-note">{report.worktree.recovery_note}</div>
                    )}
                    {report.worktree.isolated && ((report.worktree.changed_files?.length || 0) > 0 || report.worktree.patch) && (
                      <div className="agents-wt-patch-bar">
                        <button
                          type="button"
                          className="agents-wt-patch-toggle"
                          onClick={() => setPatchOpen((v) => !v)}
                        >
                          {patchOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          <span>
                            补丁改动（{report.worktree.changed_files?.length || 0} 个文件）
                            {report.worktree.patch_truncated ? " · 已截断" : ""}
                          </span>
                        </button>
                        {report.worktree.patch && (
                          <div className="agents-wt-patch-actions">
                            <Button size="sm" variant="ghost" onClick={copyWorktreePatch}>
                              <Copy size={12} />
                              复制补丁
                            </Button>
                            <Button size="sm" variant="ghost" disabled={exportingPatch} onClick={() => void exportWorktreePatch()}>
                              {exportingPatch ? <Spinner /> : <FileDown size={12} />}
                              导出 .patch
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                    {patchOpen && report.worktree.patch && (
                      <div className="agents-wt-diff">
                        <DiffView patch={report.worktree.patch} />
                      </div>
                    )}
                  </div>
                )}
                {reportError && report && (
                  <div className="agents-inline-error">
                    <Hint tone="danger">{reportError}</Hint>
                  </div>
                )}
                {reportLoading && !report ? (
                  <PanelLoading label="正在加载记录…" />
                ) : reportError && !report ? (
                  <PaneError
                    message={reportError}
                    onRetry={() => selectedAgent && void loadReport(selectedAgent.id, "initial")}
                  />
                ) : report && report.messages.length > 0 ? (
                  report.messages.map((m, i) => <TranscriptMessage key={m.id || i} msg={m} />)
                ) : !reportLoading ? (
                  <div className="agents-transcript-empty">
                    暂无消息。子代理开始工作后，其对话记录会显示在这里。
                  </div>
                ) : null}
              </div>

              <div className="agents-composer">
                {steerError && (
                  <div className="agents-steer-error">
                    <Hint tone="danger">{steerError}</Hint>
                  </div>
                )}
                <div className="agents-composer-row">
                  <input
                    className="input input-sm agents-steer-input"
                    placeholder="引导此子代理…"
                    value={steerText}
                    disabled={steering}
                    onChange={(e) => {
                      setSteerText(e.target.value);
                      if (steerError) setSteerError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void sendSteer();
                      }
                    }}
                  />
                  <Button
                    size="sm"
                    variant="soft"
                    disabled={!steerText.trim() || steering}
                    onClick={() => void sendSteer()}
                  >
                    {steering ? <Spinner /> : <Send size={13} />}
                    发送
                  </Button>
                </div>
                <div className="agents-composer-hint">
                  {report?.worktree?.isolated && !report.worktree.worktree_alive && !report.worktree.running
                    ? "该隔离工作树在进程退出后不可续跑，可复制或导出上方补丁后重新委派。"
                    : "如果子代理仍在运行，引导消息将实时送达。"}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default AgentsPanel;
