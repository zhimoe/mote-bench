import assert from "node:assert/strict";
import {
  MAX_OPEN_TABS,
  getOtherTabKeys,
  pickMostRecentTab,
  pruneTabsByRecency,
  touchTab,
} from "../src/lib/tabs.ts";

function makeTab(key, lastActivatedAt) {
  return {
    key,
    directory: "/ws",
    sessionId: key,
    draft: false,
    title: key,
    ...(lastActivatedAt !== undefined ? { lastActivatedAt } : {}),
  };
}

// 1. Prunes least recently activated tab while preserving left-to-right order of kept tabs.
const tabs = [
  makeTab("t1", 10),
  makeTab("t2", 50),
  makeTab("t3", 20),
  makeTab("t4", 40),
  makeTab("t5", 30),
];
const touched = touchTab(tabs, "t1", 60);
const added = [...touched, makeTab("t6", 70)];
const { kept, evicted } = pruneTabsByRecency(added, MAX_OPEN_TABS, "t6");
assert.equal(MAX_OPEN_TABS, 5);
assert.deepEqual(
  kept.map((t) => t.key),
  ["t1", "t2", "t4", "t5", "t6"],
);
assert.deepEqual(
  evicted.map((t) => t.key),
  ["t3"],
);

// 2. Always keeps keepKey even if its timestamp is older, and falls back to right-most tabs for legacy tabs without timestamps.
const legacy = [
  makeTab("a"),
  makeTab("b"),
  makeTab("c"),
  makeTab("d"),
  makeTab("e"),
  makeTab("f"),
  makeTab("g"),
];
const prunedLegacy = pruneTabsByRecency(legacy, 5, "b");
assert.deepEqual(
  prunedLegacy.kept.map((t) => t.key),
  ["b", "d", "e", "f", "g"],
);
assert.deepEqual(
  prunedLegacy.evicted.map((t) => t.key),
  ["a", "c"],
);

// 3. No-op when within limit.
const within = pruneTabsByRecency(tabs, 5, "t1");
assert.equal(within.kept.length, 5);
assert.equal(within.evicted.length, 0);

// 4. Close-other helper returns all other tab keys.
assert.deepEqual(getOtherTabKeys(tabs, "t3"), ["t1", "t2", "t4", "t5"]);
assert.deepEqual(getOtherTabKeys(tabs, "missing"), []);
assert.deepEqual(getOtherTabKeys([makeTab("only", 1)], "only"), []);

// 5. pickMostRecentTab picks the highest lastActivatedAt.
assert.equal(pickMostRecentTab(tabs)?.key, "t2");
assert.equal(pickMostRecentTab(touched)?.key, "t1");
assert.equal(pickMostRecentTab([]), null);
