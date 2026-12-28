import type { Capabilities, GoalState } from "../types";

export interface GoalStatusMeta {
  label: string;
  tone: "running" | "success" | "warn" | "muted";
  running: boolean;
  terminal: boolean;
}

export interface GoalVerifyMeta {
  label: string;
  tone: "success" | "error" | "muted";
  detail: string;
  verified: boolean;
}

function parseSemver(raw?: string): [number, number, number] | null {
  if (!raw) return null;
  const m = raw.trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function semverAtLeast(ver: [number, number, number], target: [number, number, number]): boolean {
  for (let i = 0; i < 3; i++) {
    if (ver[i] !== target[i]) return ver[i] > target[i];
  }
  return true;
}

/**
 * Probes whether the connected Mote runtime supports HTTP Goal endpoints.
 * Returns true when capabilities explicitly advertise "goal", when running
 * Mote >= 2.4.2 (which introduced /api/v1/sessions/{id}/goal), or before
 * capabilities have been loaded (server-side StartGoal still guards).
 */
export function supportsGoalCapability(caps?: Capabilities | null): boolean {
  if (!caps) return true;
  if (Array.isArray(caps.features) && caps.features.includes("goal")) return true;
  const ver = parseSemver(caps.version);
  if (!ver) return !caps.version || /dev|main|nightly/i.test(caps.version);
  return semverAtLeast(ver, [2, 4, 2]);
}

export function isGoalRunning(goal?: GoalState | null): boolean {
  return Boolean(goal && goal.status === "running");
}

export function goalStatusMeta(status?: string): GoalStatusMeta {
  switch (status) {
    case "running":
      return { label: "目标运行中", tone: "running", running: true, terminal: false };
    case "completed":
      return { label: "已完成", tone: "success", running: false, terminal: true };
    case "blocked":
      return { label: "已阻断", tone: "warn", running: false, terminal: true };
    case "cancelled":
      return { label: "已停止", tone: "muted", running: false, terminal: true };
    case "budget_exceeded":
      return { label: "达到费用上限", tone: "warn", running: false, terminal: true };
    case "max_cycles":
      return { label: "达到最大轮数", tone: "warn", running: false, terminal: true };
    case "interrupted":
      return { label: "已中断", tone: "warn", running: false, terminal: true };
    default:
      return { label: status || "未知状态", tone: "muted", running: false, terminal: true };
  }
}

export function goalVerifyMeta(goal: GoalState): GoalVerifyMeta {
  const cmd = (goal.verify_command || "").trim();
  const summary = (goal.last_verify_summary || "").trim();
  if (!cmd) {
    return {
      label: "未配置验证（未自动验证）",
      tone: "muted",
      detail: "",
      verified: false,
    };
  }
  if (summary) {
    if (goal.last_verify_ok) {
      return { label: "验证通过", tone: "success", detail: summary, verified: true };
    }
    return { label: "验证失败", tone: "error", detail: summary, verified: false };
  }
  if (goal.last_verify_ok) {
    return { label: "验证通过", tone: "success", detail: "", verified: true };
  }
  return {
    label: goal.status === "running" ? "等待验证" : "未完成验证",
    tone: "muted",
    detail: "",
    verified: false,
  };
}

export function formatGoalCost(goal: GoalState, formatCostFn: (usd?: number) => string): string {
  const cost = goal.total_cost_usd || goal.usage?.cost_usd || 0;
  if (cost > 0) return formatCostFn(cost);
  const tokens =
    (goal.usage?.input_tokens || 0) +
    (goal.usage?.output_tokens || 0) +
    (goal.usage?.cache_read_tokens || 0) +
    (goal.usage?.cache_write_tokens || 0);
  if (tokens > 0 || goal.total_steps > 0) return "费用未知";
  return "$0.00";
}
