import assert from "node:assert/strict";
import {
  formatGoalCost,
  goalStatusMeta,
  goalVerifyMeta,
  isGoalRunning,
  supportsGoalCapability,
} from "../src/lib/goal.ts";
import { applySessionEvent, approvalFromPayload, askFromPayload, runtimeFromSnapshot } from "../src/lib/runtime.ts";

// 1. Capability probing for new and old Mote kernels.
assert.equal(supportsGoalCapability(null), true);
assert.equal(supportsGoalCapability({ features: ["goal"], version: "2.3.0" }), true);
assert.equal(supportsGoalCapability({ features: ["streaming"], version: "2.4.2" }), true);
assert.equal(supportsGoalCapability({ features: ["streaming"], version: "2.5.0" }), true);
assert.equal(supportsGoalCapability({ features: ["streaming"], version: "dev" }), true);
assert.equal(supportsGoalCapability({ features: ["streaming"], version: "2.4.1" }), false);
assert.equal(supportsGoalCapability({ features: ["streaming"], version: "2.3.9" }), false);

// 2. Status and verification presentation.
assert.equal(goalStatusMeta("running").running, true);
assert.equal(goalStatusMeta("completed").tone, "success");
assert.equal(goalStatusMeta("interrupted").tone, "warn");
assert.equal(goalStatusMeta("blocked").label, "已阻断");

const unverified = goalVerifyMeta({
  id: "g1",
  session_id: "s1",
  goal: "refactor",
  status: "completed",
  cycle: 1,
  max_cycles: 4,
  total_steps: 2,
  total_tool_calls: 1,
  total_cost_usd: 0,
  last_verify_ok: false,
  started_at: "",
  updated_at: "",
});
assert.equal(unverified.verified, false);
assert.equal(unverified.tone, "muted");
assert.match(unverified.label, /未自动验证/);

const failedVerify = goalVerifyMeta({
  id: "g2",
  session_id: "s1",
  goal: "fix",
  verify_command: "go test ./...",
  status: "blocked",
  cycle: 2,
  max_cycles: 4,
  total_steps: 4,
  total_tool_calls: 2,
  total_cost_usd: 0,
  usage: { input_tokens: 1200, output_tokens: 300 },
  last_verify_ok: false,
  last_verify_summary: "FAIL ./pkg/foo",
  started_at: "",
  updated_at: "",
});
assert.equal(failedVerify.tone, "error");
assert.equal(failedVerify.detail, "FAIL ./pkg/foo");

// Cost unknown when tokens/steps exist without pricing.
assert.equal(formatGoalCost({ total_cost_usd: 0, total_steps: 3, usage: { input_tokens: 100 } }, (n) => `$${n}`), "费用未知");
assert.equal(formatGoalCost({ total_cost_usd: 0.015, total_steps: 3 }, (n) => `$${n.toFixed(3)}`), "$0.015");
assert.equal(formatGoalCost({ total_cost_usd: 0, total_steps: 0 }, (n) => `$${n}`), "$0.00");

// 3. Snapshot hydration and goal_finished notice handling.
const runningGoal = {
  id: "g3",
  session_id: "s1",
  goal: "pass tests",
  verify_command: "npm test",
  status: "running",
  cycle: 1,
  max_cycles: 4,
  total_steps: 1,
  total_tool_calls: 1,
  total_cost_usd: 0,
  last_verify_ok: false,
  started_at: "",
  updated_at: "",
};
const snap = runtimeFromSnapshot(
  "/ws",
  "s1",
  { messages: [], lastSeq: 10, draft: "" },
  { busy: false, last_seq: 10, pending_approvals: [], pending_asks: [] },
  null,
  runningGoal,
);
assert.equal(snap.busy, true);
assert.equal(isGoalRunning(snap.goal), true);

const finished = applySessionEvent(snap, {
  seq: 11,
  session_id: "s1",
  timestamp: "",
  type: "notice",
  payload: { kind: "goal_finished", status: "completed", success: true },
});
assert.equal(finished.busy, false);
assert.equal(finished.goal?.status, "completed");

const interruptedSnap = runtimeFromSnapshot(
  "/ws",
  "s1",
  { messages: [], lastSeq: 10, draft: "" },
  { busy: false, last_seq: 10, pending_approvals: [], pending_asks: [] },
  null,
  { ...runningGoal, status: "interrupted" },
);
assert.equal(interruptedSnap.busy, false);
assert.equal(interruptedSnap.interrupted, true);

// 4. Background subagent pending approval/ask payload metadata preservation.
const appr = approvalFromPayload({
  approval_id: "a1",
  tool_name: "run_command",
  risk_level: "exec",
  summary: "Allow test?",
  source_session_id: "sub-1",
  parent_session_id: "s1",
  agent_profile: "coder",
  expires_at: "2026-12-28T03:00:00Z",
});
assert.equal(appr.sourceSessionId, "sub-1");
assert.equal(appr.parentSessionId, "s1");
assert.equal(appr.agentProfile, "coder");
assert.equal(appr.expiresAt, "2026-12-28T03:00:00Z");

const ask = askFromPayload({
  ask_id: "k1",
  question: "Continue?",
  source_session_id: "sub-1",
  parent_session_id: "s1",
  agent_profile: "reviewer",
  expires_at: "2026-12-28T03:00:00Z",
});
assert.equal(ask.agentProfile, "reviewer");
assert.equal(ask.parentSessionId, "s1");
