import { useEffect, useRef, useState } from "react";
import { Eye } from "lucide-react";
import { call } from "../bridge";
import { attachmentLabel, isPdfAttachment } from "../lib/attachments";
import { cx, formatBytes } from "../lib/format";
import type { ArtifactPreview, AttachmentMeta } from "../types";
import { Modal, Spinner } from "./ui";
import { SpreadsheetPreview } from "./panels/SpreadsheetPreview";
import { SandboxedPreview } from "./panels/SandboxedPreview";

function pdfDataUrlToBlobUrl(dataUrl: string): string {
  const prefix = "data:application/pdf;base64,";
  if (!dataUrl.toLowerCase().startsWith(prefix)) {
    throw new Error("Unsupported PDF preview payload");
  }
  const raw = dataUrl.slice(prefix.length);
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
}

function PdfFrame({ dataUrl, name }: { dataUrl: string; name: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let objectUrl = "";
    try {
      objectUrl = pdfDataUrlToBlobUrl(dataUrl);
      setUrl(objectUrl);
    } catch {
      setUrl("");
    }
    return () => {
      if (objectUrl.startsWith("blob:")) URL.revokeObjectURL(objectUrl);
    };
  }, [dataUrl]);
  if (!url) return <div className="art-preview-state"><span>无法安全预览该 PDF 文件</span></div>;
  return <object className="att-preview-frame" data={url} type="application/pdf" aria-label={name || "PDF 预览"} />;
}

interface PreviewState {
  loading: boolean;
  error: string | null;
  data: ArtifactPreview | null;
}

function errorText(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}

/** File attachment cards shown inside a user message bubble. */
export function MessageAttachments({
  items,
  dir,
  sessionId,
}: {
  items: AttachmentMeta[];
  dir: string;
  sessionId: string;
}) {
  const [active, setActive] = useState<AttachmentMeta | null>(null);
  const [preview, setPreview] = useState<PreviewState>({ loading: false, error: null, data: null });
  const reqSeqRef = useRef(0);

  if (!items.length) return null;

  const openPreview = async (item: AttachmentMeta) => {
    if (!sessionId) return;
    const seq = ++reqSeqRef.current;
    setActive(item);
    setPreview({ loading: true, error: null, data: null });
    try {
      const data = item.id
        ? await call("ArtifactPreview", dir, sessionId, item.id)
        : await call("WorkspaceAttachmentPreview", dir, item.path);
      if (reqSeqRef.current !== seq) return;
      setPreview({ loading: false, error: null, data });
    } catch (e) {
      if (reqSeqRef.current !== seq) return;
      setPreview({ loading: false, error: errorText(e), data: null });
    }
  };

  const closePreview = () => {
    reqSeqRef.current++;
    setActive(null);
    setPreview({ loading: false, error: null, data: null });
  };

  return (
    <>
      <div className="msg-files" aria-label="附件">
        {items.map((item, i) => {
          const pdf = isPdfAttachment(item);
          const label = attachmentLabel(item);
          const canPreview = Boolean((item.id || item.path) && sessionId);
          const title = `${item.name}${item.path ? ` · ${item.path}` : ""}${canPreview ? " — 点击预览" : ""}`;
          const body = (
            <>
              <span className="msg-file-glyph">{label}</span>
              <span className="msg-file-body">
                <span className="msg-file-name truncate">{item.name}</span>
                <span className="msg-file-meta">
                  {label} · {formatBytes(item.size)}{!item.id && " · 引用原文件"}
                </span>
              </span>
              {canPreview && <Eye size={13} className="msg-file-eye" aria-hidden="true" />}
            </>
          );
          return canPreview ? (
            <button
              key={`${item.name}-${i}`}
              type="button"
              className={cx("msg-file-card", pdf && "is-pdf", "is-clickable")}
              title={title}
              onClick={() => void openPreview(item)}
            >
              {body}
            </button>
          ) : (
            <div key={`${item.name}-${i}`} className={cx("msg-file-card", pdf && "is-pdf")} title={title}>
              {body}
            </div>
          );
        })}
      </div>
      <Modal
        open={Boolean(active)}
        onClose={closePreview}
        size="lg"
        className="att-preview-modal"
        title={active?.name || "附件预览"}
        subtitle={active ? `${attachmentLabel(active)} · ${formatBytes(active.size)}` : undefined}
        icon={active ? <span className={cx("msg-file-glyph", isPdfAttachment(active) && "is-pdf")}>{attachmentLabel(active)}</span> : undefined}
        footer={
          active ? (
            <>
              <span className="att-preview-path mono truncate" title={active.path}>
                {active.path}
              </span>
              <span className="att-preview-size">{formatBytes(active.size)}</span>
            </>
          ) : undefined
        }
      >
        {preview.loading ? (
          <div className="att-preview-state">
            <Spinner />
            <span>正在加载预览…</span>
          </div>
        ) : preview.error ? (
          <div className="att-preview-state is-error">
            <span>{preview.error}</span>
          </div>
        ) : preview.data?.kind === "spreadsheet" && preview.data.sheets ? (
          <SpreadsheetPreview sheets={preview.data.sheets} compact />
        ) : preview.data?.kind === "pdf" && preview.data.dataUrl ? (
          <PdfFrame dataUrl={preview.data.dataUrl} name={preview.data.name || active?.name || "PDF"} />
        ) : preview.data?.kind === "image" && preview.data.dataUrl ? (
          <div className="att-preview-image">
            <img src={preview.data.dataUrl} alt={active?.name || "附件预览"} />
          </div>
        ) : preview.data?.kind === "html" ||
          preview.data?.kind === "svg" ||
          preview.data?.kind === "mermaid" ? (
          <SandboxedPreview
            kind={preview.data.kind}
            name={preview.data.name || active?.name || "preview"}
            text={preview.data.text || ""}
            dataUrl={preview.data.dataUrl}
            truncated={preview.data.truncated}
            compact
          />
        ) : preview.data?.binary ? (
          <div className="att-preview-state">
            <span>该文件为二进制格式，暂不支持在内置预览中查看。</span>
          </div>
        ) : (
          <pre className="att-preview-text mono selectable">{preview.data?.text || ""}</pre>
        )}
      </Modal>
    </>
  );
}
