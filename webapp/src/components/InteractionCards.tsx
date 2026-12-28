import { useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  HelpCircle,
  MessageCircleQuestion,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Square,
  XCircle,
} from "lucide-react";
import { clockTime, cx } from "../lib/format";
import type { ApprovalPending, AskPending } from "../lib/runtime";
import type { AskOption, AskQuestion } from "../types";
import { toastError } from "./ui";

function riskClass(risk: string): string {
  switch (risk) {
    case "exec":
      return "badge-amber";
    case "write":
      return "badge-red";
    default:
      return "badge-blue";
  }
}

function riskLabel(risk: string): string {
  switch (risk) {
    case "exec":
      return "执行";
    case "write":
      return "写入";
    case "read":
      return "读取";
    default:
      return risk;
  }
}

function MiniDiff({ patch }: { patch: string }) {
  const lines = patch.split("\n");
  const shown = lines.slice(0, 400);
  return (
    <pre className="appr-diff mono selectable">
      {shown.map((line, i) => {
        const cls = line.startsWith("+++") || line.startsWith("---")
          ? "di-meta"
          : line.startsWith("@@")
            ? "di-hunk"
            : line.startsWith("+")
              ? "di-add"
              : line.startsWith("-")
                ? "di-del"
                : line.startsWith("diff ") || line.startsWith("index ")
                  ? "di-meta"
                  : "";
        return (
          <span key={i} className={cls}>
            {line || " "}
          </span>
        );
      })}
      {lines.length > 400 && <span className="di-meta">… 还有 {lines.length - 400} 行</span>}
    </pre>
  );
}

export function ApprovalCard({
  approval,
  onRespond,
}: {
  approval: ApprovalPending;
  onRespond: (approved: boolean, always: boolean) => Promise<void>;
}) {
  const [responding, setResponding] = useState<"allow" | "always" | "deny" | null>(null);
  const argsJson = useMemo(() => {
    if (!approval.args || Object.keys(approval.args).length === 0) return "";
    try {
      return JSON.stringify(approval.args, null, 2);
    } catch {
      return "";
    }
  }, [approval.args]);

  const respond = async (approved: boolean, always: boolean, key: "allow" | "always" | "deny") => {
    if (responding) return;
    setResponding(key);
    try {
      await onRespond(approved, always);
    } catch (e) {
      toastError(e);
      setResponding(null);
    }
  };

  return (
    <div className="appr-card" role="alertdialog" aria-label={`需要批准：${approval.toolName}`}>
      <div className="appr-head">
        <span className="appr-icon">
          <ShieldAlert size={17} />
        </span>
        <div className="appr-title-wrap">
          <div className="appr-title">
            需要审批
            <span className="appr-tool mono">{approval.toolName}</span>
            <span className={cx("badge", riskClass(approval.riskLevel))}>{riskLabel(approval.riskLevel)}</span>
            {approval.agentProfile && (
              <span className="badge badge-accent">后台子代理 · {approval.agentProfile}</span>
            )}
            {approval.expiresAt && (
              <span className="appr-expires mono" title={`过期时间 ${approval.expiresAt}`}>
                截止 {clockTime(approval.expiresAt)}
              </span>
            )}
          </div>
          <div className="appr-summary">{approval.summary}</div>
          {approval.reason && <div className="appr-reason">{approval.reason}</div>}
        </div>
      </div>
      {approval.diff && (
        <div className="appr-preview">
          <MiniDiff patch={approval.diff} />
        </div>
      )}
      {!approval.diff && argsJson && (
        <div className="appr-preview">
          <pre className="appr-args mono selectable">{argsJson}</pre>
        </div>
      )}
      <div className="appr-actions">
        <button type="button" className="btn btn-danger btn-sm" disabled={Boolean(responding)} onClick={() => void respond(false, false, "deny")}>
          {responding === "deny" ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <ShieldX size={14} />}
          拒绝
        </button>
        <span className="spacer" />
        <button type="button" className="btn btn-sm" disabled={Boolean(responding)} title="在当前会话余下的时间里始终允许此工具调用" onClick={() => void respond(true, true, "always")}>
          {responding === "always" ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <ShieldCheck size={14} />}
          始终允许
        </button>
        <button type="button" className="btn btn-primary btn-sm" disabled={Boolean(responding)} onClick={() => void respond(true, false, "allow")}>
          {responding === "allow" ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <Check size={14} />}
          允许一次
        </button>
      </div>
    </div>
  );
}

