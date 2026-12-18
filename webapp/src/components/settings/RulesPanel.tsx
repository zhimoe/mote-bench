import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  FilePlus2,
  FileText,
  FolderGit2,
  FolderOpen,
  Globe,
  Layers,
  RefreshCw,
  RotateCcw,
  Save,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { call } from "../../bridge";
import { basename, cx, formatBytes, modKey } from "../../lib/format";
import type { RuleFile, RulesState } from "../../types";
import {
  Button,
  EmptyState,
  Hint,
  IconButton,
  Segmented,
  Spinner,
  confirmAction,
  toast,
  toastError,
  useLocalState,
} from "../ui";

const CANDIDATE_FILES = ["MOTE.md", "AGENTS.md", "AGENTS.override.md", "CLAUDE.md"];
const FALLBACK_MAX_BYTES = 32 * 1024;

const GLOBAL_PLACEHOLDER = `# 个人规则

告诉 Mote 你在所有仓库中希望如何工作。

- 偏好小而集中的改动，并保持清晰的提交信息。
- 在提出更改前先运行项目测试。
- 安装新依赖前先询问。
`;

const WORKSPACE_PLACEHOLDER = `# 项目规则

描述在此仓库中工作的代理应遵循的约定、命令和防护规则。

- 使用 \`npm run build\` 构建；使用 \`npm test\` 测试。
- 将改动限制在任务范围内，并说明权衡取舍。
`;

function byteSize(text: string): number {
  return new TextEncoder().encode(text).length;
}

function errMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (error && typeof error === "object" && "message" in error) {
    const m = String((error as { message?: unknown }).message ?? "").trim();
    if (m) return m;
  }
  return fallback;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy copy */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function normalizeFiles(files?: RuleFile[] | null): RuleFile[] {
  const list = Array.isArray(files) ? files : [];
  const byName = new Map(list.map((f) => [f.name, f]));
  const ordered: RuleFile[] = [];
  for (const name of CANDIDATE_FILES) {
    const found = byName.get(name);
    ordered.push(
      found
        ? { ...found, name, path: found.path || name, content: found.content ?? "", size: found.size ?? 0 }
        : { name, path: name, exists: false, size: 0, content: "" },
    );
    byName.delete(name);
  }
  return ordered;
}

type TabKey = "global" | "workspace";

