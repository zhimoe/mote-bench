import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import {
  AlertCircle,
  CalendarClock,
  Check,
  ChevronDown,
  Clock,
  Folder,
  History,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Trash2,
} from "lucide-react";
import { call } from "../../bridge";
import { basename, clockTime, cx, formatDuration, relativeTime } from "../../lib/format";
import type { Folder as WorkspaceFolder, ProvidersState, Schedule, ScheduleModel, Session } from "../../types";
import {
  Button,
  EmptyState,
  Field,
  Hint,
  IconButton,
  Modal,
  Spinner,
  Toggle,
  confirmAction,
  toast,
  toastError,
} from "../ui";

const CRON_PRESETS: Array<{ label: string; cron: string }> = [
  { label: "每 30 分钟", cron: "*/30 * * * *" },
  { label: "每小时", cron: "0 * * * *" },
  { label: "每天 09:00", cron: "0 9 * * *" },
  { label: "工作日 08:30", cron: "30 8 * * 1-5" },
  { label: "每周一 10:00", cron: "0 10 * * 1" },
];

interface EmptyPreset {
  title: string;
  description: string;
  name: string;
  cron: string;
  prompt: string;
}

const EMPTY_PRESETS: EmptyPreset[] = [
  {
    title: "早晨站会",
    description: "每个工作日早晨总结近期变更和今日优先事项。",
    name: "早晨站会",
    cron: "30 8 * * 1-5",
    prompt:
      "回顾此仓库的近期 git 历史和所有未完成的 TODO。总结自上个工作日以来的变更、可能存在风险的地方，以及今天最需要关注的三件事。",
  },
  {
    title: "每小时健康检查",
    description: "每小时检查工作树和仓库状态是否存在回归。",
    name: "每小时健康检查",
    cron: "0 * * * *",
    prompt:
      "检查仓库中未提交的更改、失败的检查或明显的问题。如果一切正常，请回复一行状态；否则列出问题及其文件路径和建议的修复方案。",
  },
  {
    title: "每周依赖审计",
    description: "每周一检查依赖项是否有过时包和问题。",
    name: "每周依赖审计",
    cron: "0 10 * * 1",
    prompt:
      "审计项目的依赖项。查找过时的包、已弃用的 API 以及锁文件问题。按严重程度分组报告发现，并提出具体的升级步骤。",
  },
];

type EditorState = { mode: "new"; preset?: EmptyPreset } | { mode: "edit"; schedule: Schedule };

const DOW_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function errMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (error && typeof error === "object" && "message" in error) {
    const m = String((error as { message?: unknown }).message ?? "").trim();
    if (m) return m;
  }
  return fallback;
}

function parseDowList(field: string): number[] | null {
  const out: number[] = [];
  for (const part of field.split(",")) {
    const token = part.trim();
    const range = /^(\d)-(\d)$/.exec(token);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (a > b || b > 7) return null;
      for (let i = a; i <= b; i++) out.push(i % 7);
    } else if (/^\d$/.test(token)) {
      const d = Number(token);
      if (d > 7) return null;
      out.push(d % 7);
    } else {
      return null;
    }
  }
  return out;
}

