import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Braces,
  CheckCircle2,
  ChevronRight,
  CircleSlash,
  FilePenLine,
  FileSymlink,
  FileText,
  Folder,
  FolderSearch,
  GitBranch,
  Globe,
  ListChecks,
  MessageCircleQuestion,
  Package,
  Plug,
  Search,
  Sparkles,
  SquareTerminal,
  Trash2,
  Wrench,
  XCircle,
} from "lucide-react";
import { cx, formatDuration } from "../lib/format";
import type { DisplayTool } from "../lib/runtime";

function argString(args: Record<string, unknown> | undefined, keys: string[]): string {
  if (!args) return "";
  for (const key of keys) {
    const v = args[key];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (Array.isArray(v) && v.length) return v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(", ");
  }
  return "";
}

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
      git_status: "Git 状态",
      git_diff: "Git 差异",
      git_log: "Git 日志",
      git_commit: "Git 提交",
    }[name] || name.replace(/_/g, " ")
  );
}

function toolIcon(name: string): React.ReactNode {
  if (name.startsWith("mcp__")) return <Plug size={15} />;
  if (name === "run_command" || name === "bash_output" || name === "write_stdin" || name === "kill_shell") return <SquareTerminal size={15} />;
  if (["write_file", "edit_file", "apply_patch"].includes(name)) return <FilePenLine size={15} />;
  if (name === "delete_file") return <Trash2 size={15} />;
  if (name === "move_file") return <FileSymlink size={15} />;
  if (name === "read_file") return <FileText size={15} />;
  if (name === "grep") return <Search size={15} />;
  if (name === "glob") return <FolderSearch size={15} />;
  if (name === "list_dir") return <Folder size={15} />;
  if (name === "web_search" || name === "web_fetch" || name === "browser") return <Globe size={15} />;
  if (name === "spawn_agent") return <Bot size={15} />;
  if (name === "update_plan") return <ListChecks size={15} />;
  if (name === "publish_artifact") return <Package size={15} />;
  if (name === "tool_search") return <Wrench size={15} />;
  if (name === "codemode") return <Braces size={15} />;
  if (name === "ask_question") return <MessageCircleQuestion size={15} />;
  if (name.startsWith("git_")) return <GitBranch size={15} />;
  return <Sparkles size={15} />;
}

function toolSubtitle(tool: DisplayTool): string {
  const a = tool.args;
  const name = tool.name;
  if (name === "run_command") return argString(a, ["command", "cmd"]);
  if (name === "read_file" || name === "write_file" || name === "edit_file" || name === "delete_file") return argString(a, ["path", "file_path", "file"]);
  if (name === "move_file") {
    const from = argString(a, ["from", "source", "old_path", "path"]);
    const to = argString(a, ["to", "destination", "new_path"]);
    return from && to ? `${from} → ${to}` : from || to;
  }
  if (name === "apply_patch") {
    const path = argString(a, ["path", "file"]);
    if (path) return path;
    const patch = argString(a, ["patch", "diff"]);
    const files = Array.from(patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)).map((m) => m[1]);
    return files.length ? files.join(", ") : "";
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
  if (name === "spawn_agent") return [argString(a, ["profile", "agent"]), argString(a, ["description", "name"])].filter(Boolean).join(" · ") || argString(a, ["prompt", "task"]).slice(0, 90);
  if (name === "publish_artifact") return argString(a, ["path", "name"]);
  if (name === "tool_search") return argString(a, ["query"]);
  if (name.startsWith("mcp__")) return argString(a, ["description", "query", "path", "url"]).slice(0, 110);
  if (name.startsWith("git_")) return argString(a, ["path", "ref", "message"]).slice(0, 90);
  return argString(a, ["path", "file", "url", "query", "command", "description"]).slice(0, 110);
}