export function RulesPanel({
  dir,
  onTrustWorkspace,
}: {
  dir: string;
  onTrustWorkspace?: (dir: string, trusted: boolean) => Promise<void>;
}): JSX.Element {
  const [trusting, setTrusting] = useState(false);
  const [rawTab, setRawTab] = useLocalState<TabKey>("mote.rules.tab", "global");
  const tab: TabKey = rawTab === "workspace" ? "workspace" : "global";

  const [state, setState] = useState<RulesState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [globalDraft, setGlobalDraft] = useState("");
  const [globalSaving, setGlobalSaving] = useState(false);
  const [copiedGlobal, setCopiedGlobal] = useState(false);

  const [selectedFile, setSelectedFile] = useState<string>(CANDIDATE_FILES[0]);
  const [wsDrafts, setWsDrafts] = useState<Record<string, string>>({});
  const [wsSaving, setWsSaving] = useState(false);
  const [wsDeleting, setWsDeleting] = useState(false);
  const [revealing, setRevealing] = useState(false);

  const requestSeq = useRef(0);

  const load = useCallback(
    async (mode: "reset" | "keep" = "reset") => {
      const seq = ++requestSeq.current;
      setLoading(true);
      try {
        const next = await call("RulesState", dir);
        if (seq !== requestSeq.current) return;
        setState(next);
        setLoadError(null);
        if (mode === "reset") {
          setGlobalDraft(next.globalContent ?? "");
          const files = normalizeFiles(next.workspaceFiles);
          const firstExisting = files.find((f) => f.exists)?.name;
          setSelectedFile(firstExisting || files[0].name);
          setWsDrafts({});
        }
      } catch (err) {
        if (seq !== requestSeq.current) return;
        const msg = errMessage(err, "无法加载规则");
        setLoadError(msg);
        toastError(err, "无法加载规则");
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [dir],
  );

  useEffect(() => {
    setState(null);
    setGlobalDraft("");
    setWsDrafts({});
    setSelectedFile(CANDIDATE_FILES[0]);
    void load("reset");
  }, [dir, load]);

  const files = useMemo(() => normalizeFiles(state?.workspaceFiles), [state]);
  const selected = files.find((f) => f.name === selectedFile) || files[0];

  const serverContent = selected?.content ?? "";
  const hasDraft = selected ? Object.prototype.hasOwnProperty.call(wsDrafts, selected.name) : false;
  const wsDraft = selected ? (hasDraft ? wsDrafts[selected.name] : serverContent) : "";
  const wsDirty = selected ? (selected.exists ? wsDraft !== serverContent : wsDraft.trim().length > 0) : false;

  const globalServerContent = state?.globalContent ?? "";
  const globalDirty = globalDraft !== globalServerContent;

  const isFileDirty = useCallback(
    (file: RuleFile) => {
      const draft = wsDrafts[file.name];
      if (draft === undefined) return false;
      return file.exists ? draft !== (file.content ?? "") : draft.trim().length > 0;
    },
    [wsDrafts],
  );

  const existingFiles = useMemo(() => files.filter((f) => f.exists), [files]);
  const maxBytes = state?.maxProjectBytes || FALLBACK_MAX_BYTES;

  const wsBytes = useMemo(() => {
    return files.reduce((total, file) => {
      const draft = wsDrafts[file.name];
      const content = draft !== undefined ? draft : file.content ?? "";
      const present = file.exists || (draft !== undefined && draft.trim().length > 0);
      if (!present) return total;
      return total + (draft === undefined && file.size > 0 ? file.size : byteSize(content));
    }, 0);
  }, [files, wsDrafts]);

  const overBudget = wsBytes > maxBytes;
  const budgetPct = Math.min(100, Math.max(0, Math.round((wsBytes / Math.max(1, maxBytes)) * 100)));

  const saveGlobal = async () => {
    if (!state || globalSaving || !globalDirty) return;
    const text = globalDraft;
    setGlobalSaving(true);
    try {
      await call("SaveGlobalRules", text);
      toast("全局规则已保存", "success");
      setState((prev) => (prev ? { ...prev, globalContent: text, globalConfigured: true } : prev));
      const seq = ++requestSeq.current;
      try {
        const next = await call("RulesState", dir);
        if (seq === requestSeq.current) {
          setState(next);
          setGlobalDraft(next.globalContent ?? text);
          setLoadError(null);
        }
      } catch {
        /* saved; optimistic state already applied */
      }
    } catch (err) {
      toastError(err, "无法保存全局规则");
    } finally {
      setGlobalSaving(false);
    }
  };

  const updateWsDraft = (value: string) => {
    if (!selected) return;
    setWsDrafts((prev) => ({ ...prev, [selected.name]: value }));
  };

  const revertWs = () => {
    if (!selected) return;
    setWsDrafts((prev) => {
      const next = { ...prev };
      delete next[selected.name];
      return next;
    });
  };

  const saveWorkspace = async () => {
    if (!state || !selected || wsSaving || !wsDirty) return;
    const name = selected.name;
    const text = wsDraft;
    setWsSaving(true);
    try {
      await call("SaveWorkspaceRule", dir, name, text);
      toast(`${name} 已保存`, "success");
      setWsDrafts((prev) => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
      setState((prev) =>
        prev
          ? {
              ...prev,
              workspaceFiles: normalizeFiles(prev.workspaceFiles).map((f) =>
                f.name === name ? { ...f, exists: true, content: text, size: byteSize(text) } : f,
              ),
            }
          : prev,
      );
      const seq = ++requestSeq.current;
      try {
        const next = await call("RulesState", dir);
        if (seq === requestSeq.current) {
          setState(next);
          setLoadError(null);
        }
      } catch {
        /* saved; optimistic state already applied */
      }
    } catch (err) {
      toastError(err, `无法保存 ${name}`);
    } finally {
      setWsSaving(false);
    }
  };

  const deleteWorkspace = async () => {
    if (!state || !selected || !selected.exists || wsDeleting || wsSaving) return;
    const name = selected.name;
    const wsLabel = basename(state.workspaceDir || dir) || "此工作区";
    const ok = await confirmAction({
      title: `删除 ${name}？`,
      message: `这将从 ${wsLabel} 中移除 ${name}。Mote 将不再为此工作区加载它。`,
      confirmLabel: `删除 ${name}`,
      danger: true,
    });
    if (!ok) return;
    setWsDeleting(true);
    try {
      await call("DeleteWorkspaceRule", dir, name);
      toast(`${name} 已删除`, "success");
      setWsDrafts((prev) => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
      setState((prev) =>
        prev
          ? {
              ...prev,
              workspaceFiles: normalizeFiles(prev.workspaceFiles).map((f) =>
                f.name === name ? { ...f, exists: false, content: "", size: 0 } : f,
              ),
            }
          : prev,
      );
      const seq = ++requestSeq.current;
      try {
        const next = await call("RulesState", dir);
        if (seq === requestSeq.current) {
          setState(next);
          setLoadError(null);
        }
      } catch {
        /* deleted; optimistic state already applied */
      }
    } catch (err) {
      toastError(err, `无法删除 ${name}`);
    } finally {
      setWsDeleting(false);
    }
  };

  const revealSelected = async () => {
    if (!selected || !selected.exists || revealing) return;
    setRevealing(true);
    try {
      await call("Reveal", dir, selected.name);
    } catch (err) {
      toastError(err, `无法显示 ${selected.name}`);
    } finally {
      setRevealing(false);
    }
  };

  const copyGlobalPath = async () => {
    if (!state?.globalPath) return;
    const ok = await copyText(state.globalPath);
    if (ok) {
      setCopiedGlobal(true);
      toast("路径已复制", "success");
      window.setTimeout(() => setCopiedGlobal(false), 1600);
    } else {
      toastError("无法将路径复制到剪贴板");
    }
  };

  const onGlobalKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (modKey(e) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void saveGlobal();
    }
  };

  const onWsKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (modKey(e) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void saveWorkspace();
    }
  };

  if (loading && !state) {
    return (
      <div className="sp-panel">
        <div className="sp-loading">
          <Spinner /> 正在加载规则…
        </div>
      </div>
    );
  }

  if (loadError && !state) {
    return (
      <div className="sp-panel">
        <div className="sp-error-state" role="alert">
          <div className="sp-error-icon">
            <AlertCircle size={18} />
          </div>
          <div className="sp-error-text">
            <strong>无法加载规则</strong>
            <span>{loadError}</span>
          </div>
          <Button variant="default" size="sm" onClick={() => void load("reset")}>
            <RefreshCw /> 重试
          </Button>
        </div>
      </div>
    );
  }

  if (!state) return <div className="sp-panel" />;

  const workspaceLabel = basename(state.workspaceDir || dir) || "工作区";

  return (
    <div className="sp-panel rules-panel">
      <div className="rules-tabs-row">
        <Segmented<TabKey>
          value={tab}
          onChange={(next) => setRawTab(next)}
          options={[
            { value: "global", label: "全局规则", icon: <Globe /> },
            { value: "workspace", label: "工作区规则", icon: <BookOpen /> },
          ]}
        />
        <span className="rules-tabs-hint">纯 Markdown，会追加到 Mote 的系统提示词中。</span>
      </div>

      {tab === "global" ? (
        <section className="sp-card rules-global-card">
          <div className="sp-card-head bordered">
            <div className="sp-card-head-main">
              <div className="sp-card-icon accent">
                <ScrollText />
              </div>
              <div className="sp-card-titles">
                <div className="sp-card-title">
                  全局规则
                  {state.globalConfigured ? (
                    <span className="badge badge-green">
                      <Check size={11} /> 已启用
                    </span>
                  ) : (
                    <span className="badge badge-amber">尚未关联</span>
                  )}
                </div>
                <div className="sp-card-desc">
                  存储在 <code className="sp-code">agent.system_prompt_file</code> 中的个人指令，会
                  在你打开的每个工作区中加载。
                </div>
              </div>
            </div>
          </div>

          <div className="sp-card-body">
            <div className="rules-path-row">
              <span className="sp-label">规则文件</span>
              <div className="sp-path">
                <FileText className="sp-path-icon" />
                <span className="sp-path-text" title={state.globalPath}>
                  {state.globalPath || "未配置"}
                </span>
                <IconButton
                  size="sm"
                  label={copiedGlobal ? "已复制" : "复制路径"}
                  onClick={() => void copyGlobalPath()}
                  disabled={!state.globalPath}
                >
                  {copiedGlobal ? <Check /> : <Copy />}
                </IconButton>
              </div>
            </div>

            {!state.globalConfigured && (
              <Hint tone="warn">
                尚未关联 — 保存后会将 <code className="sp-code">agent.system_prompt_file</code> 设置为此文件，
                以便 Mote 每次运行时加载。
              </Hint>
            )}
            {state.useCustomFile && (
              <Hint tone="accent">
                <code className="sp-code">agent.system_prompt_file</code> 指向自定义文件，而非默认的{" "}
                <code className="sp-code">~/.config/mote/AGENTS.md</code>。Mote 会读取上方显示的自定义路径。
              </Hint>
            )}

            <div className="rules-applied">
              <Globe size={14} />
              <span>
                <b>应用于所有工作区。</b> 追加在 Mote 内置系统提示词之后。
              </span>
            </div>

            <div className="rules-editor-meta">
              <label className="sp-label" htmlFor="rules-global-editor">
                规则内容
              </label>
              <span className="rules-count">{globalDraft.length.toLocaleString()} 个字符</span>
            </div>
            <textarea
              id="rules-global-editor"
              className="textarea sp-editor rules-global-editor"
              value={globalDraft}
              onChange={(e) => setGlobalDraft(e.target.value)}
              onKeyDown={onGlobalKeyDown}
              placeholder={GLOBAL_PLACEHOLDER}
              spellCheck={false}
            />
          </div>

          <div className="sp-card-foot">
            {globalDirty ? (
              <span className="sp-dirty">未保存的更改</span>
            ) : (
              <span className="rules-saved-note">
                <Check size={12} /> 与磁盘同步
              </span>
            )}
            <div className="sp-foot-actions">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setGlobalDraft(globalServerContent)}
                disabled={!globalDirty || globalSaving}
              >
                <RotateCcw /> 还原
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void saveGlobal()}
                disabled={!globalDirty || globalSaving}
              >
                {globalSaving ? <Spinner /> : <Save />} {globalSaving ? "保存中…" : "保存规则"}
              </Button>
            </div>
          </div>
        </section>
      ) : !dir ? (
        <div className="sp-card">
          <EmptyState
            icon={<FolderGit2 size={20} />}
            title="未选择工作区"
            description="选择一个工作区以查看和编辑项目级规则文件。"
          />
        </div>
      ) : (
        <>
          {!state.workspaceTrusted && (
            <div className="rules-trust" role="status">
              <ShieldAlert size={16} />
              <div>
                <strong>此工作区未受信任</strong>
                <span>
                  工作区规则和技能未加载。仅信任你了解的项目仓库；信任后将应用 {workspaceLabel} 的规则。
                </span>
              </div>
              {onTrustWorkspace && dir && (
                <Button
                  size="sm"
                  variant="soft"
                  disabled={trusting}
                  onClick={async () => {
                    setTrusting(true);
                    try {
                      await onTrustWorkspace(dir, true);
                      await load("reset");
                      toast("已信任工作区", "success");
                    } catch (err) {
                      toastError(err, "信任工作区失败");
                    } finally {
                      setTrusting(false);
                    }
                  }}
                >
                  {trusting ? <Spinner /> : <ShieldCheck size={13} />} 信任此工作区
                </Button>
              )}
            </div>
          )}

          <div className="rules-ws-summary">
            <p className="rules-ws-explain">
              <BookOpen size={13} />
              <span>
                Mote 按以下顺序加载仓库根目录中存在的文件，并将它们合并到系统提示词中
                （总计 {formatBytes(maxBytes)}）。它们仅在信任工作区时生效。
              </span>
            </p>
            <div className="rules-ws-summary-row">
              <div className="rules-ws-order">
                <span className="sp-label">
                  <Layers size={12} /> 加载顺序
                </span>
                <div className="rules-order-chips">
                  {files.map((file, idx) => (
                    <span key={file.name} className="rules-order-item">
                      <button
                        type="button"
                        className={cx(
                          "rules-order-name",
                          selected?.name === file.name && "active",
                          !file.exists && isFileDirty(file) && "pending",
                          !file.exists && !isFileDirty(file) && "missing",
                        )}
                        onClick={() => setSelectedFile(file.name)}
                        title={file.exists ? file.path || file.name : `${file.name}（尚未创建）`}
                      >
                        {file.name}
                      </button>
                      {idx < files.length - 1 && <ChevronRight size={11} className="rules-order-arrow" />}
                    </span>
                  ))}
                </div>
              </div>
              <div className="rules-budget">
                <div className="rules-budget-head">
                  <span>合并大小</span>
                  <span className={cx("rules-budget-value", overBudget && "over")}>
                    {formatBytes(wsBytes)} / {formatBytes(maxBytes)}
                  </span>
                </div>
                <div className="rules-budget-bar">
                  <div className={cx("rules-budget-fill", overBudget && "over")} style={{ width: `${budgetPct}%` }} />
                </div>
              </div>
            </div>
          </div>

          <div className="rules-ws-grid">
            <div className="sp-card rules-files-card">
              <div className="rules-files-head">
                <span className="sp-label">规则文件</span>
                <span className="sp-label-count">
                  {existingFiles.length}/{files.length}
                </span>
              </div>
              <div className="rules-files" role="listbox" aria-label="工作区规则文件">
                {files.map((file) => {
                  const active = selected?.name === file.name;
                  const dirty = isFileDirty(file);
                  return (
                    <button
                      key={file.name}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={cx("rules-file", active && "active")}
                      onClick={() => setSelectedFile(file.name)}
                    >
                      <span className="rules-file-icon">{file.exists ? <FileText size={14} /> : <FilePlus2 size={14} />}</span>
                      <span className="rules-file-main">
                        <span className="rules-file-name">{file.name}</span>
                        <span className="rules-file-sub">
                          {file.exists ? (
                            <>
                              <span className="rules-file-exists">已存在</span>
                              <span>· {formatBytes(file.size || byteSize(file.content || ""))}</span>
                            </>
                          ) : (
                            <span>尚未创建</span>
                          )}
                        </span>
                      </span>
                      {dirty && <span className="rules-file-dirty" title="未保存的更改" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {selected && (
              <div className="sp-card rules-editor-card">
                <div className="rules-ed-head">
                  <div className={cx("sp-card-icon", selected.exists ? "accent" : "muted")}>
                    {selected.exists ? <FileText /> : <FilePlus2 />}
                  </div>
                  <div className="rules-ed-titles">
                    <div className="rules-ed-title-row">
                      <span className="rules-ed-name">{selected.name}</span>
                      {selected.exists ? (
                        <span className="badge badge-green">已存在</span>
                      ) : (
                        <span className="badge badge-plain">新文件</span>
                      )}
                      {wsDirty && <span className="sp-dirty">未保存</span>}
                    </div>
                    <div className="rules-ed-path" title={selected.path || selected.name}>
                      {selected.path || `${(state.workspaceDir || dir).replace(/\/+$/, "")}/${selected.name}`}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void revealSelected()}
                    disabled={!selected.exists || revealing}
                    title={selected.exists ? "在文件管理器中显示" : "请先保存文件再在文件管理器中显示"}
                  >
                    <FolderOpen /> 在文件管理器中显示
                  </Button>
                </div>

                <div className="rules-ed-body">
                  <label className="sp-label" htmlFor="rules-ws-editor">
                    {selected.exists ? "文件内容" : `新建 ${selected.name}`}
                  </label>
                  <textarea
                    id="rules-ws-editor"
                    className="textarea sp-editor rules-ws-editor"
                    value={wsDraft}
                    onChange={(e) => updateWsDraft(e.target.value)}
                    onKeyDown={onWsKeyDown}
                    placeholder={WORKSPACE_PLACEHOLDER}
                    spellCheck={false}
                  />
                  {!selected.exists && (
                    <span className="rules-ed-helper">
                      {selected.name} 在 {workspaceLabel} 中尚不存在。写入规则并选择{" "}
                      <b>创建 {selected.name}</b> 将其添加到仓库。
                    </span>
                  )}
                </div>

                <div className="sp-card-foot rules-ed-foot">
                  {wsDirty ? (
                    <span className="sp-dirty">未保存的更改</span>
                  ) : (
                    <span className="rules-saved-note">
                      {selected.exists ? (
                        <>
                          <Check size={12} /> 已保存 · {formatBytes(byteSize(wsDraft))}
                        </>
                      ) : (
                        "尚未创建"
                      )}
                    </span>
                  )}
                  <div className="sp-foot-actions">
                    {selected.exists && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="rules-delete-btn"
                        onClick={() => void deleteWorkspace()}
                        disabled={wsDeleting || wsSaving}
                      >
                        {wsDeleting ? <Spinner /> : <Trash2 />} {wsDeleting ? "删除中…" : "删除"}
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={revertWs} disabled={!wsDirty || wsSaving || wsDeleting}>
                      <RotateCcw /> 还原
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void saveWorkspace()}
                      disabled={!wsDirty || wsSaving || wsDeleting}
                    >
                      {wsSaving ? <Spinner /> : selected.exists ? <Save /> : <FilePlus2 />}{" "}
                      {wsSaving ? "保存中…" : selected.exists ? "保存" : `创建 ${selected.name}`}
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