/** Human-readable description for common 5-field cron expressions. */
function describeCron(expr: string): string {
  const raw = expr.trim();
  const parts = raw.split(/\s+/);
  if (parts.length !== 5) return raw;
  const [min, hour, dom, mon, dow] = parts;
  if (mon !== "*") return raw;
  const isNum = (s: string) => /^\d{1,2}$/.test(s);
  const pad = (s: string) => s.padStart(2, "0");

  if (min === "*" && hour === "*" && dom === "*" && dow === "*") return "每分钟";

  const minStep = /^\*\/(\d+)$/.exec(min);
  if (minStep && hour === "*" && dom === "*" && dow === "*") {
    return Number(minStep[1]) === 1 ? "每分钟" : `每 ${minStep[1]} 分钟`;
  }

  if (isNum(min) && hour === "*" && dom === "*" && dow === "*") {
    return Number(min) === 0 ? "每小时" : `每小时的第 :${pad(min)} 分`;
  }

  const hourStep = /^\*\/(\d+)$/.exec(hour);
  if (isNum(min) && hourStep && dom === "*" && dow === "*") {
    const h = Number(hourStep[1]);
    const base = h === 1 ? "每小时" : `每 ${h} 小时`;
    return Number(min) === 0 ? base : `${base}的第 :${pad(min)} 分`;
  }

  if (isNum(min) && isNum(hour)) {
    const m = Number(min);
    const h = Number(hour);
    if (m > 59 || h > 23) return raw;
    const time = `${pad(hour)}:${pad(min)}`;

    if (dom !== "*") {
      if (/^\d{1,2}$/.test(dom) && dow === "*") {
        const d = Number(dom);
        if (d >= 1 && d <= 31) return `每月 ${d} 日 ${time}`;
      }
      return raw;
    }
    if (dow === "*") return `每天 ${time}`;

    const days = parseDowList(dow);
    if (!days || days.length === 0) return raw;
    const unique = [...new Set(days)];
    if (unique.length === 7) return `每天 ${time}`;
    if (unique.length === 1) return `每${DOW_NAMES[unique[0]]} ${time}`;
    if (unique.length === 5 && [1, 2, 3, 4, 5].every((d) => unique.includes(d))) return `工作日 ${time}`;
    if (unique.length === 2 && unique.includes(0) && unique.includes(6)) return `周末 ${time}`;
    const sorted = unique.slice().sort((a, b) => a - b);
    const consecutive = sorted.every((d, i) => i === 0 || d === sorted[i - 1] + 1);
    if (consecutive && sorted.length > 2) {
      return `${DOW_NAMES[sorted[0]]}–${DOW_NAMES[sorted[sorted.length - 1]]} ${time}`;
    }
    return `${sorted.map((d) => DOW_NAMES[d]).join("、")} ${time}`;
  }
  return raw;
}

function relativeFuture(ms: number): string {
  const diff = ms - Date.now();
  if (diff <= 0) return "即将运行";
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "不到 1 分钟后";
  if (mins < 60) return `${mins} 分钟后`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs < 24) return rem ? `${hrs} 小时 ${rem} 分钟后` : `${hrs} 小时后`;
  const days = Math.floor(hrs / 24);
  return `${days} 天 ${hrs % 24} 小时后`;
}

