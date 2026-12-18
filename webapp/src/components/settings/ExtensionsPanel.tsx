import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import {
  AlertCircle,
  Check,
  Chrome,
  Globe2,
  Info,
  Package,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Save,
  Terminal,
  Zap,
} from "lucide-react";
import { call } from "../../bridge";
import { cx } from "../../lib/format";
import type { BrowserStatus, MoteState, RuntimeSettings } from "../../types";
import {
  Button,
  Field,
  Hint,
  Spinner,
  Toggle,
  confirmAction,
  toast,
  toastError,
} from "../ui";

interface WebDraft {
  webBrowserEnabled: boolean;
  webBrowserBinary: string;
  webFetchEnabled: boolean;
  webSearchProvider: string;
}

const SEARCH_PROVIDERS: Array<{ value: string; label: string }> = [
  { value: "duckduckgo", label: "DuckDuckGo（无需密钥）" },
  { value: "tavily", label: "Tavily" },
  { value: "brave", label: "Brave Search" },
  { value: "searxng", label: "SearXNG" },
];

function searchProviderOptions(current: string): Array<{ value: string; label: string }> {
  const list = [...SEARCH_PROVIDERS];
  if (current && !list.some((o) => o.value === current)) {
    list.push({ value: current, label: `${current}（当前）` });
  }
  return list;
}

function errMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (error && typeof error === "object" && "message" in error) {
    const m = String((error as { message?: unknown }).message ?? "").trim();
    if (m) return m;
  }
  return fallback;
}

function draftFromSettings(settings: RuntimeSettings): WebDraft {
  return {
    webBrowserEnabled: Boolean(settings.webBrowserEnabled),
    webBrowserBinary: settings.webBrowserBinary ?? "",
    webFetchEnabled: Boolean(settings.webFetchEnabled),
    webSearchProvider: settings.webSearchProvider || "duckduckgo",
  };
}

function countLabel(n: number, singular: string): string {
  return `${n} 个${singular}`;
}

function normalizeBaseUrl(raw: string): string {
  // Trailing slashes make path comparisons noisy; keep display stable.
  return raw.trim();
}

/* ------------------------------------------------------------------ panel */

