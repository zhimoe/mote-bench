import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUpRight,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  GitFork,
  History,
  Info,
  Loader2,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  X,
  XCircle,
} from "lucide-react";
import { call } from "../bridge";
import {
  clockTime,
  cx,
  formatCost,
  formatDuration,
  formatNumber,
} from "../lib/format";
import {
  buildTimeline,
  findSessionTitle,
  type DisplayTool,
  type RuntimeState,
  type TimelineEntry,
  type TurnDisplayItem,
} from "../lib/runtime";
import { useNow } from "../lib/hooks";
import { toolActivitySummary, toolArgSummary, toolDisplayName, toolFocusPhrase } from "../lib/toolMeta";
import type {
  CustomCommandView,
  GoalRequest,
  SkillRecord,
  ModelsReport,
  PlanItem,
  PromptRequest,
  ProvidersState,
  RewindPreview,
  Session,
  WorkspaceStatus,
} from "../types";
import { Composer } from "./Composer";
import { DraftHero, MoteOrb } from "./DraftHero";
import { GoalCard } from "./GoalCard";
import { MessageAttachments } from "./AttachmentCards";
import { splitAttachments } from "../lib/attachments";
import { AskCard, ApprovalCard } from "./InteractionCards";
import { Markdown, Modal, Spinner, toast, toastError } from "./ui";
import { ToolCard } from "./ToolCard";

export interface ChatViewProps {
  tabKey: string;
  dir: string;
  session: Session | null;
  sessionId: string;
  draft: boolean;
  runtime: RuntimeState | null;
  catalog: ModelsReport | null;
  providers: ProvidersState | null;
  currentModel: { provider: string; model: string } | null;
  effort: string;
  mode: string;
  commands: CustomCommandView[];
  skills?: SkillRecord[];
  workspaceName: string;
  workspaceStatus: WorkspaceStatus | null;
  runtimeAvailable: boolean | null;
  runtimeError?: string;
  goalSupported?: boolean;
  onSend: (req: PromptRequest) => Promise<boolean>;
  onStartGoal?: (req: GoalRequest) => Promise<boolean>;
  onStop: () => void;
  onStopGoal?: () => void;
  onSelectModel: (provider: string, model: string) => void;
  onSelectEffort: (level: string) => void;
  onSelectMode: (mode: string) => void;
  onSlashAction: (action: string) => void;
  onRespondApproval: (approvalId: string, approved: boolean, always: boolean) => Promise<void>;
  onRespondAsk: (askId: string, answer: string) => Promise<void>;
  onWithdrawQueue: (itemId: string) => Promise<void>;
  onClearQueue: () => Promise<void>;
  onForked: (session: Session) => void;
  onRuntimeReload: () => void;
  onOpenSettings: (tab?: string) => void;
  onTrust: () => void;
  onOpenPanel: (tab: "context" | "changes" | "files" | "artifacts" | "agents") => void;
  injectText?: string;
  injectNonce?: number;
  onApprovePlan?: (plan: PlanItem[], note?: string) => void;
  onPlanChange?: (plan: PlanItem[]) => void;
  draftEnv?: "local" | "worktree";
  draftBaseBranch?: string;
  onSelectDraftEnv?: (env: "local" | "worktree", baseBranch?: string) => void;
  onSelectDraftBaseBranch?: (branch: string) => void;
}

function useElapsed(startedAt: number | undefined, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [active, startedAt]);
  if (!active || !startedAt) return 0;
  return Math.max(0, now - startedAt);
}

function formatElapsed(ms: number): string {
  if (ms < 60_000) {
    const s = ms / 1000;
    return s < 10 ? `${s.toFixed(1)}s` : `${Math.floor(s)}s`;
  }
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
}

function copyText(text: string) {
  navigator.clipboard?.writeText(text).then(
    () => toast("已复制到剪贴板", "success", 1800),
    () => toastError("复制到剪贴板失败"),
  );
}

/* ------------------------------------------------------------------ blocks */

function formatThoughtTime(ms: number): string {
  if (ms < 1000) return `${(ms / 1000).toFixed(1)}s`;
  return formatDuration(ms);
}

