export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function relativeTime(value?: string | number | Date | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return "";
  const diff = Date.now() - ms;
  const sec = Math.round(diff / 1000);
  if (sec < 45) return "刚刚";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hrs = Math.round(min / 60);
  if (hrs < 24) return `${hrs} 小时前`;
  const days = Math.round(hrs / 24);
  if (days < 7) return `${days} 天前`;
  return date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

export function clockTime(value?: string | number | Date | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function formatBytes(n?: number): string {
  if (!n || n <= 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatNumber(n?: number): string {
  if (n == null) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return String(n);
}

export function formatCost(n?: number): string {
  const v = n ?? 0;
  if (v <= 0) return "$0.00";
  if (v < 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(2)}`;
}

export function formatDuration(ms?: number): string {
  if (ms == null) return "";
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m ${s}s`;
}

const EXT_LANG: Record<string, string> = {
  ts: "ts", tsx: "ts", js: "js", jsx: "js", mjs: "js", cjs: "js", json: "json", md: "md", mdx: "md",
  py: "py", go: "go", rs: "rs", html: "html", htm: "html", css: "css", scss: "css", yml: "yml", yaml: "yml",
  xml: "xml", svg: "xml", sql: "sql", sh: "sh", bash: "sh", zsh: "sh", toml: "toml", csv: "csv", txt: "txt",
};

export function fileKind(name: string): string {
  const base = name.split(/[\\/]/).pop() || name;
  if (base.startsWith(".") && base.lastIndexOf(".") === 0) return "cfg";
  const ext = base.includes(".") ? base.split(".").pop()!.toLowerCase() : "";
  return EXT_LANG[ext] || ext || "file";
}

export function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export function dirname(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i < 0 ? "" : path.slice(0, i);
}

export function isMac(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

export function modKey(e: KeyboardEvent | React.KeyboardEvent): boolean {
  return isMac() ? e.metaKey : e.ctrlKey;
}

export function shortPath(path: string, home?: string): string {
  if (!path) return "";
  if (home && path.startsWith(home)) return "~" + path.slice(home.length);
  return path;
}

export function normalizePermissionMode(mode?: string | null): string {
  const m = (mode || "").toLowerCase();
  return m === "auto" || m === "plan" || m === "yolo" ? m : "auto";
}

export function modeLabel(mode?: string | null): string {
  switch (normalizePermissionMode(mode)) {
    case "plan":
      return "规划";
    case "yolo":
      return "全部放行";
    default:
      return "自动";
  }
}