function normalizeQuestionOptions(options: unknown): AskOption[] {
  if (!Array.isArray(options)) return [];
  const out: AskOption[] = [];
  for (const item of options) {
    if (typeof item === "string") out.push({ label: item });
    else if (item && typeof item === "object") {
      const o = item as Record<string, any>;
      const label = String(o.label ?? o.value ?? o.title ?? "").trim();
      if (label) out.push({ label, description: typeof o.description === "string" ? o.description : undefined });
    }
  }
  return out;
}

function buildQuestions(ask: AskPending): AskQuestion[] {
  if (ask.questions.length > 0) return ask.questions;
  return [
    {
      id: "answer",
      question: ask.question || "智能体需要你的输入",
      options: ask.options,
      multiple: ask.multiple,
      allow_other: ask.allowOther || ask.options.length === 0,
    },
  ];
}

export function AskCard({ ask, onAnswer }: { ask: AskPending; onAnswer: (answer: string) => Promise<void> }) {
  const questions = useMemo(() => buildQuestions(ask), [ask]);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const toggleOption = (q: AskQuestion, option: string) => {
    if (submitting) return;
    setError("");
    setSelected((prev) => {
      const cur = prev[q.id] || [];
      if (q.multiple) {
        return { ...prev, [q.id]: cur.includes(option) ? cur.filter((x) => x !== option) : [...cur, option] };
      }
      return { ...prev, [q.id]: [option] };
    });
  };

  const answerText = (q: AskQuestion): string => {
    const picks = selected[q.id] || [];
    const other = (custom[q.id] || "").trim();
    if (q.multiple) {
      const parts = [...picks];
      if (other) parts.push(other);
      return parts.join(", ");
    }
    const free = other || picks[0] || "";
    return free;
  };

  const canSubmit = questions.every((q) => answerText(q).length > 0);

  const submit = async () => {
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    setError("");
    let answer: string;
    if (questions.length === 1) {
      answer = answerText(questions[0]);
    } else {
      answer = questions
        .map((q) => `${q.question || q.header || "问题"}：${answerText(q)}`)
        .join("\n");
    }
    try {
      await onAnswer(answer);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      setSubmitting(false);
    }
  };

  return (
    <div className="ask-card" role="dialog" aria-label="智能体提问">
      <div className="ask-head">
        <span className="ask-icon">
          <MessageCircleQuestion size={17} />
        </span>
        <div className="ask-title-wrap">
          <div className="ask-kicker">智能体需要你的输入</div>
          {questions.length === 1 && <div className="ask-title">{questions[0].question || ask.question}</div>}
        </div>
      </div>

      <div className="ask-body">
        {questions.map((q) => {
          const options = normalizeQuestionOptions(q.options);
          const picks = selected[q.id] || [];
          const allowCustom = q.allow_other !== false || options.length === 0;
          return (
            <div key={q.id} className="ask-question">
              {questions.length > 1 && (
                <div className="ask-question-title">
                  {q.header && <span className="badge badge-accent">{q.header}</span>}
                  <span>{q.question}</span>
                </div>
              )}
              {options.length > 0 && (
                <div className={cx("ask-options", q.multiple && "multi")}>
                  {options.map((opt) => {
                    const active = picks.includes(opt.label);
                    return (
                      <button
                        type="button"
                        key={opt.label}
                        className={cx("ask-option", active && "selected")}
                        disabled={submitting}
                        onClick={() => toggleOption(q, opt.label)}
                      >
                        <span className="ask-option-mark">{q.multiple ? active ? <CheckCircle2 size={15} /> : <Square size={15} /> : active ? <CheckCircle2 size={15} /> : <Square size={15} />}</span>
                        <span className="ask-option-text">
                          <span className="ask-option-label">{opt.label}</span>
                          {opt.description && <span className="ask-option-desc">{opt.description}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              {allowCustom && (
                <input
                  className="input input-sm ask-custom"
                  placeholder={options.length ? "或输入自定义回答…" : "输入你的回答…"}
                  value={custom[q.id] || ""}
                  disabled={submitting}
                  onChange={(e) => setCustom((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void submit();
                    }
                  }}
                />
              )}
            </div>
          );
        })}
        {error && (
          <div className="field-error" style={{ marginTop: 8 }}>
            <XCircle size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />
            {error}
          </div>
        )}
      </div>

      <div className="ask-actions">
        <span className="ask-hint">
          <HelpCircle size={12} /> 你的回答将发送回智能体
        </span>
        <span className="spacer" />
        <button type="button" className="btn btn-primary btn-sm" disabled={!canSubmit || submitting} onClick={() => void submit()}>
          {submitting ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <Check size={14} />}
          提交回答
        </button>
      </div>
    </div>
  );
}
