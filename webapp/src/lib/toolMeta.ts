import type { DisplayTool } from "./runtime";
import { formatBytes } from "./format";

export function toolDisplayName(name: string): string {
  if (name.startsWith("mcp__")) {
    const rest = name.slice(5);
    const idx = rest.indexOf("__");
    if (idx > 0) return `MCP · ${rest.slice(0, idx)} / ${rest.slice(idx + 2)}`;
    return `MCP · ${rest}`;
  }
  return (
    {
      run_command: "运行命令",
      bash_output: "Shell 输出",
      write_stdin: "Shell 输入",
      kill_shell: "停止 Shell",
      read_file: "读取文件",
      write_file: "写入文件",
      edit_file: "编辑文件",
      delete_file: "删除文件",
      move_file: "移动文件",
      apply_patch: "应用补丁",
      grep: "搜索内容",
      glob: "查找文件",
      list_dir: "列出目录",
      web_search: "网页搜索",
      web_fetch: "抓取网页",
      browser: "浏览器",
      spawn_agent: "子代理",
      update_plan: "更新计划",
      publish_artifact: "发布产物",
      tool_search: "查找工具",
      codemode: "代码模式",
      ask_question: "提问",
      memory: "个人记忆",
      search_sessions: "检索历史会话",
      git_status: "Git 状态",
      git_diff: "Git 差异",
      git_log: "Git 日志",
      git_commit: "Git 提交",
    }[name] || name.replace(/_/g, " ")
  );
}

/** Present-continuous phrase used by the live status line, e.g. "正在读取文件". */
export function toolFocusPhrase(name: string): string {
  if (name.startsWith("mcp__")) return `正在调用 ${toolDisplayName(name)}`;
  switch (name) {
    case "read_file":
      return "正在读取文件";
    case "write_file":
      return "正在写入文件";
    case "edit_file":
    case "apply_patch":
      return "正在修改文件";
    case "delete_file":
    case "move_file":
      return "正在调整文件";
    case "grep":
    case "tool_search":
      return "正在搜索代码";
    case "glob":
      return "正在查找文件";
    case "list_dir":
      return "正在浏览目录";
    case "run_command":
    case "bash_output":
    case "write_stdin":
    case "kill_shell":
      return "正在运行命令";
    case "web_search":
    case "web_fetch":
      return "正在访问网络";
    case "browser":
      return "正在操作浏览器";
    case "spawn_agent":
      return "正在调度子代理";
    case "update_plan":
      return "正在更新计划";
    case "publish_artifact":
      return "正在发布产物";
    case "ask_question":
      return "正在向你提问";
    case "memory":
      return "正在更新个人记忆";
    case "search_sessions":
      return "正在检索历史会话";
    default:
      return `正在调用 ${toolDisplayName(name)}`;
  }
}

