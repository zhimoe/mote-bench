import React, { useCallback, useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import {
  Download,
  ExternalLink,
  Eye,
  File,
  FileArchive,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Package,
  PackageOpen,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { call } from "../../bridge";
import type { Artifact, ArtifactPreview, Session } from "../../types";
import {
  Button,
  EmptyState,
  Hint,
  IconButton,
  Markdown,
  Segmented,
  Spinner,
  toast,
  toastError,
} from "../ui";
import { cx, formatBytes, relativeTime } from "../../lib/format";
import {
  PanelLoading,
  PanelToolbar,
  PaneError,
  errText,
} from "./shared";
import { SpreadsheetPreview } from "./SpreadsheetPreview";
import { MermaidFrame, SandboxedPreview, extractMermaidBlocks } from "./SandboxedPreview";

export interface ArtifactsPanelProps {
  dir: string;
  session: Session | null;
  onChanged?: () => void;
  onCountChange?: (count: number) => void;
}

function ArtifactGlyph({ name, size = 17 }: { name: string; size?: number }) {
  const ext = (name.includes(".") ? name.split(".").pop() || "" : "").toLowerCase();
  let Icon = File;
  let cls = "kind-file";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"].includes(ext)) {
    Icon = FileImage;
    cls = "kind-image";
  } else if (["zip", "tar", "gz", "tgz", "bz2", "xz", "rar", "7z"].includes(ext)) {
    Icon = FileArchive;
    cls = "kind-archive";
  } else if (["csv", "tsv", "xlsx", "xls"].includes(ext)) {
    Icon = FileSpreadsheet;
    cls = "kind-csv";
  } else if (["json", "jsonl", "ndjson"].includes(ext)) {
    Icon = FileJson;
    cls = "kind-json";
  } else if (["md", "txt", "log", "pdf", "xml", "yaml", "yml", "mmd", "mermaid"].includes(ext)) {
    Icon = FileText;
    cls = "kind-text";
  }
  return (
    <span className={cx("art-ico-tile", cls)}>
      <Icon size={size} />
    </span>
  );
}

function isMarkdownName(name: string): boolean {
  return /\.(md|markdown|mdx)$/i.test(name);
}

function dataUrlToBlobUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return dataUrl;
  const meta = dataUrl.slice(5, comma);
  const mime = meta.split(";")[0] || "application/octet-stream";
  const isBase64 = /;base64/i.test(meta);
  const raw = dataUrl.slice(comma + 1);
  if (!isBase64) return URL.createObjectURL(new Blob([decodeURIComponent(raw)], { type: mime }));
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

function PdfPreview({ dataUrl, name }: { dataUrl: string; name: string }) {
  const [url, setUrl] = useState<string>("");
  useEffect(() => {
    let objectUrl = "";
    try {
      objectUrl = dataUrlToBlobUrl(dataUrl);
      setUrl(objectUrl);
    } catch {
      setUrl(dataUrl);
    }
    return () => {
      if (objectUrl.startsWith("blob:")) URL.revokeObjectURL(objectUrl);
    };
  }, [dataUrl]);
  if (!url) return null;
  return <iframe className="art-frame" src={url} title={name || "PDF 预览"} />;
}

function kindLabel(kind: string): string {
  const k = (kind || "").toLowerCase();
  if (k === "input") return "输入";
  if (k === "output") return "输出";
  return kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "文件";
}

export function ArtifactsPanel({
  dir,
  session,
  onChanged,
  onCountChange,
}: ArtifactsPanelProps): JSX.Element {
  const sessionId = session?.id || "";

  const [artifacts, setArtifacts] = useState<Artifact[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<"output" | "input">("output");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    id: string;
    loading: boolean;
    error: string | null;
    data: ArtifactPreview | null;
  } | null>(null);

  const reqSeq = useRef(0);
  const prevSeq = useRef(0);
  const selectedIdRef = useRef<string | null>(null);
  const onCountChangeRef = useRef(onCountChange);
  onCountChangeRef.current = onCountChange;

  const select = (id: string | null) => {
    selectedIdRef.current = id;
    setSelectedId(id);
  };

  const load = useCallback(
    async (mode: "initial" | "refresh" | "silent" = "refresh") => {
      if (!dir || !sessionId) return;
      const seq = ++reqSeq.current;
      if (mode === "initial") setLoading(true);
      else if (mode === "refresh") setRefreshing(true);
      try {
        const items = await call("Artifacts", dir, sessionId);
        if (seq !== reqSeq.current) return;
        const list = Array.isArray(items) ? items : [];
        setArtifacts(list);
        onCountChangeRef.current?.(list.filter((a) => (a.kind || "").toLowerCase() !== "input").length);
        setError(null);
        const cur = selectedIdRef.current;
        if (!cur || !list.some((a) => a.id === cur)) {
          if (cur) {
            selectedIdRef.current = null;
            setSelectedId(null);
            setPreview(null);
            prevSeq.current += 1;
          }
        }
      } catch (e) {
        if (seq !== reqSeq.current) return;
        const msg = errText(e, "无法加载产物");
        setError(msg);
        if (mode !== "silent") toastError(e, msg);
      } finally {
        if (seq === reqSeq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [dir, sessionId],
  );

  useEffect(() => {
    if (!sessionId) {
      setLoading(false);
      setArtifacts(null);
      return;
    }
    reqSeq.current += 1;
    prevSeq.current += 1;
    selectedIdRef.current = null;
    setSelectedId(null);
    setPreview(null);
    setArtifacts(null);
    setError(null);
    setKindFilter("output");
    setLoading(true);
    void load("initial");
    return () => {
      reqSeq.current += 1;
      prevSeq.current += 1;
    };
  }, [dir, sessionId, load]);

  const selectArtifact = async (a: Artifact) => {
    if (!session || !sessionId) return;
    if (selectedIdRef.current === a.id && preview && !preview.error) return;
    select(a.id);
    const seq = ++prevSeq.current;
    setPreview({ id: a.id, loading: true, error: null, data: null });
    try {
      const data = await call("ArtifactPreview", dir, sessionId, a.id);
      if (seq !== prevSeq.current) return;
      setPreview({ id: a.id, loading: false, error: null, data });
    } catch (e) {
      if (seq !== prevSeq.current) return;
      setPreview({ id: a.id, loading: false, error: errText(e, "无法预览产物"), data: null });
    }
  };

  const retryPreview = (a: Artifact) => {
    setPreview(null);
    void selectArtifact(a);
  };

  const closePreview = () => {
    prevSeq.current += 1;
    select(null);
    setPreview(null);
  };

  const doUpload = async () => {
    if (!session || uploading) return;
    setUploading(true);
    try {
      const res = await call("PickUpload", dir, session.id);
      if (!res || !res.id) return;
      toast(`已上传 ${res.name}`, "success");
      onChanged?.();
      setKindFilter("input");
      await load("silent");
    } catch (e) {
      toastError(e, "上传失败");
    } finally {
      setUploading(false);
    }
  };

  const saveArtifact = async (a: Artifact) => {
    if (!session || savingId) return;
    setSavingId(a.id);
    try {
      const path = await call("SaveArtifact", dir, session.id, a.id, a.name);
      if (path) toast(`已保存到 ${path}`, "success");
      else toast("已取消保存", "info");
    } catch (e) {
      toastError(e, "无法保存产物");
    } finally {
      setSavingId(null);
    }
  };

  const openArtifact = async (a: Artifact) => {
    if (!session || openingId) return;
    setOpeningId(a.id);
    try {
      await call("OpenArtifact", dir, session.id, a.id, a.name);
    } catch (e) {
      toastError(e, "无法用本地应用打开产物");
    } finally {
      setOpeningId(null);
    }
  };

  const revealArtifact = async (a: Artifact) => {
    if (!session || revealingId) return;
    setRevealingId(a.id);
    try {
      await call("RevealArtifact", dir, session.id, a.id, a.name);
    } catch (e) {
      toastError(e, "无法在文件管理器中显示");
    } finally {
      setRevealingId(null);
    }
  };

  const copyArtifactPath = async (a: Artifact) => {
    if (!a.path) return;
    try {
      await navigator.clipboard.writeText(a.path);
      toast("已复制产物路径", "success", 1800);
    } catch {
      toastError("无法复制产物路径");
    }
  };

  /* ----------------------------------------------------------------- render */

  const allArtifacts = artifacts || [];
  const isInputArtifact = (a: Artifact) => (a.kind || "").toLowerCase() === "input";
  const outputArtifacts = allArtifacts.filter((a) => !isInputArtifact(a));
  const inputArtifacts = allArtifacts.filter(isInputArtifact);
  const visibleArtifacts = kindFilter === "input" ? inputArtifacts : outputArtifacts;
  const changeKindFilter = (next: "output" | "input") => {
    if (next === kindFilter) return;
    const selected = selectedIdRef.current ? allArtifacts.find((a) => a.id === selectedIdRef.current) : null;
    if (selected && ((next === "input") !== isInputArtifact(selected))) {
      closePreview();
    }
    setKindFilter(next);
  };

  if (!session) {
    return (
      <div className="art-root">
        <PanelToolbar icon={<Package size={14} />} title="产物" />
        <div className="rp-empty-wrap">
          <EmptyState
            icon={<Package />}
            title="暂无活动会话"
            description="在当前工作区发送消息即可开始任务。你上传的文件与智能体发布的产物会收集在这里。"
          />
        </div>
      </div>
    );
  }

  const selectedArtifact = selectedId ? artifacts?.find((a) => a.id === selectedId) || null : null;
  const previewData = preview && preview.id === selectedId ? preview : null;
  const previewName = selectedArtifact?.name || previewData?.data?.name || "";

  return (
    <div className="art-root">
      <PanelToolbar
        icon={<Package size={14} />}
        title="产物"
        sub={
          allArtifacts.length > 0
            ? `${outputArtifacts.length} 输出${inputArtifacts.length ? ` · ${inputArtifacts.length} 输入` : ""}`
            : undefined
        }
      >
        <Button
          size="sm"
          variant="soft"
          disabled={uploading}
          title="上传文件到当前会话"
          onClick={() => void doUpload()}
        >
          {uploading ? <Spinner /> : <Upload size={13} />}
          上传
        </Button>
        <IconButton
          size="sm"
          label="刷新产物"
          disabled={refreshing || loading}
          onClick={() => void load("refresh")}
        >
          <RefreshCw size={14} className={refreshing ? "ctx-spin" : undefined} />
        </IconButton>
      </PanelToolbar>

      {loading && !artifacts ? (
        <PanelLoading label="正在加载产物…" />
      ) : error && !artifacts ? (
        <PaneError message={error} onRetry={() => void load("refresh")} />
      ) : !artifacts || artifacts.length === 0 ? (
        <div className="rp-empty-wrap art-empty-wrap">
          <EmptyState
            icon={<PackageOpen />}
            title="暂无产物"
            description="智能体发布的产物（publish_artifact、浏览器下载与截图）以及你上传的附件会显示在这里。"
            action={
              <Button size="sm" variant="soft" disabled={uploading} onClick={() => void doUpload()}>
                {uploading ? <Spinner /> : <Upload size={13} />}
                上传文件
              </Button>
            }
          />
        </div>
      ) : (
        <div className="art-body">
          {error && (
            <div className="art-inline-error">
              <Hint tone="danger">{error}</Hint>
            </div>
          )}
          <div className="art-filter">
            <Segmented
              value={kindFilter}
              options={[
                { value: "output", label: `智能体输出 ${outputArtifacts.length}` },
                { value: "input", label: `上传附件 ${inputArtifacts.length}` },
              ]}
              onChange={changeKindFilter}
            />
          </div>
          {visibleArtifacts.length === 0 ? (
            kindFilter === "output" ? (
              <div className="rp-empty-wrap art-empty-wrap">
                <EmptyState
                  icon={<PackageOpen />}
                  title="暂无智能体输出"
                  description="智能体创建的交付文件会出现在工作区变更中；调用 publish_artifact 或通过浏览器下载/截图的文件会作为输出产物收集到这里。"
                  action={
                    inputArtifacts.length > 0 ? (
                      <Button size="sm" variant="soft" onClick={() => changeKindFilter("input")}>
                        查看上传附件（{inputArtifacts.length}）
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <div className="rp-empty-wrap art-empty-wrap">
                <EmptyState
                  icon={<PackageOpen />}
                  title="暂无上传附件"
                  description="你在当前会话上传的文件会显示在这里。"
                />
              </div>
            )
          ) : (
          <div className={cx("art-list", selectedArtifact && "has-preview")}>
            {visibleArtifacts.map((a) => {
              const isSel = a.id === selectedId;
              const isOutput = (a.kind || "").toLowerCase() === "output";
              return (
                <div
                  key={a.id}
                  role="button"
                  tabIndex={0}
                  className={cx("art-card", isSel && "selected")}
                  onClick={() => void selectArtifact(a)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      void selectArtifact(a);
                    }
                  }}
                >
                  <ArtifactGlyph name={a.name} />
                  <div className="art-card-main">
                    <span
                      className="art-card-name truncate"
                      title={`${a.name}（单击预览，双击复制路径）`}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        void copyArtifactPath(a);
                      }}
                    >
                      {a.name}
                    </span>
                    <div className="art-card-meta">
                      <span
                        className={cx(
                          "badge art-kind-badge",
                          isOutput ? "badge-green" : "badge-blue",
                        )}
                      >
                        {kindLabel(a.kind)}
                      </span>
                      <span className="art-meta-dim">{formatBytes(a.size)}</span>
                      <span className="art-meta-dot">·</span>
                      <span className="art-meta-dim">{relativeTime(a.created_at) || "刚刚"}</span>
                    </div>
                  </div>
                  <div className="art-card-actions" onClick={(e) => e.stopPropagation()}>
                    <IconButton
                      size="sm"
                      label="用本地应用打开"
                      disabled={openingId === a.id}
                      onClick={() => void openArtifact(a)}
                    >
                      {openingId === a.id ? <Spinner /> : <ExternalLink size={14} />}
                    </IconButton>
                    <IconButton
                      size="sm"
                      label="在文件管理器中显示"
                      disabled={revealingId === a.id}
                      onClick={() => void revealArtifact(a)}
                    >
                      {revealingId === a.id ? <Spinner /> : <FolderOpen size={14} />}
                    </IconButton>
                  </div>
                </div>
              );
            })}
          </div>
          )}

          {selectedArtifact ? (
            <div className="art-preview-pane">
              <div className="art-preview-card">
                <div className="art-preview-head">
                  <div className="art-preview-title">
                    <ArtifactGlyph name={selectedArtifact.name} size={14} />
                    <span
                      className="truncate"
                      title={`${selectedArtifact.name}（双击复制路径）`}
                      onDoubleClick={() => void copyArtifactPath(selectedArtifact)}
                    >
                      {selectedArtifact.name}
                    </span>
                  </div>
                  <div className="art-preview-actions">
                    <IconButton
                      size="sm"
                      label="用本地应用打开"
                      disabled={openingId === selectedArtifact.id}
                      onClick={() => void openArtifact(selectedArtifact)}
                    >
                      {openingId === selectedArtifact.id ? <Spinner /> : <ExternalLink size={14} />}
                    </IconButton>
                    <IconButton
                      size="sm"
                      label="在文件管理器中显示"
                      disabled={revealingId === selectedArtifact.id}
                      onClick={() => void revealArtifact(selectedArtifact)}
                    >
                      {revealingId === selectedArtifact.id ? <Spinner /> : <FolderOpen size={14} />}
                    </IconButton>
                    <IconButton
                      size="sm"
                      label="另存为"
                      disabled={savingId === selectedArtifact.id}
                      onClick={() => void saveArtifact(selectedArtifact)}
                    >
                      {savingId === selectedArtifact.id ? <Spinner /> : <Download size={14} />}
                    </IconButton>
                    <IconButton size="sm" label="关闭预览" onClick={closePreview}>
                      <X size={14} />
                    </IconButton>
                  </div>
                </div>

                <div className="art-preview-body">
                  {!previewData || previewData.loading ? (
                    <div className="art-preview-state">
                      <Spinner />
                      <span>正在加载预览…</span>
                    </div>
                  ) : previewData.error ? (
                    <div className="art-preview-state is-error">
                      <Hint tone="danger">{previewData.error}</Hint>
                      <Button size="sm" variant="ghost" onClick={() => retryPreview(selectedArtifact)}>
                        <RefreshCw size={13} />
                        重试
                      </Button>
                    </div>
                  ) : previewData.data?.kind === "spreadsheet" && previewData.data?.sheets ? (
                    <SpreadsheetPreview sheets={previewData.data.sheets} />
                  ) : previewData.data?.kind === "image" && previewData.data?.dataUrl ? (
                    <div className="art-media">
                      <img src={previewData.data.dataUrl} alt={previewName || "图片产物"} />
                    </div>
                  ) : previewData.data?.kind === "pdf" && previewData.data?.dataUrl ? (
                    <PdfPreview dataUrl={previewData.data.dataUrl} name={previewName} />
                  ) : previewData.data?.kind === "html" ||
                    previewData.data?.kind === "svg" ||
                    previewData.data?.kind === "mermaid" ||
                    /\.(mmd|mermaid)$/i.test(previewName) ? (
                    <SandboxedPreview
                      kind={
                        previewData.data?.kind === "html"
                          ? "html"
                          : previewData.data?.kind === "svg"
                            ? "svg"
                            : "mermaid"
                      }
                      name={previewName}
                      text={previewData.data?.text || ""}
                      dataUrl={previewData.data?.dataUrl}
                      truncated={previewData.data?.truncated}
                    />
                  ) : previewData.data?.binary ? (
                    <EmptyState
                      icon={<File size={20} />}
                      title="二进制文件 — 无法预览"
                      description="可直接使用本地默认应用打开，或在文件管理器中查看。"
                      action={
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                          <Button size="sm" variant="primary" onClick={() => void openArtifact(selectedArtifact)}>
                            <ExternalLink size={13} />
                            本地应用打开
                          </Button>
                          <Button size="sm" variant="soft" onClick={() => void revealArtifact(selectedArtifact)}>
                            <FolderOpen size={13} />
                            打开所在目录
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => void saveArtifact(selectedArtifact)}>
                            <Download size={13} />
                            另存为
                          </Button>
                        </div>
                      }
                    />
                  ) : (
                    <>
                      {previewData.data?.truncated && (
                        <div className="art-preview-warn">
                          <Hint tone="warn">预览已截断 — 保存产物以查看完整内容。</Hint>
                        </div>
                      )}
                      {previewData.data?.kind === "markdown" || isMarkdownName(previewName) ? (
                        <div className="art-md-wrap">
                          <Markdown text={previewData.data?.text || ""} className="art-md" />
                          {extractMermaidBlocks(previewData.data?.text || "").map((block, idx) => (
                            <div key={idx} className="art-md-mermaid">
                              <div className="art-md-mermaid-head">Mermaid 图表 #{idx + 1}</div>
                              <MermaidFrame code={block} title={`Mermaid 图表 ${idx + 1}`} />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <pre className="art-pre mono selectable">{previewData.data?.text || ""}</pre>
                      )}
                    </>
                  )}
                </div>

                {previewData?.data && !previewData.loading && !previewData.error && (
                  <div className="art-preview-foot">
                    <span>{formatBytes(previewData.data.size || selectedArtifact.size)}</span>
                    {selectedArtifact.sha256 && (
                      <span className="mono" title={selectedArtifact.sha256}>
                        sha256 {selectedArtifact.sha256.slice(0, 10)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="art-select-hint">
              <Eye size={13} />
              <span>选择一个产物以预览其内容</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default ArtifactsPanel;
