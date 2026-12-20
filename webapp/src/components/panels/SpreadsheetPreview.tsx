import { useEffect, useState } from "react";
import type { JSX } from "react";
import { FileSpreadsheet } from "lucide-react";
import type { SheetPreview } from "../../types";
import { cx } from "../../lib/format";
import { Hint } from "../ui";

function colLabel(index: number): string {
  let n = index;
  let out = "";
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

export function SpreadsheetPreview({
  sheets,
  compact = false,
}: {
  sheets: SheetPreview[];
  compact?: boolean;
}): JSX.Element {
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (activeIdx >= sheets.length) setActiveIdx(0);
  }, [sheets.length, activeIdx]);

  if (!sheets || sheets.length === 0) {
    return (
      <div className="sheet-empty">
        <FileSpreadsheet size={18} />
        <span>未检测到可预览的工作表</span>
      </div>
    );
  }

  const sheet = sheets[Math.min(activeIdx, sheets.length - 1)];
  const rows = sheet.rows || [];
  const displayedCols = Math.max(
    sheet.totalCols > 0 ? Math.min(sheet.totalCols, 80) : 0,
    ...rows.map((r) => (r ? r.length : 0)),
    0,
  );
  const header = rows[0] || [];
  const bodyRows = rows.slice(1);

  return (
    <div className={cx("sheet-wrap", compact && "is-compact")}>
      <div className="sheet-top">
        <div className="sheet-tabs" role="tablist" aria-label="工作表">
          {sheets.map((s, idx) => (
            <button
              key={`${s.name}-${idx}`}
              type="button"
              role="tab"
              aria-selected={idx === activeIdx}
              className={cx("sheet-tab", idx === activeIdx && "active")}
              onClick={() => setActiveIdx(idx)}
              title={`${s.name}（${s.totalRows} 行 × ${s.totalCols} 列）`}
            >
              <span className="truncate">{s.name || `Sheet${idx + 1}`}</span>
            </button>
          ))}
        </div>
        <div className="sheet-stats mono">
          <span>{sheets.length} 表</span>
          <span>·</span>
          <span>
            {sheet.totalRows} 行 × {sheet.totalCols} 列
          </span>
        </div>
      </div>

      {(sheet.truncatedRows || sheet.truncatedCols) && (
        <div className="sheet-warn">
          <Hint tone="warn">
            大表已截断预览：
            {sheet.truncatedRows ? `当前显示前 ${rows.length} 行 / 共 ${sheet.totalRows} 行` : ""}
            {sheet.truncatedRows && sheet.truncatedCols ? "，" : ""}
            {sheet.truncatedCols ? `前 ${displayedCols} 列 / 共 ${sheet.totalCols} 列` : ""}
            。请保存后使用 Excel / WPS 查看完整数据。
          </Hint>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="sheet-empty">
          <span>此工作表为空</span>
        </div>
      ) : (
        <div className="sheet-scroll selectable">
          <table className="sheet-table">
            <thead>
              <tr>
                <th className="sheet-rn">#</th>
                {Array.from({ length: displayedCols }).map((_, c) => (
                  <th key={c} title={header[c] || colLabel(c)}>
                    {header[c] !== undefined && header[c] !== "" ? header[c] : colLabel(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, r) => (
                <tr key={r}>
                  <td className="sheet-rn">{r + 2}</td>
                  {Array.from({ length: displayedCols }).map((_, c) => {
                    const val = row?.[c] ?? "";
                    return (
                      <td key={c} title={val || undefined}>
                        {val}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default SpreadsheetPreview;
