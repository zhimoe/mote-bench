import type {
  AskOption,
  AskQuestion,
  GoalState,
  History,
  ImageAttachment,
  Message,
  MoteEvent,
  PlanItem,
  QueuedPrompt,
  Session,
  SessionState,
  Usage,
} from "../types";

export interface LiveTool {
  callId: string;
  name: string;
  args?: Record<string, unknown>;
  risk?: string;
  status: "running" | "done" | "error";
  output: string;
  content?: string;
  isError?: boolean;
  durationMs?: number;
  exitCode?: number | null;
  timedOut?: boolean;
  statusText?: string;
  startedAt: number;
}

export type Segment =
  | { kind: "thinking"; text: string; startedAt?: number; durationMs?: number }
  | { kind: "text"; text: string }
  | { kind: "tool"; tool: LiveTool }
  | { kind: "error"; text: string }
  | { kind: "notice"; text: string }
  | { kind: "steer"; text: string };

export interface ApprovalPending {
  approvalId: string;
  toolName: string;
  riskLevel: string;
  summary: string;
  reason?: string;
  diff?: string;
  args?: Record<string, unknown>;
  sourceSessionId?: string;
  parentSessionId?: string;
  agentProfile?: string;
  expiresAt?: string;
}

export interface AskPending {
  askId: string;
  question: string;
  options: AskOption[];
  multiple: boolean;
  allowOther: boolean;
  questions: AskQuestion[];
  sourceSessionId?: string;
  parentSessionId?: string;
  agentProfile?: string;
  expiresAt?: string;
}

export type ConnectionState = "idle" | "connecting" | "connected" | "reconnecting" | "error";

export interface RuntimeState {
  directory: string;
  sessionId: string;
  loading: boolean;
  loaded: boolean;
  error?: string;
  messages: Message[];
  pendingUser: Message[];
  segments: Segment[];
  busy: boolean;
  activeTurnId?: string;
  stopping?: boolean;
  lastSeq: number;
  plan: PlanItem[];
  approvals: ApprovalPending[];
  asks: AskPending[];
  promotion?: QueuedPrompt;
  queue: { steering: QueuedPrompt[]; followup: QueuedPrompt[] };
  connection: ConnectionState;
  connectionMessage?: string;
  usage?: Usage | null;
  streamingUsage?: Usage | null;
  // Input tokens reported by the most recent model step (approximates current
  // context occupancy for the composer context meter).
  lastStepInput?: number;
  lastStopReason?: string;
  lastError?: string;
  lastDurationMs?: number;
  lastSteps?: number;
  model?: { provider: string; model: string } | null;
  thinkingLevel?: string;
  mode?: string;
  interrupted?: boolean;
  startedAt?: number;
  awaitingDoneReload?: boolean;
  goal?: GoalState | null;
}

export function emptyRuntime(dir: string, sessionId: string): RuntimeState {
  return {
    directory: dir,
    sessionId,
    loading: true,
    loaded: false,
    messages: [],
    pendingUser: [],
    segments: [],
    busy: false,
    lastSeq: 0,
    plan: [],
    approvals: [],
    asks: [],
    queue: { steering: [], followup: [] },
    connection: "idle",
    model: null,
    thinkingLevel: "",
    mode: "",
    goal: null,
  };
}