export function ToolCard({ tool, live, forceOpen }: { tool: DisplayTool; live?: boolean; forceOpen?: boolean }) {
  const running = tool.status === "running";
  const isError = tool.status === "error";
  const [open, setOpen] = useState<boolean>(() => Boolean(running || forceOpen || isError));
  const userToggled = useRef(false);
  const outputRef = useRef<HTMLPreElement>(null);
  const output = tool.content ?? "";
  const subtitle = useMemo(() => toolSubtitle(tool), [tool]);
  const isCommand = tool.name === "run_command";
  const argsJson = useMemo(() => {
    if (!tool.args || Object.keys(tool.args).length === 0) return "";
    try {
      return JSON.stringify(tool.args, null, 2);
    } catch {
      return "";
    }
  }, [tool.args]);

  useEffect(() => {
    if (tool.status === "running" && !userToggled.current) setOpen(true);
    if (tool.status === "error" && !userToggled.current) setOpen(true);
  }, [tool.status]);

  useEffect(() => {
    if (open && running && outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [output, open, running]);

  const toggle = () => {
    userToggled.current = true;
    setOpen((v) => !v);
  };

  const hasBody = Boolean(output || argsJson);
  const showArgsOnly = !output && Boolean(argsJson);

  return (
    <div className={cx("tool-card", `tool-${tool.status}`, isCommand && "tool-command-card", open && "open")}>
      <button type="button" className="tool-head" onClick={toggle} aria-expanded={open}>
        <span className={cx("tool-icon", `tool-icon-${tool.status}`)}>{toolIcon(tool.name)}</span>
        <span className="tool-head-text">
          <span className="tool-name">{toolDisplayName(tool.name)}</span>
          {subtitle && (
            <span className={cx("tool-subtitle", isCommand && "mono")} title={subtitle}>
              {subtitle}
            </span>
          )}
        </span>
        <span className="tool-meta">
          {tool.risk && tool.risk !== "read" && (
            <span className={cx("badge tool-risk", tool.risk === "exec" ? "badge-amber" : "badge-red")}>{tool.risk === "exec" ? "执行" : "写入"}</span>
          )}
          {running ? (
            <span className="tool-running">
              <span className="spinner" style={{ width: 12, height: 12 }} />
              <span>运行中</span>
            </span>
          ) : isError ? (
            <span className="tool-status error">
              <XCircle size={14} />
              {tool.exitCode != null && tool.exitCode !== 0 ? <span className="mono">退出码 {tool.exitCode}</span> : <span>失败</span>}
            </span>
          ) : (
            <span className="tool-status ok">
              {tool.statusText === "denied" || tool.statusText === "cancelled" ? <CircleSlash size={14} /> : <CheckCircle2 size={14} />}
              {tool.durationMs != null && tool.durationMs > 0 && <span className="mono">{formatDuration(tool.durationMs)}</span>}
            </span>
          )}
          <ChevronRight size={14} className="tool-chevron" />
        </span>
      </button>

      {open && (
        <div className="tool-body">
          {isCommand && subtitle && (
            <div className="tool-command-line mono">
              <span className="tool-prompt">$</span>
              <span className="selectable">{subtitle}</span>
            </div>
          )}
          {output ? (
            <pre ref={outputRef} className={cx("tool-output mono selectable", isError && "is-error")}>
              {output}
              {running && <span className="stream-caret" />}
            </pre>
          ) : running ? (
            <div className="tool-waiting">
              <span className="dot-pulse">
                <i />
                <i />
                <i />
              </span>
              等待输出…
            </div>
          ) : null}
          {showArgsOnly && (
            <pre className="tool-args mono selectable">{argsJson}</pre>
          )}
          {!showArgsOnly && argsJson && !isCommand && (
            <details className="tool-args-details">
              <summary>参数</summary>
              <pre className="tool-args mono selectable">{argsJson}</pre>
            </details>
          )}
          {!hasBody && !running && <div className="tool-empty">已完成，无输出。</div>}
        </div>
      )}
    </div>
  );
}

export function deriveLegacyTool(tool: { name: string; args?: Record<string, unknown>; status?: string }): DisplayTool {
  return {
    callId: Math.random().toString(36),
    name: tool.name,
    args: tool.args,
    status: (tool.status as DisplayTool["status"]) || "done",
  };
}
