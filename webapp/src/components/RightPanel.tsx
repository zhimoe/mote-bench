import { useCallback, useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import { Bot, FolderTree, GitCompare, Layers, Package, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { call } from "../bridge";
import type { GoalRequest, GoalState, Message, PlanItem, Session, SessionState } from "../types";
import { IconButton } from "./ui";
import { cx } from "../lib/format";
import ContextPanel from "./panels/ContextPanel";
import ChangesPanel from "./panels/ChangesPanel";
import FilesPanel from "./panels/FilesPanel";
import ArtifactsPanel from "./panels/ArtifactsPanel";
import AgentsPanel from "./panels/AgentsPanel";

export type RightPanelTab = "context" | "changes" | "files" | "artifacts" | "agents";

export interface RightPanelProps {
  dir: string;
  session: Session | null;
  sessionState: SessionState | null;
  goal?: GoalState | null;
  stopping?: boolean;
  messages: Message[];
  plan: PlanItem[];
  busy: boolean;
  tab: RightPanelTab;
  onTabChange: (tab: RightPanelTab) => void;
  onClose: () => void;
  onChanged?: () => void;
  onOpenSession?: (session: Session) => void;
  onInjectText?: (text: string) => void;
  onPlanChange?: (plan: PlanItem[]) => void;
  onApprovePlan?: (plan: PlanItem[], note?: string) => void;
  onStopGoal?: () => void;
  onResumeGoal?: (req: GoalRequest) => void;
}

interface TabDef {
  id: RightPanelTab;
  label: string;
  title: string;
  icon: LucideIcon;
}

const TABS: TabDef[] = [
  { id: "context", label: "上下文", title: "会话上下文", icon: Layers },
  { id: "changes", label: "变更", title: "更改与 Git", icon: GitCompare },
  { id: "files", label: "文件", title: "文件与编辑器", icon: FolderTree },
  { id: "artifacts", label: "产物", title: "会话产物", icon: Package },
  { id: "agents", label: "子代理", title: "子代理", icon: Bot },
];

export function RightPanel({
  dir,
  session,
  sessionState,
  goal,
  stopping,
  messages,
  plan,
  busy,
  tab,
  onTabChange,
  onClose,
  onChanged,
  onOpenSession,
  onInjectText,
  onPlanChange,
  onApprovePlan,
  onStopGoal,
  onResumeGoal,
}: RightPanelProps): JSX.Element {
  const sessionId = session?.id || "";

  // Panels are lazily mounted on first visit and then kept alive so editor tabs and
  // drafts survive tab switches.
  const [visited, setVisited] = useState<Set<RightPanelTab>>(() => new Set([tab]));
  useEffect(() => {
    setVisited((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)));
  }, [tab]);

  const [changesBadge, setChangesBadge] = useState(0);
  const [artifactCount, setArtifactCount] = useState<number | null>(null);
  const badgeSeq = useRef(0);
  const artifactSeq = useRef(0);

  const refreshBadges = useCallback(async () => {
    if (!dir) return;
    const seq = ++badgeSeq.current;
    try {
      const cs = await call("ChangesSummary", dir, sessionId);
      if (seq !== badgeSeq.current) return;
      setChangesBadge(cs.git ? cs.changes + cs.sessionChanges : Math.max(cs.sessionChanges, cs.changes));
    } catch {
      /* badge counts are best-effort */
    }
  }, [dir, sessionId]);

  const refreshArtifactCount = useCallback(async () => {
    const seq = ++artifactSeq.current;
    if (!dir || !sessionId) {
      setArtifactCount(null);
      return;
    }
    try {
      const items = await call("Artifacts", dir, sessionId);
      if (seq !== artifactSeq.current) return;
      const outputs = (Array.isArray(items) ? items : []).filter(
        (a) => (a.kind || "").toLowerCase() !== "input",
      );
      setArtifactCount(outputs.length);
    } catch {
      /* best-effort */
    }
  }, [dir, sessionId]);

  useEffect(() => {
    setChangesBadge(0);
    void refreshBadges();
  }, [refreshBadges]);

  useEffect(() => {
    setArtifactCount(null);
    if (!sessionId) return;
    void refreshArtifactCount();
  }, [sessionId, refreshArtifactCount]);

  useEffect(() => {
    if (tab === "changes") void refreshBadges();
    else if (tab === "artifacts" && sessionId) void refreshArtifactCount();
  }, [tab, sessionId, refreshBadges, refreshArtifactCount]);

  const prevBusyRef = useRef(busy);
  useEffect(() => {
    const was = prevBusyRef.current;
    prevBusyRef.current = busy;
    if (was && !busy) {
      void refreshBadges();
      if (sessionId) void refreshArtifactCount();
    }
  }, [busy, sessionId, refreshBadges, refreshArtifactCount]);

  const handleChanged = useCallback(() => {
    onChanged?.();
    void refreshBadges();
    if (sessionId) void refreshArtifactCount();
  }, [onChanged, refreshBadges, refreshArtifactCount, sessionId]);

  const handleArtifactCount = useCallback((n: number) => setArtifactCount(n), []);

  return (
    <aside className="rp" aria-label="工作区面板">
      <header className="rp-head">
        <div className="rp-tabs" role="tablist" aria-label="面板页签">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            const badge =
              t.id === "changes" ? changesBadge : t.id === "artifacts" ? artifactCount ?? 0 : 0;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={cx("rp-tab", active && "active")}
                title={t.title}
                onClick={() => onTabChange(t.id)}
              >
                <span className="rp-tab-icon">
                  <Icon size={16} />
                  {badge > 0 && (
                    <span className="rp-tab-badge">{badge > 99 ? "99+" : badge}</span>
                  )}
                </span>
                <span className="rp-tab-label">{t.label}</span>
              </button>
            );
          })}
        </div>
        <IconButton label="关闭工具面板" className="rp-close" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </header>

      <div className="rp-body">
        {TABS.map((t) => {
          if (!visited.has(t.id) && tab !== t.id) return null;
          const active = tab === t.id;
          return (
            <div
              key={`${dir}:${t.id}`}
              className={cx("rp-pane", active && "is-active")}
              role="tabpanel"
              aria-label={t.title}
            >
              {t.id === "context" && (
                <ContextPanel
                  dir={dir}
                  session={session}
                  sessionState={sessionState}
                  goal={goal}
                  stopping={stopping}
                  messages={messages}
                  plan={plan}
                  busy={busy}
                  onChanged={handleChanged}
                  onOpenSession={onOpenSession}
                  onPlanChange={onPlanChange}
                  onApprovePlan={onApprovePlan}
                  onStopGoal={onStopGoal}
                  onResumeGoal={onResumeGoal}
                />
              )}
              {t.id === "changes" && (
                <ChangesPanel
                  dir={dir}
                  session={session}
                  sessionState={sessionState}
                  busy={busy}
                  onChanged={handleChanged}
                  onInjectText={onInjectText}
                />
              )}
              {t.id === "files" && (
                <FilesPanel dir={dir} session={session} onChanged={handleChanged} onInjectText={onInjectText} />
              )}
              {t.id === "artifacts" && (
                <ArtifactsPanel
                  dir={dir}
                  session={session}
                  onChanged={handleChanged}
                  onCountChange={handleArtifactCount}
                />
              )}
              {t.id === "agents" && (
                <AgentsPanel
                  dir={dir}
                  session={session}
                  busy={busy}
                  onChanged={handleChanged}
                />
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

export default RightPanel;
