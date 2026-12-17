import React, { useMemo } from "react";
import type { JSX } from "react";
import { cx } from "../../lib/format";

type DiffRowKind = "add" | "del" | "ctx" | "hunk" | "note";

interface DiffRow {
  kind: DiffRowKind;
  oldNo: number | null;
  newNo: number | null;
  text: string;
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

function DiffRowView({ row }: { row: DiffRow }) {
  if (row.kind === "hunk") {
    return (
      <div className="diff-row diff-row-hunk">
        <span className="diff-hunk-text mono">{row.text}</span>
      </div>
    );
  }
  if (row.kind === "note") {
    return (
      <div className="diff-row diff-row-note">
        <span className="diff-note-text mono">{row.text}</span>
      </div>
    );
  }
  const sign = row.kind === "add" ? "+" : row.kind === "del" ? "-" : " ";
  return (
    <div className={cx("diff-row", `diff-row-${row.kind}`)}>
      <span className="diff-no diff-no-old">{row.oldNo ?? ""}</span>
      <span className="diff-no diff-no-new">{row.newNo ?? ""}</span>
      <span className="diff-sign">{sign}</span>
      <span className="diff-code mono">{row.text}</span>
    </div>
  );
}

export function DiffView({
  patch,
  file,
  className,
  showFileHeader = true,
}: {
  patch: string;
  file?: string;
  className?: string;
  showFileHeader?: boolean;
}): JSX.Element {
  const rows = useMemo(() => parseUnifiedDiff(patch || ""), [patch]);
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
      ) : (
        <div className="diff-scroll selectable" role="table" aria-label={file ? `Diff for ${file}` : "Diff"}>
          {rows.map((row, i) => (
            <DiffRowView key={i} row={row} />
          ))}
        </div>
      )}
    </div>
  );
}

export default DiffView;