function asNumber(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function normalizeOptions(raw: unknown): AskOption[] {
  if (!Array.isArray(raw)) return [];
  const out: AskOption[] = [];
  for (const item of raw) {
    if (typeof item === "string") out.push({ label: item });
    else if (item && typeof item === "object") {
      const o = item as Record<string, unknown>;
      const label = String(o.label ?? o.value ?? o.title ?? "").trim();
      if (label) out.push({ label, description: typeof o.description === "string" ? o.description : undefined });
    }
  }
  return out;
}

export function approvalFromPayload(payload: Record<string, any> | undefined): ApprovalPending {
  const p = payload || {};
  return {
    approvalId: String(p.approval_id || p.id || ""),
    toolName: String(p.tool_name || "tool"),
    riskLevel: String(p.risk_level || "write"),
    summary: String(p.summary || `允许执行 ${p.tool_name || "工具"}？`),
    reason: typeof p.reason === "string" ? p.reason : undefined,
    diff: typeof p.diff === "string" ? p.diff : undefined,
    args: p.args && typeof p.args === "object" ? (p.args as Record<string, unknown>) : undefined,
    sourceSessionId: typeof p.source_session_id === "string" && p.source_session_id ? p.source_session_id : undefined,
    parentSessionId: typeof p.parent_session_id === "string" && p.parent_session_id ? p.parent_session_id : undefined,
    agentProfile: typeof p.agent_profile === "string" && p.agent_profile ? p.agent_profile : undefined,
    expiresAt: typeof p.expires_at === "string" && p.expires_at ? p.expires_at : undefined,
  };
}

export function askFromPayload(payload: Record<string, any> | undefined): AskPending {
  const p = payload || {};
  const rawQuestions = Array.isArray(p.questions) ? p.questions : [];
  const questions: AskQuestion[] = rawQuestions
    .filter((q: unknown) => q && typeof q === "object")
    .map((q: any, i: number) => ({
      id: String(q.id || `q${i + 1}`),
      header: typeof q.header === "string" ? q.header : undefined,
      question: String(q.question || ""),
      options: normalizeOptions(q.options),
      multiple: Boolean(q.multiple),
      allow_other: Boolean(q.allow_other),
    }));
  return {
    askId: String(p.ask_id || p.id || ""),
    question: String(p.question || questions[0]?.question || ""),
    options: normalizeOptions(p.options),
    multiple: Boolean(p.multiple),
    allowOther: Boolean(p.allow_other),
    questions,
    sourceSessionId: typeof p.source_session_id === "string" && p.source_session_id ? p.source_session_id : undefined,
    parentSessionId: typeof p.parent_session_id === "string" && p.parent_session_id ? p.parent_session_id : undefined,
    agentProfile: typeof p.agent_profile === "string" && p.agent_profile ? p.agent_profile : undefined,
    expiresAt: typeof p.expires_at === "string" && p.expires_at ? p.expires_at : undefined,
  };
}

function normalizeQueued(raw: unknown): QueuedPrompt[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x) => x && typeof x === "object") as QueuedPrompt[];
}

export function reconcilePendingUser(pendingUser: Message[], persisted: Message[]): Message[] {
  if (!pendingUser.length) return [];
  const persistedIds = new Set(persisted.map((m) => m.id));
  const lastUsers = new Set(persisted.filter((m) => m.role === "user").slice(-12).map((m) => (m.content || "").trim()));
  return pendingUser.filter((m) =>
    m.id.startsWith("optimistic-") ? !lastUsers.has((m.content || "").trim()) : !persistedIds.has(m.id),
  );
}

export function runtimeFromSnapshot(
  dir: string,
  sessionId: string,
  history: History,
  state: SessionState,
  optimistic?: Message | null,
  goal?: GoalState | null,
): RuntimeState {
  const messages = history.messages || [];
  const pendingUser = optimistic ? reconcilePendingUser([optimistic], messages) : [];
  const approvals = (state.pending_approvals || []).map((ev) => approvalFromPayload(ev.payload));
  const asks = (state.pending_asks || []).map((ev) => askFromPayload(ev.payload));
  const draftText = state.draft || history.draft || "";
  const busy = Boolean(state.busy || goal?.status === "running");
  const segments: Segment[] = busy && draftText ? [{ kind: "text", text: draftText }] : [];
  return {
    directory: dir,
    sessionId,
    loading: false,
    loaded: true,
    messages,
    pendingUser,
    segments,
    busy,
    activeTurnId: state.active_turn_id || undefined,
    lastSeq: history.lastSeq,
    plan: [],
    approvals: approvals.filter((a) => a.approvalId),
    asks: asks.filter((a) => a.askId),
    queue: {
      steering: normalizeQueued(state.steering),
      followup: normalizeQueued(state.followup),
    },
    connection: "connecting",
    model: state.provider && state.model ? { provider: state.provider, model: state.model } : null,
    thinkingLevel: state.thinking_level || "",
    mode: state.mode || "",
    lastStopReason: state.latest_run?.stop_reason || state.last_turn?.stop_reason,
    lastDurationMs: state.last_turn?.duration_ms,
    interrupted: state.latest_run?.status === "interrupted" || goal?.status === "interrupted",
    startedAt: busy ? Date.now() : undefined,
    goal: goal ?? null,
  };
}

