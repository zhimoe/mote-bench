import type { OpenTab } from "../types";

export const MAX_OPEN_TABS = 5;

export function touchTab(tabs: OpenTab[], key: string, now: number): OpenTab[] {
  let changed = false;
  const next = tabs.map((t) => {
    if (t.key !== key) return t;
    if (t.lastActivatedAt === now) return t;
    changed = true;
    return { ...t, lastActivatedAt: now };
  });
  return changed ? next : tabs;
}

export function pruneTabsByRecency(
  tabs: OpenTab[],
  maxTabs = MAX_OPEN_TABS,
  keepKey?: string,
): { kept: OpenTab[]; evicted: OpenTab[] } {
  if (maxTabs <= 0) {
    return { kept: [], evicted: [...tabs] };
  }
  if (tabs.length <= maxTabs) {
    return { kept: tabs, evicted: [] };
  }
  const ranked = tabs.map((tab, index) => ({ tab, index }));
  ranked.sort((a, b) => {
    if (keepKey) {
      const aKeep = a.tab.key === keepKey ? 1 : 0;
      const bKeep = b.tab.key === keepKey ? 1 : 0;
      if (aKeep !== bKeep) return bKeep - aKeep;
    }
    const aTime = a.tab.lastActivatedAt ?? 0;
    const bTime = b.tab.lastActivatedAt ?? 0;
    if (aTime !== bTime) return bTime - aTime;
    // Tie-breaker for legacy persisted tabs without timestamps: keep later-opened tabs.
    return b.index - a.index;
  });

  const keepKeys = new Set(ranked.slice(0, maxTabs).map((item) => item.tab.key));
  const kept: OpenTab[] = [];
  const evicted: OpenTab[] = [];
  for (const tab of tabs) {
    if (keepKeys.has(tab.key)) kept.push(tab);
    else evicted.push(tab);
  }
  return { kept, evicted };
}

export function pickMostRecentTab(tabs: OpenTab[]): OpenTab | null {
  if (tabs.length === 0) return null;
  let best = tabs[0];
  let bestTime = best.lastActivatedAt ?? 0;
  for (let i = 1; i < tabs.length; i++) {
    const t = tabs[i];
    const time = t.lastActivatedAt ?? 0;
    if (time >= bestTime) {
      best = t;
      bestTime = time;
    }
  }
  return best;
}

export function getOtherTabKeys(tabs: OpenTab[], anchorKey: string): string[] {
  if (!tabs.some((t) => t.key === anchorKey)) return [];
  return tabs.filter((t) => t.key !== anchorKey).map((t) => t.key);
}
