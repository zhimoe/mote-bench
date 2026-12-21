import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Blocks,
  BookOpen,
  Check,
  Copy,
  Cpu,
  Database,
  Download,
  FileJson,
  FileSearch,
  FolderGit2,
  FolderOpen,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  Laptop,
  Package,
  Plug,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  Shield,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import { call } from "../../bridge";
import type { BrowserStatus, Diagnostics, HealthReport, MoteState } from "../../types";
import { cx, normalizePermissionMode } from "../../lib/format";
import { Button, Hint, Spinner, confirmAction, toast, toastError } from "../ui";
import { PathRow, SettingsSection, Skeleton, copyText, errMessage } from "./shared";

/* ---------------------------------------------------------------- helpers */

function safeMote(raw: Partial<MoteState> | null | undefined): MoteState {
  const r = raw ?? {};
  return {
    available: Boolean(r.available),
    version: r.version ?? "",
    source: r.source ?? "",
    path: r.path ?? "",
    runtimeDir: r.runtimeDir ?? "",
    bundledVersion: r.bundledVersion ?? "",
    archive: Boolean(r.archive),
    error: r.error ?? "",
    configDir: r.configDir ?? "",
    configPath: r.configPath ?? "",
    credentialsPath: r.credentialsPath ?? "",
    dataDir: r.dataDir ?? "",
    sessionDb: r.sessionDb ?? "",
    skillsDir: r.skillsDir ?? "",
    chrome: r.chrome ?? "",
    language: r.language ?? "",
    platform: r.platform ?? "",
    activeWorkspaces: Array.isArray(r.activeWorkspaces) ? r.activeWorkspaces : [],
    serverRunning: Boolean(r.serverRunning),
    serverError: r.serverError ?? "",
    capabilities: r.capabilities ?? undefined,
    doctor: r.doctor ?? undefined,
  };
}

function sourceLabel(source?: string): string {
  switch ((source || "").toLowerCase()) {
    case "bundled":
      return "内置运行时";
    case "source":
      return "源码构建";
    case "path":
      return "系统 PATH 二进制";
    case "custom":
      return "自定义二进制";
    case "":
      return "运行时";
    default:
      return source || "运行时";
  }
}

function prettyMode(mode: string): string {
  if (!mode) return "—";
  switch (normalizePermissionMode(mode)) {
    case "plan":
      return "计划";
    case "yolo":
      return "YOLO";
    default:
      return "自动";
  }
}

/* --------------------------------------------------------------- skeleton */

function AboutSkeleton() {
  return (
    <>
      <div className="settings-skel" style={{ height: 158, borderRadius: 16 }} />
      <div className="about-stats-grid">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <div key={i} className="settings-skel" style={{ height: 86, borderRadius: 12 }} />
        ))}
      </div>
      <div className="settings-skel" style={{ height: 190, borderRadius: 12 }} />
    </>
  );
}

interface StatItem {
  label: string;
  value: string;
  sub?: string;
  icon: React.ReactNode;
  tone?: "green" | "amber" | "red" | "accent";
  title?: string;
}

/* --------------------------------------------------------------------- tab */