function appendText(segments: Segment[], kind: "text" | "thinking", text: string): Segment[] {
  if (!text) return segments;
  const last = segments[segments.length - 1];
  if (last && last.kind === kind) {
    return [...segments.slice(0, -1), { kind, text: last.text + text }];
  }
  return [...segments, { kind, text }];
}

function appendThinking(segments: Segment[], text: string): Segment[] {
  if (!text) return segments;
  const last = segments[segments.length - 1];
  if (last && last.kind === "thinking" && last.durationMs == null) {
    return [...segments.slice(0, -1), { ...last, text: last.text + text, startedAt: last.startedAt ?? Date.now() }];
  }
  return [...segments, { kind: "thinking", text, startedAt: Date.now() }];
}

/** Records how long the trailing thinking block streamed before the next phase. */
function sealThinking(segments: Segment[], now = Date.now()): Segment[] {
  const last = segments[segments.length - 1];
  if (last && last.kind === "thinking" && last.durationMs == null && last.startedAt != null) {
    return [...segments.slice(0, -1), { ...last, durationMs: Math.max(0, now - last.startedAt) }];
  }
  return segments;
}

function updateLiveTool(segments: Segment[], callId: string, updater: (tool: LiveTool) => LiveTool): Segment[] {
  let found = false;
  const next = segments.map((seg) => {
    if (seg.kind === "tool" && seg.tool.callId === callId) {
      found = true;
      return { kind: "tool" as const, tool: updater(seg.tool) };
    }
    return seg;
  });
  return found ? next : segments;
}

function findLiveTool(segments: Segment[], callId: string): LiveTool | undefined {
  for (const seg of segments) {
    if (seg.kind === "tool" && seg.tool.callId === callId) return seg.tool;
  }
  return undefined;
}

