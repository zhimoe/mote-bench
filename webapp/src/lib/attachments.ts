import { call } from "../bridge";
import type { Artifact, AttachmentMeta, PickedAttachment } from "../types";

/**
 * File attachments stay out of the conversation text. When a message is sent,
 * each attached file is uploaded into the session workspace and the prompt gets
 * a small trailing manifest so the agent can read the file with its tools:
 *
 *   <attachments>
 *   Attached files are stored in the workspace; read them with tools when needed.
 *   [{"name":"notes.txt","mime":"text/plain","size":42,"path":"mote-upload-…/notes.txt"}]
 *   </attachments>
 *
 * The UI strips this block before rendering the user bubble and shows the files
 * as attachment cards instead.
 */
const OPEN_TAG = "<attachments>";
const CLOSE_TAG = "</attachments>";
const MANIFEST_HINT = "Attached files are stored in the workspace; read them with tools when needed.";

export function formatAttachmentsBlock(items: AttachmentMeta[]): string {
  if (!items.length) return "";
  const payload = items.map((item) => {
    const row: Record<string, unknown> = {
      name: item.name,
      mime: item.mime,
      size: item.size,
      path: item.path,
    };
    if (item.id) row.id = item.id;
    return row;
  });
  return `${OPEN_TAG}\n${MANIFEST_HINT}\n${JSON.stringify(payload)}\n${CLOSE_TAG}`;
}

export interface SplitContent {
  text: string;
  attachments: AttachmentMeta[];
}

/** Separates a user message into its visible text and attachment manifest. */
export function splitAttachments(content: string): SplitContent {
  if (!content) return { text: "", attachments: [] };
  const open = content.lastIndexOf(OPEN_TAG);
  if (open < 0) return { text: content, attachments: [] };
  const block = content.slice(open);
  const close = block.indexOf(CLOSE_TAG);
  if (close < 0) return { text: content, attachments: [] };
  if (block.slice(close + CLOSE_TAG.length).trim()) return { text: content, attachments: [] };
  const body = block.slice(OPEN_TAG.length, close);
  const start = body.indexOf("[");
  const end = body.lastIndexOf("]");
  if (start < 0 || end <= start) return { text: content, attachments: [] };
  try {
    const raw: unknown = JSON.parse(body.slice(start, end + 1));
    if (!Array.isArray(raw)) return { text: content, attachments: [] };
    const attachments: AttachmentMeta[] = [];
    for (const item of raw as Array<Record<string, unknown>>) {
      if (!item || typeof item.name !== "string" || typeof item.path !== "string") continue;
      attachments.push({
        name: item.name,
        mime: typeof item.mime === "string" ? item.mime : "",
        size: typeof item.size === "number" ? item.size : 0,
        path: item.path,
        id: typeof item.id === "string" && item.id ? item.id : undefined,
      });
    }
    if (!attachments.length) return { text: content, attachments: [] };
    return { text: content.slice(0, open).trimEnd(), attachments };
  } catch {
    return { text: content, attachments: [] };
  }
}

const TYPE_LABELS: Record<string, string> = {
  pdf: "PDF",
  md: "MD",
  markdown: "MD",
  mdx: "MD",
  txt: "TXT",
  log: "LOG",
  json: "JSON",
  jsonl: "JSON",
  csv: "CSV",
  tsv: "TSV",
  yaml: "YAML",
  yml: "YAML",
  xml: "XML",
  html: "HTML",
  htm: "HTML",
  css: "CSS",
  js: "JS",
  jsx: "JSX",
  ts: "TS",
  tsx: "TSX",
  py: "PY",
  go: "GO",
  rs: "RS",
  sh: "SH",
  sql: "SQL",
  zip: "ZIP",
  doc: "DOC",
  docx: "DOC",
  xls: "XLS",
  xlsx: "XLS",
  ppt: "PPT",
  pptx: "PPT",
};

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() || name;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

/** Short type badge shown on attachment chips and cards, e.g. PDF / MD / TXT. */
export function attachmentLabel(file: { name: string; mime?: string }): string {
  const ext = extensionOf(file.name);
  if (ext && TYPE_LABELS[ext]) return TYPE_LABELS[ext];
  if (ext && ext.length <= 4) return ext.toUpperCase();
  const mime = file.mime || "";
  if (mime === "application/pdf") return "PDF";
  if (mime.startsWith("image/")) return "IMG";
  if (mime.startsWith("text/")) return "TXT";
  return "FILE";
}

export function isPdfAttachment(file: { name: string; mime?: string }): boolean {
  return file.mime === "application/pdf" || extensionOf(file.name) === "pdf";
}

function uploadErrorText(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}

function isReadOnlyUploadError(e: unknown): boolean {
  const msg = uploadErrorText(e).toLowerCase();
  return (
    (msg.includes("upload") && msg.includes("disabled")) ||
    msg.includes("read-only") ||
    msg.includes("forbidden") ||
    msg.includes("permission denied")
  );
}

/**
 * Uploads picked attachments into the session workspace, falling back to a
 * validated workspace-relative reference when the session is read-only.
 */
export async function uploadPickedAttachments(
  dir: string,
  sessionId: string,
  files: PickedAttachment[],
  opts?: { skipUpload?: boolean },
): Promise<AttachmentMeta[]> {
  const metas: AttachmentMeta[] = [];
  for (const file of files) {
    const base = { name: file.name, mime: file.mimeType || "application/octet-stream", size: file.size };
    const path = file.path;
    if (!path) throw new Error(file.name + " 缺少文件路径，请重新选择");
    const reference = async () => {
      const ref = await call("WorkspaceAttachment", dir, path);
      if (!ref.path) throw new Error("无法引用工作区文件");
      metas.push({ ...base, path: ref.path, size: ref.size });
    };
    if (opts?.skipUpload) {
      await reference();
      continue;
    }
    try {
      const artifact: Artifact = await call("UploadAttachment", dir, sessionId, path);
      if (!artifact?.path || !artifact.id) throw new Error(file.name + " 上传失败，请重试");
      metas.push({ ...base, path: artifact.path, size: artifact.size, id: artifact.id });
    } catch (e) {
      if (!isReadOnlyUploadError(e)) throw e;
      await reference();
    }
  }
  return metas;
}

/** Builds the final prompt text: the user's message plus the attachment manifest. */
export function composePromptWithAttachments(text: string, attachments: AttachmentMeta[]): string {
  const block = formatAttachmentsBlock(attachments);
  return block ? `${text}\n\n${block}` : text;
}
