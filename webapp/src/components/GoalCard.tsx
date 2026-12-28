import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitCommitHorizontal,
  GitCompare,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  Target,
  XCircle,
} from "lucide-react";
import { call } from "../bridge";
import { cx, formatCost, relativeTime } from "../lib/format";
import { formatGoalCost, goalStatusMeta, goalVerifyMeta } from "../lib/goal";
import type { GoalRecoveryReport, GoalRequest, GoalState } from "../types";
import { Button, IconButton, Spinner } from "./ui";

export interface GoalCardProps {
  dir?: string;
  sessionId?: string;
  goal: GoalState;
  variant: "banner" | "panel";
  stopping?: boolean;
  onStop?: () => void;
  onOpenChanges?: () => void;
  onRefresh?: () => void;
  onResumeGoal?: (req: GoalRequest) => void;
}

function shortHash(hash?: string): string {
  const h = (hash || "").trim();
  return h.length > 8 ? h.slice(0, 8) : h;
}

export function GoalCard({
  dir,
  sessionId,
  goal,
  variant,
  stopping,
  onStop,
  onOpenChanges,
  onRefresh,
  onResumeGoal,
}: GoalCardProps) {
  const status = goalStatusMeta(goal.status);
  const verify = goalVerifyMeta(goal);
  const needsAttention =
    goal.status === "blocked" ||
    goal.status === "interrupted" ||
    goal.status === "budget_exceeded" ||
    goal.status === "max_cycles" ||
    verify.tone === "error";
  const recoverable = goal.status !== "running" && goal.status !== "completed";

  const [expanded, setExpanded] = useState<boolean>(() => variant === "panel" || needsAttention);
  const [recovery, setRecovery] = useState<GoalRecoveryReport | null>(null);
  const [checkingSite, setCheckingSite] = useState(false);

  const loadRecovery = useCallback(async () => {
    if (!dir || !sessionId || !recoverable) return;
    setCheckingSite(true);
    try {
      const rep = await call("GoalRecovery", dir, sessionId);
      setRecovery(rep || null);
    } catch {
      setRecovery(null);
    } finally {
      setCheckingSite(false);
    }
  }, [dir, sessionId, recoverable]);

  useEffect(() => {
    if (variant === "banner" && needsAttention) {
      setExpanded(true);
    }
  }, [variant, needsAttention, goal.id, goal.status]);

  useEffect(() => {
    if (!recoverable || !dir || !sessionId) {
      setRecovery(null);
      return;
    }
    if (expanded || variant === "panel") {
      void loadRecovery();
    }
  }, [recoverable, dir, sessionId, expanded, variant, goal.updated_at, loadRecovery]);

  const cycleMax = goal.max_cycles || 0;
  const cyclePct = cycleMax > 0 ? Math.min(100, Math.round((Math.max(0, goal.cycle) / cycleMax) * 100)) : 0;
  const costText = formatGoalCost(goal, formatCost);
  const milestones = goal.milestones || [];
  const deadEnds = goal.dead_ends || [];

  const handleResume = () => {
    if (!onResumeGoal) return;
    const remCycles = recovery?.remaining_cycles && recovery.remaining_cycles > 0 ? recovery.remaining_cycles : Math.max(2, goal.max_cycles || 4);
    const remCost = recovery?.remaining_cost_usd && recovery.remaining_cost_usd > 0 ? Number(recovery.remaining_cost_usd.toFixed(4)) : undefined;
    onResumeGoal({
      goal: goal.goal,
      verify: goal.verify_command || undefined,
      max_cycles: remCycles,
      max_cost_usd: remCost,
    });
  };

  const statusIcon = status.running ? (
    <Spinner className="goal-spin" />
  ) : status.tone === "success" ? (
    <CheckCircle2 size={14} />
  ) : status.tone === "warn" ? (
    <AlertTriangle size={14} />
  ) : (
    <Target size={14} />
  );

  const verifyIcon =
    verify.tone === "success" ? (
      <CheckCircle2 size={12} />
    ) : verify.tone === "error" ? (
      <XCircle size={12} />
    ) : (
      <ShieldAlert size={12} />
    );

  const renderRecoveryBox = () => {
    if (!recoverable) return null;
    const dirty = recovery?.dirty_files || [];
    const warnings = recovery?.warnings || [];
    return (
      <div className="goal-recovery-box">
        <div className="goal-recovery-head">
          <span className="goal-detail-label">现场核对与恢复</span>
          <div className="goal-recovery-actions">
            {dir && sessionId && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={checkingSite}
                onClick={() => void loadRecovery()}
              >
                <RefreshCw size={11} className={checkingSite ? "ctx-spin" : undefined} />
                核对现场
              </button>
            )}
            {onOpenChanges && (
              <button type="button" className="btn btn-sm" onClick={onOpenChanges}>
                <GitCompare size={11} />
                查看变更
              </button>
            )}
            {onResumeGoal && (recovery ? recovery.can_resume : true) && (
              <button type="button" className="btn btn-sm btn-primary" onClick={handleResume}>
                <Play size={11} />
                继续目标
              </button>
            )}
          </div>
        </div>

        <div className="goal-recovery-grid">
          {(goal.base_commit || recovery?.current_head) && (
            <span className={cx("goal-recovery-chip mono", recovery?.head_changed && "is-warn")}>
              <GitCommitHorizontal size={12} />
              基线 {shortHash(goal.base_commit) || "—"}
              {recovery?.current_head && ` → 当前 ${shortHash(recovery.current_head)}`}
              {recovery?.head_changed ? "（已变化）" : ""}
            </span>
          )}
          {recovery && (
            <span className="goal-recovery-chip mono">
              剩余轮次：{recovery.remaining_cycles ?? 0}
            </span>
          )}
          {goal.max_cost_usd ? (
            <span className="goal-recovery-chip mono">
              剩余预算：{formatCost(recovery?.remaining_cost_usd ?? Math.max(0, goal.max_cost_usd - (goal.total_cost_usd || 0)))}
            </span>
          ) : null}
          {dirty.length > 0 && (
            <span className="goal-recovery-chip is-warn">
              工作区未提交文件：{dirty.length} 个
            </span>
          )}
        </div>

        {dirty.length > 0 && (
          <div className="goal-recovery-files mono">
            {dirty.slice(0, 6).join(" · ")}
            {dirty.length > 6 ? ` …等 ${dirty.length} 个文件` : ""}
          </div>
        )}

        {warnings.length > 0 ? (
          <ul className="goal-log-list">
            {warnings.map((w, i) => (
              <li key={i} className="is-warn">
                <AlertTriangle size={12} />
                <span>{w}</span>
              </li>
            ))}
          </ul>
        ) : goal.status === "interrupted" ? (
          <div className="goal-hint-box">
            上次进程中断，目标未自动重放。请先核对工作区改动，再决定是否手动继续。
          </div>
        ) : null}
      </div>
    );
  };

  if (variant === "panel") {
    return (
      <div className="goal-panel">
        <div className="goal-panel-head">
          <span className={cx("goal-pill", `is-${status.tone}`)}>
            {statusIcon}
            {status.label}
          </span>
          <span className="goal-meta-chip mono">
            第 {goal.cycle || 0}
            {cycleMax > 0 ? ` / ${cycleMax}` : ""} 轮
          </span>
          {onRefresh && (
            <IconButton size="sm" label="刷新目标状态" onClick={onRefresh}>
              <RefreshCw size={12} />
            </IconButton>
          )}
          {status.running && onStop && (
            <Button size="sm" variant="danger" disabled={stopping} onClick={onStop}>
              {stopping ? <Spinner /> : <Square size={11} fill="currentColor" />}
              停止
            </Button>
          )}
        </div>

        <p className="goal-panel-text">{goal.goal}</p>

        {cycleMax > 0 && (
          <div className="goal-progress" aria-label="目标轮次进度">
            <span className={cx("goal-progress-fill", `is-${status.tone}`)} style={{ width: `${cyclePct}%` }} />
          </div>
        )}

        <div className="goal-metrics">
          <span className={cx("goal-verify-chip", `is-${verify.tone}`)} title={goal.verify_command || verify.label}>
            {verifyIcon}
            {verify.label}
          </span>
          <span className="goal-meta-chip mono">{goal.total_steps} 步</span>
          <span className="goal-meta-chip mono">{goal.total_tool_calls} 工具</span>
          <span className="goal-meta-chip mono">{costText}</span>
        </div>

        {goal.verify_command && (
          <div className="goal-detail-block">
            <span className="goal-detail-label">验证命令</span>
            <code className="goal-code mono">{goal.verify_command}</code>
          </div>
        )}

        {verify.detail && (
          <div className={cx("goal-verify-summary", `is-${verify.tone}`)}>
            <span className="goal-detail-label">最近验证输出</span>
            <div className="goal-summary-text mono selectable">{verify.detail}</div>
          </div>
        )}

        {goal.last_error && (
          <div className="goal-error-box selectable">
            <AlertTriangle size={13} />
            <span>{goal.last_error}</span>
          </div>
        )}

        {renderRecoveryBox()}

        {milestones.length > 0 && (
          <div className="goal-detail-block">
            <span className="goal-detail-label">进展记录</span>
            <ul className="goal-log-list">
              {milestones.map((m, i) => (
                <li key={i} className="is-ok">
                  <CheckCircle2 size={12} />
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {deadEnds.length > 0 && (
          <div className="goal-detail-block">
            <span className="goal-detail-label">失败尝试</span>
            <ul className="goal-log-list">
              {deadEnds.map((d, i) => (
                <li key={i} className="is-warn">
                  <AlertTriangle size={12} />
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {goal.updated_at && (
          <div className="goal-foot-meta">更新于 {relativeTime(goal.updated_at) || goal.updated_at}</div>
        )}
      </div>
    );
  }

  return (
    <div className={cx("goal-banner", `is-${status.tone}`, expanded && "is-open")}>
      <div className="goal-banner-row">
        <button
          type="button"
          className="goal-banner-toggle"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          title={expanded ? "收起目标详情" : "展开目标详情"}
        >
          <span className="goal-banner-chevron">
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </span>
          <span className={cx("goal-pill", `is-${status.tone}`)}>
            {statusIcon}
            {status.label}
          </span>
          <span className="goal-banner-title truncate" title={goal.goal}>
            {goal.goal}
          </span>
        </button>

        <div className="goal-banner-right">
          <span className={cx("goal-verify-chip", `is-${verify.tone}`)} title={verify.detail || goal.verify_command || verify.label}>
            {verifyIcon}
            <span>{verify.label}</span>
          </span>
          <span className="goal-meta-chip mono">
            {goal.cycle || 0}
            {cycleMax > 0 ? `/${cycleMax}` : ""} 轮
          </span>
          <span className="goal-meta-chip mono">{costText}</span>
          {status.running && onStop && (
            <button
              type="button"
              className="btn btn-sm goal-stop-btn"
              disabled={stopping}
              onClick={onStop}
            >
              {stopping ? <Spinner /> : <Square size={11} fill="currentColor" />}
              停止目标
            </button>
          )}
          {!status.running && onOpenChanges && (
            <button type="button" className="btn btn-sm" onClick={onOpenChanges}>
              <GitCompare size={12} />
              查看变更
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="goal-banner-body">
          <div className="goal-banner-meta-line">
            <span>步数：<strong className="mono">{goal.total_steps}</strong></span>
            <span>工具调用：<strong className="mono">{goal.total_tool_calls}</strong></span>
            <span>费用：<strong className="mono">{costText}</strong></span>
            {goal.base_commit && (
              <span>基线：<code className="goal-code mono">{shortHash(goal.base_commit)}</code></span>
            )}
            {goal.verify_command ? (
              <span className="truncate" title={goal.verify_command}>
                验证命令：<code className="goal-code mono">{goal.verify_command}</code>
              </span>
            ) : (
              <span>验收范围：仅按模型自然结束与计划完成判定（未运行外部验证命令）</span>
            )}
          </div>

          {verify.detail && (
            <div className={cx("goal-verify-summary", `is-${verify.tone}`)}>
              <span className="goal-detail-label">最近验证输出</span>
              <div className="goal-summary-text mono selectable">{verify.detail}</div>
            </div>
          )}

          {goal.last_error && (
            <div className="goal-error-box selectable">
              <AlertTriangle size={13} />
              <span>{goal.last_error}</span>
            </div>
          )}

          {renderRecoveryBox()}

          {(milestones.length > 0 || deadEnds.length > 0) && (
            <div className="goal-banner-lists">
              {milestones.length > 0 && (
                <div className="goal-detail-block">
                  <span className="goal-detail-label">进展记录</span>
                  <ul className="goal-log-list">
                    {milestones.slice(-4).map((m, i) => (
                      <li key={i} className="is-ok">
                        <CheckCircle2 size={12} />
                        <span>{m}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {deadEnds.length > 0 && (
                <div className="goal-detail-block">
                  <span className="goal-detail-label">失败尝试</span>
                  <ul className="goal-log-list">
                    {deadEnds.slice(-3).map((d, i) => (
                      <li key={i} className="is-warn">
                        <AlertTriangle size={12} />
                        <span>{d}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