/** Pure reducer for one Mote session event applied to the live runtime. */
export function applySessionEvent(rt: RuntimeState, ev: MoteEvent): RuntimeState {
  const p = ev.payload || {};
  const next: RuntimeState = { ...rt };
  switch (ev.type) {
    case "turn_start": {
      const item = rt.promotion;
      const userMsgId = typeof p.user_message_id === "string" && p.user_message_id ? p.user_message_id : "";
      next.promotion = undefined;
      if (item && item.id === ev.turn_id) {
        const msg = messageFromPrompt(rt.sessionId, item.text, item.images);
        if (userMsgId) msg.id = userMsgId;
        if (![...rt.messages, ...rt.pendingUser].some((m) => m.id === msg.id)) {
          next.pendingUser = [...rt.pendingUser, msg];
        }
      } else if (userMsgId && !rt.messages.some((m) => m.id === userMsgId) && !rt.pendingUser.some((m) => m.id === userMsgId)) {
        const idx = rt.pendingUser.findIndex((m) => m.id.startsWith("optimistic-"));
        if (idx >= 0) {
          next.pendingUser = rt.pendingUser.map((m, i) => (i === idx ? { ...m, id: userMsgId } : m));
        }
      }
      next.busy = true;
      next.stopping = false;
      next.activeTurnId = ev.turn_id || rt.activeTurnId;
      next.segments = [];
      next.streamingUsage = null;
      next.startedAt = Date.now();
      next.lastError = undefined;
      next.interrupted = false;
      if (typeof p.provider === "string" || typeof p.model === "string") {
        next.model = {
          provider: String(p.provider || rt.model?.provider || ""),
          model: String(p.model || rt.model?.model || ""),
        };
      }
      break;
    }
    case "thinking_delta": {
      next.segments = appendThinking(rt.segments, String(p.text || ""));
      break;
    }
    case "text_delta": {
      next.segments = appendText(sealThinking(rt.segments), "text", String(p.text || ""));
      break;
    }
    case "tool_call_start": {
      const callId = String(p.call_id || `call-${ev.seq}`);
      if (!findLiveTool(rt.segments, callId)) {
        const tool: LiveTool = {
          callId,
          name: String(p.tool_name || "tool"),
          args: p.args && typeof p.args === "object" ? (p.args as Record<string, unknown>) : undefined,
          risk: typeof p.risk_level === "string" ? p.risk_level : undefined,
          status: "running",
          output: "",
          startedAt: Date.now(),
        };
        next.segments = [...sealThinking(rt.segments), { kind: "tool", tool }];
      }
      break;
    }
    case "tool_output_delta": {
      const callId = String(p.call_id || "");
      const text = String(p.text || "");
      if (callId && text) {
        next.segments = updateLiveTool(rt.segments, callId, (tool) => ({ ...tool, output: tool.output + text }));
      }
      break;
    }
    case "tool_call_result": {
      const callId = String(p.call_id || "");
      if (!callId) break;
      const existing = findLiveTool(rt.segments, callId);
      const isError = Boolean(p.is_error) || (typeof p.status === "string" && p.status !== "ok" && p.status !== "success" && p.status !== "completed" && p.status !== "done" && p.status !== "exit_zero" && p.status !== "");
      const patch = {
        status: (isError ? "error" : "done") as LiveTool["status"],
        content: typeof p.content === "string" ? p.content : existing?.output || "",
        isError,
        durationMs: typeof p.duration_ms === "number" ? p.duration_ms : undefined,
        exitCode: typeof p.exit_code === "number" ? p.exit_code : null,
        timedOut: Boolean(p.timed_out),
        statusText: typeof p.status === "string" ? p.status : undefined,
      };
      if (existing) {
        next.segments = updateLiveTool(sealThinking(rt.segments), callId, (tool) => ({ ...tool, ...patch }));
      } else {
        const tool: LiveTool = {
          callId,
          name: String(p.tool_name || "tool"),
          status: patch.status,
          output: "",
          content: patch.content,
          isError: patch.isError,
          durationMs: patch.durationMs,
          exitCode: patch.exitCode,
          timedOut: patch.timedOut,
          statusText: patch.statusText,
          startedAt: Date.now(),
        };
        next.segments = [...sealThinking(rt.segments), { kind: "tool", tool }];
      }
      break;
    }
    case "plan_updated": {
      const items = Array.isArray(p.items) ? p.items : [];
      const plan: PlanItem[] = items
        .filter((it: unknown) => it && typeof it === "object")
        .map((it: any, i: number) => ({
          id: String(it.id ?? i + 1),
          title: String(it.title ?? ""),
          status: String(it.status ?? "pending"),
        }))
        .filter((it: PlanItem) => it.title);
      next.plan = plan;
      break;
    }
    case "approval_required": {
      const approval = approvalFromPayload(p);
      if (approval.approvalId) {
        next.approvals = [...rt.approvals.filter((a) => a.approvalId !== approval.approvalId), approval];
      }
      break;
    }
    case "approval_resolved": {
      next.approvals = rt.approvals.filter((a) => a.approvalId !== String(p.approval_id || ""));
      break;
    }
    case "ask_required": {
      const ask = askFromPayload(p);
      if (ask.askId) next.asks = [...rt.asks.filter((a) => a.askId !== ask.askId), ask];
      break;
    }
    case "ask_resolved": {
      next.asks = rt.asks.filter((a) => a.askId !== String(p.ask_id || ""));
      break;
    }
    case "queue_update": {
      if (p.resync_required) break;
      next.queue = {
        steering: normalizeQueued(p.steering),
        followup: normalizeQueued(p.followup),
      };
      // Older kernels omit promoted_id. Keep at most one candidate until turn_start.
      if (p.promoted_id) {
        next.promotion = rt.queue.followup.find((q) => q.id === p.promoted_id) ??
          (rt.promotion?.id === p.promoted_id ? rt.promotion : undefined);
      } else if (p.promoted_id === undefined) {
        const ids = new Set(next.queue.followup.map((q) => q.id));
        next.promotion = rt.queue.followup.find((q) => !ids.has(q.id)) ?? rt.promotion;
      }
      break;
    }
    case "usage": {
      next.lastStepInput = asNumber(p.input_tokens);
      const prev = rt.streamingUsage || {};
      const totalCost = typeof p.total_cost === "number" ? p.total_cost : asNumber(prev.cost_usd) + asNumber(p.cost_usd);
      next.streamingUsage = {
        input_tokens: asNumber(prev.input_tokens) + asNumber(p.input_tokens),
        output_tokens: asNumber(prev.output_tokens) + asNumber(p.output_tokens),
        cost_usd: totalCost,
      };
      break;
    }
    case "steer_injected": {
      const text = String(p.text || "");
      if (text) next.segments = [...rt.segments, { kind: "steer", text }];
      break;
    }
    case "error": {
      const msg = String(p.error || p.message || "未知错误");
      next.segments = [...sealThinking(rt.segments), { kind: "error", text: msg }];
      next.lastError = msg;
      break;
    }
    case "notice": {
      const msg = String(p.message || p.text || "");
      if (msg) next.segments = [...rt.segments, { kind: "notice", text: msg }];
      if (p.kind === "goal_finished") {
        next.busy = false;
        next.stopping = false;
        if (rt.goal) {
          next.goal = {
            ...rt.goal,
            status: typeof p.status === "string" && p.status ? p.status : p.success ? "completed" : rt.goal.status,
          };
        }
      }
      break;
    }
    case "compaction": {
      next.segments = [...rt.segments, { kind: "notice", text: "上下文已压缩" }];
      break;
    }
    case "done": {
      next.busy = false;
      next.stopping = false;
      next.activeTurnId = undefined;
      next.segments = sealThinking(rt.segments);
      next.lastStopReason = typeof p.stop_reason === "string" ? p.stop_reason : undefined;
      next.lastDurationMs = typeof p.duration_ms === "number" ? p.duration_ms : undefined;
      next.lastSteps = typeof p.steps === "number" ? p.steps : undefined;
      if (typeof p.error === "string" && p.error) next.lastError = p.error;
      const u = p.usage && typeof p.usage === "object" ? (p.usage as Usage) : null;
      if (u) next.usage = u;
      else if (rt.streamingUsage) next.usage = rt.streamingUsage;
      next.approvals = [];
      next.asks = [];
      next.awaitingDoneReload = true;
      break;
    }
    default:
      break;
  }
  return next;
}