export function ExtensionsPanel({ dir }: { dir: string }): JSX.Element {
  const [settings, setSettings] = useState<RuntimeSettings | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [web, setWeb] = useState<WebDraft | null>(null);

  const [browser, setBrowser] = useState<BrowserStatus | null>(null);
  const [browserError, setBrowserError] = useState<string | null>(null);

  const [mote, setMote] = useState<MoteState | null>(null);
  const [moteError, setMoteError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [savingWeb, setSavingWeb] = useState(false);
  const [pluginsBusy, setPluginsBusy] = useState(false);

  const seqRef = useRef(0);

  const load = useCallback(
    async (silent = false) => {
      const seq = ++seqRef.current;
      if (!silent) setLoading(true);
      const [settingsRes, browserRes, moteRes] = await Promise.allSettled([
        call("ReadSettings"),
        call("BrowserStatus"),
        call("MoteStatus", dir),
      ]);
      if (seq !== seqRef.current) return;

      if (settingsRes.status === "fulfilled" && settingsRes.value) {
        const next = settingsRes.value;
        setSettings(next);
        setWeb(draftFromSettings(next));
        setSettingsError(null);
      } else {
        const err = settingsRes.status === "rejected" ? settingsRes.reason : new Error("设置不可用");
        setSettingsError(errMessage(err, "无法读取运行时设置"));
        if (!silent) toastError(err, "无法读取运行时设置");
      }

      if (browserRes.status === "fulfilled" && browserRes.value) {
        setBrowser(browserRes.value);
        setBrowserError(null);
      } else {
        const err = browserRes.status === "rejected" ? browserRes.reason : new Error("浏览器状态不可用");
        setBrowserError(errMessage(err, "无法读取浏览器状态"));
      }

      if (moteRes.status === "fulfilled" && moteRes.value) {
        const nextMote = moteRes.value as MoteState;
        setMote(nextMote);
        setMoteError(nextMote.available === false ? nextMote.error || "Mote 运行时不可用。" : null);
      } else {
        const err = moteRes.status === "rejected" ? moteRes.reason : new Error("Mote 状态不可用");
        setMote(null);
        setMoteError(errMessage(err, "无法读取 Mote 状态"));
      }

      setLoading(false);
    },
    [dir],
  );

  useEffect(() => {
    setSettings(null);
    setWeb(null);
    setBrowser(null);
    setMote(null);
    setSettingsError(null);
    setBrowserError(null);
    setMoteError(null);
    void load();
  }, [dir, load]);

  const refreshMote = useCallback(async () => {
    try {
      const next = await call("MoteStatus", dir);
      setMote(next);
      setMoteError(next?.available === false ? next.error || "Mote 运行时不可用。" : null);
    } catch (err) {
      setMoteError(errMessage(err, "无法读取 Mote 状态"));
    }
  }, [dir]);

  const webDirty = useMemo(() => {
    if (!settings || !web) return false;
    return (
      web.webBrowserEnabled !== Boolean(settings.webBrowserEnabled) ||
      normalizeBaseUrl(web.webBrowserBinary) !== normalizeBaseUrl(settings.webBrowserBinary ?? "") ||
      web.webFetchEnabled !== Boolean(settings.webFetchEnabled) ||
      web.webSearchProvider !== (settings.webSearchProvider || "duckduckgo")
    );
  }, [settings, web]);

  const saveWeb = async () => {
    if (!settings || !web || savingWeb || !webDirty) return;
    const trimmedWeb: WebDraft = {
      ...web,
      webBrowserBinary: web.webBrowserBinary.trim(),
      webSearchProvider: web.webSearchProvider || "duckduckgo",
    };
    const nextSettings: RuntimeSettings = {
      ...settings,
      webBrowserEnabled: trimmedWeb.webBrowserEnabled,
      webBrowserBinary: trimmedWeb.webBrowserBinary,
      webFetchEnabled: trimmedWeb.webFetchEnabled,
      webSearchProvider: trimmedWeb.webSearchProvider,
    };
    setSavingWeb(true);
    try {
      await call("SaveSettings", nextSettings);
      toast("浏览器与网页设置已保存", "success");
      // Apply optimistically, then reload from disk so the form reflects saved values.
      setSettings(nextSettings);
      setWeb(trimmedWeb);
      await load(true);
    } catch (err) {
      toastError(err, "无法保存浏览器与网页设置");
    } finally {
      setSavingWeb(false);
    }
  };

  const togglePlugins = async (next: boolean) => {
    if (!settings || pluginsBusy) return;
    setPluginsBusy(true);
    const nextSettings: RuntimeSettings = { ...settings, pluginsEnabled: next };
    try {
      const saved = await call("SaveSettings", nextSettings);
      setSettings(
        saved && typeof saved === "object" && "permissionsMode" in saved ? saved : nextSettings,
      );
      toast(next ? "插件已启用" : "插件已禁用", "success");
      void refreshMote();
    } catch (err) {
      toastError(err, "无法更新插件设置");
    } finally {
      setPluginsBusy(false);
    }
  };

  const refreshAll = async () => {
    if (loading) return;
    if (webDirty) {
      const ok = await confirmAction({
        title: "放弃未保存的更改？",
        message:
          "刷新会从磁盘重新加载浏览器和网页设置。你在“浏览器与网页”中未保存的编辑将会丢失。",
        confirmLabel: "放弃并刷新",
        danger: true,
      });
      if (!ok) return;
    }
    await load();
  };

  if (loading && !settings && !browser && !mote) {
    return (
      <div className="sp-panel">
        <div className="sp-loading">
          <Spinner /> 正在加载扩展…
        </div>
      </div>
    );
  }

  const plugins = mote?.doctor?.plugins ?? [];
  const features = mote?.capabilities?.features ?? [];
  const mcpServers = mote?.doctor?.mcp_servers ?? [];
  const caps = mote?.capabilities;
  const runtimeUsable = Boolean(mote) && !moteError;

  return (
    <div className="sp-panel ext-panel">
      <div className="sp-toolbar">
        <p className="sp-toolbar-desc">
          使用浏览器自动化、网页工具、插件以及运行时声明的能力来扩展 Mote。
        </p>
        <div className="sp-toolbar-actions">
          <Button variant="ghost" onClick={() => void refreshAll()} disabled={loading}>
            <RefreshCw className={loading ? "sp-spin" : undefined} /> 刷新
          </Button>
        </div>
      </div>

      {/* ------------------------------------------------ Browser & Web */}
      <section className="sp-card ext-card">
        <div className="sp-card-head bordered">
          <div className="sp-card-head-main">
            <div className="sp-card-icon blue">
              <Globe2 />
            </div>
            <div className="sp-card-titles">
              <div className="sp-card-title">浏览器与网页</div>
              <div className="sp-card-desc">
                控制 Mote 的浏览器工具以及它获取和搜索网页的方式。
              </div>
            </div>
          </div>
        </div>

        <div className="sp-card-body">
          {settingsError && !settings ? (
            <div className="ext-inline-error" role="alert">
              <AlertCircle size={15} />
              <span>{settingsError}</span>
              <Button variant="default" size="sm" onClick={() => void load()}>
                <RefreshCw /> 重试
              </Button>
            </div>
          ) : !settings || !web ? (
            <div className="ext-loading">
              <Spinner /> 正在加载设置…
            </div>
          ) : (
            <>
              <div className="ext-grid">
                <div className="ext-status">
                  <div className="ext-status-icon">
                    <Chrome />
                  </div>
                  <div className="ext-status-main">
                    <div className="ext-status-top">
                      <span className="ext-status-label">Chrome</span>
                      {browserError ? (
                        <span className="ext-status-state unknown">未知</span>
                      ) : (
                        <span className={cx("ext-status-state", browser?.chrome ? "ok" : "bad")}>
                          <span className={cx("sp-dot", browser?.chrome ? "green" : "red")} />
                          {browser?.chrome ? "已找到" : "未找到"}
                        </span>
                      )}
                    </div>
                    <span
                      className={cx("ext-status-value", browser?.chrome && !browserError && "mono")}
                      title={browser?.chrome || browserError || undefined}
                    >
                      {browserError
                        ? "状态不可用"
                        : browser?.chrome
                          ? browser.chrome
                          : "未检测到 Chrome 或 Chromium 安装。"}
                    </span>
                  </div>
                </div>

                <div className="ext-status">
                  <div className="ext-status-icon">
                    <Terminal />
                  </div>
                  <div className="ext-status-main">
                    <div className="ext-status-top">
                      <span className="ext-status-label">agent-browser</span>
                      {browserError ? (
                        <span className="ext-status-state unknown">未知</span>
                      ) : (
                        <span className={cx("ext-status-state", browser?.binaryAvailable ? "ok" : "bad")}>
                          <span className={cx("sp-dot", browser?.binaryAvailable ? "green" : "amber")} />
                          {browser?.binaryAvailable ? "可用" : "未找到"}
                        </span>
                      )}
                    </div>
                    <span
                      className={cx("ext-status-value", !browserError && "mono")}
                      title={browser?.resolvedBin || browser?.configuredBin || browserError || undefined}
                    >
                      {browserError
                        ? "状态不可用"
                        : browser?.binaryAvailable
                          ? browser.resolvedBin || browser.configuredBin
                          : `${browser?.configuredBin || "agent-browser"} · 无法在 PATH 中解析`}
                    </span>
                  </div>
                </div>
              </div>

              {browserError && <Hint tone="warn">浏览器状态不可用：{browserError}</Hint>}
              {browser && !browserError && web.webBrowserEnabled && !browser.chrome && (
                <Hint tone="warn">
                  此机器上未找到 Chrome。浏览器自动化需要安装 Chrome 或 Chromium。
                </Hint>
              )}
              {browser && !browserError && web.webBrowserEnabled && browser.chrome && !browser.binaryAvailable && (
                <Hint tone="warn">
                  agent-browser 不可用。请安装它或在下方设置其路径，然后保存并刷新。
                </Hint>
              )}
              {web.webBrowserEnabled && settings && !settings.allowPrivateNet && (
                <Hint tone="warn">
                  浏览器工具还需要开启网络访问权限：请到“权限与沙箱 → 允许访问私有网络和浏览器”打开。不要在浏览器工具参数里传 allow_private_net，它只接受配置。
                </Hint>
              )}

              <div className="ext-toggles">
                <div className="sp-toggle-row">
                  <div className="sp-toggle-text">
                    <span className="sp-toggle-label">浏览器自动化</span>
                    <span className="sp-toggle-hint">
                      允许 Mote 的 <code className="sp-code">browser</code> 工具通过
                      agent-browser 驱动 Chrome。
                    </span>
                  </div>
                  <Toggle
                    checked={web.webBrowserEnabled}
                    onChange={(next) => setWeb({ ...web, webBrowserEnabled: next })}
                    label="浏览器自动化"
                  />
                </div>
                <div className="sp-toggle-row">
                  <div className="sp-toggle-text">
                    <span className="sp-toggle-label">网页抓取</span>
                    <span className="sp-toggle-hint">允许 Mote 在不使用浏览器的情况下通过 HTTP 获取并阅读网页。</span>
                  </div>
                  <Toggle
                    checked={web.webFetchEnabled}
                    onChange={(next) => setWeb({ ...web, webFetchEnabled: next })}
                    label="网页抓取"
                  />
                </div>
              </div>

              <div className="ext-form-grid">
                <Field
                  label="浏览器可执行文件路径"
                  hint="agent-browser 的命令名称或绝对路径。留空则从 PATH 中解析。"
                >
                  <input
                    className="input input-mono"
                    value={web.webBrowserBinary}
                    onChange={(e) => setWeb({ ...web, webBrowserBinary: e.target.value })}
                    placeholder="agent-browser"
                    spellCheck={false}
                  />
                </Field>
                <Field
                  label="网页搜索提供商"
                  hint="托管搜索提供商从环境变量或 config.json 中读取 API 密钥。"
                >
                  <select
                    className="select"
                    value={web.webSearchProvider}
                    onChange={(e) => setWeb({ ...web, webSearchProvider: e.target.value })}
                  >
                    {searchProviderOptions(web.webSearchProvider).map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              <div className="ext-note">
                <Info size={14} />
                <span>
                  agent-browser 由 Mote 的 <code className="sp-code">browser</code> 工具调用。登录状态和
                  Cookie 会保存在此机器的 agent-browser 配置文件中。
                </span>
              </div>
            </>
          )}
        </div>

        <div className="sp-card-foot">
          {settingsError && !settings ? (
            <span className="ext-foot-error">设置不可用</span>
          ) : webDirty ? (
            <span className="sp-dirty">未保存的更改</span>
          ) : (
            <span className="rules-saved-note">
              <Check size={12} /> 网页与浏览器设置已保存
            </span>
          )}
          <div className="sp-foot-actions">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (settings) setWeb(draftFromSettings(settings));
              }}
              disabled={!webDirty || savingWeb || !settings}
            >
              <RotateCcw /> 还原
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void saveWeb()}
              disabled={!webDirty || savingWeb || !settings || !web}
            >
              {savingWeb ? <Spinner /> : <Save />} {savingWeb ? "保存中…" : "保存更改"}
            </Button>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------ Plugins */}
      <section className="sp-card ext-card">
        <div className="sp-card-head bordered">
          <div className="sp-card-head-main">
            <div className="sp-card-icon accent">
              <Puzzle />
            </div>
            <div className="sp-card-titles">
              <div className="sp-card-title">
                插件
                <span className="sp-label-count">{runtimeUsable ? plugins.length : "–"}</span>
              </div>
              <div className="sp-card-desc">
                为 Mote 添加工具、钩子和命令的 JavaScript 和 TypeScript 扩展。
              </div>
            </div>
          </div>
        </div>

        <div className="sp-card-body">
          <div className="sp-toggle-row">
            <div className="sp-toggle-text">
              <span className="sp-toggle-label">启用插件</span>
              <span className="sp-toggle-hint">
                从已配置的插件目录加载插件。保存会重启活动的 Mote 运行时。
              </span>
            </div>
            <Toggle
              checked={Boolean(settings?.pluginsEnabled)}
              onChange={(next) => void togglePlugins(next)}
              label="启用插件"
              disabled={!settings || pluginsBusy}
            />
          </div>

          {moteError ? (
            <Hint tone="warn">
              Mote 状态不可用，因此目前无法列出已加载的插件。 {moteError}
            </Hint>
          ) : !mote ? (
            <div className="ext-loading">
              <Spinner /> 正在检查运行时插件…
            </div>
          ) : plugins.length === 0 ? (
            <div className="ext-empty">
              <div className="ext-empty-icon">
                <Package />
              </div>
              <div>
                <div className="ext-empty-title">未加载插件</div>
                <p className="ext-empty-desc">
                  Mote 从 <code className="sp-code">plugins.dirs</code>（位于{" "}
                  <code className="sp-code">{mote.configPath || "~/.config/mote/config.json"}</code>）以及受信任工作区中的{" "}
                  <code className="sp-code">.mote/plugins</code> 加载 JS/TS 插件。请在其中添加插件文件夹，然后
                  刷新。
                </p>
              </div>
            </div>
          ) : (
            <div className="ext-plugins">
              {plugins.map((plugin) => (
                <div key={plugin.path || plugin.name} className="ext-plugin">
                  <div className="ext-plugin-top">
                    <div className="ext-plugin-icon">
                      <Puzzle size={14} />
                    </div>
                    <div className="ext-plugin-main">
                      <span className="ext-plugin-name">{plugin.name}</span>
                      <span className="ext-plugin-path" title={plugin.path}>
                        {plugin.path}
                      </span>
                    </div>
                    <div className="ext-plugin-chips">
                      <span className="badge badge-plain" title={(plugin.tools ?? []).join(", ") || "无工具"}>
                        {countLabel(plugin.tools?.length ?? 0, "工具")}
                      </span>
                      <span className="badge badge-plain" title={(plugin.hooks ?? []).join(", ") || "无钩子"}>
                        {countLabel(plugin.hooks?.length ?? 0, "钩子")}
                      </span>
                      <span className="badge badge-plain" title={(plugin.commands ?? []).join(", ") || "无命令"}>
                        {countLabel(plugin.commands?.length ?? 0, "命令")}
                      </span>
                    </div>
                  </div>
                  {plugin.error && (
                    <div className="ext-plugin-error">
                      <AlertCircle size={13} />
                      <span>{plugin.error}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {settings && !settings.pluginsEnabled && plugins.length > 0 && (
            <Hint tone="warn">
              设置中已禁用插件。请重启或在上方启用插件，以在新会话中加载它们。
            </Hint>
          )}
        </div>
      </section>

      {/* ----------------------------------------- Runtime capabilities */}
      <section className="sp-card ext-card">
        <div className="sp-card-head bordered">
          <div className="sp-card-head-main">
            <div className="sp-card-icon green">
              <Zap />
            </div>
            <div className="sp-card-titles">
              <div className="sp-card-title">运行时能力</div>
              <div className="sp-card-desc">
                正在运行的 Mote 运行时报告的功能标志，以及 MCP 服务器状态。
              </div>
            </div>
          </div>
        </div>

        <div className="sp-card-body">
          {moteError ? (
            <Hint tone="warn">Mote 状态不可用：{moteError}</Hint>
          ) : !mote ? (
            <div className="ext-loading">
              <Spinner /> 正在读取运行时能力…
            </div>
          ) : (
            <>
              {caps && (
                <div className="ext-caps-meta">
                  <span>Mote {caps.version || mote.version || "运行时"}</span>
                  <span>协议 v{caps.protocol_version}</span>
                  {caps.approval_mode && <span>审批：{caps.approval_mode}</span>}
                  {caps.provider && (
                    <span>
                      模型：{caps.provider}/{caps.model}
                    </span>
                  )}
                  <span>{caps.trusted_workspace ? "工作区已信任" : "工作区未信任"}</span>
                </div>
              )}

              <div className="ext-section">
                <div className="ext-sublabel">
                  功能 <span className="sp-label-count">{features.length}</span>
                </div>
                {features.length === 0 ? (
                  <p className="ext-muted-line">此运行时构建未报告可选功能标志。</p>
                ) : (
                  <div className="ext-features">
                    {features.map((feature) => (
                      <span key={feature} className="badge badge-accent ext-feature">
                        {feature}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="ext-section">
                <div className="ext-sublabel">
                  MCP 服务器 <span className="sp-label-count">{mcpServers.length}</span>
                </div>
                {mcpServers.length === 0 ? (
                  <p className="ext-muted-line">
                    此工作区运行时未报告 MCP 服务器。请在 MCP 面板中添加服务器。
                  </p>
                ) : (
                  <div className="ext-mcp-list">
                    {mcpServers.map((srv) => (
                      <div key={srv.name} className="ext-mcp-row">
                        <span
                          className={cx("sp-dot", srv.connected ? "green" : srv.error ? "red" : "amber")}
                        />
                        <span className="ext-mcp-name">{srv.name}</span>
                        <span className="mcp-transport">{srv.transport || "stdio"}</span>
                        <span className="ext-mcp-meta">
                          {srv.connected
                            ? `${srv.tool_count} 个工具`
                            : srv.error
                              ? "错误"
                              : "未连接"}
                        </span>
                        {srv.error && <span className="ext-mcp-err">{srv.error}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
