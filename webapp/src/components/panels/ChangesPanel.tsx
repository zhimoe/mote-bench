import React, { useCallback, useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  GitBranch,
  GitCommit,
  GitCommitHorizontal,
  GitPullRequest,
  History,
  Layers,
  MessageSquare,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { call } from "../../bridge";
import type {
  ChangeSet,
  Diff,
  FileDiff,
  Hunk,
  PRStatus,
  RangeChanges,
  Repository,
  Session,
  SessionState,
} from "../../types";
import {
  Button,
  EmptyState,
  Field,
  Hint,
  IconButton,
  Modal,
  Segmented,
  Spinner,
  confirmAction,
  toast,
  toastError,
  useClickOutside,
} from "../ui";
import { basename, cx, dirname, relativeTime } from "../../lib/format";
import DiffView, { type DiffComment, type DiffCommentTarget } from "./DiffView";
import {
  DiffStat,
  PanelLoading,
  PaneError,
  changeStatusMeta,
  copyText,
  errText,
  normalizeChangeStatus,
} from "./shared";

export interface ChangesPanelProps {
  dir: string;
  session: Session | null;
  sessionState: SessionState | null;
  busy: boolean;
  onChanged?: () => void;
  onInjectText?: (text: string) => void;
}

type ChangesView = "tree" | "session";
type GitRange = "uncommitted" | "branch" | "last";

function sessionKeyOf(f: FileDiff): string {
  return `${f.snapshot_id || ""}|${f.message_id || ""}|${f.path}`;
}

function hunkTitle(patch: string): string {
  const line = (patch || "").split("\n").find((l) => l.startsWith("@@"));
  return line || "更改块";
}

// Repository metadata (branches, recent history) is workspace-scoped and
// comparatively expensive; keep it across session switches and refresh it in
// the background.
const repoCache = new Map<string, Repository>();

export function ChangesPanel({ dir, session, sessionState, busy, onChanged, onInjectText }: ChangesPanelProps): JSX.Element {
  const sessionId = session?.id || "";
  const isBusy = busy || !!sessionState?.busy;

  const scopeKey = `${dir}\u0000${sessionId}`;
  const [view, setView] = useState<ChangesView>("tree");
  const [changeSetState, setChangeSet] = useState<{ scope: string; value: ChangeSet } | null>(null);
  const changeSet = changeSetState && changeSetState.scope === scopeKey ? changeSetState.value : null;
  const [repo, setRepo] = useState<Repository | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changeRev, setChangeRev] = useState(0);

  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [selectedSessionKey, setSelectedSessionKey] = useState<string | null>(null);
  const [fileBusy, setFileBusy] = useState<string | null>(null);

  const [hunks, setHunks] = useState<Hunk[] | null>(null);
  const [hunksLoading, setHunksLoading] = useState(false);
  const [hunkBusy, setHunkBusy] = useState<string | null>(null);

  const [commitMsg, setCommitMsg] = useState("");
  const [committing, setCommitting] = useState<"staged" | "all" | null>(null);

  const [range, setRange] = useState<GitRange>("uncommitted");
  const [branchRange, setBranchRange] = useState<RangeChanges | null>(null);
  const [branchLoading, setBranchLoading] = useState(false);
  const [branchRangeError, setBranchRangeError] = useState<string | null>(null);
  const [prStatus, setPrStatus] = useState<PRStatus | null>(null);
  const [prLoading, setPrLoading] = useState(false);
  const [syncing, setSyncing] = useState<"fetch" | "pull" | "push" | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [reviewComments, setReviewComments] = useState<DiffComment[]>([]);

  const [branchOpen, setBranchOpen] = useState(false);
  const [branchBusy, setBranchBusy] = useState<string | null>(null);
  const [branchError, setBranchError] = useState<string | null>(null);
  const [newBranch, setNewBranch] = useState("");

  const [historyOpen, setHistoryOpen] = useState(false);

  const [prOpen, setPrOpen] = useState(false);
  const [prTitle, setPrTitle] = useState("");
  const [prBody, setPrBody] = useState("");
  const [prBusy, setPrBusy] = useState(false);
  const [prResult, setPrResult] = useState<string | null>(null);
  const [prError, setPrError] = useState<string | null>(null);

  const reqSeq = useRef(0);
  const closeBranch = useCallback(() => setBranchOpen(false), []);
  const branchWrapRef = useClickOutside<HTMLDivElement>(branchOpen, closeBranch);

  const applySelection = useCallback((cs: ChangeSet) => {
    const gitList = cs.git ? cs.changes || [] : [];
    setSelectedFile((prev) => {
      if (gitList.length === 0) return null;
      if (prev && gitList.some((c) => c.file === prev)) return prev;
      return gitList[0].file;
    });
    const sessList = cs.sessionChanges || [];
    setSelectedSessionKey((prev) => {
      if (sessList.length === 0) return null;
      if (prev && sessList.some((f) => sessionKeyOf(f) === prev)) return prev;
      return sessionKeyOf(sessList[0]);
    });
  }, []);

  const repoSeq = useRef(0);
  const loadRepo = useCallback(async () => {
    if (!dir) return;
    const seq = ++repoSeq.current;
    const cached = repoCache.get(dir);
    try {
      const gh = await call("GitHistory", dir);
      if (seq !== repoSeq.current) return;
      if (gh) {
        repoCache.set(dir, gh);
        setRepo(gh);
      } else if (!cached) {
        setRepo(null);
      }
    } catch {
      if (seq === repoSeq.current && !cached) setRepo(null);
    }
  }, [dir]);

  const load = useCallback(
    async (mode: "initial" | "refresh" | "silent" = "refresh") => {
      if (!dir) return;
      const seq = ++reqSeq.current;
      if (mode === "initial") setLoading(true);
      else if (mode === "refresh") setRefreshing(true);
      if (mode !== "initial") void loadRepo();
      try {
        const cs = await call("Changes", dir, sessionId);
        if (seq !== reqSeq.current) return;
        setChangeSet({ scope: `${dir}\u0000${sessionId}`, value: cs });
        setError(null);
        applySelection(cs);
        setChangeRev((v) => v + 1);
      } catch (e) {
        if (seq !== reqSeq.current) return;
        const msg = errText(e, "无法加载更改");
        setError(msg);
        if (mode !== "silent") toastError(e, msg);
      } finally {
        if (seq === reqSeq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [dir, sessionId, applySelection, loadRepo],
  );

  // Workspace switch: show cached repo metadata immediately, then refresh in
  // the background without blocking the change list.
  useEffect(() => {
    const cached = dir ? repoCache.get(dir) : undefined;
    setRepo(cached || null);
    void loadRepo();
    return () => {
      repoSeq.current += 1;
    };
  }, [dir, loadRepo]);

  // Reset and load whenever the workspace or session changes.
  useEffect(() => {
    setChangeSet(null);
    setSelectedFile(null);
    setSelectedSessionKey(null);
    setHunks(null);
    setHunkBusy(null);
    setFileBusy(null);
    setCommitMsg("");
    setCommitting(null);
    setBranchOpen(false);
    setBranchError(null);
    setNewBranch("");
    setRange("uncommitted");
    setBranchRange(null);
    setBranchRangeError(null);
    setPrStatus(null);
    setSearchQuery("");
    setReviewComments([]);
    setHistoryOpen(false);
    setError(null);
    setLoading(true);
    void load("initial");
    return () => {
      reqSeq.current += 1;
    };
  }, [dir, sessionId, load]);

  // Refresh when a running turn finishes (the agent likely touched files).
  const prevBusyRef = useRef(isBusy);
  useEffect(() => {
    const was = prevBusyRef.current;
    prevBusyRef.current = isBusy;
    if (was && !isBusy) void load("silent");
  }, [isBusy, load]);

  const gitChanges: Diff[] = changeSet?.changes || [];
  const sessionChanges: FileDiff[] = changeSet?.sessionChanges || [];
  const isGit = !!changeSet?.git;
  const lastTurnDiffs: Diff[] = (() => {
    if (!sessionChanges.length) return [];
    const latestMsg = [...sessionChanges].reverse().find((f) => f.message_id)?.message_id || "";
    const scoped = latestMsg ? sessionChanges.filter((f) => f.message_id === latestMsg) : sessionChanges;
    return scoped.map((f) => ({
      file: f.path,
      status: f.status,
      additions: f.additions || 0,
      deletions: f.deletions || 0,
      patch: f.patch || "",
      untracked: false,
    }));
  })();
  const activeGitList: Diff[] =
    range === "branch" ? branchRange?.changes || [] : range === "last" ? lastTurnDiffs : gitChanges;
  const queryLower = searchQuery.trim().toLowerCase();
  const visibleGitList: Diff[] = queryLower
    ? activeGitList.filter(
        (c) => c.file.toLowerCase().includes(queryLower) || (c.patch || "").toLowerCase().includes(queryLower),
      )
    : activeGitList;
  const selected = selectedFile ? activeGitList.find((c) => c.file === selectedFile) || null : null;
  const selectedMeta = selected ? changeStatusMeta(selected.status) : null;
  const selectedUntracked =
    range === "uncommitted" && selected
      ? !!selected.untracked || normalizeChangeStatus(selected.status) === "untracked"
      : false;
  const selectedSession = selectedSessionKey
    ? sessionChanges.find((f) => sessionKeyOf(f) === selectedSessionKey) || null
    : null;
  const selectedSessionMeta = selectedSession ? changeStatusMeta(selectedSession.status) : null;

  const totalAdd = gitChanges.reduce((n, c) => n + (c.additions || 0), 0);
  const totalDel = gitChanges.reduce((n, c) => n + (c.deletions || 0), 0);

  const branchName = changeSet?.branch || repo?.current || "";
  const branches = repo?.branches || [];
  const history = repo?.history || [];
  const currentBranch = repo?.current || branchName;

  // Lazily fetch hunks for the selected tracked file.
  const selectedPath = selected?.file || "";
  useEffect(() => {
    setHunks(null);
    setHunkBusy(null);
    if (!selectedPath || !isGit || range !== "uncommitted" || selectedUntracked || !changeSet) {
      setHunksLoading(false);
      return;
    }
    let alive = true;
    setHunksLoading(true);
    call("Hunks", dir, selectedPath)
      .then((list) => {
        if (alive) setHunks(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (alive) setHunks([]);
      })
      .finally(() => {
        if (alive) setHunksLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir, selectedPath, isGit, range, selectedUntracked, changeRev]);

  const loadPR = useCallback(async () => {
    if (!dir) return;
    setPrLoading(true);
    try {
      const st = await call("GitPRStatus", dir);
      setPrStatus(st || null);
    } catch {
      setPrStatus(null);
    } finally {
      setPrLoading(false);
    }
  }, [dir]);

  useEffect(() => {
    if (!isGit) {
      setPrStatus(null);
      return;
    }
    void loadPR();
  }, [isGit, dir, changeRev, loadPR]);

  useEffect(() => {
    if (!isGit || range !== "branch") {
      setBranchLoading(false);
      return;
    }
    let alive = true;
    setBranchLoading(true);
    setBranchRangeError(null);
    call("GitBranchChanges", dir)
      .then((res) => {
        if (alive) setBranchRange(res || null);
      })
      .catch((e) => {
        if (alive) {
          setBranchRange(null);
          setBranchRangeError(errText(e, "无法计算分支差异"));
        }
      })
      .finally(() => {
        if (alive) setBranchLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [dir, isGit, range, changeRev]);

  useEffect(() => {
    if (view !== "tree") return;
    if (activeGitList.length === 0) {
      if (selectedFile) setSelectedFile(null);
      return;
    }
    if (!selectedFile || !activeGitList.some((c) => c.file === selectedFile)) {
      setSelectedFile(activeGitList[0].file);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, range, changeRev, branchRange, gitChanges, sessionChanges]);

  const doGitSync = async (action: "fetch" | "pull" | "push") => {
    if (syncing) return;
    setSyncing(action);
    try {
      const fn = action === "fetch" ? "GitFetch" : action === "pull" ? "GitPull" : "GitPush";
      await call(fn as "GitFetch" | "GitPull" | "GitPush", dir);
      toast(action === "fetch" ? "已获取远程更新" : action === "pull" ? "已拉取远程更改" : "已推送本地提交", "success");
      await load("silent");
      await loadPR();
      onChanged?.();
    } catch (e) {
      toastError(e, action === "fetch" ? "获取失败" : action === "pull" ? "拉取失败" : "推送失败");
    } finally {
      setSyncing(null);
    }
  };

  const addReviewComment = (target: DiffCommentTarget, text: string) => {
    if (!selected) return;
    setReviewComments((prev) => [
      ...prev,
      {
        id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        file: selected.file,
        line: target.line,
        side: target.side,
        code: target.code,
        text,
      },
    ]);
  };

  const sendReviewComments = () => {
    if (!reviewComments.length || !onInjectText) return;
    const lines = reviewComments.map((c) => {
      const kind = c.side === "add" ? "新增" : c.side === "del" ? "删除" : "上下文";
      const snippet = c.code.trim().length > 140 ? c.code.trim().slice(0, 140) + "…" : c.code.trim();
      return `- \`${c.file}:${c.line}\`（${kind}行）\`${snippet}\`：${c.text}`;
    });
    onInjectText(`请处理以下代码审查意见：\n${lines.join("\n")}`);
    setReviewComments([]);
    toast("审查意见已添加到对话输入框", "success", 2200);
  };

  const sendFileDiffToChat = (file: string, patch: string) => {
    if (!onInjectText) return;
    const raw = (patch || "").trim();
    const snippet = raw.length > 6000 ? raw.slice(0, 6000) + "\n…（已截断）" : raw;
    onInjectText(
      snippet
        ? `请审查并按需修改以下文件改动 @${file}：\n\`\`\`diff\n${snippet}\n\`\`\``
        : `请审查并查看文件 @${file}`,
    );
    toast("文件 Diff 已发送到对话输入框", "success", 1800);
  };

  const sendHunkToChat = (file: string, hunk: { header: string; patch: string }) => {
    if (!onInjectText) return;
    const raw = (hunk.patch || "").trim();
    const snippet = raw.length > 5000 ? raw.slice(0, 5000) + "\n…（已截断）" : raw;
    onInjectText(`请审查或修改 @${file} 中的更改块（${hunk.header || "hunk"}）：\n\`\`\`diff\n${snippet}\n\`\`\``);
    toast("更改块已发送到对话输入框", "success", 1800);
  };

  const prCheckSummary = (st: PRStatus) => {
    let ok = 0;
    let fail = 0;
    let pending = 0;
    for (const c of st.checks || []) {
      const v = `${c.conclusion || ""} ${c.status || ""}`.toLowerCase();
      if (/(failure|failed|timed_out|cancelled|action_required|error)/.test(v)) fail++;
      else if (/(success|neutral|skipped|passing)/.test(v)) ok++;
      else pending++;
    }
    return { ok, fail, pending };
  };

  /* -------------------------------------------------------------- file ops */

  const stageFile = async (file: string, stage: boolean) => {
    if (fileBusy) return;
    setFileBusy(`${stage ? "stage" : "unstage"}:${file}`);
    try {
      if (stage) await call("StageFile", dir, file);
      else await call("UnstageFile", dir, file);
      toast(stage ? `已暂存 ${basename(file)}` : `已取消暂存 ${basename(file)}`, "success");
      await load("silent");
      onChanged?.();
    } catch (e) {
      toastError(e, stage ? "暂存文件失败" : "取消暂存文件失败");
    } finally {
      setFileBusy(null);
    }
  };

  const revertFile = async (file: string, untracked: boolean) => {
    if (fileBusy) return;
    const ok = await confirmAction({
      title: untracked ? `删除 ${basename(file)}？` : `还原 ${basename(file)}？`,
      message: untracked
        ? "此未跟踪文件将被永久删除。"
        : "此文件中的所有未提交更改都将被丢弃，且无法撤销。",
      confirmLabel: untracked ? "删除文件" : "还原文件",
      danger: true,
    });
    if (!ok) return;
    setFileBusy(`revert:${file}`);
    try {
      await call("RevertFile", dir, file, untracked);
      toast(untracked ? `已删除 ${basename(file)}` : `已还原 ${basename(file)}`, "success");
      await load("silent");
      onChanged?.();
    } catch (e) {
      toastError(e, "还原文件失败");
    } finally {
      setFileBusy(null);
    }
  };

  const applyHunk = async (hunk: Hunk, index: number, revert: boolean) => {
    if (!selected || hunkBusy) return;
    if (revert) {
      const ok = await confirmAction({
        title: "丢弃此更改块？",
        message: "此更改块中的修改将从工作区移除，且无法撤销。",
        confirmLabel: "丢弃更改块",
        danger: true,
      });
      if (!ok) return;
    }
    setHunkBusy(`${revert ? "revert" : "stage"}:${index}`);
    try {
      await call("ApplyHunk", dir, selected.file, hunk.revision, index, revert);
      toast(revert ? "已丢弃更改块" : "已暂存更改块", "success");
      await load("silent");
      onChanged?.();
    } catch (e) {
      toastError(e, revert ? "丢弃更改块失败" : "暂存更改块失败");
    } finally {
      setHunkBusy(null);
    }
  };

  /* --------------------------------------------------------------- commits */

  const doCommit = async (mode: "staged" | "all") => {
    const msg = commitMsg.trim();
    if (!msg || committing) return;
    setCommitting(mode);
    try {
      const hash = mode === "staged" ? await call("CommitStaged", dir, msg) : await call("Commit", dir, msg);
      toast(hash ? `已提交 ${hash}` : "已提交", "success");
      setCommitMsg("");
      await load("silent");
      onChanged?.();
    } catch (e) {
      toastError(e, "提交失败");
    } finally {
      setCommitting(null);
    }
  };

  /* --------------------------------------------------------------- branches */

  const switchBlockReason = isBusy
    ? "请等待运行中的任务结束后再切换分支。"
    : gitChanges.length > 0
      ? "请先提交或暂存更改，再切换分支。"
      : null;

  const doSwitchBranch = async (name: string, create: boolean) => {
    if (!repo || branchBusy) return;
    const target = name.trim();
    if (!target) return;
    setBranchError(null);
    setBranchBusy(create ? "__create__" : target);
    try {
      await call("SwitchBranch", dir, target, repo.head, create);
      toast(create ? `已创建并切换到 ${target}` : `已切换到 ${target}`, "success");
      setBranchOpen(false);
      setNewBranch("");
      await load("silent");
      onChanged?.();
    } catch (e) {
      const msg = errText(e, "无法切换分支");
      setBranchError(msg);
      toastError(e, msg);
    } finally {
      setBranchBusy(null);
    }
  };

  /* -------------------------------------------------------------- pull request */

  const openPrModal = () => {
    const firstLine = commitMsg.trim().split("\n")[0] || "";
    const fallback = history[0]?.subject || (currentBranch ? `${currentBranch} 上的更改` : "拉取请求");
    setPrTitle(firstLine || fallback);
    setPrBody("");
    setPrResult(null);
    setPrError(null);
    setPrOpen(true);
  };

  const submitPr = async () => {
    const title = prTitle.trim();
    if (!title || prBusy) return;
    setPrBusy(true);
    setPrError(null);
    try {
      const url = await call("CreatePR", dir, title, prBody);
      setPrResult(url || "");
      toast("拉取请求已创建", "success");
      onChanged?.();
      await load("silent");
    } catch (e) {
      const msg = errText(e, "无法创建拉取请求");
      setPrError(msg);
      toastError(e, msg);
    } finally {
      setPrBusy(false);
    }
  };

  const copyUrl = async (url: string) => {
    const ok = await copyText(url);
    if (ok) toast("链接已复制", "success");
    else toast("复制到剪贴板失败", "error");
  };

  /* ----------------------------------------------------------------- render */

  const segOptions: Array<{ value: ChangesView; label: React.ReactNode; icon?: React.ReactNode }> = [
    {
      value: "tree",
      icon: <Layers size={13} />,
      label: (
        <span className="chg-seg-label">
          工作区
          {gitChanges.length > 0 && <span className="chg-seg-count">{gitChanges.length}</span>}
        </span>
      ),
    },
    {
      value: "session",
      icon: <GitCommit size={13} />,
      label: (
        <span className="chg-seg-label">
          会话
          {sessionChanges.length > 0 && <span className="chg-seg-count">{sessionChanges.length}</span>}
        </span>
      ),
    },
  ];

  const scopeStale = changeSetState !== null && changeSetState.scope !== scopeKey;
  const loadingInitial = (loading || scopeStale) && !changeSet && !error;
  const blockingError = !!error && !changeSet;

  return (
    <div className="chg-root">
      <div className="chg-top">
        <Segmented value={view} options={segOptions} onChange={setView} className="chg-seg" />
        <span className="spacer" />
        <IconButton
          size="sm"
          label="刷新更改"
          disabled={refreshing || loading}
          onClick={() => void load("refresh")}
        >
          <RefreshCw size={14} className={refreshing ? "ctx-spin" : undefined} />
        </IconButton>
      </div>

      {error && changeSet && (
        <div className="chg-inline-error">
          <Hint tone="danger">{error}</Hint>
        </div>
      )}

      {loadingInitial ? (
        <PanelLoading label="正在加载更改…" />
      ) : blockingError ? (
        <PaneError message={error || "无法加载更改"} onRetry={() => void load("refresh")} />
      ) : view === "tree" ? (
        <div className="chg-tree">
          {isGit && (
            <div className="chg-branch-row">
              <div className="chg-branch-wrap" ref={branchWrapRef}>
                <button
                  type="button"
                  className={cx("chg-branch-btn", branchOpen && "is-open")}
                  disabled={!repo || !!branchBusy}
                  title={repo ? "切换分支" : "分支信息不可用"}
                  onClick={() => {
                    setBranchError(null);
                    setBranchOpen((o) => !o);
                  }}
                >
                  <GitBranch size={14} />
                  <span className="chg-branch-name mono truncate">{branchName || "detached"}</span>
                  {branchBusy ? (
                    <Spinner />
                  ) : (
                    <ChevronDown size={13} className={cx("chg-chev", branchOpen && "is-open")} />
                  )}
                </button>

                {branchOpen && repo && (
                  <div className="chg-branch-pop">
                    <div className="menu chg-branch-menu">
                      <div className="menu-label">分支</div>
                      <div className="chg-branch-list">
                        {branches.length === 0 && <span className="chg-branch-empty">无本地分支</span>}
                        {branches.map((name) => {
                          const current = name === currentBranch;
                          const blocked = current || !!branchBusy || !!switchBlockReason;
                          return (
                            <button
                              key={name}
                              type="button"
                              className={cx("menu-item", current && "selected")}
                              disabled={blocked}
                              title={switchBlockReason || (current ? "当前分支" : `切换到 ${name}`)}
                              onClick={() => void doSwitchBranch(name, false)}
                            >
                              <GitBranch size={14} />
                              <span className="truncate">{name}</span>
                              {branchBusy === name ? (
                                <Spinner className="chg-branch-spin" />
                              ) : (
                                current && <Check size={14} className="chg-branch-check" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                      <div className="menu-sep" />
                      <div className="menu-label">新建分支</div>
                      <div className="chg-newbranch">
                        <input
                          className="input input-sm input-mono"
                          placeholder="feature/my-branch"
                          value={newBranch}
                          disabled={!!branchBusy}
                          onChange={(e) => {
                            setNewBranch(e.target.value);
                            setBranchError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              if (!switchBlockReason) void doSwitchBranch(newBranch, true);
                            }
                          }}
                        />
                        <Button
                          size="sm"
                          variant="soft"
                          disabled={!newBranch.trim() || !!branchBusy || !!switchBlockReason}
                          title={switchBlockReason || "基于 HEAD 创建并切换分支"}
                          onClick={() => void doSwitchBranch(newBranch, true)}
                        >
                          {branchBusy === "__create__" ? <Spinner /> : <Plus size={13} />}
                          创建
                        </Button>
                      </div>
                      {branchError && <div className="chg-branch-error">{branchError}</div>}
                      {switchBlockReason && <div className="chg-branch-note">{switchBlockReason}</div>}
                    </div>
                  </div>
                )}
              </div>

              <div className="chg-branch-stats">
                {isGit && (
                  <span
                    className="chg-sync-counts mono"
                    title={repo?.upstream ? `相对 ${repo.upstream}` : "当前分支尚未设置上游"}
                  >
                    <span className={cx((repo?.ahead || 0) > 0 && "has-ahead")} title="领先上游提交数">
                      <ArrowUp size={11} />
                      {repo?.ahead || 0}
                    </span>
                    <span className={cx((repo?.behind || 0) > 0 && "has-behind")} title="落后上游提交数">
                      <ArrowDown size={11} />
                      {repo?.behind || 0}
                    </span>
                  </span>
                )}
                <DiffStat additions={totalAdd} deletions={totalDel} />
                <span className="rp-chip">
                  {gitChanges.length} 个文件
                </span>
              </div>
            </div>
          )}

          {isGit && (
            <div className="chg-sync-row">
              <div className="chg-sync-actions">
                <Button size="sm" variant="ghost" disabled={!!syncing} title="获取远程引用（git fetch）" onClick={() => void doGitSync("fetch")}>
                  {syncing === "fetch" ? <Spinner /> : <Download size={13} />}
                  获取
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!syncing}
                  title={repo?.upstream ? `拉取 ${repo.upstream}（fast-forward）` : "当前分支没有上游，无法拉取"}
                  onClick={() => void doGitSync("pull")}
                >
                  {syncing === "pull" ? <Spinner /> : <ArrowDown size={13} />}
                  拉取
                </Button>
                <Button
                  size="sm"
                  variant="soft"
                  disabled={!!syncing}
                  title={repo?.upstream ? `推送到 ${repo.upstream}` : "首次推送将设置 origin 上游"}
                  onClick={() => void doGitSync("push")}
                >
                  {syncing === "push" ? <Spinner /> : <Upload size={13} />}
                  推送
                </Button>
                {(repo?.behind || 0) > 0 && <span className="chg-sync-hint">落后远程 {repo?.behind} 个提交</span>}
                {(repo?.ahead || 0) > 0 && <span className="chg-sync-hint">领先远程 {repo?.ahead} 个提交</span>}
              </div>
              {(prStatus?.available || prLoading) && (
                <div className="chg-pr-status">
                  {prLoading && !prStatus ? (
                    <Spinner />
                  ) : prStatus?.available ? (
                    <>
                      <button
                        type="button"
                        className="chg-pr-link"
                        title={prStatus.title || "打开拉取请求"}
                        onClick={() => prStatus.url && void call("OpenLink", prStatus.url).catch((e) => toastError(e))}
                      >
                        <GitPullRequest size={13} />
                        <span className="mono">#{prStatus.number}</span>
                        <span className={cx("chg-pr-state", `state-${(prStatus.state || "").toLowerCase()}`)}>
                          {prStatus.state === "OPEN" ? "开放" : prStatus.state === "MERGED" ? "已合并" : prStatus.state === "CLOSED" ? "已关闭" : prStatus.state}
                        </span>
                      </button>
                      {(() => {
                        const sum = prCheckSummary(prStatus);
                        return (
                          <span className="chg-pr-checks" title={`检查通过 ${sum.ok} · 失败 ${sum.fail} · 等待 ${sum.pending}`}>
                            {sum.fail > 0 && (
                              <span className="is-fail">
                                <XCircle size={12} /> {sum.fail}
                              </span>
                            )}
                            {sum.pending > 0 && (
                              <span className="is-pending">
                                <Spinner /> {sum.pending}
                              </span>
                            )}
                            {sum.ok > 0 && (
                              <span className="is-ok">
                                <CheckCircle2 size={12} /> {sum.ok}
                              </span>
                            )}
                            {prStatus.mergeStateStatus && (
                              <span className="chg-pr-merge">{prStatus.mergeStateStatus}</span>
                            )}
                          </span>
                        );
                      })()}
                    </>
                  ) : null}
                </div>
              )}
              {prStatus?.error && !prStatus.available && (
                <span className="chg-pr-unavailable" title={prStatus.error}>
                  未检测到 PR（{prStatus.error}）
                </span>
              )}
            </div>
          )}

          <div className="chg-scroll">
            {!isGit ? (
              <div className="chg-notgit">
                <Hint tone="accent">当前目录不是 Git 仓库 — 可在“会话”中查看智能体的编辑快照。</Hint>
              </div>
            ) : gitChanges.length === 0 ? (
              <div className="chg-clean">
                <EmptyState
                  icon={<CheckCircle2 />}
                  title="工作区干净"
                  description="仓库中没有未提交的更改。可切换到“会话”查看智能体记录的编辑。"
                  action={
                    <div className="chg-clean-actions">
                      <Button size="sm" variant="ghost" onClick={() => setView("session")}>
                        <GitCommit size={13} />
                        会话更改
                      </Button>
                      <Button size="sm" variant="soft" onClick={openPrModal}>
                        <GitPullRequest size={13} />
                        创建 PR
                      </Button>
                    </div>
                  }
                />
              </div>
            ) : (
              <>
                <div className="chg-range-row">
                  <div className="chg-range-tabs" role="tablist" aria-label="差异范围">
                    {(
                      [
                        ["uncommitted", "未提交", gitChanges.length],
                        ["branch", "分支", branchRange?.changes?.length || 0],
                        ["last", "最后回合", lastTurnDiffs.length],
                      ] as Array<[GitRange, string, number]>
                    ).map(([key, label, count]) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={range === key}
                        className={cx("chg-range-tab", range === key && "active")}
                        onClick={() => setRange(key)}
                      >
                        {label}
                        {count > 0 && <span className="chg-range-count">{count}</span>}
                      </button>
                    ))}
                  </div>
                  <div className="chg-range-search">
                    <Search size={12} />
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="搜索文件或 Diff…"
                      spellCheck={false}
                    />
                    {searchQuery && (
                      <button type="button" aria-label="清除搜索" onClick={() => setSearchQuery("")}>
                        <X size={12} />
                      </button>
                    )}
                  </div>
                </div>
                {range === "branch" && branchRange?.base && (
                  <div className="chg-range-note">相对 <code className="mono">{branchRange.base}</code> 的全部分支改动（含未提交）</div>
                )}
                {range === "branch" && branchRangeError && <Hint tone="warn">{branchRangeError}</Hint>}
                {range === "last" && lastTurnDiffs.length === 0 && (
                  <div className="chg-range-note">当前会话尚无文件快照差异。</div>
                )}
                {branchLoading ? (
                  <div className="chg-hunks-loading">
                    <Spinner />
                    <span>正在计算分支差异…</span>
                  </div>
                ) : visibleGitList.length === 0 && activeGitList.length > 0 ? (
                  <div className="chg-range-note">没有匹配“{searchQuery.trim()}”的更改。</div>
                ) : (
                <div className="chg-list" role="listbox" aria-label="已更改文件">
                  {visibleGitList.map((c) => {
                    const meta = changeStatusMeta(c.status);
                    const untracked = !!c.untracked || meta.key === "untracked";
                    const isSel = c.file === selectedFile;
                    const folder = dirname(c.file);
                    return (
                      <div
                        key={c.file}
                        role="option"
                        aria-selected={isSel}
                        tabIndex={0}
                        className={cx("chg-row", isSel && "selected")}
                        onClick={() => setSelectedFile(c.file)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedFile(c.file);
                          }
                        }}
                      >
                        <span className={cx("chg-st", `is-${meta.key}`)} title={meta.label}>
                          {meta.letter}
                        </span>
                        <span className="chg-row-name truncate" title={c.file}>
                          <span className="chg-row-base">{basename(c.file)}</span>
                          {folder && <span className="chg-row-dir">{folder}</span>}
                        </span>
                        <DiffStat additions={c.additions} deletions={c.deletions} />
                        {range === "uncommitted" && (
                        <div className="chg-row-actions" onClick={(e) => e.stopPropagation()}>
                          <IconButton
                            size="sm"
                            label={`暂存 ${basename(c.file)}`}
                            disabled={!!fileBusy}
                            onClick={() => void stageFile(c.file, true)}
                          >
                            {fileBusy === `stage:${c.file}` ? <Spinner /> : <Plus size={13} />}
                          </IconButton>
                          <IconButton
                            size="sm"
                            label={`取消暂存 ${basename(c.file)}`}
                            disabled={!!fileBusy}
                            onClick={() => void stageFile(c.file, false)}
                          >
                            {fileBusy === `unstage:${c.file}` ? <Spinner /> : <Minus size={13} />}
                          </IconButton>
                          <IconButton
                            size="sm"
                            label={untracked ? `删除 ${basename(c.file)}` : `还原 ${basename(c.file)}`}
                            className="rp-icon-danger"
                            disabled={!!fileBusy}
                            onClick={() => void revertFile(c.file, untracked)}
                          >
                            {fileBusy === `revert:${c.file}` ? <Spinner /> : <RotateCcw size={13} />}
                          </IconButton>
                        </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                )}

                {selected && selectedMeta && (
                  <div className="chg-detail">
                    <div className="chg-detail-head">
                      <span className={cx("chg-st", `is-${selectedMeta.key}`)} title={selectedMeta.label}>
                        {selectedMeta.letter}
                      </span>
                      <span className="chg-detail-name mono truncate" title={selected.file}>
                        {selected.file}
                      </span>
                      <DiffStat additions={selected.additions} deletions={selected.deletions} />
                      {onInjectText && (
                        <Button
                          size="sm"
                          variant="ghost"
                          title="将该文件改动发送到对话（审查/修改）"
                          onClick={() => sendFileDiffToChat(selected.file, selected.patch || "")}
                        >
                          <MessageSquare size={12} />
                          发送到对话
                        </Button>
                      )}
                    </div>

                    {selectedUntracked && range === "uncommitted" && (
                      <div className="chg-untracked">
                        <Hint tone="accent">
                          未跟踪文件 — 暂存后即可包含在下次提交中。
                        </Hint>
                        <div className="chg-untracked-actions">
                          <Button
                            size="sm"
                            variant="soft"
                            disabled={!!fileBusy}
                            onClick={() => void stageFile(selected.file, true)}
                          >
                            {fileBusy === `stage:${selected.file}` ? <Spinner /> : <Plus size={13} />}
                            暂存文件
                          </Button>
                        </div>
                      </div>
                    )}

                    {reviewComments.length > 0 && (
                      <div className="chg-review-bar">
                        <div className="chg-review-info">
                          <MessageSquare size={13} />
                          <span>审查意见 {reviewComments.length} 条</span>
                        </div>
                        <div className="chg-review-actions">
                          <Button size="sm" variant="ghost" onClick={() => setReviewComments([])}>
                            清空
                          </Button>
                          <Button size="sm" variant="primary" disabled={!onInjectText} onClick={sendReviewComments}>
                            发送到对话
                          </Button>
                        </div>
                      </div>
                    )}
                    <DiffView
                      patch={selected.patch || ""}
                      file={selected.file}
                      className="chg-diff-view"
                      showFileHeader={false}
                      searchQuery={searchQuery}
                      comments={reviewComments.filter((c) => c.file === selected.file)}
                      onAddComment={addReviewComment}
                      onSendHunk={onInjectText ? (hunk) => sendHunkToChat(selected.file, hunk) : undefined}
                    />

                    {hunksLoading && (
                      <div className="chg-hunks-loading">
                        <Spinner />
                        <span>正在分析更改块…</span>
                      </div>
                    )}

                    {range === "uncommitted" && hunks && hunks.length > 0 && (
                      <div className="chg-hunks">
                        <div className="chg-hunks-head">
                          <span className="chg-hunks-title">更改块</span>
                          <span className="rp-chip">{hunks.length}</span>
                          <span className="chg-hunks-hint">逐块暂存或丢弃更改</span>
                        </div>
                        {hunks.map((h, i) => {
                          const stageKey = `stage:${i}`;
                          const revertKey = `revert:${i}`;
                          return (
                            <div key={`${h.revision}:${i}`} className="chg-hunk">
                              <div className="chg-hunk-head">
                                <span className="chg-hunk-title mono truncate" title={h.patch}>
                                  {hunkTitle(h.patch)}
                                </span>
                                <div className="chg-hunk-actions">
                                  {onInjectText && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      title="将此更改块发送到对话（审查/修改）"
                                      onClick={() =>
                                        sendHunkToChat(selected.file, { header: hunkTitle(h.patch), patch: h.patch })
                                      }
                                    >
                                      <MessageSquare size={12} />
                                      对话
                                    </Button>
                                  )}
                                  <Button
                                    size="sm"
                                    variant="soft"
                                    disabled={!!hunkBusy}
                                    title="暂存此更改块"
                                    onClick={() => void applyHunk(h, i, false)}
                                  >
                                    {hunkBusy === stageKey ? <Spinner /> : <Plus size={13} />}
                                    暂存
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={!!hunkBusy}
                                    title="丢弃工作区中的此更改块"
                                    onClick={() => void applyHunk(h, i, true)}
                                  >
                                    {hunkBusy === revertKey ? <Spinner /> : <RotateCcw size={13} />}
                                    丢弃
                                  </Button>
                                </div>
                              </div>
                              <DiffView patch={h.patch} className="chg-hunk-diff" />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {isGit && (
              <div className={cx("chg-history", historyOpen && "is-open")}>
                <button
                  type="button"
                  className="chg-history-toggle"
                  aria-expanded={historyOpen}
                  onClick={() => setHistoryOpen((o) => !o)}
                >
                  <ChevronRight size={14} className="chg-history-chev" />
                  <History size={14} />
                  <span className="chg-history-label">历史</span>
                  <span className="rp-chip">{history.length}</span>
                  <span className="chg-history-hint">{historyOpen ? "收起" : "最近提交"}</span>
                </button>
                {historyOpen &&
                  (history.length === 0 ? (
                    <div className="chg-history-empty">暂无提交。</div>
                  ) : (
                    <ul className="chg-history-list">
                      {history.slice(0, 30).map((rev) => (
                        <li key={rev.hash} className="chg-commit-item">
                          <span className="chg-commit-hash mono">{rev.hash.slice(0, 7)}</span>
                          <div className="chg-commit-main">
                            <span className="chg-commit-subject truncate" title={rev.subject}>
                              {rev.subject || "（无提交说明）"}
                            </span>
                            <span className="chg-commit-meta">
                              {rev.author || "未知作者"} · {relativeTime(rev.date) || "—"}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ))}
              </div>
            )}
          </div>

          {isGit && range === "uncommitted" && gitChanges.length > 0 && (
            <div className="chg-commit">
              <textarea
                className="textarea chg-commit-input"
                placeholder="提交说明"
                value={commitMsg}
                rows={2}
                onChange={(e) => setCommitMsg(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void doCommit("staged");
                  }
                }}
              />
              <div className="chg-commit-row">
                <Button
                  size="sm"
                  variant="soft"
                  disabled={!commitMsg.trim() || !!committing}
                  title="仅提交已暂存的更改"
                  onClick={() => void doCommit("staged")}
                >
                  {committing === "staged" ? <Spinner /> : <GitCommit size={13} />}
                  提交已暂存
                </Button>
                <Button
                  size="sm"
                  disabled={!commitMsg.trim() || !!committing}
                  title="暂存全部更改并提交"
                  onClick={() => void doCommit("all")}
                >
                  {committing === "all" ? <Spinner /> : <GitCommit size={13} />}
                  提交全部
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="chg-pr-btn"
                  title="从此分支创建拉取请求"
                  onClick={openPrModal}
                >
                  <GitPullRequest size={13} />
                  创建 PR
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="chg-session">
          <div className="chg-scroll">
            {!session ? (
              <EmptyState
                icon={<GitCommitHorizontal />}
                title="暂无活动会话"
                description="在当前工作区发送消息即可开始任务。即使不在 Git 仓库中，Mote 记录的智能体编辑快照也会显示在这里。"
              />
            ) : sessionChanges.length === 0 ? (
              <EmptyState
                icon={<GitCommitHorizontal />}
                title="暂无会话编辑"
                description="当智能体通过 Mote 创建、编辑或删除文件时，快照差异会显示在这里，无论是否使用 Git。"
              />
            ) : (
              <>
                <div className="chg-session-note">
                  <GitCommit size={13} />
                  <span>Mote 记录的本会话快照差异，无论是否使用 Git 均可用。</span>
                </div>
                <div className="chg-list chg-session-list" role="listbox" aria-label="会话更改文件">
                  {sessionChanges.map((f) => {
                    const key = sessionKeyOf(f);
                    const meta = changeStatusMeta(f.status);
                    const isSel = key === selectedSessionKey;
                    const folder = dirname(f.path);
                    return (
                      <div
                        key={key}
                        role="option"
                        aria-selected={isSel}
                        tabIndex={0}
                        className={cx("chg-row", isSel && "selected")}
                        onClick={() => setSelectedSessionKey(key)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedSessionKey(key);
                          }
                        }}
                      >
                        <span className={cx("chg-st", `is-${meta.key}`)} title={meta.label}>
                          {meta.letter}
                        </span>
                        <span className="chg-row-name truncate" title={f.path}>
                          <span className="chg-row-base">{basename(f.path)}</span>
                          {folder && <span className="chg-row-dir">{folder}</span>}
                        </span>
                        {f.binary && <span className="chg-tag">二进制</span>}
                        {f.truncated && <span className="chg-tag">已截断</span>}
                        <DiffStat additions={f.additions} deletions={f.deletions} />
                      </div>
                    );
                  })}
                </div>

                {selectedSession && selectedSessionMeta && (
                  <div className="chg-detail">
                    <div className="chg-detail-head">
                      <span className={cx("chg-st", `is-${selectedSessionMeta.key}`)} title={selectedSessionMeta.label}>
                        {selectedSessionMeta.letter}
                      </span>
                      <span className="chg-detail-name mono truncate" title={selectedSession.path}>
                        {selectedSession.path}
                      </span>
                      <DiffStat additions={selectedSession.additions} deletions={selectedSession.deletions} />
                      {onInjectText && !selectedSession.binary && (
                        <Button
                          size="sm"
                          variant="ghost"
                          title="将该文件改动发送到对话（审查/修改）"
                          onClick={() => sendFileDiffToChat(selectedSession.path, selectedSession.patch || "")}
                        >
                          <MessageSquare size={12} />
                          发送到对话
                        </Button>
                      )}
                    </div>
                    {selectedSession.binary ? (
                      <div className="chg-diff-empty">二进制文件 — 无法预览文本差异。</div>
                    ) : (
                      <>
                        {selectedSession.truncated && (
                          <Hint tone="warn">差异过大，已截断显示。</Hint>
                        )}
                        <DiffView
                          patch={selectedSession.patch || ""}
                          file={selectedSession.path}
                          className="chg-diff-view"
                          showFileHeader={false}
                          onSendHunk={onInjectText ? (hunk) => sendHunkToChat(selectedSession.path, hunk) : undefined}
                        />
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <Modal
        open={prOpen}
        onClose={() => {
          if (!prBusy) setPrOpen(false);
        }}
        title="创建拉取请求"
        subtitle={currentBranch ? `来自分支 ${currentBranch}` : undefined}
        icon={<GitPullRequest size={16} />}
        footer={
          prResult !== null ? (
            <Button variant="primary" onClick={() => setPrOpen(false)}>
              完成
            </Button>
          ) : (
            <>
              <Button variant="ghost" disabled={prBusy} onClick={() => setPrOpen(false)}>
                取消
              </Button>
              <Button variant="primary" disabled={prBusy || !prTitle.trim()} onClick={() => void submitPr()}>
                {prBusy ? <Spinner /> : <GitPullRequest size={14} />}
                创建拉取请求
              </Button>
            </>
          )
        }
      >
        {prResult !== null ? (
          <div className="chg-pr-result">
            <div className="chg-pr-success">
              <CheckCircle2 size={18} />
              <span>拉取请求已创建</span>
            </div>
            {prResult ? (
              <>
                <div className="chg-pr-url mono selectable">{prResult}</div>
                <div className="chg-pr-actions">
                  <Button size="sm" variant="soft" onClick={() => void copyUrl(prResult)}>
                    <Copy size={13} />
                    复制链接
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => void call("OpenLink", prResult).catch((e) => toastError(e, "无法打开链接"))}
                  >
                    <ExternalLink size={13} />
                    在浏览器中打开
                  </Button>
                </div>
              </>
            ) : (
              <Hint>拉取请求已创建，请前往 Git 托管平台查看。</Hint>
            )}
          </div>
        ) : (
          <div className="chg-pr-form">
            {prError && <Hint tone="danger">{prError}</Hint>}
            <Field label="标题">
              <input
                className="input"
                value={prTitle}
                placeholder="拉取请求标题"
                autoFocus
                onChange={(e) => setPrTitle(e.target.value)}
              />
            </Field>
            <Field label="描述">
              <textarea
                className="textarea chg-pr-body"
                rows={8}
                value={prBody}
                placeholder="描述改动内容与原因…"
                onChange={(e) => setPrBody(e.target.value)}
              />
            </Field>
            <div className="field-hint">
              使用仓库已配置的 Git 凭据或 <code className="mono">gh</code> CLI 工具。
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export default ChangesPanel;
