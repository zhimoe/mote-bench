import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  FileJson,
  FolderOpen,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  Server,
  Trash2,
} from "lucide-react";
import { call } from "../../bridge";
import { cx } from "../../lib/format";
import type { MCPServer, MCPServerView, MCPState } from "../../types";
import {
  Button,
  EmptyState,
  Field,
  Hint,
  IconButton,
  Modal,
  Segmented,
  Spinner,
  Toggle,
  confirmAction,
  toast,
  toastError,
} from "../ui";

const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

type Transport = "stdio" | "http" | "sse";

function errMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (error && typeof error === "object" && "message" in error) {
    const m = String((error as { message?: unknown }).message ?? "").trim();
    if (m) return m;
  }
  return fallback;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy copy */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function normalizeTransport(raw?: string): Transport {
  const value = (raw || "").toLowerCase();
  if (value === "http" || value === "sse") return value;
  return "stdio";
}

function validHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === "http:" || u.protocol === "https:") && Boolean(u.host);
  } catch {
    return false;
  }
}

function viewToServer(view: MCPServerView): MCPServer {
  return {
    name: view.name,
    enabled: view.enabled,
    transport: normalizeTransport(view.transport),
    command: view.command ?? "",
    args: Array.isArray(view.args) ? view.args : [],
    url: view.url ?? "",
    requireConfirmation: Boolean(view.requireConfirmation),
    deferred: Boolean(view.deferred),
    required: Boolean(view.required),
    timeoutSec: view.timeoutSec ?? 0,
  };
}

type StatusTone = "green" | "amber" | "red" | "grey";

function statusOf(view: MCPServerView, runtimeOk: boolean): { tone: StatusTone; label: string } {
  if (!view.enabled) return { tone: "grey", label: "已禁用" };
  if (view.connected) return { tone: "green", label: "已连接" };
  if (view.statusError) return { tone: "red", label: "错误" };
  if (runtimeOk) return { tone: "amber", label: "连接中…" };
  return { tone: "amber", label: "等待运行时" };
}

/* ------------------------------------------------------------------ panel */