export function AboutTab({ dir, onDataChanged }: { dir: string; onDataChanged: () => void }) {
  const [mote, setMote] = useState<MoteState | null>(null);
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [browser, setBrowser] = useState<BrowserStatus | null>(null);
  const [health, setHealth] = useState<HealthReport | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [fixingAction, setFixingAction] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const reqSeq = useRef(0);
  const copyTimer = useRef<number | null>(null);

  // Raw config editor state
  const [rawLoaded, setRawLoaded] = useState(false);
  const [rawText, setRawText] = useState("");
  const [rawBaseline, setRawBaseline] = useState("");
  const [rawLoading, setRawLoading] = useState(false);
  const [rawSaving, setRawSaving] = useState(false);
  const [rawError, setRawError] = useState<string | null>(null);
  const rawDirty = rawLoaded && rawText !== rawBaseline;

  useEffect(
    () => () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const fetchData = useCallback(
    async (mode: "initial" | "soft" = "initial") => {
      const seq = ++reqSeq.current;
      if (mode === "initial") setLoading(true);
      const [m, d, b] = await Promise.allSettled([
        call("MoteStatus", dir),
        call("Diagnostics", dir),
        call("BrowserStatus"),
      ]);
      const nextMote = m.status === "fulfilled" ? safeMote(m.value) : null;
      const nextDiag = d.status === "fulfilled" && d.value && typeof d.value === "object" ? d.value : null;
      const nextBrowser = b.status === "fulfilled" && b.value && typeof b.value === "object" ? b.value : null;
      if (seq === reqSeq.current) {
        if (nextMote) setMote(nextMote);
        if (nextDiag) setDiag(nextDiag);
        if (nextBrowser) setBrowser(nextBrowser);
        if (m.status === "rejected") {
          setLoadError(errMessage(m.reason, "无法读取运行时状态"));
        } else if (d.status === "rejected") {
          setLoadError(errMessage(d.reason, "无法读取诊断信息"));
        } else {
          setLoadError(null);
        }
        setLoading(false);
      }
      return { mote: nextMote, diag: nextDiag, browser: nextBrowser };
    },
    [dir],
  );

  useEffect(() => {
    void fetchData("initial");
    return () => {
      reqSeq.current += 1;
    };
  }, [fetchData]);

  const runAction = async (key: string, fallback: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toastError(e, fallback);
    } finally {
      setBusy(null);
    }
  };

  const refresh = () =>
    void runAction("refresh", "无法刷新运行时", async () => {
      await call("RefreshMote");
      await fetchData("soft");
      toast("运行时状态已刷新", "success");
    });

  const reinstall = async () => {
    if (busy) return;
    const ok = await confirmAction({
      title: "重新安装内置运行时？",
      message:
        "MoteBench 将重新解压内置的 Mote 运行时并重启所有工作区服务器。正在运行的轮次可能会被中断。",
      confirmLabel: "重新安装运行时",
      danger: true,
    });
    if (!ok) return;
    await runAction("install", "无法重新安装内置运行时", async () => {
      await call("InstallMote");
      await fetchData("soft");
      toast("内置运行时已重新安装", "success");
    });
  };

  const chooseBinary = () =>
    void runAction("choose", "无法选择 Mote 二进制文件", async () => {
      const before = mote?.path ?? "";
      await call("ChooseMote", false);
      const next = await fetchData("soft");
      if (next.mote && (next.mote.path ?? "") !== before) toast("Mote 二进制文件已更新", "success");
    });

  const resetBinary = async () => {
    if (busy) return;
    const ok = await confirmAction({
      title: "重置为内置运行时？",
      message:
        "这将清除自定义 Mote 二进制文件，并回退到内置运行时或 PATH。工作区服务器将重启。",
      confirmLabel: "重置运行时",
      danger: true,
    });
    if (!ok) return;
    await runAction("reset", "无法重置运行时", async () => {
      await call("ChooseMote", true);
      await fetchData("soft");
      toast("已重置为内置运行时", "success");
    });
  };

  const openConfig = () =>
    void runAction("reveal", "无法打开配置文件夹", async () => {
      await call("RevealMoteConfig");
    });

  const exportDiagnostics = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const path = await call("ExportDiagnostics", dir);
      if (path) toast(`诊断信息已导出至 ${path}`, "success");
      else toast("已取消导出", "info");
    } catch (e) {
      toastError(e, "无法导出诊断信息");
    } finally {
      setExporting(false);
    }
  };

  const copyDiagnostics = async () => {
    const payload = { exportedAt: new Date().toISOString(), runtime: mote, diagnostics: diag, browser };
    const ok = await copyText(JSON.stringify(payload, null, 2));
    if (!ok) {
      toast("无法复制到剪贴板", "error");
      return;
    }
    setCopiedDiag(true);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopiedDiag(false), 1800);
    toast("诊断信息已复制到剪贴板", "success");
  };

  /* ------------------------------------------------------------ raw config */

  const loadRaw = async (silent = false) => {
    if (rawLoading || rawSaving) return;
    setRawLoading(true);
    try {
      const text = await call("RawConfig");
      const value = typeof text === "string" ? text : "";
      setRawText(value);
      setRawBaseline(value);
      setRawLoaded(true);
      setRawError(null);
    } catch (e) {
      const msg = errMessage(e, "无法加载 config.json");
      setRawError(msg);
      if (!silent) toastError(e, "无法加载 config.json");
    } finally {
      setRawLoading(false);
    }
  };

  const saveRaw = async () => {
    if (rawLoading || rawSaving) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch (e) {
      const msg = `JSON 无效：${errMessage(e, "无法解析文档")}`;
      setRawError(msg);
      toastError(msg);
      return;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      const msg = "配置必须是 JSON 对象。";
      setRawError(msg);
      toastError(msg);
      return;
    }
    const ok = await confirmAction({
      title: "保存 config.json？",
      message:
        "这会将原始配置直接写入 config.json。无效值可能会影响提供方、沙箱和审批规则，并且工作区服务器将被重启。",
      confirmLabel: "保存配置",
      danger: true,
    });
    if (!ok) return;
    setRawSaving(true);
    try {
      const res = await call("SaveRawConfig", rawText);
      const nextText = typeof res === "string" && res.trim() ? res : rawText;
      setRawText(nextText);
      setRawBaseline(nextText);
      setRawError(null);
      toast("配置已保存", "success");
      await fetchData("soft");
      onDataChanged();
    } catch (e) {
      const msg = errMessage(e, "无法保存 config.json");
      setRawError(msg);
      toastError(e, "无法保存 config.json");
    } finally {
      setRawSaving(false);
    }
  };

  if (loading && !mote && !diag) return <AboutSkeleton />;

  const caps = mote?.capabilities;
  const doctor = mote?.doctor;
  const features = Array.isArray(caps?.features) ? caps.features : [];

  const provider = diag?.provider || doctor?.provider || caps?.provider || "";
  const model = diag?.model || doctor?.model || caps?.model || "";
  const apiKeyConfigured =
    typeof diag?.apiKeyConfigured === "boolean" ? diag.apiKeyConfigured : doctor?.api_key_configured;
  const approvalMode = diag?.approvalMode || doctor?.approval_mode || caps?.approval_mode || "";
  const sandboxMode =
    diag?.sandboxMode || (typeof doctor?.sandbox?.mode === "string" ? doctor.sandbox.mode : "") || "";
  const sandboxAvailable =
    diag?.sandboxAvailable ??
    (typeof doctor?.sandbox?.available === "boolean" ? doctor.sandbox.available : undefined);
  const sandboxBackend =
    (typeof doctor?.sandbox?.backend === "string" && doctor.sandbox.backend) ||
    (typeof doctor?.sandbox?.os === "string" ? doctor.sandbox.os : "");
  const activeTools = diag?.activeTools ?? doctor?.active_tools ?? 0;
  const deferredTools = diag?.deferredTools ?? doctor?.deferred_tools ?? 0;
  const skills = diag?.skills ?? doctor?.skills_count ?? 0;
  const mcpServers = diag?.mcpServers ?? doctor?.mcp_servers?.length ?? 0;
  const plugins = diag?.plugins ?? doctor?.plugins?.length ?? 0;
  const workspaces = diag?.activeWorkspaces ?? mote?.activeWorkspaces?.length ?? 0;
  const chromeOk = browser?.binaryAvailable ?? diag?.chrome ?? Boolean(mote?.chrome);
  const chromePath = browser?.resolvedBin || browser?.chrome || mote?.chrome || "";
  const bundledVersion = diag?.bundledVersion || mote?.bundledVersion || "";
  const platform = diag?.os || mote?.platform || "";

  const stats: StatItem[] = [
    {
      label: "模型",
      value: model || "未设置",
      sub: provider ? `通过 ${provider}` : "默认提供方",
      icon: <Cpu />,
      tone: "accent",
      title: model || undefined,
    },
    {
      label: "API 密钥",
      value: apiKeyConfigured == null ? "未知" : apiKeyConfigured ? "已配置" : "缺失",
      sub: apiKeyConfigured ? "默认提供方凭据" : "在“提供方与模型”中添加密钥",
      icon: <KeyRound />,
      tone: apiKeyConfigured == null ? undefined : apiKeyConfigured ? "green" : "amber",
    },
    {
      label: "审批模式",
      value: prettyMode(approvalMode),
      sub: "权限模式",
      icon: <ShieldCheck />,
      tone: "accent",
    },
    {
      label: "沙箱",
      value: sandboxMode || "—",
      sub:
        sandboxAvailable === false
          ? "后端不可用"
          : sandboxBackend
            ? `${sandboxBackend}${sandboxAvailable ? " · 可用" : ""}`
            : sandboxAvailable
              ? "可用"
              : "沙箱模式",
      icon: <Shield />,
      tone: sandboxAvailable === false ? "amber" : undefined,
    },
    {
      label: "工具",
      value: String(activeTools),
      sub: `${deferredTools} 个延迟加载`,
      icon: <Wrench />,
      tone: "accent",
    },
    {
      label: "技能",
      value: String(skills),
      sub: "已安装",
      icon: <Sparkles />,
    },
    {
      label: "MCP 服务器",
      value: String(mcpServers),
      sub: "已配置",
      icon: <Plug />,
    },
    {
      label: "插件",
      value: String(plugins),
      sub: "已安装",
      icon: <Blocks />,
    },
    {
      label: "工作区",
      value: String(workspaces),
      sub: "运行时中活跃",
      icon: <FolderGit2 />,
    },
    {
      label: "Chrome",
      value: chromeOk ? "可用" : "未找到",
      sub: chromePath || "未检测到浏览器",
      icon: <Globe />,
      tone: chromeOk ? "green" : "amber",
      title: chromePath || undefined,
    },
    {
      label: "内置运行时",
      value: bundledVersion || "—",
      sub: diag ? (diag.bundledRuntime ? "内置" : "外部二进制") : sourceLabel(mote?.source),
      icon: <Package />,
      title: bundledVersion || undefined,
    },
    {
      label: "模型",
      value: diag?.models != null ? String(diag.models) : "—",
      sub: "提供方配置",
      icon: <Layers />,
    },
  ];

  const paths = [
    { label: "配置文件", path: mote?.configPath || diag?.configPath || "", icon: <FileJson /> },
    { label: "凭据文件", path: mote?.credentialsPath || "", icon: <KeyRound /> },
    { label: "数据目录", path: mote?.dataDir || diag?.dataDir || "", icon: <HardDrive /> },
    { label: "会话数据库", path: mote?.sessionDb || "", icon: <Database /> },
    { label: "技能目录", path: mote?.skillsDir || "", icon: <BookOpen /> },
  ].filter((p) => Boolean(p.path));

  const available = Boolean(mote?.available);
  const disabledAll = Boolean(busy) || loading;

  const runHealthCheck = useCallback(
    async (testModel: boolean) => {
      if (checkingHealth) return;
      setCheckingHealth(true);
      try {
        const res = await call("RunHealthCheck", dir, testModel);
        setHealth(res);
        if (testModel) {
          const issues = (res?.errCount || 0) + (res?.warnCount || 0);
          if (issues === 0) toast("环境体检全部通过", "success", 2400);
          else toast(`体检完成：发现 ${issues} 项需要关注`, "info", 2800);
        }
      } catch (err) {
        if (testModel) toastError(err, "环境体检失败");
      } finally {
        setCheckingHealth(false);
      }
    },
    [checkingHealth, dir],
  );

  useEffect(() => {
    void call("RunHealthCheck", dir, false)
      .then((res) => setHealth(res))
      .catch(() => {});
  }, [dir]);

  const fixIssue = async (action: string) => {
    if (fixingAction) return;
    setFixingAction(action);
    try {
      const msg = await call("FixHealthIssue", action);
      toast(msg || "修复完成", "success", 2800);
      onDataChanged();
      const res = await call("RunHealthCheck", dir, false);
      setHealth(res);
    } catch (err) {
      toastError(err, "自动修复失败");
    } finally {
      setFixingAction(null);
    }
  };

  return (
    <>
      {loadError && (
        <div className="about-load-error">
          <Hint tone="warn">{loadError}</Hint>
          <Button size="sm" variant="ghost" onClick={() => void fetchData("soft")}>
            <RefreshCw /> 重试
          </Button>
        </div>
      )}

      <SettingsSection
        icon={<ShieldCheck />}
        title="环境一键体检与修复"
        description="快速检查 Chrome、Profile 锁占用、私有网络权限、运行时与默认模型连通性，发现常见问题可一键修复。"
        action={
          <Button
            size="sm"
            variant="primary"
            disabled={checkingHealth || Boolean(fixingAction)}
            onClick={() => void runHealthCheck(true)}
          >
            {checkingHealth ? <Spinner /> : <Activity size={13} />}
            {checkingHealth ? "体检中…" : "一键体检（含模型测通）"}
          </Button>
        }
      >
        {!health ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 0", color: "var(--muted)", fontSize: 13 }}>
            <Spinner /> 正在扫描本机环境…
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 2 }}>
              <span className={cx("badge", health.errCount > 0 ? "badge-red" : health.warnCount > 0 ? "badge-amber" : "badge-green")}>
                {health.errCount > 0
                  ? `${health.errCount} 项异常${health.warnCount ? ` · ${health.warnCount} 项警告` : ""}`
                  : health.warnCount > 0
                    ? `${health.warnCount} 项建议修复`
                    : `全部 ${health.okCount} 项正常`}
              </span>
            </div>
            {health.items.map((item) => (
              <div
                key={item.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "9px 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 500, color: "var(--text)" }}>
                    <span
                      className={cx(
                        "sp-dot",
                        item.status === "ok" ? "green" : item.status === "warn" ? "amber" : "red",
                      )}
                    />
                    <span>{item.title}</span>
                  </div>
                  <div
                    style={{
                      marginTop: 2,
                      fontSize: 12,
                      color: "var(--muted)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={item.detail}
                  >
                    {item.detail}
                  </div>
                </div>
                {item.fixAction && (
                  <Button
                    size="sm"
                    variant="soft"
                    disabled={Boolean(fixingAction) || checkingHealth}
                    onClick={() => void fixIssue(item.fixAction!)}
                  >
                    {fixingAction === item.fixAction ? <Spinner /> : <Wrench size={12} />}
                    {item.fixLabel || "一键修复"}
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </SettingsSection>

      <div className={cx("about-hero", !available && "unavailable")}>
        <div className="about-hero-glow" aria-hidden="true" />
        <div className="about-hero-top">
          <div className="about-orb" aria-hidden="true" />
          <div className="about-hero-info">
            <div className="about-hero-title-row">
              <h3 className="about-hero-title">MoteBench</h3>
              <span className={cx("badge", available ? "badge-green" : "badge-red")}>
                <span className="about-dot" />
                {available ? "可用" : "不可用"}
              </span>
              {(mote?.version || diag?.mote) && (
                <span className="badge badge-accent">v{mote?.version || diag?.mote}</span>
              )}
            </div>
            <div className="about-hero-sub">
              {available
                ? `${sourceLabel(mote?.source)}${mote?.version ? ` v${mote.version}` : ""} · ${
                    mote?.serverRunning
                      ? "工作区服务器运行中"
                      : mote?.serverError
                        ? "工作区服务器错误"
                        : "无活跃的工作区服务器"
                  }`
                : "Mote 智能体运行时尚不可用。"}
            </div>
            {mote?.path && (
              <div className="about-hero-path mono selectable" title={mote.path}>
                {mote.path}
              </div>
            )}
          </div>
        </div>

        <div className="about-hero-badges">
          <span className="about-hero-badge">
            <Package />
            {sourceLabel(mote?.source)}
          </span>
          <span className={cx("about-hero-badge", mote?.serverRunning ? "green" : mote?.serverError ? "red" : undefined)}>
            <Server />
            {mote?.serverRunning ? "服务器运行中" : mote?.serverError ? "服务器错误" : "服务器空闲"}
          </span>
          {platform && (
            <span className="about-hero-badge">
              <Laptop />
              {platform}
            </span>
          )}
          {(mote?.capabilities?.name || doctor?.provider) && (
            <span className="about-hero-badge">
              <Activity />
              {doctor ? `${activeTools} 个工具 · ${skills} 个技能` : `协议 v${caps?.protocol_version ?? "?"}`}
            </span>
          )}
        </div>

        {(!mote || !mote.available || mote.error || mote.serverError) && (
          <div className="about-hero-alerts">
            {(!mote || !mote.available) && (
              <Hint tone="danger">
                <strong>运行时不可用。</strong>{" "}
                {mote?.error || "无法找到 Mote 二进制文件。"} 请使用下方的“重新安装内置运行时”或
                “选择 Mote 二进制文件”来恢复。
              </Hint>
            )}
            {mote?.available && mote?.error && <Hint tone="warn">{mote.error}</Hint>}
            {mote?.serverError && (
              <Hint tone="warn">
                <strong>工作区服务器错误。</strong> {mote.serverError}
              </Hint>
            )}
          </div>
        )}

        <div className="about-hero-actions">
          <Button size="sm" onClick={refresh} disabled={disabledAll}>
            {busy === "refresh" ? <Spinner /> : <RefreshCw />} 刷新
          </Button>
          <Button size="sm" onClick={() => void reinstall()} disabled={disabledAll}>
            {busy === "install" ? <Spinner /> : <Download />} 重新安装内置运行时
          </Button>
          <Button size="sm" onClick={chooseBinary} disabled={disabledAll}>
            {busy === "choose" ? <Spinner /> : <FileSearch />} 选择 Mote 二进制文件
          </Button>
          <Button size="sm" onClick={() => void resetBinary()} disabled={disabledAll}>
            {busy === "reset" ? <Spinner /> : <RotateCcw />} 重置为内置
          </Button>
          <Button size="sm" variant="ghost" onClick={openConfig} disabled={disabledAll}>
            {busy === "reveal" ? <Spinner /> : <FolderOpen />} 打开配置文件夹
          </Button>
        </div>
      </div>

      <SettingsSection
        title="概览"
        description="运行时、模型、安全限制和工作区工具的实时快照。"
        icon={<Activity />}
      >
        <div className="about-stats-grid">
          {stats.map((st) => (
            <div key={st.label} className="about-stat" data-tone={st.tone}>
              <div className="about-stat-head">
                <span className="about-stat-icon">{st.icon}</span>
                <span className="about-stat-label">{st.label}</span>
              </div>
              <div className="about-stat-value" title={st.title || st.value}>
                {st.value}
              </div>
              {st.sub && (
                <div className="about-stat-sub" title={st.sub}>
                  {st.sub}
                </div>
              )}
            </div>
          ))}
        </div>
      </SettingsSection>

      <SettingsSection
        title="配置与数据路径"
        description="点击复制按钮可将任意路径复制到剪贴板。"
        icon={<HardDrive />}
      >
        {paths.length > 0 ? (
          <div className="card settings-path-list">
            {paths.map((p) => (
              <PathRow key={p.label} label={p.label} path={p.path} icon={p.icon} />
            ))}
          </div>
        ) : (
          <Hint>运行时响应后将显示路径。</Hint>
        )}
      </SettingsSection>

      {features.length > 0 && (
        <SettingsSection
          title="运行时能力"
          description="已连接的 Mote 运行时声明的功能。"
          icon={<Sparkles />}
        >
          <div className="about-cap-card">
            <div className="about-cap-meta">
              {caps?.name && (
                <span>
                  运行时 <strong className="mono">{caps.name}</strong>
                </span>
              )}
              {caps?.version && (
                <span>
                  版本 <strong className="mono">{caps.version}</strong>
                </span>
              )}
              {typeof caps?.protocol_version === "number" && (
                <span>
                  协议 <strong className="mono">v{caps.protocol_version}</strong>
                </span>
              )}
              {typeof caps?.trusted_workspace === "boolean" && (
                <span>工作区 {caps.trusted_workspace ? "受信任" : "不受信任"}</span>
              )}
            </div>
            <div className="about-features">
              {features.map((f) => (
                <span key={f} className="about-feature-chip">
                  <Check size={11} strokeWidth={3} />
                  {f}
                </span>
              ))}
            </div>
          </div>
        </SettingsSection>
      )}

      <SettingsSection
        title="诊断与支持"
        description="分享经过脱敏的运行时健康快照。导出内容绝不包含提示词、对话记录或凭据。"
        icon={<Download />}
      >
        <div className="card about-diag-list">
          <div className="about-diag-row">
            <span className="about-diag-icon">
              <Download />
            </span>
            <div className="about-diag-text">
              <span className="about-diag-title">导出诊断包</span>
              <span className="about-diag-desc">
                通过保存对话框保存包含 diagnostics.json、runtime.json 和最近运行时详情的 zip 文件。
              </span>
            </div>
            <div className="about-diag-action">
              <Button size="sm" onClick={() => void exportDiagnostics()} disabled={exporting}>
                {exporting ? <Spinner /> : <Download />} 导出…
              </Button>
            </div>
          </div>
          <div className="about-diag-row">
            <span className="about-diag-icon">
              {copiedDiag ? <Check /> : <Copy />}
            </span>
            <div className="about-diag-text">
              <span className="about-diag-title">将诊断信息复制为 JSON</span>
              <span className="about-diag-desc">
                将当前运行时、诊断和浏览器状态复制到剪贴板。
              </span>
            </div>
            <div className="about-diag-action">
              <Button size="sm" onClick={() => void copyDiagnostics()} disabled={!mote && !diag}>
                {copiedDiag ? <Check /> : <Copy />} {copiedDiag ? "已复制" : "复制 JSON"}
              </Button>
            </div>
          </div>
        </div>
      </SettingsSection>

      <SettingsSection
        title="原始配置"
        description={
          <>
            直接查看或编辑 <span className="settings-code">config.json</span>。无效的 JSON 会在写入任何内容之前被拒绝。
          </>
        }
        icon={<FileJson />}
      >
        <div className="about-raw">
          <div className="about-raw-bar">
            <div className="about-raw-meta">
              <FileJson size={13} />
              <span className="mono" title={mote?.configPath || undefined}>
                {mote?.configPath || "config.json"}
              </span>
              {rawLoaded && (
                <span className={cx("about-raw-state", rawDirty && "dirty")}>
                  {rawDirty ? "有未保存的更改" : "已保存"}
                </span>
              )}
            </div>
            <div className="about-raw-actions">
              {!rawLoaded ? (
                <Button size="sm" onClick={() => void loadRaw()} disabled={rawLoading || rawSaving}>
                  {rawLoading ? <Spinner /> : <FileJson />} 加载 config.json
                </Button>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void loadRaw()}
                    disabled={rawLoading || rawSaving}
                    title="从磁盘重新加载并清除错误"
                  >
                    {rawLoading ? <Spinner /> : <RotateCcw />} 重新加载
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => void saveRaw()}
                    disabled={!rawDirty || rawLoading || rawSaving}
                  >
                    {rawSaving ? <Spinner /> : <Save />} 保存
                  </Button>
                </>
              )}
            </div>
          </div>
          {rawError && (
            <div className="about-raw-error">
              <Hint tone="danger">{rawError}</Hint>
            </div>
          )}
          {rawLoaded ? (
            <textarea
              className="about-raw-editor selectable"
              aria-label="config.json 原始编辑器"
              value={rawText}
              rows={14}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              onChange={(e) => setRawText(e.target.value)}
            />
          ) : (
            <div className="about-raw-empty">
              <FileJson />
              <strong>手动编辑 config.json</strong>
              <span>
                加载文件以查看界面中未显示的提供方、沙箱和高级选项。重新加载会清除任何错误。
              </span>
            </div>
          )}
        </div>
      </SettingsSection>
    </>
  );
}
