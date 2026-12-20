import React, { useMemo, useState } from "react";
import type { JSX } from "react";
import { MessageSquare } from "lucide-react";
import { cx } from "../../lib/format";

type DiffRowKind = "add" | "del" | "ctx" | "hunk" | "note";

interface DiffRow {
  kind: DiffRowKind;
  oldNo: number | null;
  newNo: number | null;
  text: string;
}

export interface DiffComment {
  id: string;
  file?: string;
  line: number;
  side: "add" | "del" | "ctx";
  code: string;
  text: string;
}

export interface DiffCommentTarget {
  line: number;
  side: "add" | "del" | "ctx";
  code: string;
}

const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

const META_PREFIXES = [
  "index ",
  "new file mode",
  "deleted file mode",
  "old mode",
  "new mode",
  "similarity index",
  "dissimilarity index",
  "rename from",
  "rename to",
  "copy from",
  "copy to",
];

/** Parse a unified diff into renderable rows with old/new line numbers. */
export function parseUnifiedDiff(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  if (!patch) return rows;
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();

  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;

  for (const line of lines) {
    if (line.startsWith("diff --git ") || line.startsWith("diff --cc ") || line.startsWith("diff --combined ")) {
      inHunk = false;
      continue;
    }
    if (line.startsWith("@@")) {
      const m = HUNK_RE.exec(line);
      if (m) {
        inHunk = true;
        oldNo = parseInt(m[1], 10);
        newNo = parseInt(m[2], 10);
        rows.push({ kind: "hunk", oldNo: null, newNo: null, text: line });
        continue;
      }
    }
    if (!inHunk) {
      if (line.startsWith("--- ") || line.startsWith("+++ ")) continue;
      if (line.startsWith("Binary files ") || line === "GIT binary patch" || line.startsWith("Binary file ")) {
        rows.push({ kind: "note", oldNo: null, newNo: null, text: line });
        continue;
      }
      if (META_PREFIXES.some((p) => line.startsWith(p))) continue;
      // A hunk-less snippet: tolerate patches that only contain +/- lines.
      if (line.startsWith("+") || line.startsWith("-")) {
        inHunk = true;
      } else {
        continue;
      }
    }
    if (line.startsWith("\\")) {
      const note = line.replace(/^\\\s?/, "").trim() || "No newline at end of file";
      rows.push({ kind: "note", oldNo: null, newNo: null, text: note });
      continue;
    }
    if (line.startsWith("+")) {
      rows.push({ kind: "add", oldNo: null, newNo: newNo++, text: line.slice(1) });
      continue;
    }
    if (line.startsWith("-")) {
      rows.push({ kind: "del", oldNo: oldNo++, newNo: null, text: line.slice(1) });
      continue;
    }
    if (line.startsWith(" ") || line === "") {
      rows.push({ kind: "ctx", oldNo: oldNo++, newNo: newNo++, text: line === "" ? "" : line.slice(1) });
      continue;
    }
    rows.push({ kind: "note", oldNo: null, newNo: null, text: line });
  }
  return rows;
}

function Highlight({ text, query }: { text: string; query?: string }) {
  const q = (query || "").trim();
  if (!q) return <>{text}</>;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let from = 0;
  let idx = lower.indexOf(needle, from);
  if (idx < 0) return <>{text}</>;
  let key = 0;
  while (idx >= 0) {
    if (idx > from) parts.push(text.slice(from, idx));
    parts.push(
      <mark key={key++} className="diff-mark">
        {text.slice(idx, idx + q.length)}
      </mark>,
    );
    from = idx + q.length;
    idx = lower.indexOf(needle, from);
  }
  if (from < text.length) parts.push(text.slice(from));
  return <>{parts}</>;
}

function rowSide(row: DiffRow): "add" | "del" | "ctx" {
  return row.kind === "add" ? "add" : row.kind === "del" ? "del" : "ctx";
}

function rowLine(row: DiffRow): number {
  return row.kind === "add" ? row.newNo ?? 0 : row.kind === "del" ? row.oldNo ?? 0 : row.newNo ?? row.oldNo ?? 0;
}

