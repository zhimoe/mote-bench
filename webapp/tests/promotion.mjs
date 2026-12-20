import assert from "node:assert/strict";
import {
  applySessionEvent as apply,
  messageFromPrompt,
  reconcilePendingUser,
  runtimeFromSnapshot,
} from "../src/lib/runtime.ts";

// 1. Promoted queue item with same text & different image keeps user_message_id and images.
const item = { id: "q2", text: "继续", images: [{ name: "second.png" }] };
const state = {
  sessionId: "s",
  messages: [{ id: "m1", role: "user", content: item.text }],
  queue: { followup: [item], steering: [] },
  pendingUser: [],
};
const pop = { type: "queue_update", payload: { promoted_id: "q2", followup: [] } };
const start = { type: "turn_start", turn_id: "q2", payload: { user_message_id: "m2" } };
const shown = apply(apply(apply(state, pop), pop), start);
assert.deepEqual(shown.pendingUser.map((m) => m.id), ["m2"]);
assert.deepEqual(shown.pendingUser[0].images, item.images);
assert.equal(apply(shown, start).pendingUser.length, 1);
assert.equal(apply(state, { type: "queue_update", payload: { promoted_id: "" } }).promotion, undefined);
assert.equal(apply(apply(state, pop), { ...start, turn_id: "other" }).pendingUser.length, 0);
assert.equal(apply(apply(state, { type: "queue_update", payload: {} }), start).pendingUser.length, 1);

// 2. Normal immediate-send optimistic message upgrades to user_message_id on turn_start,
//    survives history reload with an older same-text message, and clears once persisted.
const opt = messageFromPrompt("s", "继续", [{ name: "third.png" }]);
const immediateState = {
  ...state,
  pendingUser: [opt],
};
const upgraded = apply(immediateState, {
  type: "turn_start",
  turn_id: "t3",
  payload: { user_message_id: "m3" },
});
assert.deepEqual(upgraded.pendingUser.map((m) => m.id), ["m3"]);
assert.deepEqual(upgraded.pendingUser[0].images, [{ name: "third.png" }]);
// Still pending when only older same-text m1 is persisted.
assert.equal(reconcilePendingUser(upgraded.pendingUser, state.messages).length, 1);
// Cleared once m3 appears in persisted history.
assert.equal(
  reconcilePendingUser(upgraded.pendingUser, [...state.messages, { id: "m3", role: "user", content: "继续" }]).length,
  0,
);

// 3. Stop / done followed by queue promotion still shows the promoted message.
const stopped = apply(
  { ...state, busy: true, stopping: true, segments: [] },
  { type: "done", payload: { stop_reason: "cancelled" } },
);
assert.equal(stopped.busy, false);
const afterStopPromoted = apply(apply(stopped, pop), start);
assert.equal(afterStopPromoted.busy, true);
assert.deepEqual(afterStopPromoted.pendingUser.map((m) => m.id), ["m2"]);

// 4. Reconnect snapshot replaces local pending/promotion state with server truth.
const snap = runtimeFromSnapshot(
  "/ws",
  "s",
  { messages: [...state.messages, { id: "m2", role: "user", content: "继续" }], lastSeq: 42 },
  { busy: true, active_turn_id: "q2", steering: [], followup: [] },
  null,
);
assert.equal(snap.messages.length, 2);
assert.equal(snap.pendingUser.length, 0);
assert.equal(snap.promotion, undefined);
assert.equal(snap.lastSeq, 42);