export function MCPPanel({ dir }: { dir: string }): JSX.Element {
  const [state, setState] = useState<MCPState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [editor, setEditor] = useState<{ mode: "new" } | { mode: "edit"; server: MCPServerView } | null>(null);
  const [copied, setCopied] = useState(false);
  const [revealing, setRevealing] = useState(false);

  const seqRef = useRef(0);

  const load = useCallback(
    async (silent = false) => {
      const seq = ++seqRef.current;
      if (!silent) setLoading(true);
      try {
        const next = await call("MCPState", dir);
        if (seq !== seqRef.current) return;
        setState(next);
        setLoadError(null);
      } catch (err) {
        if (seq !== seqRef.current) return;
        setLoadError(errMessage(err, "无法加载 MCP 配置"));
        if (!silent) toastError(err, "无法加载 MCP 配置");
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [dir],
  );

  useEffect(() => {
    setState(null);
    setEditor(null);
    void load();
  }, [dir, load]);

  const setBusyFor = (name: string, value: boolean) => {
    setBusy((prev) => {
      const next = { ...prev };
      if (value) next[name] = true;
      else delete next[name];
      return next;
    });
  };

  const toggleServer = async (srv: MCPServerView, next: boolean) => {
    if (busy[srv.name]) return;
    if (!next && srv.required) {
      const ok = await confirmAction({
        title: "必需的服务器",
        message: `“${srv.name}”被标记为必需，必须保持启用。请先在服务器编辑器中关闭“必需”。`,
        confirmLabel: "编辑服务器",
        cancelLabel: "保持启用",
      });
      if (ok) setEditor({ mode: "edit", server: srv });
      return;
    }
    setBusyFor(srv.name, true);
    try {
      await call("SaveMCPServer", { ...viewToServer(srv), enabled: next });
      toast(`${srv.name} ${next ? "已启用" : "已禁用"}`, "success");
      await load(true);
    } catch (err) {
      toastError(err, `无法更新 ${srv.name}`);
    } finally {
      setBusyFor(srv.name, false);
    }
  };

  const deleteServer = async (srv: MCPServerView) => {
    if (busy[srv.name]) return;
    const ok = await confirmAction({
      title: `删除“${srv.name}”？`,
      message: "这将从 Mote 的 config.json 中移除此服务器，并断开它与运行时的连接。",
      confirmLabel: "删除服务器",
      danger: true,
    });
    if (!ok) return;
    setBusyFor(srv.name, true);
    try {
      await call("DeleteMCPServer", srv.name);
      toast(`${srv.name} 已删除`, "success");
      await load(true);
    } catch (err) {
      toastError(err, `无法删除 ${srv.name}`);
    } finally {
      setBusyFor(srv.name, false);
    }
  };

  const copyConfigPath = async () => {
    if (!state?.configPath) return;
    const ok = await copyText(state.configPath);
    if (ok) {
      setCopied(true);
      toast("配置路径已复制", "success");
      window.setTimeout(() => setCopied(false), 1600);
    } else {
      toastError("无法将路径复制到剪贴板");
    }
  };

  const openConfigFolder = async () => {
    if (revealing) return;
    setRevealing(true);
    try {
      await call("RevealMoteConfig");
    } catch (err) {
      toastError(err, "无法打开配置文件夹");
    } finally {
      setRevealing(false);
    }
  };

  const existingNames = useMemo(() => (state?.servers ?? []).map((s) => s.name), [state]);

  if (loading && !state) {
    return (
      <div className="sp-panel">
        <div className="sp-loading">
          <Spinner /> 正在加载 MCP 服务器…
        </div>
      </div>
    );
  }

  if (loadError && !state) {
    return (
      <div className="sp-panel">
        <div className="sp-error-state" role="alert">
          <div className="sp-error-icon">
            <AlertCircle size={18} />
          </div>
          <div className="sp-error-text">
            <strong>无法加载 MCP 服务器</strong>
            <span>{loadError}</span>
          </div>
          <Button variant="default" size="sm" onClick={() => void load()}>
            <RefreshCw /> 重试
          </Button>
        </div>
      </div>
    );
  }

  if (!state) return <div className="sp-panel" />;

  const servers = state.servers ?? [];

  return (
    <div className="sp-panel mcp-panel">
      <div className="sp-toolbar">
        <p className="sp-toolbar-desc">
          连接 Model Context Protocol 服务器，为 Mote 提供外部工具和资源。更改会写入
          Mote 的配置，并热重载到活动工作区中。
        </p>
        <div className="sp-toolbar-actions">
          <Button variant="ghost" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={loading ? "sp-spin" : undefined} /> 刷新
          </Button>
          <Button variant="primary" onClick={() => setEditor({ mode: "new" })}>
            <Plus /> 添加服务器
          </Button>
        </div>
      </div>

      {!state.runtimeOk && (
        <Hint tone="warn">
          {state.runtimeError ? (
            <>Mote 运行时：{state.runtimeError}。 </>
          ) : (
            <>Mote 的运行时尚未连接。 </>
          )}
          仍可编辑服务器定义；运行时可用后将显示实时状态和工具。
        </Hint>
      )}
      {loadError && state && (
        <Hint tone="danger">无法刷新 MCP 状态：{loadError}</Hint>
      )}

      {servers.length === 0 ? (
        <div className="sp-card">
          <EmptyState
            icon={<PlugZap size={20} />}
            title="未配置 MCP 服务器"
            description="添加 stdio 命令或 HTTP/SSE 端点，以使用外部服务器的工具扩展 Mote。"
            action={
              <Button variant="primary" onClick={() => setEditor({ mode: "new" })}>
                <Plus /> 添加服务器
              </Button>
            }
          />
        </div>
      ) : (
        <div className="mcp-list">
          {servers.map((srv) => {
            const status = statusOf(srv, state.runtimeOk);
            const isBusy = Boolean(busy[srv.name]);
            const showError = srv.enabled && Boolean(srv.statusError);
            return (
              <article key={srv.name} className={cx("mcp-card", !srv.enabled && "disabled")}>
                <div className="mcp-card-icon" title={status.label}>
                  <Server />
                  <span className={cx("sp-dot", status.tone)} />
                </div>

                <div className="mcp-main">
                  <div className="mcp-name-row">
                    <span className="mcp-name">{srv.name}</span>
                    <span className="mcp-transport">{normalizeTransport(srv.transport)}</span>
                    {srv.required && <span className="badge badge-amber">必需</span>}
                    {srv.deferred && <span className="badge badge-plain">延迟加载</span>}
                    {srv.requireConfirmation && <span className="badge badge-plain">需要确认</span>}
                  </div>

                  <div className={cx("mcp-sub", status.tone === "red" && "error")}>
                    <span className="mcp-sub-text">
                      {!srv.enabled
                        ? "已禁用"
                        : srv.connected
                          ? `已连接 · ${srv.toolCount} 个工具`
                          : srv.statusError
                            ? "连接失败"
                            : status.label}
                    </span>
                    {srv.enabled && !srv.connected && !srv.statusError && (
                      <Spinner className="mcp-mini-spinner" />
                    )}
                  </div>

                  {showError && (
                    <div className="mcp-error" title={srv.statusError}>
                      <AlertCircle size={12} />
                      <span>{srv.statusError}</span>
                    </div>
                  )}
                </div>

                <div className="mcp-actions">
                  <Toggle
                    checked={srv.enabled}
                    onChange={(next) => void toggleServer(srv, next)}
                    label={`启用 ${srv.name}`}
                    disabled={isBusy}
                  />
                  <IconButton
                    label={`编辑 ${srv.name}`}
                    onClick={() => setEditor({ mode: "edit", server: srv })}
                    disabled={isBusy}
                  >
                    <Pencil />
                  </IconButton>
                  <IconButton
                    label={`删除 ${srv.name}`}
                    danger
                    onClick={() => void deleteServer(srv)}
                    disabled={isBusy}
                  >
                    <Trash2 />
                  </IconButton>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="mcp-foot">
        <div className="mcp-foot-label">
          <FileJson size={14} /> 配置文件
        </div>
        <div className="sp-path mcp-foot-path">
          <span className="sp-path-text" title={state.configPath}>
            {state.configPath || "~/.config/mote/config.json"}
          </span>
          <IconButton
            size="sm"
            label={copied ? "已复制" : "复制配置路径"}
            onClick={() => void copyConfigPath()}
            disabled={!state.configPath}
          >
            {copied ? <Check /> : <Copy />}
          </IconButton>
        </div>
        <Button variant="default" size="sm" onClick={() => void openConfigFolder()} disabled={revealing}>
          {revealing ? <Spinner /> : <FolderOpen />} 打开配置文件夹
        </Button>
      </div>

      {editor && (
        <MCPServerEditor
          key={editor.mode === "edit" ? `edit:${editor.server.name}` : "new"}
          existing={editor.mode === "edit" ? editor.server : null}
          existingNames={existingNames}
          onClose={() => setEditor(null)}
          onSaved={async () => {
            setEditor(null);
            await load(true);
          }}
        />
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- editor */

function MCPServerEditor({
  existing,
  existingNames,
  onClose,
  onSaved,
}: {
  existing: MCPServerView | null;
  existingNames: string[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}): JSX.Element {
  const [name, setName] = useState(existing?.name ?? "");
  const [transport, setTransport] = useState<Transport>(normalizeTransport(existing?.transport));
  const [enabled, setEnabled] = useState(existing?.enabled ?? true);
  const [required, setRequired] = useState(Boolean(existing?.required));
  const [requireConfirmation, setRequireConfirmation] = useState(Boolean(existing?.requireConfirmation));
  const [deferred, setDeferred] = useState(Boolean(existing?.deferred));
  const [timeoutSec, setTimeoutSec] = useState(String(existing?.timeoutSec ?? 30));
  const [command, setCommand] = useState(existing?.command ?? "");
  const [argsText, setArgsText] = useState((existing?.args ?? []).join("\n"));
  const [url, setUrl] = useState(existing?.url ?? "");
  const [showAll, setShowAll] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  const mark = (field: string) => setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  const show = (field: string) => showAll || Boolean(touched[field]);

  const trimmedName = name.trim();
  const duplicateName =
    !existing && existingNames.some((n) => n.toLowerCase() === trimmedName.toLowerCase());
  const rawNameError = !trimmedName
    ? "名称为必填项。"
    : !NAME_RE.test(trimmedName)
      ? "只能使用小写字母、数字和 . - _（最多 64 个字符）。"
      : duplicateName
        ? "已存在同名服务器。"
        : null;

  const rawUrlError =
    transport === "stdio"
      ? null
      : !url.trim()
        ? "URL 为必填项。"
        : !validHttpUrl(url.trim())
          ? "请输入有效的 http:// 或 https:// URL。"
          : null;

  const rawCommandError = transport === "stdio" && !command.trim() ? "命令为必填项。" : null;

  const timeoutNum = Number(timeoutSec);
  const rawTimeoutError =
    timeoutSec.trim() === "" || !Number.isFinite(timeoutNum) || !Number.isInteger(timeoutNum) || timeoutNum < 0 || timeoutNum > 3600
      ? "请输入 0 到 3600 之间的整数秒数。"
      : null;

  const rawRequiredError = required && !enabled ? "必需的服务器必须保持启用。" : null;

  const valid = !rawNameError && !rawUrlError && !rawCommandError && !rawTimeoutError && !rawRequiredError;

  const submit = async () => {
    setShowAll(true);
    if (!valid || saving) return;
    setSaving(true);
    const payload: MCPServer = {
      name: trimmedName,
      enabled,
      transport,
      command: transport === "stdio" ? command.trim() : "",
      args: transport === "stdio" ? argsText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [],
      url: transport === "stdio" ? "" : url.trim(),
      requireConfirmation,
      deferred,
      required,
      timeoutSec: timeoutNum,
    };
    try {
      await call("SaveMCPServer", payload);
      toast(existing ? `已更新 ${payload.name}` : `已添加 ${payload.name}`, "success");
      await onSaved();
    } catch (err) {
      toastError(err, existing ? `无法更新 ${payload.name}` : `无法添加 ${payload.name}`);
      setSaving(false);
    }
  };

  const close = () => {
    if (!saving) onClose();
  };

  return (
    <Modal
      open
      onClose={close}
      title={existing ? `编辑 ${existing.name}` : "添加 MCP 服务器"}
      subtitle={
        existing
          ? "更新 Mote 启动或连接此服务器的方式。"
          : "配置本地 stdio 命令或远程 HTTP/SSE 端点。"
      }
      icon={<Server size={17} />}
      size="lg"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={close} disabled={saving}>
            取消
          </Button>
          <Button type="submit" form="mcp-editor-form" variant="primary" disabled={saving}>
            {saving ? <Spinner /> : <Check />} {saving ? "保存中…" : existing ? "保存更改" : "添加服务器"}
          </Button>
        </>
      }
    >
      <form
        id="mcp-editor-form"
        className="sp-form mcp-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        <div className="sp-form-row">
          <Field
            label="名称"
            error={show("name") ? rawNameError ?? undefined : undefined}
            hint={
              existing
                ? "服务器在 config.json 中的键。请在配置文件中重命名。"
                : "小写字母、数字和 . - _。用作 config.json 中的键。"
            }
          >
            <input
              className="input input-mono"
              value={name}
              onChange={(e) => {
                if (!existing) setName(e.target.value);
              }}
              onBlur={() => mark("name")}
              placeholder="github"
              spellCheck={false}
              disabled={Boolean(existing)}
              autoFocus={!existing}
            />
          </Field>

          <Field
            label="传输方式"
            hint={
              transport === "stdio"
                ? "Mote 启动本地进程并通过 stdin/stdout 通信。"
                : "Mote 通过网络连接到远程端点。"
            }
          >
            <Segmented<Transport>
              value={transport}
              onChange={setTransport}
              className="mcp-transport-seg"
              options={[
                { value: "stdio", label: "stdio" },
                { value: "http", label: "HTTP" },
                { value: "sse", label: "SSE" },
              ]}
            />
          </Field>
        </div>

        {transport === "stdio" ? (
          <>
            <Field
              label="命令"
              error={show("command") ? rawCommandError ?? undefined : undefined}
              hint="要启动的可执行文件，从 PATH 中解析或使用绝对路径。"
            >
              <input
                className="input input-mono"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                onBlur={() => mark("command")}
                placeholder="npx"
                spellCheck={false}
              />
            </Field>
            <Field
              label="参数"
              extra={<span className="mcp-field-extra">每行一个参数</span>}
              hint="按顺序传递给命令。环境变量请在 config.json 中编辑。"
            >
              <textarea
                className="textarea input-mono mcp-args-input"
                rows={4}
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
                placeholder={"-y\n@modelcontextprotocol/server-github"}
                spellCheck={false}
              />
            </Field>
          </>
        ) : (
          <Field
            label="URL"
            error={show("url") ? rawUrlError ?? undefined : undefined}
            hint="完整端点 URL（包含协议）。请求头和认证令牌请在 config.json 中编辑。"
          >
            <input
              className="input input-mono"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onBlur={() => mark("url")}
              placeholder="https://mcp.example.com/mcp"
              spellCheck={false}
            />
          </Field>
        )}

        <div className="mcp-options">
          <div className="sp-label">行为</div>
          <div className="mcp-toggles">
            <div className="sp-toggle-row">
              <div className="sp-toggle-text">
                <span className="sp-toggle-label">启用</span>
                <span className="sp-toggle-hint">
                  {required ? "必需的服务器必须保持启用。" : "Mote 启动时自动连接。"}
                </span>
              </div>
              <Toggle
                checked={enabled}
                onChange={setEnabled}
                label="启用"
                disabled={required}
              />
            </div>
            <div className="sp-toggle-row">
              <div className="sp-toggle-text">
                <span className="sp-toggle-label">必需</span>
                <span className="sp-toggle-hint">必须保持启用；无法连接时会阻止就绪。</span>
              </div>
              <Toggle
                checked={required}
                onChange={(next) => {
                  setRequired(next);
                  if (next) setEnabled(true);
                }}
                label="必需"
              />
            </div>
            <div className="sp-toggle-row">
              <div className="sp-toggle-text">
                <span className="sp-toggle-label">需要确认</span>
                <span className="sp-toggle-hint">运行此服务器的工具前先询问。</span>
              </div>
              <Toggle
                checked={requireConfirmation}
                onChange={setRequireConfirmation}
                label="需要确认"
              />
            </div>
            <div className="sp-toggle-row">
              <div className="sp-toggle-text">
                <span className="sp-toggle-label">延迟加载</span>
                <span className="sp-toggle-hint">按需加载工具架构以节省上下文。</span>
              </div>
              <Toggle checked={deferred} onChange={setDeferred} label="延迟加载" />
            </div>
          </div>
          {rawRequiredError && <Hint tone="warn">{rawRequiredError} 请启用它，或关闭“必需”。</Hint>}
        </div>

        <Field
          label="超时（秒）"
          error={show("timeout") ? rawTimeoutError ?? undefined : undefined}
          hint="每次工具调用的时间限制。设为 0 则使用运行时默认值。"
        >
          <input
            className="input input-mono mcp-timeout-input"
            type="number"
            min={0}
            max={3600}
            step={1}
            value={timeoutSec}
            onChange={(e) => setTimeoutSec(e.target.value)}
            onBlur={() => mark("timeout")}
          />
        </Field>
      </form>
    </Modal>
  );
}