export function DiffView({
  patch,
  file,
  className,
  showFileHeader = true,
  searchQuery,
  comments,
  onAddComment,
  onSendHunk,
}: {
  patch: string;
  file?: string;
  className?: string;
  showFileHeader?: boolean;
  searchQuery?: string;
  comments?: DiffComment[];
  onAddComment?: (target: DiffCommentTarget, text: string) => void;
  onSendHunk?: (hunk: { header: string; patch: string }) => void;
}): JSX.Element {
  const rows = useMemo(() => parseUnifiedDiff(patch || ""), [patch]);
  const [draft, setDraft] = useState<{ rowIndex: number; text: string } | null>(null);
  const q = (searchQuery || "").trim();
  const qLower = q.toLowerCase();

  // Map each hunk row index to the full raw hunk text so callers can send individual hunks to chat.
  const hunkPatches = useMemo(() => {
    const map = new Map<number, { header: string; patch: string }>();
    let startIdx = -1;
    let lines: string[] = [];
    let header = "";
    const flush = () => {
      if (startIdx >= 0) map.set(startIdx, { header, patch: lines.join("\n") });
    };
    rows.forEach((row, idx) => {
      if (row.kind === "hunk") {
        flush();
        startIdx = idx;
        header = row.text;
        lines = [row.text];
      } else if (startIdx >= 0) {
        if (row.kind === "add") lines.push("+" + row.text);
        else if (row.kind === "del") lines.push("-" + row.text);
        else if (row.kind === "ctx") lines.push(" " + row.text);
        else lines.push("\\ " + row.text);
      }
    });
    flush();
    return map;
  }, [rows]);

  const visible = useMemo(() => {
    const indexed = rows.map((row, i) => ({ row, i }));
    if (!q) return indexed;
    const matches = indexed.filter(({ row }) => row.kind === "hunk" || row.text.toLowerCase().includes(qLower));
    return matches.length > 0 ? matches : [];
  }, [rows, q, qLower]);

  const commentsFor = (row: DiffRow): DiffComment[] => {
    if (!comments || !comments.length || row.kind === "hunk" || row.kind === "note") return [];
    const line = rowLine(row);
    const side = rowSide(row);
    return comments.filter((c) => c.line === line && c.side === side);
  };

  return (
    <div className={cx("diff-view", className)}>
      {file && showFileHeader && (
        <div className="diff-filehead">
          <span className="diff-filehead-dot" />
          <span className="diff-filehead-name mono truncate" title={file}>
            {file}
          </span>
        </div>
      )}
      {rows.length === 0 ? (
        <div className="diff-empty">无文本差异</div>
      ) : q && visible.length === 0 ? (
        <div className="diff-empty">Diff 中没有匹配“{q}”的行。</div>
      ) : (
        <div className="diff-scroll selectable" role="table" aria-label={file ? `Diff for ${file}` : "Diff"}>
          {visible.map(({ row, i }) => {
            if (row.kind === "hunk") {
              const hunkPayload = hunkPatches.get(i);
              return (
                <div key={i} className="diff-row diff-row-hunk">
                  <span className="diff-hunk-text mono">
                    <Highlight text={row.text} query={q} />
                  </span>
                  {onSendHunk && hunkPayload && (
                    <button
                      type="button"
                      className="diff-hunk-send"
                      title="将此更改块发送到对话审查或修改"
                      onClick={() => onSendHunk(hunkPayload)}
                    >
                      <MessageSquare size={11} />
                      <span>发送到对话</span>
                    </button>
                  )}
                </div>
              );
            }
            if (row.kind === "note") {
              return (
                <div key={i} className="diff-row diff-row-note">
                  <span className="diff-note-text mono">
                    <Highlight text={row.text} query={q} />
                  </span>
                </div>
              );
            }
            const sign = row.kind === "add" ? "+" : row.kind === "del" ? "-" : " ";
            const lineComments = commentsFor(row);
            const editing = draft?.rowIndex === i;
            return (
              <React.Fragment key={i}>
                <div className={cx("diff-row-wrap", editing && "is-editing")}>
                  <div className={cx("diff-row", `diff-row-${row.kind}`)}>
                    <span className="diff-no diff-no-old">{row.oldNo ?? ""}</span>
                    <span className="diff-no diff-no-new">{row.newNo ?? ""}</span>
                    <span className="diff-sign">{sign}</span>
                    <span className="diff-code mono">
                      <Highlight text={row.text} query={q} />
                    </span>
                    {onAddComment && (
                      <button
                        type="button"
                        className="diff-comment-add"
                        title="添加审查意见"
                        aria-label={`在第 ${rowLine(row)} 行添加审查意见`}
                        onClick={() => setDraft({ rowIndex: i, text: "" })}
                      >
                        +
                      </button>
                    )}
                  </div>
                </div>
                {lineComments.map((c) => (
                  <div key={c.id} className="diff-comment">
                    <span className="diff-comment-badge">审查意见 · L{c.line}</span>
                    <span className="diff-comment-text selectable">{c.text}</span>
                  </div>
                ))}
                {editing && (
                  <div className="diff-comment-editor">
                    <textarea
                      className="textarea diff-comment-input"
                      autoFocus
                      rows={2}
                      placeholder={`对第 ${rowLine(row)} 行的意见…`}
                      value={draft?.text || ""}
                      onChange={(e) => setDraft((d) => (d ? { ...d, text: e.target.value } : d))}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setDraft(null);
                        }
                      }}
                    />
                    <div className="diff-comment-editor-actions">
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDraft(null)}>
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={!draft?.text.trim()}
                        onClick={() => {
                          if (!draft?.text.trim() || !onAddComment) return;
                          onAddComment({ line: rowLine(row), side: rowSide(row), code: row.text }, draft.text.trim());
                          setDraft(null);
                        }}
                      >
                        添加意见
                      </button>
                    </div>
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default DiffView;