function absoluteTime(ms?: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function lastStatusMeta(status?: string): { label: string; tone: "green" | "red" | "blue" | "amber" | "plain" } | null {
  if (!status) return null;
  const s = status.toLowerCase();
  if (s === "ok" || s === "success" || s === "succeeded") return { label: "成功", tone: "green" };
  if (s === "error" || s === "failed" || s === "failure") return { label: "失败", tone: "red" };
  if (s === "running" || s === "started" || s === "queued") return { label: "运行中", tone: "blue" };
  return { label: status, tone: "plain" };
}

/* ------------------------------------------------------------------ panel */

export function AutomationsPanel({ dir }: { dir: string }): JSX.Element {
  const [schedules, setSchedules] = useState<Schedule[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, string>>({});

  const [openAtLogin, setOpenAtLogin] = useState<boolean | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [workspaces, setWorkspaces] = useState<WorkspaceFolder[]>([]);
  const [providers, setProviders] = useState<ProvidersState | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [historyOpen, setHistoryOpen] = useState<Record<string, boolean>>({});

  const seqRef = useRef(0);

  const load = useCallback(async (silent = false) => {
    const seq = ++seqRef.current;
    if (!silent) setLoading(true);
    try {
      const list = await call("Schedules");
      if (seq !== seqRef.current) return;
      setSchedules(Array.isArray(list) ? list : []);
      setLoadError(null);
    } catch (err) {
      if (seq !== seqRef.current) return;
      setLoadError(errMessage(err, "无法加载自动化"));
      if (!silent) toastError(err, "无法加载自动化");
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void load();
    call("OpenAtLogin")
      .then((value) => {
        if (alive) setOpenAtLogin(Boolean(value));
      })
      .catch((err) => {
        if (!alive) return;
        setOpenAtLogin(false);
        setLoginError(errMessage(err, "无法使用登录时启动"));
      });
    call("Workspaces")
      .then((list) => {
        if (alive) setWorkspaces(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (alive) setWorkspaces([]);
      });
    call("Providers")
      .then((state) => {
        if (alive) setProviders(state);
      })
      .catch(() => {
        if (alive) setProviders(null);
      });
    return () => {
      alive = false;
    };
  }, [load]);

  // Keep relative "next run" labels fresh without reloading data.
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const setBusyFor = (id: string, action: string | null) => {
    setBusy((prev) => {
      const next = { ...prev };
      if (action) next[id] = action;
      else delete next[id];
      return next;
    });
  };

  const toggleEnabled = async (schedule: Schedule, next: boolean) => {
    if (busy[schedule.id]) return;
    setBusyFor(schedule.id, "toggle");
    try {
      await call("SaveSchedule", { ...schedule, enabled: next });
      toast(`${schedule.name} ${next ? "已启用" : "已暂停"}`, "success");
      await load(true);
    } catch (err) {
      toastError(err, `无法更新 ${schedule.name}`);
    } finally {
      setBusyFor(schedule.id, null);
    }
  };

  const runNow = async (schedule: Schedule) => {
    if (busy[schedule.id]) return;
    setBusyFor(schedule.id, "run");
    try {
      await call("RunScheduleNow", schedule.id);
      toast(`已启动 ${schedule.name}`, "success");
      await load(true);
      window.setTimeout(() => void load(true), 1500);
    } catch (err) {
      toastError(err, `无法运行 ${schedule.name}`);
    } finally {
      setBusyFor(schedule.id, null);
    }
  };

  const removeSchedule = async (schedule: Schedule) => {
    if (busy[schedule.id]) return;
    const ok = await confirmAction({
      title: `删除“${schedule.name}”？`,
      message: "这将立即停止该计划并将其从 Mote 中移除。",
      confirmLabel: "删除自动化",
      danger: true,
    });
    if (!ok) return;
    setBusyFor(schedule.id, "delete");
    try {
      await call("DeleteSchedule", schedule.id);
      toast(`${schedule.name} 已删除`, "success");
      await load(true);
    } catch (err) {
      toastError(err, `无法删除 ${schedule.name}`);
    } finally {
      setBusyFor(schedule.id, null);
    }
  };

  const toggleLogin = async (next: boolean) => {
    if (loginBusy) return;
    setLoginBusy(true);
    try {
      await call("SetOpenAtLogin", next);
      setOpenAtLogin(next);
      setLoginError(null);
      toast(next ? "MoteBench 将在登录时启动" : "已关闭登录时启动", "success");
    } catch (err) {
      toastError(err, "无法更新登录时启动设置");
    } finally {
      setLoginBusy(false);
    }
  };

  const openNew = (preset?: EmptyPreset) => setEditor({ mode: "new", preset });
  const openEdit = (schedule: Schedule) => setEditor({ mode: "edit", schedule });

  const list = schedules ?? [];

  return (
    <div className="sp-panel auto-panel">
      <div className="sp-toolbar">
        <p className="sp-toolbar-desc">
          按计划运行提示词 — 每次运行都会在其工作区中打开一个 Mote 会话，并发送你编写的提示词。
        </p>
        <div className="sp-toolbar-actions">
          <Button variant="ghost" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={loading ? "sp-spin" : undefined} /> 刷新
          </Button>
          <Button variant="primary" onClick={() => openNew()}>
            <Plus /> 新建自动化
          </Button>
        </div>
      </div>

      <Hint tone="accent">
        自动化在 MoteBench 打开期间运行。关闭窗口后应用会保留在托盘中，因此定时任务会继续触发，
        直到你退出。
      </Hint>

      {loadError && schedules && <Hint tone="danger">无法刷新自动化：{loadError}</Hint>}

      {loading && !schedules ? (
        <div className="sp-loading">
          <Spinner /> 正在加载自动化…
        </div>
      ) : loadError && !schedules ? (
        <div className="sp-error-state" role="alert">
          <div className="sp-error-icon">
            <AlertCircle size={18} />
          </div>
          <div className="sp-error-text">
            <strong>无法加载自动化</strong>
            <span>{loadError}</span>
          </div>
          <Button variant="default" size="sm" onClick={() => void load()}>
            <RefreshCw /> 重试
          </Button>
        </div>
      ) : list.length === 0 ? (
        <div className="sp-card auto-empty">
          <EmptyState
            icon={<CalendarClock size={20} />}
            title="尚无自动化"
            description="安排提示词定期运行 — 例如早晨站会总结或每周依赖审计。可以从预设开始，也可以自行创建。"
            action={
              <div className="auto-presets">
                {EMPTY_PRESETS.map((preset) => (
                  <button
                    key={preset.title}
                    type="button"
                    className="auto-preset"
                    onClick={() => openNew(preset)}
                  >
                    <span className="auto-preset-top">
                      <Rocket /> {preset.title}
                    </span>
                    <span className="auto-preset-desc">{preset.description}</span>
                    <code className="auto-preset-cron">
                      {preset.cron} · {describeCron(preset.cron)}
                    </code>
                  </button>
                ))}
              </div>
            }
          />
        </div>
      ) : (
        <div className="auto-list">
          {list.map((schedule) => {
            const status = lastStatusMeta(schedule.lastStatus);
            const action = busy[schedule.id];
            const wsName = basename(schedule.directory) || "无工作区";
            const running = action === "run";
            return (
              <article key={schedule.id} className={cx("auto-card", !schedule.enabled && "paused")}>
                <div className="auto-card-top">
                  <div className="auto-card-icon">
                    <CalendarClock />
                  </div>
                  <div className="auto-card-heading">
                    <div className="auto-name-row">
                      <span className="auto-name">{schedule.name || "未命名自动化"}</span>
                      <span className="auto-ws" title={schedule.directory}>
                        <Folder /> {wsName}
                      </span>
                      {schedule.skill && (
                        <span className="auto-skill-tag" title={`绑定技能：${schedule.skill}`}>
                          技能 · {schedule.skill}
                        </span>
                      )}
                    </div>
                    <div className="auto-meta">
                      <code className="auto-cron" title="Cron 表达式">
                        {schedule.cron}
                      </code>
                      <span className="auto-cron-desc">{describeCron(schedule.cron)}</span>
                      <span className="auto-meta-dot" aria-hidden="true" />
                      <span
                        className={cx("auto-next", !schedule.enabled && "paused")}
                        title={schedule.nextRunAt ? absoluteTime(schedule.nextRunAt) : undefined}
                      >
                        {schedule.enabled ? <CalendarClock size={12} /> : <Clock size={12} />}
                        {schedule.enabled
                          ? schedule.nextRunAt
                            ? `下次：${relativeFuture(schedule.nextRunAt)}`
                            : "等待下次运行"
                          : "已暂停"}
                      </span>
                    </div>
                  </div>
                  <div className="auto-card-actions">
                    <Toggle
                      checked={schedule.enabled}
                      onChange={(next) => void toggleEnabled(schedule, next)}
                      label={`启用 ${schedule.name}`}
                      disabled={Boolean(action)}
                    />
                    <IconButton
                      label={`编辑 ${schedule.name}`}
                      onClick={() => openEdit(schedule)}
                      disabled={Boolean(action)}
                    >
                      <Pencil />
                    </IconButton>
                    <IconButton
                      label={`删除 ${schedule.name}`}
                      danger
                      onClick={() => void removeSchedule(schedule)}
                      disabled={Boolean(action)}
                    >
                      <Trash2 />
                    </IconButton>
                  </div>
                </div>

                <div className="auto-card-body">
                  <div className="auto-prompt">{schedule.prompt}</div>
                  {schedule.lastError && (
                    <div className="auto-error" title={schedule.lastError}>
                      <AlertCircle />
                      <span>{schedule.lastError}</span>
                    </div>
                  )}
                </div>

                {(schedule.history?.length || 0) > 0 && (
                  <div className="auto-history">
                    <button
                      type="button"
                      className="auto-history-toggle"
                      aria-expanded={Boolean(historyOpen[schedule.id])}
                      onClick={() => setHistoryOpen((prev) => ({ ...prev, [schedule.id]: !prev[schedule.id] }))}
                    >
                      <ChevronDown size={13} className={cx("auto-history-chev", historyOpen[schedule.id] && "open")} />
                      <History size={13} />
                      运行历史
                      <span className="rp-chip">{schedule.history?.length || 0}</span>
                    </button>
                    {historyOpen[schedule.id] && (
                      <ul className="auto-history-list">
                        {[...(schedule.history || [])].reverse().map((run, i) => {
                          const meta = lastStatusMeta(run.status);
                          return (
                            <li key={`${run.startedAt}-${i}`} className="auto-history-item">
                              <span className={cx("badge", `badge-${meta?.tone || "plain"}`)}>{meta?.label || run.status}</span>
                              <span className="auto-history-time" title={absoluteTime(run.startedAt)}>
                                {relativeTime(run.startedAt) || clockTime(run.startedAt)}
                              </span>
                              {run.durationMs ? <span className="auto-history-dur mono">{formatDuration(run.durationMs)}</span> : null}
                              {run.sessionId && <span className="auto-history-session mono" title={run.sessionId}>#{run.sessionId.slice(0, 8)}</span>}
                              {run.error && <span className="auto-history-error truncate" title={run.error}>{run.error}</span>}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
                <div className="auto-card-foot">
                  <div className="auto-last">
                    {status && (
                      <span className={cx("badge", `badge-${status.tone}`)}>
                        {status.tone === "blue" && <Spinner className="auto-mini-spinner" />}
                        {status.label}
                      </span>
                    )}
                    {schedule.lastRunAt ? (
                      <>
                        <span className="auto-last-time">
                          {status ? "" : "上次运行 "}
                          {relativeTime(schedule.lastRunAt)}
                        </span>
                        <span className="auto-last-clock" title={absoluteTime(schedule.lastRunAt)}>
                          {clockTime(schedule.lastRunAt)}
                        </span>
                      </>
                    ) : (
                      !status && <span className="auto-last-time">尚未运行</span>
                    )}
                  </div>
                  <Button
                    variant="soft"
                    size="sm"
                    onClick={() => void runNow(schedule)}
                    disabled={Boolean(action)}
                  >
                    {running ? <Spinner /> : <Play />} {running ? "启动中…" : "立即运行"}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="auto-login">
        <div className="auto-login-main">
          <div className="sp-card-icon accent">
            <Rocket />
          </div>
          <div className="sp-toggle-text">
            <span className="sp-toggle-label">登录时启动 MoteBench</span>
            <span className="sp-toggle-hint">
              在你登录电脑后保持定时自动化继续运行。
              {loginError ? ` ${loginError}` : ""}
            </span>
          </div>
        </div>
        <Toggle
          checked={Boolean(openAtLogin)}
          onChange={(next) => void toggleLogin(next)}
          label="登录时启动 MoteBench"
          disabled={openAtLogin === null || loginBusy}
        />
      </div>

      {editor && (
        <ScheduleEditor
          key={editor.mode === "edit" ? `edit:${editor.schedule.id}` : `new:${editor.preset?.name ?? "blank"}`}
          initial={editor.mode === "edit" ? { schedule: editor.schedule } : { preset: editor.preset }}
          providers={providers}
          workspaces={workspaces}
          defaultDir={dir}
          onClose={() => setEditor(null)}
          onSaved={async () => {
            setEditor(null);
            await load(true);
          }}
        />
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- editor */

function ScheduleEditor({
  initial,
  providers,
  workspaces,
  defaultDir,
  onClose,
  onSaved,
}: {
  initial: { schedule?: Schedule; preset?: EmptyPreset };
  providers: ProvidersState | null;
  workspaces: WorkspaceFolder[];
  defaultDir: string;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}): JSX.Element {
  const existing = initial.schedule ?? null;
  const preset = initial.preset;

  const [name, setName] = useState(existing?.name ?? preset?.name ?? "");
  const [directory, setDirectory] = useState(() => {
    if (existing?.directory) return existing.directory;
    if (defaultDir) return defaultDir;
    return workspaces[0]?.directory ?? "";
  });
  const [prompt, setPrompt] = useState(existing?.prompt ?? preset?.prompt ?? "");
  const [cron, setCron] = useState(existing?.cron ?? preset?.cron ?? "0 9 * * *");
  const [enabled, setEnabled] = useState(existing?.enabled ?? true);
  const [reuseSession, setReuseSession] = useState(Boolean(existing?.reuseSession));
  const [sessionId, setSessionId] = useState(existing?.sessionId ?? "");
  const [modelValue, setModelValue] = useState(
    existing?.model?.provider && existing?.model?.id ? `${existing.model.provider}::${existing.model.id}` : "",
  );
  const [skill, setSkill] = useState(existing?.skill || "");
  const [skills, setSkills] = useState<string[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);

  const [cronState, setCronState] = useState<
    { status: "idle" | "checking" | "ok" | "error"; next?: number; error?: string }
  >({ status: "idle" });

  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsFailed, setSessionsFailed] = useState(false);

  // Live cron validation (debounced).
  useEffect(() => {
    const expr = cron.trim();
    if (!expr) {
      setCronState({ status: "idle" });
      return;
    }
    let cancelled = false;
    setCronState({ status: "checking" });
    const timer = window.setTimeout(() => {
      call("ValidateCron", expr)
        .then((next) => {
          if (cancelled) return;
          if (typeof next === "number" && Number.isFinite(next)) setCronState({ status: "ok", next });
          else setCronState({ status: "ok" });
        })
        .catch((err) => {
          if (cancelled) return;
          setCronState({ status: "error", error: errMessage(err, "无效的 Cron 表达式") });
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cron]);

  // Skills available in the selected workspace for the optional skill binding.
  useEffect(() => {
    if (!directory) {
      setSkills([]);
      return;
    }
    let cancelled = false;
    setSkillsLoading(true);
    call("SkillsLibrary", directory)
      .then((lib) => {
        if (cancelled) return;
        const names = (lib?.skills || []).map((sk) => sk.name).filter(Boolean);
        setSkills([...new Set(names)]);
      })
      .catch(() => {
        if (!cancelled) setSkills([]);
      })
      .finally(() => {
        if (!cancelled) setSkillsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [directory]);

  // Sessions available for the selected workspace when reusing a session.
  useEffect(() => {
    if (!reuseSession || !directory) {
      setSessions(null);
      setSessionsFailed(false);
      setSessionsLoading(false);
      return;
    }
    let cancelled = false;
    setSessionsLoading(true);
    setSessionsFailed(false);
    call("Sessions", directory, "")
      .then((list) => {
        if (!cancelled) setSessions(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled) {
          setSessions([]);
          setSessionsFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setSessionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reuseSession, directory]);

  const wsOptions = useMemo(() => {
    const list = workspaces.map((w) => ({
      directory: w.directory,
      name: w.name || basename(w.directory) || w.directory,
    }));
    if (directory && !list.some((w) => w.directory === directory)) {
      list.unshift({ directory, name: basename(directory) || directory });
    }
    return list;
  }, [workspaces, directory]);

  const modelGroups = useMemo(() => {
    const list = providers?.providers ?? [];
    return list
      .filter((p) => p.configured || p.keyless)
      .map((p) => {
        const models = new Set<string>();
        for (const m of p.models ?? []) if (m) models.add(m);
        if (p.defaultModel) models.add(p.defaultModel);
        if (p.model) models.add(p.model);
        return { id: p.id, label: p.displayName || p.id, models: [...models] };
      })
      .filter((g) => g.models.length > 0);
  }, [providers]);

  const modelValueExists =
    modelValue === "" || modelGroups.some((g) => g.models.some((m) => `${g.id}::${m}` === modelValue));

  const nameOk = name.trim().length > 0;
  const dirOk = directory.trim().length > 0;
  const promptOk = prompt.trim().length > 0;
  const cronError =
    !cron.trim()
      ? "请输入 Cron 表达式。"
      : cronState.status === "error"
        ? cronState.error || "无效的 Cron 表达式"
        : undefined;
  const cronReady = cron.trim().length > 0 && cronState.status === "ok";

  const close = () => {
    if (!saving) onClose();
  };

  const submit = async () => {
    setShowErrors(true);
    if (saving) return;
    if (!nameOk || !dirOk || !promptOk || !cronReady) return;
    setSaving(true);

    let model: ScheduleModel | undefined;
    if (modelValue) {
      const idx = modelValue.indexOf("::");
      if (idx > 0) {
        const provider = modelValue.slice(0, idx);
        const id = modelValue.slice(idx + 2);
        const keepVariant =
          existing?.model && existing.model.provider === provider && existing.model.id === id
            ? existing.model.variant
            : undefined;
        model = keepVariant ? { provider, id, variant: keepVariant } : { provider, id };
      }
    }

    const task: Partial<Schedule> = {
      ...(existing ? { id: existing.id } : {}),
      name: name.trim(),
      directory,
      prompt: prompt.trim(),
      cron: cron.trim(),
      enabled,
      reuseSession,
      sessionId: reuseSession ? sessionId.trim() : "",
      skill: skill.trim(),
      ...(model ? { model } : {}),
    };

    try {
      const saved = await call("SaveSchedule", task);
      toast(existing ? `已保存 ${saved?.name || name.trim()}` : `已创建 ${saved?.name || name.trim()}`, "success");
      await onSaved();
    } catch (err) {
      toastError(err, existing ? "无法保存自动化" : "无法创建自动化");
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={close}
      title={existing ? "编辑自动化" : "新建自动化"}
      subtitle="Mote 会在所选工作区中打开会话，并按你的计划发送此提示词。"
      icon={<CalendarClock size={17} />}
      size="lg"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={close} disabled={saving}>
            取消
          </Button>
          <Button
            type="submit"
            form="schedule-editor-form"
            variant="primary"
            disabled={saving || cronState.status === "checking"}
          >
            {saving ? <Spinner /> : <Save />}{" "}
            {saving ? "保存中…" : existing ? "保存更改" : "创建自动化"}
          </Button>
        </>
      }
    >
      <form
        id="schedule-editor-form"
        className="sp-form auto-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        <div className="sp-form-row">
          <Field
            label="名称"
            error={showErrors && !nameOk ? "请输入此自动化的名称。" : undefined}
          >
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => setShowErrors(true)}
              placeholder="早晨站会"
              autoFocus
            />
          </Field>

          <Field label="工作区" error={showErrors && !dirOk ? "请选择工作区。" : undefined}>
            <select className="select" value={directory} onChange={(e) => setDirectory(e.target.value)}>
              {wsOptions.length === 0 && <option value="">没有可用的工作区</option>}
              {wsOptions.map((w) => (
                <option key={w.directory} value={w.directory}>
                  {w.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field
          label="提示词"
          error={showErrors && !promptOk ? "请输入要运行的提示词。" : undefined}
          hint="编写自包含的指令。除非复用会话，否则每次运行都会启动新会话。"
        >
          <textarea
            className="textarea auto-prompt-input"
            rows={5}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onBlur={() => setShowErrors(true)}
            placeholder="回顾最近 24 小时的提交，总结有哪些变化以及下一步应关注什么…"
          />
        </Field>

        <div className="auto-schedule">
          <div className="sp-label">计划</div>
          <div className="auto-preset-chips">
            {CRON_PRESETS.map((p) => (
              <button
                key={p.cron}
                type="button"
                className={cx("auto-chip", cron.trim() === p.cron && "active")}
                onClick={() => setCron(p.cron)}
              >
                {p.label}
                <code>{p.cron}</code>
              </button>
            ))}
          </div>
          <Field
            label="Cron 表达式"
            hint="五个字段：分钟、小时、日、月、星期。"
          >
            <input
              className={cx("input input-mono auto-cron-input", cronError && "auto-input-error")}
              value={cron}
              onChange={(e) => setCron(e.target.value)}
              placeholder="0 9 * * *"
              spellCheck={false}
              aria-invalid={Boolean(cronError)}
            />
          </Field>
          <div className={cx("auto-cron-status", cronState.status)} aria-live="polite">
            {cronState.status === "checking" && (
              <>
                <Spinner className="auto-mini-spinner" /> 正在检查计划…
              </>
            )}
            {cronState.status === "ok" && (
              <>
                <Check size={13} />
                <span>
                  {cronState.next
                    ? `下次运行 ${absoluteTime(cronState.next)} · ${relativeFuture(cronState.next)}`
                    : "计划有效"}
                </span>
              </>
            )}
            {cronState.status === "error" && (
              <>
                <AlertCircle size={13} />
                <span>{cronState.error || "无效的 Cron 表达式"}</span>
              </>
            )}
            {cronState.status === "idle" && (
              <span className="auto-cron-status-idle">输入 Cron 表达式或选择上方的预设。</span>
            )}
          </div>
        </div>

        <div className="auto-options">
          <div className="sp-label">选项</div>
          <div className="sp-toggle-row">
            <div className="sp-toggle-text">
              <span className="sp-toggle-label">启用</span>
              <span className="sp-toggle-hint">保存后立即开始运行。</span>
            </div>
            <Toggle checked={enabled} onChange={setEnabled} label="启用" />
          </div>
          <div className="sp-toggle-row">
            <div className="sp-toggle-text">
              <span className="sp-toggle-label">复用会话</span>
              <span className="sp-toggle-hint">
                每次运行继续同一对话，而不是启动新对话。
              </span>
            </div>
            <Toggle checked={reuseSession} onChange={setReuseSession} label="复用会话" />
          </div>

          {reuseSession &&
            (sessionsFailed ? (
              <Field
                label="会话 ID（可选）"
                hint="留空则让 Mote 创建并记住专用会话。"
              >
                <input
                  className="input input-mono"
                  value={sessionId}
                  onChange={(e) => setSessionId(e.target.value)}
                  placeholder="现有会话 ID"
                  spellCheck={false}
                />
              </Field>
            ) : (
              <Field
                label="会话"
                extra={sessionsLoading ? <Spinner /> : undefined}
                hint="保持自动，在首次运行时创建专用会话。"
              >
                <select
                  className="select"
                  value={sessionId}
                  onChange={(e) => setSessionId(e.target.value)}
                  disabled={sessionsLoading}
                >
                  <option value="">新建专用会话（自动）</option>
                  {sessionId && !(sessions ?? []).some((s) => s.id === sessionId) && (
                    <option value={sessionId}>{sessionId}（已保存）</option>
                  )}
                  {(sessions ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title || "未命名会话"} · {s.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </Field>
            ))}

          <Field label="模型" hint="可选。保持默认以在每次运行时使用当前提供商的模型。">
            <select className="select" value={modelValue} onChange={(e) => setModelValue(e.target.value)}>
              <option value="">默认模型</option>
              {modelValue && !modelValueExists && (
                <option value={modelValue}>{modelValue.replace("::", " / ")}（当前）</option>
              )}
              {modelGroups.map((group) => (
                <optgroup key={group.id} label={group.label}>
                  {group.models.map((m) => (
                    <option key={m} value={`${group.id}::${m}`}>
                      {m}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Field>

          <Field
            label="绑定技能"
            extra={skillsLoading ? <Spinner /> : undefined}
            hint="可选。运行时会提示智能体优先使用所选技能；留空则不绑定。"
          >
            <select className="select" value={skill} onChange={(e) => setSkill(e.target.value)} disabled={skillsLoading}>
              <option value="">不绑定技能</option>
              {skill && !skills.includes(skill) && <option value={skill}>{skill}（已保存）</option>}
              {skills.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </form>
    </Modal>
  );
}
