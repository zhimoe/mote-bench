import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Braces,
  Brain,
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
  History,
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
import { useNow } from "../lib/hooks";
import { cx, formatDuration } from "../lib/format";
import type { DisplayTool } from "../lib/runtime";
import {
  parseGrepRows,
  parseNumberedLines,
  toolArgSummary,
  toolDiffText,
  toolDisplayName,
  toolMetrics,
} from "../lib/toolMeta";

export { toolDisplayName };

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
  if (name === "memory") return <Brain size={15} />;
  if (name === "search_sessions") return <History size={15} />;
  if (name.startsWith("git_")) return <GitBranch size={15} />;
  return <Sparkles size={15} />;
}

function diffLineClass(line: string): string {
  if (line.startsWith("diff --git ") || line.startsWith("index ") || line.startsWith("new file") || line.startsWith("deleted file") || line.startsWith("--- ") || line.startsWith("+++ ")) {
    return "meta";
  }
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "ctx";
}

function DiffBlock({ text }: { text: string }) {
  const lines = text.replace(/\n$/, "").split("\n");
  return (
    <pre className="tool-diff mono selectable">
      {lines.map((line, i) => (
        <span key={i} className={cx("tool-diff-line", `is-${diffLineClass(line)}`)}>
          {line || " "}
        </span>
      ))}
    </pre>
  );
}

function NumberedCode({ head, rows }: { head: string[]; rows: { no: string; text: string }[] }) {
  return (
    <div className="tool-code-view mono selectable">
      {head.map((line, i) => (
        <div key={`h${i}`} className="tool-code-head">
          {line}
        </div>
      ))}
      {rows.map((row, i) => (
        <div key={i} className="tool-code-row">
          <span className="tool-code-no">{row.no}</span>
          <span className="tool-code-text">{row.text || " "}</span>
        </div>
      ))}
    </div>
  );
}

function GrepList({ rows }: { rows: { file: string; line: string; text: string }[] }) {
  return (
    <div className="tool-grep-list mono selectable">
      {rows.map((row, i) => (
        <div key={i} className="tool-grep-row">
          <span className="tool-grep-file" title={row.file}>
            {row.file}
            <span className="tool-grep-line">:{row.line}</span>
          </span>
          <span className="tool-grep-text">{row.text.trim()}</span>
        </div>
      ))}
    </div>
  );
}