function ThinkingBlock({
  text,
  live,
  active,
  durationMs,
  startedAt,
  tools,
}: {
  text: string;
  live?: boolean;
  active?: boolean;
  durationMs?: number;
  startedAt?: number;
  tools?: DisplayTool[];
}) {
  const [open, setOpen] = useState<boolean>(() => Boolean(active));
  const toggled = useRef(false);
  const wasActive = useRef(Boolean(active));
  const bodyRef = useRef<HTMLDivElement>(null);
  const now = useNow(Boolean(active));

  useEffect(() => {
    if (!live) return;
    if (active && !wasActive.current && !toggled.current) setOpen(true);
    if (!active && wasActive.current && !toggled.current) setOpen(false);
    wasActive.current = Boolean(active);
  }, [active, live]);

  useEffect(() => {
    if (open && active && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [text, open, active]);

  const trimmed = text.trim();
  const summary = useMemo(() => (tools && tools.length ? toolActivitySummary(tools) : ""), [tools]);
  const liveMs = active
    ? startedAt
      ? Math.max(0, now - startedAt)
      : undefined
    : durationMs != null && durationMs > 0
      ? durationMs
      : undefined;
  const hasDuration = durationMs != null && durationMs > 0;
  const label = active ? "正在思考…" : hasDuration ? `思考了 ${formatThoughtTime(durationMs!)}` : "思考过程";
  const preview = trimmed.replace(/\s+/g, " ").slice(0, 160);
  const lines = trimmed ? trimmed.split("\n").length : 0;
  const chars = trimmed.length;
  return (
    <div className={cx("thinking-block", open && "open", active && "is-active")}>
      <button
        type="button"
        className="thinking-head"
        onClick={() => {
          toggled.current = true;
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        title={open ? "收起思考过程" : "展开思考过程"}
      >
        <span className={cx("thinking-icon", active && "active")}>
          {active ? <Loader2 size={14} className="spin" /> : <Brain size={14} />}
        </span>
        <span className={cx("thinking-label", active && "shimmer")}>{label}</span>
        {summary && <span className="thinking-summary">{summary}</span>}
        {!active && !open && preview && <span className="thinking-preview">{preview}</span>}
        {active && liveMs != null && <span className="thinking-live-time mono">{formatThoughtTime(liveMs)}</span>}
        <ChevronRight size={13} className="thinking-chevron" />
      </button>
      {open && (
        <div className="thinking-body" ref={bodyRef}>
          <div className="thinking-rail" />
          <div className="thinking-content">
            <div className="thinking-text selectable">
              {trimmed}
              {active && <span className="stream-caret" />}
            </div>
            {!active && chars > 0 && (
              <div className="thinking-foot">
                {lines} 行 · {chars} 字
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function UserMessage({
  entry,
  dir,
  sessionId,
  canRewind,
  onCopy,
  onFork,
  onRewind,
}: {
  entry: Extract<TimelineEntry, { type: "user" }>;
  dir: string;
  sessionId: string;
  canRewind: boolean;
  onCopy: () => void;
  onFork?: () => void;
  onRewind?: () => void;
}) {
  const steer = entry.kind === "steer";
  const { text, attachments } = splitAttachments(entry.content);
  return (
    <div className={cx("msg-user-row", steer && "is-steer")}>
      <div className="msg-user-bubble selectable">
        {steer && (
          <div className="msg-steer-tag">
            <ArrowUpRight size={12} /> 插话指令
          </div>
        )}
        {entry.images.length > 0 && (
          <div className="msg-images">
            {entry.images.map((img, i) => (
              <img key={i} src={`data:${img.mime_type};base64,${img.data}`} alt={img.name || "附件"} />
            ))}
          </div>
        )}
        {text && <div className="msg-user-text">{text}</div>}
        {attachments.length > 0 && <MessageAttachments items={attachments} dir={dir} sessionId={sessionId} />}
      </div>
      {entry.createdAt && <div className="msg-user-meta">{clockTime(entry.createdAt)}</div>}
      <div className="msg-user-actions">
        <button type="button" className="icon-btn sm" title="复制消息" aria-label="复制消息" onClick={onCopy}>
          <Copy size={13} />
        </button>
        {onFork && (
          <button type="button" className="icon-btn sm" title="从此处分叉会话" aria-label="从此处分叉会话" onClick={onFork}>
            <GitFork size={13} />
          </button>
        )}
        {canRewind && onRewind && (
          <button type="button" className="icon-btn sm" title="将文件回退到此处" aria-label="回退文件到此处" onClick={onRewind}>
            <RotateCcw size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

interface SavedMemoryPill {
  id: string;
  scope: "project" | "user";
  text: string;
  importance: number;
  category: string;
}

const SAVED_MEMORY_RE =
  /^Saved (project|personal) memory\s+(\S+)\s+(?:\[(project|user)\])?\[(high|medium|low)\]\[([a-z]+)\]:\s*(.+)$/i;

function extractSavedMemories(items: TurnDisplayItem[]): SavedMemoryPill[] {
  const map = new Map<string, SavedMemoryPill>();
  for (const item of items) {
    if (item.type !== "tool") continue;
    const t = item.tool;
    if (t.name !== "memory" || t.status !== "done" || t.isError) continue;
    const output = (t.content || "").trim();
    const m = SAVED_MEMORY_RE.exec(output);
    if (!m) continue;
    const [, kindWord, id, scopeTag, impStr, category, text] = m;
    const scope: "project" | "user" =
      (scopeTag || "").toLowerCase() === "project" || kindWord.toLowerCase() === "project" ? "project" : "user";
    const importance = impStr.toLowerCase() === "high" ? 3 : impStr.toLowerCase() === "low" ? 1 : 2;
    map.set(id, { id, scope, text: text.trim(), importance, category: category.toLowerCase() });
  }
  return Array.from(map.values());
}

function MemoryFeedbackStrip({ dir, memories }: { dir: string; memories: SavedMemoryPill[] }) {
  const [entries, setEntries] = useState<Record<string, { text: string; forgotten?: boolean }>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  if (memories.length === 0) return null;

  const startEdit = (mem: SavedMemoryPill) => {
    setEditingId(mem.id);
    setDraft(entries[mem.id]?.text ?? mem.text);
  };

  const commitEdit = async (mem: SavedMemoryPill) => {
    const nextText = draft.trim();
    if (!nextText || busyId) return;
    setBusyId(mem.id);
    try {
      const payload = {
        id: mem.id,
        text: nextText,
        category: mem.category,
        importance: mem.importance,
        enabled: true,
        source: "agent",
      };
      if (mem.scope === "project" && dir) {
        await call("SaveProjectMemory", dir, payload);
      } else {
        await call("SaveMemory", payload);
      }
      setEntries((prev) => ({ ...prev, [mem.id]: { text: nextText, forgotten: false } }));
      setEditingId(null);
      toast(mem.scope === "project" ? "已更新项目记忆" : "已更新个人记忆", "success", 1800);
    } catch (e) {
      toastError(e, "无法更新记忆");
    } finally {
      setBusyId(null);
    }
  };

  const forget = async (mem: SavedMemoryPill) => {
    if (busyId) return;
    setBusyId(mem.id);
    try {
      if (mem.scope === "project" && dir) {
        await call("DeleteProjectMemory", dir, mem.id);
      } else {
        await call("DeleteMemory", mem.id);
      }
      setEntries((prev) => ({ ...prev, [mem.id]: { text: prev[mem.id]?.text ?? mem.text, forgotten: true } }));
      if (editingId === mem.id) setEditingId(null);
      toast("已忘记该条记忆", "info", 1800);
    } catch (e) {
      toastError(e, "无法删除记忆");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mem-feedback-list" role="status" aria-label="已自动记住的个人记忆">
      {memories.map((mem) => {
        const state = entries[mem.id];
        const currentText = state?.text ?? mem.text;
        const forgotten = Boolean(state?.forgotten);
        const isEditing = editingId === mem.id;
        const busy = busyId === mem.id;
        return (
          <div key={mem.id} className={cx("mem-feedback-pill", forgotten && "is-forgotten")}>
            <Brain size={12} className="mem-feedback-icon" />
            {isEditing ? (
              <div className="mem-feedback-edit">
                <input
                  className="mem-feedback-input"
                  value={draft}
                  autoFocus
                  disabled={busy}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void commitEdit(mem);
                    if (e.key === "Escape") setEditingId(null);
                  }}
                />
                <button
                  type="button"
                  className="mem-feedback-btn primary"
                  disabled={busy || !draft.trim()}
                  onClick={() => void commitEdit(mem)}
                >
                  保存
                </button>
                <button
                  type="button"
                  className="mem-feedback-btn"
                  disabled={busy}
                  onClick={() => setEditingId(null)}
                >
                  取消
                </button>
              </div>
            ) : (
              <>
                <span className="mem-feedback-label">
                  {forgotten ? "已忘记：" : mem.scope === "project" ? "已记住（项目）：" : "已记住（全局）："}
                </span>
                <span className="mem-feedback-text" title={currentText}>
                  {currentText}
                </span>
                {!forgotten && (
                  <span className="mem-feedback-actions">
                    <button
                      type="button"
                      className="mem-feedback-btn"
                      disabled={busy}
                      onClick={() => startEdit(mem)}
                    >
                      修改
                    </button>
                    <button
                      type="button"
                      className="mem-feedback-btn danger"
                      disabled={busy}
                      onClick={() => void forget(mem)}
                    >
                      忘记
                    </button>
                  </span>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function AssistantTurn({
  dir,
  items,
  live,
  busy,
  isStreamingLast,
  onCopy,
  onFork,
}: {
  dir: string;
  items: TurnDisplayItem[];
  live?: boolean;
  busy?: boolean;
  isStreamingLast?: boolean;
  onCopy: () => void;
  onFork?: () => void;
}) {
  const savedMemories = useMemo(() => extractSavedMemories(items), [items]);
  if (items.length === 0) return null;
  return (
    <div className={cx("assistant-turn", live && "live")}>
      <div className="assistant-avatar">
        <MoteOrb size={26} />
      </div>
      <div className="assistant-main">
        <div className="assistant-head">
          <span className="assistant-name">Mote</span>
        </div>
        <div className="assistant-items">
          {items.map((item, i) => {
            const isLast = i === items.length - 1;
            if (item.type === "thinking") {
              const relatedTools: DisplayTool[] = [];
              for (let j = i + 1; j < items.length; j++) {
                const next = items[j];
                if (next.type === "thinking") break;
                if (next.type === "tool") relatedTools.push(next.tool);
              }
              return (
                <ThinkingBlock
                  key={i}
                  text={item.text}
                  live={live}
                  active={Boolean(busy && isLast)}
                  durationMs={item.durationMs}
                  startedAt={item.startedAt}
                  tools={relatedTools}
                />
              );
            }
            if (item.type === "text") {
              return (
                <div key={i} className="assistant-text">
                  <Markdown text={item.text} />
                  {live && busy && isLast && isStreamingLast && <span className="stream-caret" />}
                </div>
              );
            }
            if (item.type === "tool") {
              return <ToolCard key={`${item.tool.callId}-${i}`} tool={item.tool} live={live} />;
            }
            return null;
          })}
        </div>
        {savedMemories.length > 0 && <MemoryFeedbackStrip dir={dir} memories={savedMemories} />}
        {(!live || !busy) && (
          <div className="assistant-actions">
            <button type="button" className="assistant-action-btn" onClick={onCopy}>
              <Copy size={13} /> 复制
            </button>
            {onFork && (
              <button type="button" className="assistant-action-btn" onClick={onFork}>
                <GitFork size={13} /> 分叉
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function PlanStrip({
  plan,
  onApprove,
  busy,
}: {
  plan: PlanItem[];
  onApprove?: () => void;
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!plan.length) return null;
  const done = plan.filter((p) => p.status === "completed").length;
  const current = plan.find((p) => p.status === "in_progress") || plan.find((p) => p.status === "pending" || p.status === "failed");
  const pct = Math.round((done / plan.length) * 100);
  return (
    <div className={cx("plan-strip", open && "open")}>
      <div className="plan-strip-row">
      <button type="button" className="plan-strip-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="plan-strip-badge">
          <CheckCircle2 size={14} />
        </span>
        <span className="plan-strip-title">计划</span>
        <span className="plan-strip-current truncate">{current ? current.title : "所有步骤已完成"}</span>
        <span className="plan-strip-count mono">
          {done}/{plan.length}
        </span>
        <span className="plan-strip-bar">
          <span className="plan-strip-bar-fill" style={{ width: `${pct}%` }} />
        </span>
        <ChevronDown size={14} className="plan-strip-chevron" />
      </button>
      {onApprove && (
        <button
          type="button"
          className="plan-strip-approve"
          disabled={busy}
          title={busy ? "请等待当前回合结束后再开始实现" : "批准该计划并切换到自动模式开始实现"}
          onClick={onApprove}
        >
          <CheckCircle2 size={13} /> 批准并实现
        </button>
      )}
      </div>
      {open && (
        <div className="plan-strip-body">
          {plan.map((step, i) => {
            const icon =
              step.status === "completed" ? (
                <CheckCircle2 size={15} className="plan-ic done" />
              ) : step.status === "in_progress" ? (
                <Loader2 size={15} className="plan-ic active spin" />
              ) : step.status === "failed" ? (
                <XCircle size={15} className="plan-ic failed" />
              ) : step.status === "skipped" ? (
                <SkipForward size={15} className="plan-ic skipped" />
              ) : (
                <Circle size={15} className="plan-ic pending" />
              );
            return (
              <div key={step.id || i} className={cx("plan-step", `status-${step.status}`)}>
                <span className="plan-step-icon">{icon}</span>
                <span className="plan-step-title">{step.title}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function stopReasonLabel(reason: string): string {
  switch (reason) {
    case "end_turn":
      return "已完成";
    case "max_tokens":
      return "达到最大长度";
    case "interrupted":
      return "已中断";
    case "error":
      return "出错";
    case "stop_sequence":
      return "命中停止词";
    default:
      return reason.replace(/_/g, " ");
  }
}

/* ------------------------------------------------------------------ main */

export function ChatView(props: ChatViewProps) {
  const {
    dir,
    session,
    sessionId,
    draft,
    runtime: rt,
    catalog,
    providers,
    currentModel,
    effort,
    mode,
    commands,
    skills,
    workspaceName,
    workspaceStatus,
    runtimeAvailable,
    runtimeError,
    goalSupported,
    tabKey,
    onSend,
    onStartGoal,
    onStop,
    onStopGoal,
    onSelectModel,
    onSelectEffort,
    onSelectMode,
    onSlashAction,
    onRespondApproval,
    onRespondAsk,
    onWithdrawQueue,
    onClearQueue,
    onForked,
    onRuntimeReload,
    onOpenSettings,
    onTrust,
    onOpenPanel,
    injectText,
    injectNonce,
    onApprovePlan,
    onPlanChange: _onPlanChange,
    draftEnv,
    draftBaseBranch,
    onSelectDraftEnv,
    onSelectDraftBaseBranch,
  } = props;

  const [prefill, setPrefill] = useState("");
  const [prefillNonce, setPrefillNonce] = useState(0);
  const [rewind, setRewind] = useState<{ messageId: string; preview: RewindPreview } | null>(null);
  const [rewinding, setRewinding] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const forceScroll = useRef(true);
  const nearBottom = useRef(true);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const prevSessionKey = useRef<string>("");

  const busy = Boolean(rt?.busy || rt?.goal?.status === "running");
  const elapsed = useElapsed(rt?.startedAt, busy);

  const timeline = useMemo(() => buildTimeline(rt?.messages || []), [rt?.messages]);
  const pendingUsers = useMemo<TimelineEntry[]>(
    () =>
      (rt?.pendingUser || []).map((m) => ({
        type: "user" as const,
        id: m.id,
        content: m.content || "",
        images: m.images || [],
        createdAt: m.created_at || "",
        messageId: m.id,
      })),
    [rt?.pendingUser],
  );

  const liveItems = useMemo(() => rt?.segments || [], [rt?.segments]);
  const liveStatus = useMemo(() => {
    if (!busy) return null;
    const approvals = rt?.approvals || [];
    if (approvals.length > 0) {
      return { phrase: "等待你的审批", detail: toolDisplayName(approvals[0].toolName || "工具"), waiting: true };
    }
    const asks = rt?.asks || [];
    if (asks.length > 0) {
      return { phrase: "等待你的回答", detail: "", waiting: true };
    }
    const segs = liveItems;
    const last = segs[segs.length - 1];
    if (!last) return { phrase: "正在等待模型响应…", detail: "", waiting: false };
    if (last.kind === "thinking") return { phrase: "正在思考…", detail: "", waiting: false };
    if (last.kind === "text") return { phrase: "正在生成回复…", detail: "", waiting: false };
    if (last.kind === "tool") {
      if (last.tool.status === "running") {
        return {
          phrase: toolFocusPhrase(last.tool.name),
          detail: toolArgSummary(last.tool.name, last.tool.args),
          waiting: false,
        };
      }
      return { phrase: "正在思考下一步…", detail: "", waiting: false };
    }
    if (last.kind === "error") return { phrase: "处理出错", detail: "", waiting: false };
    return { phrase: "正在处理…", detail: "", waiting: false };
  }, [busy, liveItems, rt?.approvals, rt?.asks]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    nearBottom.current = true;
    setShowScrollBtn(false);
  }, []);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottom.current = dist < 150;
    setShowScrollBtn(dist > 220);
  };

  // On session change reset scroll.
  useEffect(() => {
    if (prevSessionKey.current !== tabKey) {
      prevSessionKey.current = tabKey;
      forceScroll.current = true;
    }
  }, [tabKey]);

  // Auto-follow when content changes and user is near the bottom.
  useEffect(() => {
    if (!rt?.loaded) return;
    if (nearBottom.current || forceScroll.current) {
      const id = requestAnimationFrame(() => {
        scrollToBottom(false);
        forceScroll.current = false;
      });
      return () => cancelAnimationFrame(id);
    }
  }, [
    rt?.messages.length,
    rt?.pendingUser.length,
    rt?.segments,
    rt?.busy,
    rt?.approvals.length,
    rt?.asks.length,
    rt?.plan,
    rt?.loaded,
    scrollToBottom,
  ]);

  const handleCopy = (text: string) => copyText(text);

  const handleFork = async (messageId: string) => {
    if (!sessionId) return;
    try {
      const forked = await call("Fork", dir, sessionId, messageId, "");
      toast("会话已分叉", "success");
      onForked(forked);
    } catch (e) {
      toastError(e);
    }
  };

  const openRewind = async (messageId: string) => {
    if (!sessionId) return;
    try {
      const preview = await call("RewindPreview", dir, sessionId, messageId);
      setRewind({ messageId, preview });
    } catch (e) {
      toastError(e);
    }
  };

  const confirmRewind = async () => {
    if (!rewind || !sessionId) return;
    setRewinding(true);
    try {
      const result = await call("Rewind", dir, sessionId, rewind.messageId);
      toast(`回退完成 — 已恢复 ${result.restored_files} 个文件`, "success");
      setRewind(null);
      onRuntimeReload();
    } catch (e) {
      toastError(e);
    } finally {
      setRewinding(false);
    }
  };

  const composer = (
    <Composer
      draftId={tabKey}
      dir={dir}
      sessionId={sessionId}
      busy={busy}
      stopping={rt?.stopping}
      catalog={catalog}
      providers={providers}
      currentModel={currentModel}
      effort={effort}
      mode={mode}
      commands={commands}
      skills={skills}
      autoFocus={draft}
      prefill={prefill}
      prefillNonce={prefillNonce}
      hero={draft}
      usage={rt?.usage || rt?.streamingUsage || null}
      contextTokens={rt?.lastStepInput || rt?.usage?.input_tokens || undefined}
      injectText={injectText}
      injectNonce={injectNonce}
      draftEnv={draftEnv}
      draftBaseBranch={draftBaseBranch}
      goalSupported={goalSupported}
      onSelectDraftEnv={onSelectDraftEnv}
      onSelectDraftBaseBranch={onSelectDraftBaseBranch}
      onSend={async (req) => {
        forceScroll.current = true;
        return onSend(req);
      }}
      onStartGoal={
        onStartGoal
          ? async (req) => {
              forceScroll.current = true;
              return onStartGoal(req);
            }
          : undefined
      }
      onStop={onStop}
      onSelectModel={onSelectModel}
      onSelectEffort={onSelectEffort}
      onSelectMode={onSelectMode}
      onSlashAction={onSlashAction}
      onOpenProviders={() => onOpenSettings("providers")}
    />
  );

  /* ------------------------------ draft tab ------------------------------ */
  if (draft || !sessionId) {
    return (
      <div className="chat chat-draft">
        <div className="chat-scroll">
          <div className="chat-draft-inner">
            {runtimeAvailable === false && (
              <div className="chat-banner error" style={{ marginBottom: 14 }}>
                <AlertTriangle size={15} />
                <div>
                  <strong>Mote 运行时不可用</strong>
                  <span>{runtimeError || "无法启动 Mote 可执行文件，请打开 设置 → 关于与诊断。"}</span>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => onOpenSettings("about")}>
                  详情
                </button>
              </div>
            )}
            <DraftHero
              workspaceName={workspaceName}
              workspaceStatus={workspaceStatus}
              onTrust={onTrust}
              onPickSuggestion={(prompt) => {
                setPrefill(prompt);
                setPrefillNonce((n) => n + 1);
              }}
            />
            <div className="draft-composer">{composer}</div>
          </div>
        </div>
      </div>
    );
  }

  if (!rt || (rt.loading && !rt.loaded)) {
    return (
      <div className="chat chat-centered">
        <div className="chat-loading">
          <Spinner />
          <span>正在加载会话…</span>
        </div>
      </div>
    );
  }

  if (!rt.loaded && rt.error) {
    return (
      <div className="chat chat-centered">
        <div className="chat-error-card">
          <div className="chat-error-icon">
            <AlertTriangle size={22} />
          </div>
          <strong>无法打开此会话</strong>
          <p selectable-style="true">{rt.error}</p>
          <div className="row" style={{ justifyContent: "center", marginTop: 6 }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={onRuntimeReload}>
              <RotateCcw size={14} /> 重试
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenSettings("about")}>
              诊断
            </button>
          </div>
        </div>
      </div>
    );
  }

  const needsTrust = Boolean(workspaceStatus?.projectConfig && !workspaceStatus?.trusted);
  const sessionTitle = session?.title || findSessionTitle([], sessionId);
  const isEmpty = timeline.length === 0 && pendingUsers.length === 0 && (rt.segments || []).length === 0 && !busy;
  const queueItems = [...(rt.queue.steering || []), ...(rt.queue.followup || [])].map((item) => {
    const { text, attachments } = splitAttachments(item.text);
    const names = [...attachments, ...(item.images || [])].map((file) => file.name || "图片");
    return { ...item, label: [text, ...names].filter(Boolean).join(" · ") };
  });

  return (
    <div className="chat">
      {rt.goal && (
        <div className="chat-goal-dock">
          <GoalCard
            dir={dir}
            sessionId={sessionId}
            goal={rt.goal}
            variant="banner"
            stopping={rt.stopping}
            onStop={onStopGoal || onStop}
            onOpenChanges={() => onOpenPanel("changes")}
            onResumeGoal={onStartGoal ? (req) => void onStartGoal(req) : undefined}
          />
        </div>
      )}
      <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
        <div className="chat-inner">
          {runtimeAvailable === false && (
            <div className="chat-banner error">
              <AlertTriangle size={15} />
              <div>
                <strong>Mote 运行时不可用</strong>
                <span>{runtimeError || "无法启动运行时，请检查 设置 → 关于。"}</span>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => onOpenSettings("about")}>
                详情
              </button>
            </div>
          )}
          {needsTrust && (
            <div className="trust-banner compact">
              <span className="trust-banner-icon">
                <ShieldAlert size={16} />
              </span>
              <div className="trust-banner-text">
                <strong>工作区未受信任</strong>
                <span>项目规则、技能、MCP 服务器与插件已禁用。</span>
              </div>
              <button type="button" className="btn btn-sm btn-soft" onClick={onTrust}>
                信任
              </button>
            </div>
          )}

          {timeline.map((entry) => {
            if (entry.type === "user") {
              return (
                <UserMessage
                  key={entry.id}
                  entry={entry}
                  dir={dir}
                  sessionId={sessionId}
                  canRewind={Boolean(entry.messageId && !entry.messageId.startsWith("optimistic"))}
                  onCopy={() => handleCopy(splitAttachments(entry.content).text)}
                  onFork={entry.messageId && !entry.messageId.startsWith("optimistic") ? () => void handleFork(entry.messageId) : undefined}
                  onRewind={entry.messageId && !entry.messageId.startsWith("optimistic") ? () => void openRewind(entry.messageId) : undefined}
                />
              );
            }
            if (entry.type === "assistant") {
              const textParts = entry.items.filter((it) => it.type === "text").map((it) => (it as { text: string }).text);
              return (
                <AssistantTurn
                  key={entry.id}
                  dir={dir}
                  items={entry.items}
                  onCopy={() => handleCopy(textParts.join("\n\n"))}
                  onFork={entry.messageId ? () => void handleFork(entry.messageId!) : undefined}
                />
              );
            }
            if (entry.type === "compaction") {
              return (
                <div key={entry.id} className="chat-divider">
                  <span className="chat-divider-line" />
                  <span className="chat-divider-label">
                    <History size={12} /> {entry.text || "上下文已压缩"}
                  </span>
                  <span className="chat-divider-line" />
                </div>
              );
            }
            return (
              <div key={entry.id} className="chat-notice-row">
                <Info size={13} /> {entry.text}
              </div>
            );
          })}

          {pendingUsers.map((entry) =>
            entry.type === "user" ? (
              <UserMessage
                key={entry.id}
                entry={entry}
                dir={dir}
                sessionId={sessionId}
                canRewind={false}
                onCopy={() => handleCopy(splitAttachments(entry.content).text)}
              />
            ) : null,
          )}

          {(rt.segments.length > 0 || busy) && (
            <div className="assistant-turn live">
              <div className="assistant-avatar">
                <MoteOrb size={26} />
              </div>
              <div className="assistant-main">
                <div className="assistant-head">
                  <span className="assistant-name">Mote</span>
                  {busy && (
                    <span className="assistant-live-badge">
                      <span className="pulse-dot" /> 实时
                    </span>
                  )}
                </div>
                <div className="assistant-items">
                  {rt.segments.map((seg, i) => {
                    const isLast = i === rt.segments.length - 1;
                    switch (seg.kind) {
                      case "thinking": {
                        const relatedTools: DisplayTool[] = [];
                        for (let j = i + 1; j < rt.segments.length; j++) {
                          const next = rt.segments[j];
                          if (next.kind === "thinking") break;
                          if (next.kind === "tool") {
                            relatedTools.push({
                              callId: next.tool.callId,
                              name: next.tool.name,
                              args: next.tool.args,
                              risk: next.tool.risk,
                              status: next.tool.status,
                              content: next.tool.content ?? (next.tool.output || undefined),
                              isError: next.tool.isError,
                              durationMs: next.tool.durationMs,
                              exitCode: next.tool.exitCode,
                              timedOut: next.tool.timedOut,
                              statusText: next.tool.statusText,
                              startedAt: next.tool.startedAt,
                            });
                          }
                        }
                        return (
                          <ThinkingBlock
                            key={i}
                            text={seg.text}
                            live
                            active={Boolean(busy && isLast)}
                            durationMs={seg.durationMs}
                            startedAt={seg.startedAt}
                            tools={relatedTools}
                          />
                        );
                      }
                      case "text":
                        return (
                          <div key={i} className="assistant-text">
                            <Markdown text={seg.text} />
                            {busy && isLast && <span className="stream-caret" />}
                          </div>
                        );
                      case "tool":
                        return <ToolCard key={`${seg.tool.callId}-${i}`} tool={{
                          callId: seg.tool.callId,
                          name: seg.tool.name,
                          args: seg.tool.args,
                          risk: seg.tool.risk,
                          status: seg.tool.status,
                          content: seg.tool.content ?? (seg.tool.output || undefined),
                          isError: seg.tool.isError,
                          durationMs: seg.tool.durationMs,
                          exitCode: seg.tool.exitCode,
                          timedOut: seg.tool.timedOut,
                          statusText: seg.tool.statusText,
                          startedAt: seg.tool.startedAt,
                        }} live />;
                      case "error":
                        return (
                          <div key={i} className="live-error">
                            <AlertTriangle size={15} />
                            <div className="selectable">{seg.text}</div>
                          </div>
                        );
                      case "notice":
                        return (
                          <div key={i} className="chat-notice-row">
                            <Info size={13} /> {seg.text}
                          </div>
                        );
                      case "steer":
                        return (
                          <div key={i} className="steer-event">
                            <ArrowUpRight size={13} /> <span className="steer-event-label">插话</span>
                            <span className="selectable">{seg.text}</span>
                          </div>
                        );
                      default:
                        return null;
                    }
                  })}
                </div>
                {busy && liveStatus && (
                  <div className={cx("turn-live-status", liveStatus.waiting && "is-waiting")}>
                    {liveStatus.waiting ? <ShieldAlert size={13} /> : <span className="spinner" style={{ width: 13, height: 13 }} />}
                    <span className="turn-live-phrase">{liveStatus.phrase}</span>
                    {liveStatus.detail && (
                      <span className="turn-live-detail mono truncate" title={liveStatus.detail}>
                        {liveStatus.detail}
                      </span>
                    )}
                    <span className="turn-live-dot">·</span>
                    <span className="mono">{formatElapsed(elapsed)}</span>
                  </div>
                )}
                {!busy && rt.segments.length > 0 && (
                  <div className="turn-summary">
                    {rt.lastStopReason && (
                      <span className={cx("badge", rt.lastStopReason === "error" ? "badge-red" : "badge-plain")}>
                        {stopReasonLabel(rt.lastStopReason)}
                      </span>
                    )}
                    {rt.lastSteps != null && rt.lastSteps > 0 && <span className="turn-summary-item">{rt.lastSteps} 步</span>}
                    {rt.lastDurationMs != null && <span className="turn-summary-item mono">{formatDuration(rt.lastDurationMs)}</span>}
                    {rt.usage && (
                      <>
                        <span className="turn-summary-item mono">
                          ↑ {formatNumber(rt.usage.input_tokens)} ↓ {formatNumber(rt.usage.output_tokens)}
                        </span>
                        {Boolean(rt.usage.cost_usd) && <span className="turn-summary-item mono">{formatCost(rt.usage.cost_usd)}</span>}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {rt.interrupted && !busy && (
            <div className="chat-banner warn">
              <AlertTriangle size={15} />
              <div>
                <strong>上一回合已中断</strong>
                <span>发送后续消息以继续。已应用的更改可能需要审查。</span>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => onOpenPanel("changes")}>
                查看更改
              </button>
            </div>
          )}

          {isEmpty && (
            <div className="chat-empty">
              <MoteOrb size={38} />
              <strong>{sessionTitle === "New Session" ? "准备就绪" : sessionTitle}</strong>
              <p>发送一个任务即可开始会话。使用 @ 引用文件，使用 / 调用命令。</p>
              <div className="chat-empty-chips">
                {["总结此仓库", "查找并修复失败的测试", "审查未提交的更改"].map((text) => (
                  <button
                    key={text}
                    type="button"
                    className="chat-empty-chip"
                    onClick={() =>
                      void onSend({
                        text:
                          text === "总结此仓库"
                            ? "探索此工作区，并用确切的文件路径总结它的架构、入口与约定。"
                            : text === "查找并修复失败的测试"
                              ? "运行测试套件，找出失败的根本原因，并用最小的修改修复它们。"
                              : "审查当前未提交的更改，找出缺陷、风险与缺失的测试。不要修改任何文件。",
                      })
                    }
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        {showScrollBtn && (
          <button type="button" className="scroll-bottom-btn" onClick={() => scrollToBottom(true)} aria-label="滚动到底部">
            <ArrowDown size={16} />
          </button>
        )}
      </div>

      <div className="chat-dock">
        <div className="chat-dock-inner">
          {rt.plan.length > 0 && (
            <PlanStrip
              plan={rt.plan}
              busy={busy}
              onApprove={onApprovePlan && (mode || "auto") === "plan" ? () => onApprovePlan(rt.plan) : undefined}
            />
          )}
          {queueItems.length > 0 && (
            <div className="queue-tray">
              <div className="queue-head">
                <span className="queue-title">
                  {rt.busy ? "接下来" : "已排队"} <span className="badge badge-plain">{queueItems.length}</span>
                </span>
                <button type="button" className="queue-clear" onClick={() => void onClearQueue().catch(toastError)}>
                  清空全部
                </button>
              </div>
              <div className="queue-list">
                {queueItems.map((item) => (
                  <div key={item.id} className="queue-item">
                    <span className={cx("badge", item.kind === "steer" ? "badge-accent" : "badge-blue")}>
                      {item.kind === "steer" ? "插话" : "后续消息"}
                    </span>
                    <span className="queue-text truncate" title={item.label}>
                      {item.label}
                    </span>
                    <button
                      type="button"
                      className="icon-btn sm"
                      aria-label="撤回排队消息"
                      title="撤回"
                      onClick={() => void onWithdrawQueue(item.id).catch(toastError)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(rt.approvals.length > 0 || rt.asks.length > 0) && (
            <div className="interaction-stack">
              {rt.approvals.map((a) => (
                <ApprovalCard key={a.approvalId} approval={a} onRespond={(approved, always) => onRespondApproval(a.approvalId, approved, always)} />
              ))}
              {rt.asks.map((a) => (
                <AskCard key={a.askId} ask={a} onAnswer={(answer) => onRespondAsk(a.askId, answer)} />
              ))}
            </div>
          )}

          {composer}
        </div>
      </div>

      <Modal
        open={Boolean(rewind)}
        onClose={() => !rewinding && setRewind(null)}
        title="回退到此消息"
        subtitle="文件将恢复到发送此消息之前的状态。Shell 与外部副作用不会回退。"
        icon={<RotateCcw size={18} />}
        footer={
          <>
            <button type="button" className="btn btn-ghost" disabled={rewinding} onClick={() => setRewind(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={rewinding || !rewind?.preview.can_rewind}
              onClick={() => void confirmRewind()}
            >
              {rewinding ? <span className="spinner" style={{ width: 13, height: 13 }} /> : <RotateCcw size={14} />}
              回退并恢复文件
            </button>
          </>
        }
      >
        {rewind && (
          <div className="rewind-preview">
            {!rewind.preview.can_rewind && (
              <div className="hint hint-warn">
                <AlertTriangle size={14} />
                <div>{rewind.preview.reason || "此消息无法回退。"}</div>
              </div>
            )}
            {rewind.preview.files.length === 0 ? (
              <p style={{ color: "var(--muted)", fontSize: 12.5 }}>此消息之后没有任何关联的文件更改。</p>
            ) : (
              <div className="rewind-files">
                {rewind.preview.files.map((f) => (
                  <div key={f.path} className="rewind-file">
                    <span className={cx("badge", f.action === "delete" ? "badge-red" : f.action === "restore" ? "badge-amber" : "badge-plain")}>
                      {f.action}
                    </span>
                    <span className="mono truncate">{f.path}</span>
                    {f.conflict && <span className="badge badge-red">冲突</span>}
                  </div>
                ))}
              </div>
            )}
            {rewind.preview.note && <p className="rewind-note">{rewind.preview.note}</p>}
          </div>
        )}
      </Modal>
    </div>
  );
}