export function messageFromPrompt(sessionId: string, text: string, images?: ImageAttachment[]): Message {
  return {
    id: `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    session_id: sessionId,
    role: "user",
    content: text,
    images: images && images.length ? images : undefined,
    created_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Persisted transcript → renderable timeline
// ---------------------------------------------------------------------------

export interface DisplayTool {
  callId: string;
  name: string;
  args?: Record<string, unknown>;
  risk?: string;
  status: "running" | "done" | "error";
  content?: string;
  isError?: boolean;
  durationMs?: number;
  exitCode?: number | null;
  timedOut?: boolean;
  statusText?: string;
  startedAt?: number;
}

export type TurnDisplayItem =
  | { type: "thinking"; text: string; durationMs?: number; startedAt?: number }
  | { type: "text"; text: string }
  | { type: "tool"; tool: DisplayTool };

export type TimelineEntry =
  | { type: "user"; id: string; content: string; images: ImageAttachment[]; createdAt: string; kind?: string; messageId: string }
  | { type: "assistant"; id: string; createdAt: string; items: TurnDisplayItem[]; messageId?: string }
  | { type: "compaction"; id: string; text: string }
  | { type: "notice"; id: string; text: string };

export function buildTimeline(messages: Message[]): TimelineEntry[] {
  const timeline: TimelineEntry[] = [];
  let current: Extract<TimelineEntry, { type: "assistant" }> | null = null;
  let seq = 0;
  const toolIndex = new Map<string, DisplayTool>();

  const flush = () => {
    if (current && current.items.length > 0) {
      timeline.push(current);
    }
    current = null;
  };
  const assistant = (msg: Message) => {
    if (!current) {
      current = {
        type: "assistant",
        id: msg.id || `asst-${++seq}`,
        createdAt: msg.created_at || "",
        items: [],
        messageId: msg.id,
      };
    }
    return current;
  };

  for (const msg of messages) {
    if (!msg || !msg.role) continue;
    if (msg.role === "user") {
      flush();
      const isSteer = msg.kind === "steer";
      timeline.push({
        type: "user",
        id: msg.id || `user-${++seq}`,
        content: msg.content || "",
        images: msg.images || [],
        createdAt: msg.created_at || "",
        kind: isSteer ? "steer" : undefined,
        messageId: msg.id || "",
      });
      continue;
    }
    if (msg.role === "system") {
      if (msg.kind === "compaction" || msg.content?.toLowerCase().includes("compact")) {
        flush();
        timeline.push({ type: "compaction", id: msg.id || `cmp-${++seq}`, text: msg.content || "上下文已压缩" });
      } else if (msg.content?.trim()) {
        flush();
        timeline.push({ type: "notice", id: msg.id || `note-${++seq}`, text: msg.content.trim() });
      }
      continue;
    }
    if (msg.kind === "compaction") {
      flush();
      timeline.push({ type: "compaction", id: msg.id || `cmp-${++seq}`, text: msg.content || "上下文已压缩" });
      continue;
    }
    if (msg.role === "assistant") {
      const entry = assistant(msg);
      if (msg.thinking && msg.thinking.trim()) {
        const last = entry.items[entry.items.length - 1];
        if (last && last.type === "thinking") last.text += "\n" + msg.thinking;
        else entry.items.push({ type: "thinking", text: msg.thinking });
      }
      if (msg.content && msg.content.trim()) {
        const last = entry.items[entry.items.length - 1];
        if (last && last.type === "text") last.text += "\n\n" + msg.content;
        else entry.items.push({ type: "text", text: msg.content });
      }
      for (const tc of msg.tool_calls || []) {
        const tool: DisplayTool = {
          callId: tc.id,
          name: tc.name,
          args: tc.arguments,
          status: "done",
        };
        entry.items.push({ type: "tool", tool });
        toolIndex.set(tc.id, tool);
      }
      continue;
    }
    if (msg.role === "tool") {
      const tr = msg.tool_result;
      if (!tr) continue;
      const existing = toolIndex.get(tr.tool_call_id);
      if (existing) {
        existing.status = tr.is_error ? "error" : "done";
        existing.content = tr.content;
        existing.isError = tr.is_error;
        existing.durationMs = tr.duration_ms;
        existing.exitCode = tr.exit_code ?? null;
        existing.statusText = tr.status;
        existing.timedOut = tr.timed_out;
        if (!existing.name) existing.name = tr.name;
      } else {
        const entry = assistant(msg);
        const tool: DisplayTool = {
          callId: tr.tool_call_id || `tool-${++seq}`,
          name: tr.name,
          status: tr.is_error ? "error" : "done",
          content: tr.content,
          isError: tr.is_error,
          durationMs: tr.duration_ms,
          exitCode: tr.exit_code ?? null,
          statusText: tr.status,
          timedOut: tr.timed_out,
        };
        entry.items.push({ type: "tool", tool });
        toolIndex.set(tool.callId, tool);
      }
    }
  }
  flush();
  return timeline;
}

export function liveSegmentsToItems(segments: Segment[]): TurnDisplayItem[] {
  const items: TurnDisplayItem[] = [];
  for (const seg of segments) {
    if (seg.kind === "text") {
      const last = items[items.length - 1];
      if (last && last.type === "text") last.text += seg.text;
      else items.push({ type: "text", text: seg.text });
    } else if (seg.kind === "thinking") {
      const last = items[items.length - 1];
      if (last && last.type === "thinking") {
        last.text += seg.text;
        if (seg.durationMs != null) {
          last.durationMs = (last.durationMs ?? 0) + seg.durationMs;
          last.startedAt = undefined;
        }
      } else {
        items.push({ type: "thinking", text: seg.text, durationMs: seg.durationMs, startedAt: seg.startedAt });
      }
    } else if (seg.kind === "tool") {
      items.push({
        type: "tool",
        tool: {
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
        },
      });
    }
  }
  return items;
}

export function lastAssistantSnippet(messages: Message[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "assistant" && m.content && m.content.trim()) {
      return m.content.replace(/\s+/g, " ").trim().slice(0, 120);
    }
  }
  return "";
}

export function findSessionTitle(sessions: Session[], id: string): string {
  return sessions.find((s) => s.id === id)?.title || "会话";
}