export function ToolCard({ tool, live, forceOpen }: { tool: DisplayTool; live?: boolean; forceOpen?: boolean }) {
  const running = tool.status === "running";
  const isError = tool.status === "error";
  const [open, setOpen] = useState<boolean>(() => Boolean(running || forceOpen || isError));
  const userToggled = useRef(false);
  const wasRunning = useRef(running);
  const outputRef = useRef<HTMLPreElement>(null);
  const output = tool.content ?? "";
  const subtitle = useMemo(() => toolArgSummary(tool.name, tool.args), [tool.name, tool.args]);
  const metrics = useMemo(() => toolMetrics(tool), [tool]);
  const diffText = useMemo(() => (isError ? "" : toolDiffText(tool)), [tool, isError]);
  const isCommand = tool.name === "run_command" || tool.name === "bash_output" || tool.name === "write_stdin";
  const now = useNow(running && Boolean(tool.startedAt));

  const argsJson = useMemo(() => {
    if (!tool.args || Object.keys(tool.args).length === 0) return "";
    let obj: Record<string, unknown> = tool.args;
    if (diffText) {
      const rest: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(obj)) {
        if (key !== "patch" && key !== "diff") rest[key] = value;
      }
      if (Object.keys(rest).length === 0) return "";
      obj = rest;
    }
    try {
      return JSON.stringify(obj, null, 2);
    } catch {
      return "";
    }
  }, [tool.args, diffText]);

  const numbered = useMemo(() => {
    if (tool.name !== "read_file" || isError || diffText) return null;
    return parseNumberedLines(output);
  }, [tool.name, isError, diffText, output]);

  const grepRows = useMemo(() => {
    if (tool.name !== "grep" || isError || !output) return null;
    return parseGrepRows(output);
  }, [tool.name, isError, output]);

  useEffect(() => {
    if (running && !userToggled.current) setOpen(true);
    if (wasRunning.current && !running && !userToggled.current) setOpen(isError);
    wasRunning.current = running;
  }, [running, isError]);

  useEffect(() => {
    if (open && running && outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [output, open, running]);

  const toggle = () => {
    userToggled.current = true;
    setOpen((v) => !v);
  };

  const liveMs = tool.durationMs != null && tool.durationMs > 0
    ? tool.durationMs
    : running && tool.startedAt
      ? Math.max(0, now - tool.startedAt)
      : undefined;
  const liveLabel = running && liveMs != null
    ? liveMs < 1000
      ? `${(liveMs / 1000).toFixed(1)}s`
      : formatDuration(liveMs)
    : liveMs != null
      ? formatDuration(liveMs)
      : undefined;

  const statusText = tool.statusText === "denied" ? "已拒绝" : tool.statusText === "cancelled" ? "已取消" : "";
  const brief = !open ? metrics.preview || "" : "";
  const hasDiffstat = metrics.additions != null || metrics.deletions != null;

  const renderBody = () => {
    if (diffText) return <DiffBlock text={diffText} />;
    if (numbered) return <NumberedCode head={numbered.head} rows={numbered.rows} />;
    if (grepRows) return <GrepList rows={grepRows} />;
    if (output) {
      return (
        <pre ref={outputRef} className={cx("tool-output mono selectable", isError && "is-error")}>
          {output}
          {running && <span className="stream-caret" />}
        </pre>
      );
    }
    if (running) {
      return (
        <div className="tool-waiting">
          <span className="dot-pulse">
            <i />
            <i />
            <i />
          </span>
          等待输出…
        </div>
      );
    }
    return <div className="tool-empty">已完成，无输出。</div>;
  };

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
          {hasDiffstat && (
            <span className="tool-diffstat mono">
              <span className="add">+{metrics.additions ?? 0}</span>
              <span className="del">-{metrics.deletions ?? 0}</span>
            </span>
          )}
          {metrics.label && <span className="tool-metric mono">{metrics.label}</span>}
          {metrics.filesLabel && !subtitle && <span className="tool-metric">{metrics.filesLabel}</span>}
          {tool.risk && tool.risk !== "read" && (
            <span className={cx("badge tool-risk", tool.risk === "exec" ? "badge-amber" : "badge-red")}>{tool.risk === "exec" ? "执行" : "写入"}</span>
          )}
          {running ? (
            <span className="tool-running-pill">
              <span className="spinner" style={{ width: 12, height: 12 }} />
              <span>运行中</span>
              {liveLabel && <span className="mono">{liveLabel}</span>}
            </span>
          ) : isError ? (
            <span className="tool-status error">
              <XCircle size={14} />
              {tool.exitCode != null && tool.exitCode !== 0 ? <span className="mono">退出码 {tool.exitCode}</span> : <span>失败</span>}
              {liveLabel && <span className="mono muted-duration">{liveLabel}</span>}
            </span>
          ) : (
            <span className="tool-status ok">
              {statusText ? <CircleSlash size={14} /> : <CheckCircle2 size={14} />}
              {statusText && <span>{statusText}</span>}
              {liveMs != null && liveMs > 0 && <span className="mono">{liveLabel}</span>}
            </span>
          )}
          <ChevronRight size={14} className="tool-chevron" />
        </span>
      </button>

      {brief && (
        <div className={cx("tool-brief", metrics.previewKind === "mono" && "mono")} title={brief}>
          {brief}
        </div>
      )}

      {open && (
        <div className="tool-body">
          {isCommand && subtitle && (
            <div className="tool-command-line mono">
              <span className="tool-prompt">$</span>
              <span className="selectable">{subtitle}</span>
            </div>
          )}
          {renderBody()}
          {argsJson && !isCommand && (
            <details className="tool-args-details">
              <summary>参数</summary>
              <pre className="tool-args mono selectable">{argsJson}</pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
