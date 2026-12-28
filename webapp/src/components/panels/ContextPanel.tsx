import { useCallback, useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import {
  Bookmark,
  BookmarkPlus,
  CheckCircle2,
  Circle,
  Clock,
  FileDiff,
  FileDown,
  FileJson,
  Gauge,
  GitFork,
  Layers,
  ListChecks,
  Loader2,
  Minimize2,
  MinusCircle,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Target,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { call } from "../../bridge";
import type {
  ChangeSet,
  Checkpoint,
  CheckpointPreview,
  FileDiff as FileDiffType,
  GoalRequest,
  GoalState,
  Message,
  PlanItem,
  QueueState,
  QueuedPrompt,
  Session,
  SessionState,
  UsageReport,
} from "../../types";
import {
  Button,
  EmptyState,
  Hint,
  IconButton,
  Modal,
  Spinner,
  confirmAction,
  toast,
  toastError,
} from "../ui";
import { basename, cx, dirname, formatCost, formatNumber, relativeTime, modeLabel } from "../../lib/format";
import DiffView from "./DiffView";
import { GoalCard } from "../GoalCard";
import {
  CopyButton,
  DiffStat,
  PanelLoading,
  PanelToolbar,
  PaneError,
  SectionHead,
  changeStatusMeta,
  errText,
} from "./shared";

export interface ContextPanelProps {
  dir: string;
  session: Session | null;
  sessionState: SessionState | null;
  goal?: GoalState | null;
  stopping?: boolean;
  messages: Message[];
  plan: PlanItem[];
  busy: boolean;
  onChanged?: () => void;
  onOpenSession?: (session: Session) => void;
  onPlanChange?: (plan: PlanItem[]) => void;
  onApprovePlan?: (plan: PlanItem[], note?: string) => void;
  onStopGoal?: () => void;
  onResumeGoal?: (req: GoalRequest) => void;
}

type PlanKey = "completed" | "in_progress" | "failed" | "skipped" | "pending";

function planKey(status: string | undefined): PlanKey {
  switch ((status || "").toLowerCase()) {
    case "completed":
    case "done":
      return "completed";
    case "in_progress":
    case "running":
    case "active":
      return "in_progress";
    case "failed":
    case "error":
      return "failed";
    case "skipped":
    case "cancelled":
    case "canceled":
      return "skipped";
    default:
      return "pending";
  }
}

function PlanStatusIcon({ k }: { k: PlanKey }) {
  switch (k) {
    case "completed":
      return <CheckCircle2 size={15} />;
    case "in_progress":
      return <Loader2 size={15} className="ctx-spin" />;
    case "failed":
      return <XCircle size={15} />;
    case "skipped":
      return <MinusCircle size={15} />;
    default:
      return <Circle size={15} />;
  }
}

export function ContextPanel({
  dir,
  session,
  sessionState,
  goal,
  stopping,
  messages,
  plan,
  busy,
  onChanged,
  onOpenSession,
  onPlanChange,
  onApprovePlan,
  onStopGoal,
  onResumeGoal,
}: ContextPanelProps): JSX.Element {
  const sessionId = session?.id || "";

  const [usage, setUsage] = useState<UsageReport | null>(null);
  const [changes, setChanges] = useState<ChangeSet | null>(null);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [queue, setQueue] = useState<QueueState | null>(null);
  const [fetchedGoal, setFetchedGoal] = useState<GoalState | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [action, setAction] = useState<string | null>(null);
  const [queueBusy, setQueueBusy] = useState<string | null>(null);

  const [cpModal, setCpModal] = useState<{ checkpoint: Checkpoint; preview: CheckpointPreview } | null>(null);
  const [cpPreviewId, setCpPreviewId] = useState<string | null>(null);
  const [cpModalBusy, setCpModalBusy] = useState(false);

  const [planDraft, setPlanDraft] = useState<PlanItem[] | null>(null);
  const [planNote, setPlanNote] = useState("");
  const [planBusy, setPlanBusy] = useState(false);

  const reqSeq = useRef(0);

  const load = useCallback(
    async (mode: "initial" | "refresh" | "silent" = "refresh") => {
      if (!dir || !sessionId) return;
      const seq = ++reqSeq.current;
      if (mode === "initial") setLoading(true);
      else if (mode === "refresh") setRefreshing(true);
      try {
        const [u, c, cps, q, g] = await Promise.all([
          call("SessionUsage", dir, sessionId),
          call("Changes", dir, sessionId),
          call("Checkpoints", dir, sessionId).catch(() => [] as Checkpoint[]),
          call("Queue", dir, sessionId).catch(() => null as QueueState | null),
          call("GoalStatus", dir, sessionId).catch(() => null as GoalState | null),
        ]);
        if (seq !== reqSeq.current) return;
        setUsage(u);
        setChanges(c);
        setCheckpoints(Array.isArray(cps) ? cps : []);
        if (q) setQueue({ steering: q.steering || [], followup: q.followup || [] });
        setFetchedGoal(g || null);
        setError(null);
      } catch (e) {
        if (seq !== reqSeq.current) return;
        const msg = errText(e, "无法加载会话上下文");
        setError(msg);
        if (mode !== "silent") toastError(e, msg);
      } finally {
        if (seq === reqSeq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [dir, sessionId],
  );

  // Reset + initial load whenever workspace or session changes.
  useEffect(() => {
    if (!sessionId) {
      setLoading(false);
      return;
    }
    setUsage(null);
    setChanges(null);
    setCheckpoints([]);
    setQueue(null);
    setFetchedGoal(null);
    setError(null);
    setCpModal(null);
    setLoading(true);
    void load("initial");
    return () => {
      reqSeq.current += 1;
    };
  }, [dir, sessionId, load]);

  // Keep the live queue in sync with session state transitions.
  const queueSignal = [
    sessionState?.pending_queue_count ?? "",
    (sessionState?.steering || []).map((i) => i.id).join(","),
    (sessionState?.followup || []).map((i) => i.id).join(","),
  ].join("|");

  useEffect(() => {
    if (!sessionId) return;
    let alive = true;
    call("Queue", dir, sessionId)
      .then((q) => {
        if (alive && q) setQueue({ steering: q.steering || [], followup: q.followup || [] });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [dir, sessionId, queueSignal]);

  const effectiveGoal = goal ?? fetchedGoal;
  const isBusy = busy || !!sessionState?.busy || effectiveGoal?.status === "running";
  const stopText = `${sessionState?.last_turn?.stop_reason || ""} ${sessionState?.latest_run?.status || ""} ${sessionState?.latest_run?.stop_reason || ""}`;
  const interrupted = !isBusy && /interrupt|cancel|abort/i.test(stopText);
  const statusTone = isBusy ? "running" : interrupted ? "interrupted" : "idle";

  /* ------------------------------------------------------------- quick actions */

  const doCompact = async () => {
    if (!session || action) return;
    const ok = await confirmAction({
      title: "压缩上下文？",
      message:
        "Mote 会将目前为止的对话总结为更短的上下文并继续，较早的消息仍保留在历史记录中。",
      confirmLabel: "压缩上下文",
    });
    if (!ok) return;
    setAction("compact");
    try {
      await call("Compact", dir, session.id);
      toast("上下文已压缩", "success");
      onChanged?.();
      await load("silent");
    } catch (e) {
      toastError(e, "无法压缩上下文");
    } finally {
      setAction(null);
    }
  };

  const doFork = async () => {
    if (!session || action) return;
    setAction("fork");
    try {
      const forked = await call("Fork", dir, session.id, "", "");
      if (forked && forked.id) {
        toast(`Forked to ${forked.title || "new session"}`, "success");
        onChanged?.();
        onOpenSession?.(forked);
      } else {
        toast("会话已分叉", "success");
        onChanged?.();
      }
    } catch (e) {
      toastError(e, "无法分叉会话");
    } finally {
      setAction(null);
    }
  };

  const doExport = async (format: "markdown" | "json") => {
    if (!session || action) return;
    setAction(`export-${format}`);
    try {
      const path = await call("ExportSession", dir, session.id, format);
      if (path) toast(`Exported to ${path}`, "success");
      else toast("已取消导出", "info");
    } catch (e) {
      toastError(e, "无法导出会话");
    } finally {
      setAction(null);
    }
  };

  const doSaveCheckpoint = async () => {
    if (!session || action) return;
    setAction("checkpoint");
    try {
      await call("SaveCheckpoint", dir, session.id, "手动检查点");
      toast("检查点已保存", "success");
      const cps = await call("Checkpoints", dir, session.id).catch(() => null);
      if (cps) setCheckpoints(Array.isArray(cps) ? cps : []);
      onChanged?.();
    } catch (e) {
      toastError(e, "无法保存检查点");
    } finally {
      setAction(null);
    }
  };

  /* ------------------------------------------------------------------- queue */

  const withdrawItem = async (item: QueuedPrompt) => {
    if (!session || queueBusy) return;
    setQueueBusy(item.id);
    try {
      await call("RemoveQueueItem", dir, session.id, item.id);
      setQueue((prev) => {
        const base = prev ?? {
          steering: sessionState?.steering ?? [],
          followup: sessionState?.followup ?? [],
        };
        return {
          steering: (base.steering || []).filter((i) => i.id !== item.id),
          followup: (base.followup || []).filter((i) => i.id !== item.id),
        };
      });
      toast("已从队列移除", "success");
      const q = await call("Queue", dir, session.id).catch(() => null);
      if (q) setQueue({ steering: q.steering || [], followup: q.followup || [] });
      onChanged?.();
    } catch (e) {
      toastError(e, "无法移除排队消息");
    } finally {
      setQueueBusy(null);
    }
  };

  const clearQueue = async () => {
    if (!session || queueBusy) return;
    const ok = await confirmAction({
      title: "清空队列？",
      message: "所有等待发送的插话与后续消息都将被移除。",
      confirmLabel: "清空队列",
      danger: true,
    });
    if (!ok) return;
    setQueueBusy("__clear__");
    try {
      await call("ClearQueue", dir, session.id);
      setQueue({ steering: [], followup: [] });
      toast("队列已清空", "success");
      onChanged?.();
    } catch (e) {
      toastError(e, "无法清空队列");
    } finally {
      setQueueBusy(null);
    }
  };

  /* ------------------------------------------------------------- checkpoints */

  const openCheckpoint = async (cp: Checkpoint) => {
    if (!session || cpPreviewId) return;
    setCpPreviewId(cp.id);
    try {
      const preview = await call("PreviewCheckpoint", dir, session.id, cp.id);
      setCpModal({ checkpoint: cp, preview });
    } catch (e) {
      toastError(e, "无法预览检查点");
    } finally {
      setCpPreviewId(null);
    }
  };

  const restoreCheckpoint = async () => {
    if (!session || !cpModal || cpModalBusy) return;
    setCpModalBusy(true);
    try {
      await call("RestoreCheckpoint", dir, session.id, cpModal.checkpoint.id, cpModal.preview.revision);
      toast("工作区已恢复到检查点", "success");
      setCpModal(null);
      onChanged?.();
      await load("silent");
    } catch (e) {
      toastError(e, "无法恢复检查点");
    } finally {
      setCpModalBusy(false);
    }
  };

  /* -------------------------------------------------------------------- plan */

  const planMarkdown = (items: PlanItem[], title?: string): string => {
    const lines = [`# ${title || "计划"}`, ""];
    for (const item of items) {
      const k = planKey(item.status);
      const box = k === "completed" ? "x" : k === "in_progress" ? "~" : k === "failed" ? "!" : k === "skipped" ? "-" : " ";
      lines.push(`- [${box}] ${item.title || "未命名步骤"}`);
    }
    return lines.join("\n") + "\n";
  };

  const startEditPlan = () => {
    setPlanDraft(planItems.map((p) => ({ ...p })));
    setPlanNote("");
  };

  const savePlanEdits = () => {
    if (!planDraft) return;
    const cleaned = planDraft
      .map((p) => ({ ...p, title: (p.title || "").trim() }))
      .filter((p) => p.title.length > 0);
    onPlanChange?.(cleaned);
    setPlanDraft(null);
    toast("计划已更新", "success");
  };

  const exportPlan = async () => {
    if (planBusy) return;
    setPlanBusy(true);
    try {
      const path = await call("SaveTextFile", `${session?.title || "plan"}-计划.md`, planMarkdown(planItems, session?.title));
      if (path) toast(`计划已导出到 ${path}`, "success");
    } catch (e) {
      toastError(e, "无法导出计划");
    } finally {
      setPlanBusy(false);
    }
  };

  const approvePlanFromPanel = async () => {
    if (!onApprovePlan || planBusy) return;
    const items = planDraft
      ? planDraft.map((p) => ({ ...p, title: (p.title || "").trim() })).filter((p) => p.title.length > 0)
      : planItems;
    if (items.length === 0) return;
    setPlanBusy(true);
    try {
      if (planDraft) {
        onPlanChange?.(items);
        setPlanDraft(null);
      }
      await onApprovePlan(items, planNote.trim() || undefined);
    } finally {
      setPlanBusy(false);
    }
  };

  /* ------------------------------------------------------------------ render */

  if (!session) {
    return (
      <div className="ctx-root">
        <PanelToolbar icon={<Layers size={14} />} title="会话上下文" />
        <div className="ctx-empty-wrap">
          <EmptyState
            icon={<Layers />}
            title="暂无活动会话"
            description="在当前工作区发送消息即可开始任务。会话开始后，这里会显示用量、计划、队列与检查点。"
          />
        </div>
      </div>
    );
  }

  const u = usage?.usage ?? {};
  const turns = usage?.turns ?? 0;
  const hasUsage =
    turns > 0 ||
    !!u.input_tokens ||
    !!u.output_tokens ||
    !!u.cache_read_tokens ||
    !!u.cache_write_tokens ||
    !!u.reasoning_tokens ||
    !!u.cost_usd;

  const queueSteer = queue ? queue.steering || [] : sessionState?.steering || [];
  const queueFollow = queue ? queue.followup || [] : sessionState?.followup || [];
  const queueItems: QueuedPrompt[] = [...queueSteer, ...queueFollow];

  const planItems = plan || [];
  const planTotal = planItems.length;
  const planDone = planItems.filter((p) => planKey(p.status) === "completed").length;
  const planPct = planTotal > 0 ? Math.round((planDone / planTotal) * 100) : 0;

  const sessionFiles: FileDiffType[] = changes?.sessionChanges ?? [];
  const totals = sessionFiles.reduce(
    (acc, f) => ({ add: acc.add + (f.additions || 0), del: acc.del + (f.deletions || 0) }),
    { add: 0, del: 0 },
  );

  const provider = session.provider || sessionState?.provider || "";
  const model = session.model || sessionState?.model || "";
  const permissionMode = session.permission_mode || sessionState?.mode || "auto";
  const loadingInitial = loading && !usage && !changes && !error;
  const showBlockingError = !!error && !usage && !changes;

  return (
    <div className="ctx-root">
      <PanelToolbar
        icon={<Layers size={14} />}
        title="会话上下文"
        sub={relativeTime(session.updated_at)}
      >
        <IconButton
          size="sm"
          label="刷新上下文"
          disabled={refreshing || loading}
          onClick={() => void load("refresh")}
        >
          <RefreshCw size={14} className={refreshing ? "ctx-spin" : undefined} />
        </IconButton>
      </PanelToolbar>

      {loadingInitial ? (
        <PanelLoading label="正在加载会话上下文…" />
      ) : showBlockingError ? (
        <PaneError message={error || "无法加载会话上下文"} onRetry={() => void load("refresh")} />
      ) : (
        <div className="ctx-scroll">
          {error && (
            <div className="ctx-inline-error">
              <PaneError message={error} onRetry={() => void load("refresh")} />
            </div>
          )}

          <div className="ctx-stack">
            {/* ---------------------------------------------------------- overview */}
            <section className="rp-card ctx-overview">
              <div className="ctx-overview-head">
                <h2 className="ctx-title" title={session.title || "未命名会话"}>
                  {session.title || "未命名会话"}
                </h2>
                <span className={cx("ctx-status", `is-${statusTone}`)}>
                  {isBusy ? <Spinner className="ctx-status-spin" /> : <span className="ctx-status-dot" />}
                  {isBusy ? "运行中" : interrupted ? "已中断" : "空闲"}
                </span>
              </div>

              <div className="ctx-meta-grid">
                <div className="ctx-meta-item">
                  <span className="ctx-meta-label">模型</span>
                  <span className="ctx-meta-value truncate" title={`${provider}${model ? " · " + model : ""}`}>
                    {provider && <span className="ctx-model-provider">{provider}</span>}
                    {provider && model && <span className="ctx-model-sep">/</span>}
                    {model && <span className="ctx-model-name mono">{model}</span>}
                    {!provider && !model && <span className="ctx-meta-muted">默认模型</span>}
                  </span>
                </div>
                <div className="ctx-meta-item">
                  <span className="ctx-meta-label">权限模式</span>
                  <span className="ctx-meta-value">
                    <span className="badge badge-accent ctx-mode-badge">
                      <Shield size={11} />
                      {modeLabel(permissionMode)}
                    </span>
                  </span>
                </div>
                <div className="ctx-meta-item">
                  <span className="ctx-meta-label">创建时间</span>
                  <span className="ctx-meta-value" title={session.created_at}>
                    {relativeTime(session.created_at) || "—"}
                  </span>
                </div>
                <div className="ctx-meta-item">
                  <span className="ctx-meta-label">更新时间</span>
                  <span className="ctx-meta-value" title={session.updated_at}>
                    {relativeTime(session.updated_at) || "—"}
                  </span>
                </div>
              </div>

              <div className="ctx-id-row">
                <span className="ctx-meta-label">会话 ID</span>
                <code className="ctx-id mono truncate" title={session.id}>
                  {session.id}
                </code>
                <CopyButton text={session.id} label="复制会话 ID" toastLabel="会话 ID" />
              </div>
            </section>

            {/* -------------------------------------------------------------- goal */}
            {effectiveGoal && (
              <section className="rp-card ctx-section">
                <SectionHead
                  icon={<Target size={14} />}
                  title="自主目标"
                />
                <GoalCard
                  dir={dir}
                  sessionId={session.id}
                  goal={effectiveGoal}
                  variant="panel"
                  stopping={stopping}
                  onStop={onStopGoal}
                  onRefresh={() => void load("refresh")}
                  onResumeGoal={onResumeGoal}
                />
              </section>
            )}

            {/* ----------------------------------------------------- quick actions */}
            <section className="ctx-actions-grid" aria-label="快捷操作">
              <button
                type="button"
                className="ctx-action"
                disabled={!!action || isBusy}
                title={isBusy ? "请等待当前回合结束后再压缩" : "将历史记录压缩为更短的上下文"}
                onClick={() => void doCompact()}
              >
                <span className="ctx-action-icon">
                  {action === "compact" ? <Spinner /> : <Minimize2 size={15} />}
                </span>
                <span className="ctx-action-text">
                  <span className="ctx-action-label">压缩上下文</span>
                  <span className="ctx-action-hint">缩短历史记录</span>
                </span>
              </button>

              <button
                type="button"
                className="ctx-action"
                disabled={!!action}
                title="复制当前会话以探索其他方向"
                onClick={() => void doFork()}
              >
                <span className="ctx-action-icon">
                  {action === "fork" ? <Spinner /> : <GitFork size={15} />}
                </span>
                <span className="ctx-action-text">
                  <span className="ctx-action-label">分叉会话</span>
                  <span className="ctx-action-hint">复制一份继续探索</span>
                </span>
              </button>

              <button
                type="button"
                className="ctx-action"
                disabled={!!action}
                title="将此对话导出为 Markdown"
                onClick={() => void doExport("markdown")}
              >
                <span className="ctx-action-icon">
                  {action === "export-markdown" ? <Spinner /> : <FileDown size={15} />}
                </span>
                <span className="ctx-action-text">
                  <span className="ctx-action-label">导出 Markdown</span>
                  <span className="ctx-action-hint">保存 .md 文件</span>
                </span>
              </button>

              <button
                type="button"
                className="ctx-action"
                disabled={!!action}
                title="将此对话导出为 JSON"
                onClick={() => void doExport("json")}
              >
                <span className="ctx-action-icon">
                  {action === "export-json" ? <Spinner /> : <FileJson size={15} />}
                </span>
                <span className="ctx-action-text">
                  <span className="ctx-action-label">导出 JSON</span>
                  <span className="ctx-action-hint">完整对话记录</span>
                </span>
              </button>

              <button
                type="button"
                className="ctx-action ctx-action-wide"
                disabled={!!action || isBusy}
                title={isBusy ? "请等待当前回合结束后再保存检查点" : "为工作区创建快照，供稍后恢复"}
                onClick={() => void doSaveCheckpoint()}
              >
                <span className="ctx-action-icon">
                  {action === "checkpoint" ? <Spinner /> : <BookmarkPlus size={15} />}
                </span>
                <span className="ctx-action-text">
                  <span className="ctx-action-label">保存检查点</span>
                  <span className="ctx-action-hint">为工作区创建快照以便安全恢复</span>
                </span>
              </button>
            </section>

            {/* ------------------------------------------------------------- usage */}
            <section className="rp-card ctx-section">
              <SectionHead
                icon={<Gauge size={14} />}
                title="用量"
                right={
                  <span className="rp-chip">
                    {turns} {turns === 1 ? "turn" : "turns"}
                  </span>
                }
              />
              {!usage ? (
                <div className="ctx-skeleton-row">
                  <Spinner />
                  <span>正在加载用量…</span>
                </div>
              ) : !hasUsage ? (
                <div className="ctx-empty-line">
                  尚无用量记录。首轮对话结束后会显示 Token 与费用统计。
                </div>
              ) : (
                <div className="ctx-usage-grid">
                  <div className="ctx-stat">
                    <span className="ctx-stat-label">输入</span>
                    <span className="ctx-stat-value mono">{formatNumber(u.input_tokens)}</span>
                  </div>
                  <div className="ctx-stat">
                    <span className="ctx-stat-label">输出</span>
                    <span className="ctx-stat-value mono">{formatNumber(u.output_tokens)}</span>
                  </div>
                  <div className="ctx-stat ctx-stat-accent">
                    <span className="ctx-stat-label">费用</span>
                    <span className="ctx-stat-value mono">{formatCost(u.cost_usd)}</span>
                  </div>
                  <div className="ctx-stat">
                    <span className="ctx-stat-label">缓存读取</span>
                    <span className="ctx-stat-value mono">{formatNumber(u.cache_read_tokens)}</span>
                  </div>
                  <div className="ctx-stat">
                    <span className="ctx-stat-label">缓存写入</span>
                    <span className="ctx-stat-value mono">{formatNumber(u.cache_write_tokens)}</span>
                  </div>
                  <div className="ctx-stat">
                    <span className="ctx-stat-label">推理</span>
                    <span className="ctx-stat-value mono">{formatNumber(u.reasoning_tokens)}</span>
                  </div>
                </div>
              )}
            </section>

            {/* -------------------------------------------------------------- plan */}
            <section className="rp-card ctx-section">
              <SectionHead
                icon={<ListChecks size={14} />}
                title="计划"
                right={
                  <div className="ctx-plan-actions">
                    {planTotal > 0 && (
                      <span className="ctx-plan-count mono">
                        {planDone} / {planTotal}
                      </span>
                    )}
                    {planTotal > 0 && (
                      <Button size="sm" variant="ghost" disabled={planBusy} title="导出计划为 Markdown" onClick={() => void exportPlan()}>
                        {planBusy ? <Spinner /> : <FileDown size={13} />}
                        导出
                      </Button>
                    )}
                    {onPlanChange && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={isBusy || planTotal === 0}
                        title="编辑计划步骤"
                        onClick={startEditPlan}
                      >
                        <Pencil size={13} />
                        编辑
                      </Button>
                    )}
                  </div>
                }
              />
              {planTotal === 0 ? (
                <div className="ctx-empty-line">
                  当智能体规划多步骤任务时，步骤清单会显示在这里。
                </div>
              ) : (
                <>
                  <div
                    className="ctx-progress"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={planTotal}
                    aria-valuenow={planDone}
                    aria-label="计划进度"
                  >
                    <span
                      className={cx("ctx-progress-bar", planDone === planTotal && "is-complete")}
                      style={{ width: `${planPct}%` }}
                    />
                  </div>
                  <ul className="ctx-plan-list">
                    {planItems.map((item, idx) => {
                      const k = planKey(item.status);
                      return (
                        <li key={item.id || idx} className={cx("ctx-plan-item", `is-${k}`)}>
                          <span className="ctx-plan-icon">
                            <PlanStatusIcon k={k} />
                          </span>
                          <span className="ctx-plan-title">{item.title || "未命名步骤"}</span>
                          {k === "in_progress" && <span className="ctx-plan-tag">进行中</span>}
                          {k === "failed" && <span className="ctx-plan-tag">失败</span>}
                          {k === "skipped" && <span className="ctx-plan-tag">已跳过</span>}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
              {planTotal > 0 && onApprovePlan && (permissionMode || "auto") === "plan" && (
                <div className="ctx-plan-approve-row">
                  <span className="ctx-plan-approve-hint">在计划模式下审批后自动切回自动模式并开始实现。</span>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={isBusy || planBusy}
                    onClick={() => void approvePlanFromPanel()}
                  >
                    {planBusy ? <Spinner /> : <CheckCircle2 size={13} />}
                    批准并开始实现
                  </Button>
                </div>
              )}
            </section>

            {/* ------------------------------------------------------------- queue */}
            <section className="rp-card ctx-section">
              <SectionHead
                icon={<Clock size={14} />}
                title="队列"
                right={
                  queueItems.length > 1 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ctx-clear-btn"
                      disabled={!!queueBusy}
                      onClick={() => void clearQueue()}
                    >
                      {queueBusy === "__clear__" ? <Spinner /> : <Trash2 size={13} />}
                      清空
                    </Button>
                  ) : queueItems.length > 0 ? (
                    <span className="rp-chip">{queueItems.length}</span>
                  ) : undefined
                }
              />
              {queueItems.length === 0 ? (
                <div className="ctx-empty-line">
                  队列为空。智能体工作期间，插话与后续消息会在这里等待。
                </div>
              ) : (
                <ul className="ctx-queue-list">
                  {queueItems.map((item, idx) => (
                    <li key={item.id || idx} className="ctx-queue-item">
                      <span className={cx("ctx-queue-kind", item.kind === "steer" ? "is-steer" : "is-queued")}>
                        {item.kind === "steer" ? "插话" : "已排队"}
                      </span>
                      <span className="ctx-queue-text selectable">{item.text}</span>
                      <IconButton
                        size="sm"
                        label="撤回提示"
                        className="ctx-queue-x"
                        disabled={!!queueBusy}
                        onClick={() => void withdrawItem(item)}
                      >
                        {queueBusy === item.id ? <Spinner /> : <X size={13} />}
                      </IconButton>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* ------------------------------------------------------ files changed */}
            <section className="rp-card ctx-section">
              <SectionHead
                icon={<FileDiff size={14} />}
                title="已更改文件"
                right={
                  sessionFiles.length > 0 ? (
                    <div className="ctx-files-summary">
                      <DiffStat additions={totals.add} deletions={totals.del} />
                      <span className="rp-chip">
                        {sessionFiles.length} 个文件
                      </span>
                    </div>
                  ) : undefined
                }
              />
              {!changes ? (
                <div className="ctx-skeleton-row">
                  <Spinner />
                  <span>正在加载更改…</span>
                </div>
              ) : sessionFiles.length === 0 ? (
                <div className="ctx-empty-line">
                  此会话尚未更改任何文件。智能体所做的编辑会汇总在这里。
                </div>
              ) : (
                <>
                  <ul className="ctx-files-list">
                    {sessionFiles.slice(0, 6).map((f, idx) => {
                      const meta = changeStatusMeta(f.status);
                      const folder = dirname(f.path);
                      return (
                        <li key={`${f.path}-${idx}`} className="ctx-file-row">
                          <span className={cx("chg-st", `is-${meta.key}`)} title={meta.label}>
                            {meta.letter}
                          </span>
                          <span className="ctx-file-name truncate" title={f.path}>
                            <span className="ctx-file-base">{basename(f.path)}</span>
                            {folder && <span className="ctx-file-dir">{folder}</span>}
                          </span>
                          <DiffStat additions={f.additions} deletions={f.deletions} />
                        </li>
                      );
                    })}
                  </ul>
                  {sessionFiles.length > 6 && (
                    <div className="ctx-more-files">
                      还有 {sessionFiles.length - 6} 个文件 — 请在“变更”页签中查看
                    </div>
                  )}
                </>
              )}
            </section>

            {/* ------------------------------------------------------- checkpoints */}
            <section className="rp-card ctx-section">
              <SectionHead
                icon={<Bookmark size={14} />}
                title="检查点"
                right={
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!!action || isBusy}
                    title={isBusy ? "请等待当前回合结束后再保存检查点" : "保存检查点"}
                    onClick={() => void doSaveCheckpoint()}
                  >
                    {action === "checkpoint" ? <Spinner /> : <Plus size={13} />}
                    保存
                  </Button>
                }
              />
              {checkpoints.length === 0 ? (
                <div className="ctx-empty-line">
                  工作区的安全快照。进行高风险修改前保存一个，之后可以恢复文件。
                </div>
              ) : (
                <ul className="ctx-cp-list">
                  {checkpoints.map((cp) => (
                    <li key={cp.id} className="ctx-cp-item">
                      <span className="ctx-cp-dot" />
                      <div className="ctx-cp-main">
                        <span className="ctx-cp-label truncate" title={cp.prompt || "检查点"}>
                          {cp.prompt || "检查点"}
                        </span>
                        <span className="ctx-cp-meta">
                          {relativeTime(cp.at) || "刚刚"}
                          {cp.sha ? ` · ${cp.sha.slice(0, 7)}` : ""}
                        </span>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={cpPreviewId === cp.id || cpModalBusy}
                        onClick={() => void openCheckpoint(cp)}
                      >
                        {cpPreviewId === cp.id ? <Spinner /> : <RotateCcw size={13} />}
                        恢复
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {messages.length > 0 && (
              <div className="ctx-footnote">
                历史记录共 {messages.length} 条消息
                {sessionState?.thinking_level ? ` · 思考强度 ${sessionState.thinking_level}` : ""}
              </div>
            )}
          </div>
        </div>
      )}

      <Modal
        open={!!cpModal}
        onClose={() => {
          if (!cpModalBusy) setCpModal(null);
        }}
        title="恢复检查点"
        subtitle={
          cpModal
            ? `${cpModal.checkpoint.prompt || "检查点"} · ${relativeTime(cpModal.checkpoint.at) || "刚刚"}`
            : undefined
        }
        icon={<Bookmark size={16} />}
        size="lg"
        footer={
          <>
            <Button variant="ghost" disabled={cpModalBusy} onClick={() => setCpModal(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              disabled={cpModalBusy || isBusy || !cpModal}
              onClick={() => void restoreCheckpoint()}
            >
              {cpModalBusy ? <Spinner /> : <RotateCcw size={14} />}
              恢复工作区
            </Button>
          </>
        }
      >
        {cpModal && (
          <div className="ctx-cp-modal">
            {isBusy && <Hint tone="warn">请等待当前任务结束后再恢复检查点。</Hint>}
            <Hint>
              恢复前会先保存当前工作区的安全快照。恢复操作会将工作区文件覆盖为此检查点的状态。
            </Hint>
            {cpModal.preview.partial && <Hint tone="warn">差异较大，预览仅显示部分内容。</Hint>}
            {cpModal.preview.patch ? (
              <DiffView patch={cpModal.preview.patch} className="ctx-cp-diff" />
            ) : (
              <div className="ctx-empty-line ctx-cp-nochange">
                此检查点与当前工作区之间没有文件差异。
              </div>
            )}
            <div className="ctx-cp-rev">
              快照版本{" "}
              <code className="mono">{cpModal.preview.revision ? cpModal.preview.revision.slice(0, 12) : "—"}</code>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={planDraft !== null}
        onClose={() => setPlanDraft(null)}
        title="编辑计划"
        subtitle="修改步骤标题与状态，或将计划发回给智能体开始实现。"
        icon={<ListChecks size={16} />}
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setPlanDraft(null)}>
              取消
            </Button>
            {(permissionMode || "auto") === "plan" && onApprovePlan && (
              <Button
                variant="soft"
                disabled={planBusy || isBusy || !planDraft?.some((p) => p.title.trim())}
                onClick={() => void approvePlanFromPanel()}
              >
                <CheckCircle2 size={13} /> 批准并实现
              </Button>
            )}
            <Button variant="primary" onClick={savePlanEdits}>
              保存计划
            </Button>
          </>
        }
      >
        {planDraft && (
          <div className="ctx-plan-editor">
            <div className="ctx-plan-edit-list">
              {planDraft.map((item, idx) => (
                <div key={item.id || idx} className="ctx-plan-edit-row">
                  <span className="ctx-plan-edit-no mono">{idx + 1}</span>
                  <input
                    className="input input-sm"
                    value={item.title}
                    placeholder="步骤标题"
                    onChange={(e) =>
                      setPlanDraft((prev) => (prev ? prev.map((p, i) => (i === idx ? { ...p, title: e.target.value } : p)) : prev))
                    }
                  />
                  <select
                    className="select select-sm ctx-plan-edit-status"
                    value={planKey(item.status)}
                    onChange={(e) =>
                      setPlanDraft((prev) =>
                        prev
                          ? prev.map((p, i) =>
                              i === idx
                                ? {
                                    ...p,
                                    status:
                                      e.target.value === "completed"
                                        ? "completed"
                                        : e.target.value === "in_progress"
                                          ? "in_progress"
                                          : e.target.value === "failed"
                                            ? "failed"
                                            : e.target.value === "skipped"
                                              ? "skipped"
                                              : "pending",
                                  }
                                : p,
                            )
                          : prev,
                      )
                    }
                  >
                    <option value="pending">待办</option>
                    <option value="in_progress">进行中</option>
                    <option value="completed">已完成</option>
                    <option value="failed">失败</option>
                    <option value="skipped">已跳过</option>
                  </select>
                  <IconButton
                    size="sm"
                    label="删除步骤"
                    danger
                    onClick={() => setPlanDraft((prev) => (prev ? prev.filter((_, i) => i !== idx) : prev))}
                  >
                    <Trash2 size={13} />
                  </IconButton>
                </div>
              ))}
            </div>
            <Button
              size="sm"
              variant="soft"
              onClick={() => setPlanDraft((prev) => [...(prev || []), { id: `step-${Date.now()}`, title: "", status: "pending" }])}
            >
              <Plus size={13} /> 添加步骤
            </Button>
            {onApprovePlan && (permissionMode || "auto") === "plan" && (
              <label className="ctx-plan-note">
                <span className="ctx-meta-label">给智能体的补充说明（可选）</span>
                <textarea
                  className="textarea"
                  rows={2}
                  value={planNote}
                  onChange={(e) => setPlanNote(e.target.value)}
                  placeholder="例如：先写测试，优先处理核心路径…"
                />
              </label>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

export default ContextPanel;