export function argString(args: Record<string, unknown> | undefined, keys: string[]): string {
  if (!args) return "";
  for (const key of keys) {
    const v = args[key];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (Array.isArray(v) && v.length) return v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(", ");
  }
  return "";
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncate(text: string, max: number): string {
  const clean = oneLine(text);
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + "…" : clean;
}

function patchPaths(patch: string): string[] {
  const paths: string[] = [];
  const add = (raw: string) => {
    let p = raw.trim();
    if (!p || p === "/dev/null") return;
    p = p.replace(/^(?:a|b)\//, "");
    if (p && !paths.includes(p)) paths.push(p);
  };
  for (const line of patch.split("\n")) {
    let m = line.match(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/);
    if (m) {
      add(m[1]);
      continue;
    }
    m = line.match(/^\+\+\+ (.+)$/);
    if (m) {
      add(m[1].split("\t")[0]);
      continue;
    }
    m = line.match(/^--- (.+)$/);
    if (m) add(m[1].split("\t")[0]);
  }
  return paths;
}

/** One-line target summary shown next to the tool name. */
export function toolArgSummary(name: string, a: Record<string, unknown> | undefined): string {
  if (name === "run_command") return truncate(argString(a, ["command", "cmd"]), 140);
  if (name === "read_file" || name === "write_file" || name === "edit_file" || name === "delete_file") {
    return argString(a, ["path", "file_path", "file"]);
  }
  if (name === "move_file") {
    const from = argString(a, ["from", "source", "old_path", "path"]);
    const to = argString(a, ["to", "destination", "new_path"]);
    return from && to ? `${from} → ${to}` : from || to;
  }
  if (name === "apply_patch") {
    const path = argString(a, ["path", "file"]);
    if (path) return path;
    const patch = argString(a, ["patch", "diff"]);
    if (!patch) return "";
    if (patch.includes("\n")) {
      const files = patchPaths(patch);
      if (files.length === 1) return files[0];
      if (files.length > 1) return `${files[0]} 等 ${files.length} 个文件`;
      return "";
    }
    return patch;
  }
  if (name === "grep") return [argString(a, ["pattern", "query"]), argString(a, ["path"])].filter(Boolean).join(" · ");
  if (name === "glob") return argString(a, ["pattern", "path"]);
  if (name === "list_dir") return argString(a, ["path", "dir"]);
  if (name === "web_search") return argString(a, ["query", "q"]);
  if (name === "web_fetch") return argString(a, ["url"]);
  if (name === "browser") {
    const action = argString(a, ["action"]);
    const target = argString(a, ["url", "selector", "text", "path", "target"]);
    return [action, target].filter(Boolean).join(" · ");
  }
  if (name === "spawn_agent") {
    return [argString(a, ["profile", "agent"]), argString(a, ["description", "name"])].filter(Boolean).join(" · ") || argString(a, ["prompt", "task"]).slice(0, 90);
  }
  if (name === "update_plan") {
    const items = Array.isArray(a?.items) ? a!.items.length : 0;
    return items ? `${items} 个步骤` : "";
  }
  if (name === "publish_artifact") return argString(a, ["path", "name"]);
  if (name === "tool_search") return argString(a, ["query"]);
  if (name.startsWith("mcp__")) return argString(a, ["description", "query", "path", "url"]).slice(0, 110);
  if (name.startsWith("git_")) return argString(a, ["path", "ref", "message"]).slice(0, 90);
  return argString(a, ["path", "file", "url", "query", "command", "description"]).slice(0, 110);
}

/* --------------------------- activity summaries --------------------------- */

export interface ToolCounts {
  reads: number;
  searches: number;
  listings: number;
  edits: number;
  commands: number;
  others: number;
  failed: number;
}

export function countToolActivity(tools: DisplayTool[]): ToolCounts {
  const c: ToolCounts = { reads: 0, searches: 0, listings: 0, edits: 0, commands: 0, others: 0, failed: 0 };
  for (const t of tools) {
    if (t.name === "update_plan") continue;
    switch (t.name) {
      case "read_file":
        c.reads++;
        break;
      case "grep":
        c.searches++;
        break;
      case "glob":
      case "list_dir":
        c.listings++;
        break;
      case "write_file":
      case "edit_file":
      case "apply_patch":
      case "delete_file":
      case "move_file":
        c.edits++;
        break;
      case "run_command":
      case "bash_output":
      case "write_stdin":
      case "kill_shell":
        c.commands++;
        break;
      default:
        c.others++;
    }
    if (t.isError || t.status === "error") c.failed++;
  }
  return c;
}

/** Chinese activity summary, e.g. "读取 2 个文件 · 搜索 1 次 · 运行 1 条命令". */
export function toolActivitySummary(tools: DisplayTool[]): string {
  const c = countToolActivity(tools);
  const parts: string[] = [];
  if (c.reads) parts.push(`读取 ${c.reads} 个文件`);
  if (c.searches) parts.push(`搜索 ${c.searches} 次`);
  if (c.listings) parts.push(`浏览 ${c.listings} 个目录`);
  if (c.edits) parts.push(`修改 ${c.edits} 个文件`);
  if (c.commands) parts.push(`运行 ${c.commands} 条命令`);
  if (c.others) parts.push(`调用 ${c.others} 个工具`);
  if (c.failed) parts.push(`${c.failed} 个失败`);
  return parts.join(" · ");
}

/* ----------------------------- result metrics ----------------------------- */

export interface ToolMetrics {
  /** Compact trailing metric, e.g. "12 行", "3 处匹配", "无匹配", "1.2 KB". */
  label?: string;
  additions?: number;
  deletions?: number;
  filesLabel?: string;
  /** One-line result preview for collapsed cards. */
  preview?: string;
  previewKind?: "mono" | "text";
}

function countLines(text: string): number {
  if (!text) return 0;
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  return body ? body.split("\n").length : 0;
}

export function diffStats(text: string): { additions: number; deletions: number; files: number } {
  let additions = 0;
  let deletions = 0;
  const files = new Set<string>();
  for (const line of text.split("\n")) {
    if (line.startsWith("+++ ") || line.startsWith("--- ")) {
      const p = line.slice(4).split("\t")[0].trim().replace(/^[ab]\//, "");
      if (p && p !== "/dev/null") files.add(p);
      continue;
    }
    if (line.startsWith("diff --git ")) continue;
    if (line.startsWith("+")) additions++;
    else if (line.startsWith("-")) deletions++;
  }
  return { additions, deletions, files: files.size };
}

export function looksLikeUnifiedDiff(text: string | undefined): boolean {
  if (!text) return false;
  return /(^|\n)@@ /.test(text) || /(^|\n)diff --git /.test(text) || (/(^|\n)--- /.test(text) && /(^|\n)\+\+\+ /.test(text));
}

export function toolDiffText(tool: DisplayTool): string {
  if (!["apply_patch", "edit_file", "write_file"].includes(tool.name)) return "";
  const args = tool.args || {};
  for (const key of ["patch", "diff"]) {
    const v = args[key];
    if (typeof v === "string" && looksLikeUnifiedDiff(v)) return v;
  }
  if (looksLikeUnifiedDiff(tool.content)) return tool.content || "";
  return "";
}

export function toolMetrics(tool: DisplayTool): ToolMetrics {
  const content = (tool.content ?? "").trim();
  const name = tool.name;
  if (tool.isError) {
    if (!content) return {};
    const line = content.split("\n").find((l) => l.trim());
    return line ? { preview: truncate(line, 120) } : {};
  }
  if (name === "read_file") {
    if (!content) return {};
    const m = content.match(/\(lines? (\d+)-(\d+) of (\d+)/);
    if (m) {
      const start = Number(m[1]);
      const end = Number(m[2]);
      const total = Number(m[3]);
      return { label: start === 1 && end === total ? `${total} 行` : `${start}-${end} / ${total} 行` };
    }
    const n = countLines(tool.content || "");
    return n ? { label: `${n} 行` } : {};
  }
  if (name === "grep") {
    if (!content) return {};
    if (/^\(?no matches/i.test(content) || /^No matches for pattern/i.test(content)) return { label: "无匹配" };
    const rows = parseGrepRows(content);
    const lines = content.split("\n").filter((l) => l.trim() && !l.startsWith("... (truncated)"));
    const count = rows ? rows.length : lines.length;
    return { label: `${count} 处匹配`, preview: truncate(lines[0] || "", 120), previewKind: "mono" };
  }
  if (name === "glob") {
    if (!content) return {};
    if (/^\(?no matches\)?$/i.test(content)) return { label: "无匹配" };
    const n = content.split("\n").filter((l) => l.trim() && !l.startsWith("... (truncated)")).length;
    return n ? { label: `${n} 个文件` } : {};
  }
  if (name === "list_dir") {
    const n = content.split("\n").filter((l) => l.trim()).length;
    return n ? { label: `${n} 项` } : {};
  }
  if (["apply_patch", "edit_file", "write_file", "delete_file"].includes(name)) {
    const diff = toolDiffText(tool);
    let additions = 0;
    let deletions = 0;
    let haveStats = false;
    let files = 0;
    if (diff) {
      const st = diffStats(diff);
      additions = st.additions;
      deletions = st.deletions;
      files = st.files;
      haveStats = st.files > 0;
    }
    const applied = content.match(/Applied patch to (\d+) files?/i) || content.match(/Applied (\d+) file changes?/i);
    if (applied) files = Math.max(files, Number(applied[1]));
    if (!files) {
      const updated = content.match(/^(?:Updated|Added|Deleted|Modified)\s+/gm);
      if (updated) files = updated.length;
    }
    if (!haveStats) {
      const re = /\(\+(\d+)\s+-(\d+)\)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(content))) {
        additions += Number(m[1]);
        deletions += Number(m[2]);
        haveStats = true;
      }
    }
    const out: ToolMetrics = {};
    if (haveStats) {
      out.additions = additions;
      out.deletions = deletions;
    }
    if (files > 0) out.filesLabel = `${files} 个文件`;
    if (name === "write_file") {
      const wm = content.match(/Wrote (\d+) bytes/);
      if (wm) out.label = formatBytes(Number(wm[1]));
    }
    return out;
  }
  if (name === "run_command") {
    if (!content) return {};
    const lines = content
      .split("\n")
      .map((l) => l.replace(/\s+$/, ""))
      .filter((l) => l.trim());
    if (!lines.length) return {};
    return { preview: truncate(lines[lines.length - 1], 120), previewKind: "mono" };
  }
  if (!content) return {};
  const lines = content.split("\n").map((l) => l.trim()).filter(Boolean);
  let line = lines[0] || "";
  if (name === "web_fetch" && /^URL:\s/i.test(line) && lines[1]) line = lines[1];
  return line ? { preview: truncate(line, 120) } : {};
}

/* ------------------------- structured output helpers --------------------- */

export interface NumberedLine {
  no: string;
  text: string;
}

/** Splits read_file output ("   1 | code" or "1\tcode") into a header + rows. */
export function parseNumberedLines(text: string): { head: string[]; rows: NumberedLine[] } | null {
  if (!text) return null;
  const lines = text.replace(/\n$/, "").split("\n");
  const head: string[] = [];
  const rows: NumberedLine[] = [];
  for (const line of lines) {
    const m = line.match(/^\s*(\d+)(?:\t| \| )(.*)$/);
    if (m) {
      rows.push({ no: m[1], text: m[2] });
    } else if (!rows.length) {
      head.push(line);
    } else {
      rows.push({ no: "", text: line });
    }
  }
  return rows.length ? { head, rows } : null;
}

export interface GrepRow {
  file: string;
  line: string;
  text: string;
}

/** Parses grep output lines ("path:line:text"); returns null if any line differs. */
export function parseGrepRows(text: string): GrepRow[] | null {
  if (!text) return null;
  const rows: GrepRow[] = [];
  for (const raw of text.replace(/\n$/, "").split("\n")) {
    if (!raw.trim() || raw.startsWith("... (truncated)")) continue;
    const m = raw.match(/^([^:\n]+):(\d+):(.*)$/);
    if (!m) return null;
    rows.push({ file: m[1], line: m[2], text: m[3] });
  }
  return rows.length ? rows : null;
}
