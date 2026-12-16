import React, { useCallback, useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  GitBranch,
  GitCommit,
  GitCommitHorizontal,
  GitPullRequest,
  History,
  Layers,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { call } from "../../bridge";
import type { ChangeSet, Diff, FileDiff, Hunk, Repository, Session, SessionState } from "../../types";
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
import DiffView from "./DiffView";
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
}

type ChangesView = "tree" | "session";

function sessionKeyOf(f: FileDiff): string {
  return `${f.snapshot_id || ""}|${f.message_id || ""}|${f.path}`;
}

function hunkTitle(patch: string): string {
  const line = (patch || "").split("\n").find((l) => l.startsWith("@@"));
  return line || "更改块";
}

export function ChangesPanel({ dir, session, sessionState, busy, onChanged }: ChangesPanelProps): JSX.Element {
  const sessionId = session?.id || "";
  const isBusy = busy || !!sessionState?.busy;

  const [view, setView] = useState<ChangesView>("tree");
  const [changeSet, setChangeSet] = useState<ChangeSet | null>(null);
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

  const load = useCallback(
    async (mode: "initial" | "refresh" | "silent" = "refresh") => {
      if (!dir) return;
      const seq = ++reqSeq.current;
      if (mode === "initial") setLoading(true);
      else if (mode === "refresh") setRefreshing(true);
      try {
        const [cs, gh] = await Promise.all([
          call("Changes", dir, sessionId),
          call("GitHistory", dir).catch(() => null as Repository | null),
        ]);
        if (seq !== reqSeq.current) return;
        setChangeSet(cs);
        setRepo(gh || null);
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
    [dir, sessionId, applySelection],
  );

  // Reset and load whenever the workspace or session changes.
  useEffect(() => {
    setChangeSet(null);
    setRepo(null);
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
  const selected = selectedFile ? gitChanges.find((c) => c.file === selectedFile) || null : null;
  const selectedMeta = selected ? changeStatusMeta(selected.status) : null;
  const selectedUntracked = selected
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
    if (!selectedPath || !isGit || selectedUntracked || !changeSet) {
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
  }, [dir, selectedPath, isGit, selectedUntracked, changeRev]);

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

  const loadingInitial = loading && !changeSet && !error;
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
                <DiffStat additions={totalAdd} deletions={totalDel} />
                <span className="rp-chip">
                  {gitChanges.length} 个文件
                </span>
              </div>
            </div>
          )}

          <div className="chg-scroll">
            {!isGit ? (
              <div className="chg-notgit">
                <Hint tone="accent">当前目录不是 Git 仓库 — 可在“会话”中查看智能体的编辑快照。</Hint>
                <div className="chg-notgit-actions">
                  <Button size="sm" variant="soft" onClick={() => setView("session")}>
                    <GitCommit size={13} />
                    查看会话更改
                  </Button>
                  {sessionChanges.length > 0 && (
                    <span className="rp-chip">
                      会话中有 {sessionChanges.length} 个文件
                    </span>
                  )}
                </div>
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
                <div className="chg-list" role="listbox" aria-label="已更改文件">
                  {gitChanges.map((c) => {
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
                      </div>
                    );
                  })}
                </div>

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
                    </div>

                    {selectedUntracked && (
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

                    <DiffView
                      patch={selected.patch || ""}
                      file={selected.file}
                      className="chg-diff-view"
                    />

                    {hunksLoading && (
                      <div className="chg-hunks-loading">
                        <Spinner />
                        <span>正在分析更改块…</span>
                      </div>
                    )}

                    {hunks && hunks.length > 0 && (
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

          {isGit && gitChanges.length > 0 && (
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
