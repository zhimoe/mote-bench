import React, { useEffect, useState } from "react";
import { Check, Copy, RefreshCw } from "lucide-react";
import { Button, Hint, Spinner, IconButton, toast } from "../ui";
import { cx } from "../../lib/format";

/* ------------------------------------------------------------ error helpers */

export function errText(error: unknown, fallback = "出了点问题"): string {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (error && typeof error === "object" && "message" in error) {
    const msg = String((error as { message?: unknown }).message ?? "").trim();
    if (msg) return msg;
  }
  return fallback;
}

/* ------------------------------------------------------------------ clipboard */

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({
  text,
  label = "复制",
  toastLabel,
  className,
  disabled,
}: {
  text: string;
  label?: string;
  toastLabel?: string;
  className?: string;
  disabled?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <IconButton
      size="sm"
      label={copied ? "已复制" : label}
      disabled={disabled}
      className={cx("rp-copy-btn", copied && "is-copied", className)}
      onClick={async (e) => {
        e.stopPropagation();
        const ok = await copyText(text);
        if (!ok) {
          toast("复制到剪贴板失败", "error");
          return;
        }
        setCopied(true);
        if (toastLabel) toast(`${toastLabel} 已复制`, "success");
      }}
    >
      {copied ? <Check /> : <Copy />}
    </IconButton>
  );
}

/* ------------------------------------------------------------------- theming */

function detectTheme(): "dark" | "light" {
  if (typeof document === "undefined") return "dark";
  const root = document.documentElement;
  const attr = root.getAttribute("data-theme");
  if (attr === "light") return "light";
  if (attr === "dark") return "dark";
  try {
    const cs = getComputedStyle(root).colorScheme || "";
    if (/\blight\b/.test(cs) && !/\bdark\b/.test(cs)) return "light";
    if (/\bdark\b/.test(cs) && !/\blight\b/.test(cs)) return "dark";
  } catch {
    /* ignore */
  }
  try {
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  } catch {
    return "dark";
  }
}

/** Resolves the effective color theme from the document's theme attributes / CSS. */
export function useResolvedTheme(): "dark" | "light" {
  const [theme, setTheme] = useState<"dark" | "light">(() => detectTheme());
  useEffect(() => {
    const sync = () => {
      const next = detectTheme();
      setTheme((prev) => (prev === next ? prev : next));
    };
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    let mq: MediaQueryList | null = null;
    try {
      mq = window.matchMedia("(prefers-color-scheme: light)");
      mq.addEventListener?.("change", sync);
    } catch {
      /* ignore */
    }
    return () => {
      mo.disconnect();
      try {
        mq?.removeEventListener?.("change", sync);
      } catch {
        /* ignore */
      }
    };
  }, []);
  return theme;
}

/* ------------------------------------------------------------- change status */

export type ChangeStatusKey = "added" | "modified" | "deleted" | "renamed" | "untracked" | "conflicted";

export function normalizeChangeStatus(status?: string | null): ChangeStatusKey {
  const s = (status || "").trim().toLowerCase();
  if (!s) return "modified";
  if (s === "untracked" || s === "??" || s === "?") return "untracked";
  if (s === "added" || s === "a" || s === "new" || s === "created" || s === "add") return "added";
  if (s === "deleted" || s === "d" || s === "removed" || s === "delete") return "deleted";
  if (s === "renamed" || s === "r" || s === "moved") return "renamed";
  if (s === "conflicted" || s === "conflict" || s === "u" || s === "unmerged") return "conflicted";
  if (s === "modified" || s === "m" || s === "changed" || s === "t") return "modified";
  if (s === "copied" || s === "c") return "added";
  return "modified";
}

export function changeStatusMeta(status?: string | null): { key: ChangeStatusKey; letter: string; label: string } {
  const key = normalizeChangeStatus(status);
  switch (key) {
    case "added":
      return { key, letter: "A", label: "新增" };
    case "deleted":
      return { key, letter: "D", label: "已删除" };
    case "renamed":
      return { key, letter: "R", label: "已重命名" };
    case "untracked":
      return { key, letter: "?", label: "未跟踪" };
    case "conflicted":
      return { key, letter: "!", label: "冲突" };
    default:
      return { key, letter: "M", label: "已修改" };
  }
}

/* --------------------------------------------------------- shared panel pieces */

export function PanelToolbar({
  icon,
  title,
  sub,
  children,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  sub?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="rp-toolbar">
      <div className="rp-toolbar-title">
        {icon && <span className="rp-toolbar-icon">{icon}</span>}
        <span className="truncate">{title}</span>
        {sub != null && sub !== "" && <span className="rp-toolbar-sub">{sub}</span>}
      </div>
      {children && <div className="rp-toolbar-actions">{children}</div>}
    </div>
  );
}

export function PanelLoading({ label = "正在加载…" }: { label?: string }) {
  return (
    <div className="rp-loading">
      <Spinner />
      <span>{label}</span>
    </div>
  );
}

export function PaneError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rp-error">
      <Hint tone="danger">{message}</Hint>
      {onRetry && (
        <Button size="sm" variant="ghost" onClick={onRetry}>
          <RefreshCw />
          重试
        </Button>
      )}
    </div>
  );
}

export function SectionHead({
  icon,
  title,
  right,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className="rp-sec-head">
      <div className="rp-sec-title">
        {icon && <span className="rp-sec-icon">{icon}</span>}
        <span>{title}</span>
      </div>
      {right != null && <div className="rp-sec-right">{right}</div>}
    </div>
  );
}

/** Tiny stat chip showing +additions / -deletions. */
export function DiffStat({ additions, deletions }: { additions?: number; deletions?: number }) {
  const add = additions ?? 0;
  const del = deletions ?? 0;
  return (
    <span className="rp-diffstat mono">
      <span className="rp-diffstat-add">+{add}</span>
      <span className="rp-diffstat-del">-{del}</span>
    </span>
  );
}

export function isTablePath(path: string): boolean {
  return /\.(csv|tsv)$/i.test(path);
}

/** Small RFC-4180-ish delimited text parser used for live CSV/TSV table previews. */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const src = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!src.length) return rows;
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (ch === "\n") {
      // Match encoding/csv semantics: blank lines are skipped rather than producing empty records.
      if (row.length > 0 || field !== "") {
        row.push(field);
        rows.push(row);
      }
      row = [];
      field = "";
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
