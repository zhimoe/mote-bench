import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Eye,
  EyeOff,
  FileJson,
  FolderOpen,
  Info,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { call } from "../../bridge";
import type {
  BuiltinProvider,
  ProviderInput,
  ProviderTestResult,
  ProviderView,
  ProvidersState,
} from "../../types";
import { cx, formatDuration, formatNumber } from "../../lib/format";
import {
  Button,
  EmptyState,
  Field,
  Hint,
  IconButton,
  Spinner,
  confirmAction,
  toast,
  toastError,
} from "../ui";
import { NumberInput, PathRow, SettingsSection, Skeleton, errMessage } from "./shared";

/* --------------------------------------------------------------- constants */

const FALLBACK_BUILTINS: BuiltinProvider[] = [
  {
    id: "deepseek",
    displayName: "DeepSeek",
    defaultUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-flash",
    models: ["deepseek-flash", "deepseek-v4-pro", "deepseek-chat", "deepseek-reasoner"],
    envVar: "DEEPSEEK_API_KEY",
    contextWindow: 1000000,
  },
  {
    id: "openai",
    displayName: "OpenAI",
    defaultUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1",
    models: ["gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano", "o4-mini", "gpt-4o"],
    envVar: "OPENAI_API_KEY",
    contextWindow: 128000,
  },
  {
    id: "anthropic",
    displayName: "Anthropic",
    defaultUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-20250514",
    models: ["claude-sonnet-4-20250514", "claude-opus-4-20250514", "claude-3-5-haiku-20241022"],
    envVar: "ANTHROPIC_API_KEY",
    contextWindow: 200000,
  },
];

const ADAPTERS: Array<{ value: string; label: string }> = [
  { value: "deepseek", label: "DeepSeek" },
  { value: "openai", label: "OpenAI（也用于 OpenAI 兼容端点）" },
  { value: "anthropic", label: "Anthropic" },
];

const EFFORTS: Array<{ value: string; label: string }> = [
  { value: "default", label: "默认" },
  { value: "off", label: "关闭" },
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
  { value: "max", label: "最高" },
];

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/* ---------------------------------------------------------------- helpers */

function normalizeState(raw: Partial<ProvidersState> | null | undefined): ProvidersState {
  const builtins = Array.isArray(raw?.builtins) && raw!.builtins.length > 0 ? raw!.builtins : FALLBACK_BUILTINS;
  return {
    providers: Array.isArray(raw?.providers) ? raw!.providers : [],
    default: raw?.default ?? "",
    configDir: raw?.configDir ?? "",
    configPath: raw?.configPath ?? "",
    credentialsPath: raw?.credentialsPath ?? "",
    dataDir: raw?.dataDir ?? "",
    sessionDb: raw?.sessionDb ?? "",
    builtins,
  };
}

function kindLabel(kind: string): string {
  switch (kind) {
    case "deepseek":
      return "DeepSeek";
    case "openai":
      return "OpenAI";
    case "anthropic":
      return "Anthropic";
    default:
      return kind || "自定义";
  }
}

function providerStatus(p: ProviderView): { label: string; cls: string } {
  if (p.keyless) return { label: "无需密钥", cls: "badge-blue" };
  if (p.configured) return { label: "已配置", cls: "badge-green" };
  return { label: "需要密钥", cls: "badge-amber" };
}

function providerTone(p: ProviderView): string {
  if (p.keyless) return "keyless";
  if (p.configured) return "ready";
  return "needs-key";
}

function keyStatus(p: ProviderView): { label: string; tip: string; ok: boolean } {
  if (p.credentialSet) return { label: "API 密钥已保存", tip: "API 密钥已保存", ok: true };
  if (p.keyless) return { label: "无需密钥", tip: "无需密钥", ok: true };
  if (p.hasKey) {
    return p.apiKeyEnv
      ? { label: `通过环境变量 ${p.apiKeyEnv} 提供密钥`, tip: `通过环境变量 ${p.apiKeyEnv} 提供密钥`, ok: true }
      : { label: "密钥来自环境变量", tip: "密钥来自环境变量", ok: true };
  }
  return p.apiKeyEnv
    ? { label: `未配置密钥 · 环境变量 ${p.apiKeyEnv}`, tip: `未配置密钥 · 环境变量 ${p.apiKeyEnv}`, ok: false }
    : { label: "尚未配置 API 密钥", tip: "尚未配置 API 密钥", ok: false };
}

function monogram(name: string, id: string): string {
  const src = (name || id || "?").trim();
  const words = src.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function normalizeEffort(value: string): string {
  const v = (value || "").toLowerCase().trim();
  return EFFORTS.some((e) => e.value === v) ? v : "default";
}

function toNum(s: string): number {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function toNonNegInt(s: string): number {
  const n = Math.round(Number(s));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function toPrice(s: string): number {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/* ----------------------------------------------------------------- editor */

interface EditorForm {
  template: string;
  id: string;
  kind: string;
  baseURL: string;
  model: string;
  apiKey: string;
  showKey: boolean;
  apiKeyEnv: string;
  reasoningEffort: string;
  contextWindow: string;
  maxTokens: string;
  thinkingBudget: string;
  priceInput: string;
  priceOutput: string;
  priceCacheRead: string;
  priceCacheWrite: string;
  keyless: boolean;
  makeDefault: boolean;
  advanced: boolean;
}

interface EditorErrors {
  id?: string;
  baseURL?: string;
  model?: string;
}

function initialForm(mode: "add" | "edit", provider: ProviderView | undefined, builtins: BuiltinProvider[]): EditorForm {
  if (mode === "edit" && provider) {
    return {
      template: "custom",
      id: provider.id,
      kind: provider.kind || "openai",
      baseURL: provider.baseURL || "",
      model: provider.model || "",
      apiKey: "",
      showKey: false,
      apiKeyEnv: provider.apiKeyEnv || "",
      reasoningEffort: normalizeEffort(provider.reasoningEffort),
      contextWindow: String(provider.contextWindow || 128000),
      maxTokens: String(provider.maxTokens || 32768),
      thinkingBudget: String(provider.thinkingBudget || 0),
      priceInput: provider.prices?.input ? String(provider.prices.input) : "",
      priceOutput: provider.prices?.output ? String(provider.prices.output) : "",
      priceCacheRead: provider.prices?.cache_read ? String(provider.prices.cache_read) : "",
      priceCacheWrite: provider.prices?.cache_write ? String(provider.prices.cache_write) : "",
      keyless: Boolean(provider.keyless),
      makeDefault: Boolean(provider.isDefault),
      advanced: false,
    };
  }
  const b = builtins[0];
  return {
    template: b ? b.id : "custom",
    id: b?.id ?? "",
    kind: b?.id ?? "openai",
    baseURL: b?.defaultUrl ?? "",
    model: b?.defaultModel ?? "",
    apiKey: "",
    showKey: false,
    apiKeyEnv: b?.envVar ?? "",
    reasoningEffort: "default",
    contextWindow: String(b?.contextWindow ?? 128000),
    maxTokens: "32768",
    thinkingBudget: "0",
    priceInput: "",
    priceOutput: "",
    priceCacheRead: "",
    priceCacheWrite: "",
    keyless: false,
    makeDefault: false,
    advanced: false,
  };
}

function validateBaseURL(value: string): string | undefined {
  const v = value.trim();
  if (!v) return "必须填写基础 URL。";
  try {
    const u = new URL(v);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return "基础 URL 必须是 http(s) URL。";
  } catch {
    return "基础 URL 必须是 http(s) URL。";
  }
  return undefined;
}

function ProviderEditor({
  mode,
  provider,
  builtins,
  existing,
  onClose,
  onSaved,
}: {
  mode: "add" | "edit";
  provider?: ProviderView;
  builtins: BuiltinProvider[];
  existing: ProviderView[];
  onClose: () => void;
  onSaved: (next: ProvidersState) => void;
}) {
  const [form, setForm] = useState<EditorForm>(() => initialForm(mode, provider, builtins));
  const [errors, setErrors] = useState<EditorErrors>({});
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(null);
  const savingRef = useRef(false);
  savingRef.current = saving;

  const update = (patch: Partial<EditorForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setTestResult(null);
    setErrors((prev) => {
      const next = { ...prev };
      if ("id" in patch) delete next.id;
      if ("baseURL" in patch) delete next.baseURL;
      if ("model" in patch) delete next.model;
      return next;
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (savingRef.current) return;
      if (document.querySelector(".modal-backdrop")) return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const applyTemplate = (templateId: string) => {
    if (templateId === "custom") {
      update({
        template: "custom",
        id: "",
        kind: "openai",
        baseURL: "",
        model: "",
        apiKey: "",
        apiKeyEnv: "",
        reasoningEffort: "default",
        contextWindow: "128000",
        maxTokens: "32768",
        thinkingBudget: "0",
        priceInput: "",
        priceOutput: "",
        priceCacheRead: "",
        priceCacheWrite: "",
        keyless: false,
      });
      return;
    }
    const b = builtins.find((x) => x.id === templateId);
    if (!b) return;
    update({
      template: templateId,
      id: b.id,
      kind: b.id,
      baseURL: b.defaultUrl,
      model: b.defaultModel,
      apiKey: "",
      apiKeyEnv: b.envVar,
      reasoningEffort: "default",
      contextWindow: String(b.contextWindow),
      maxTokens: "32768",
      thinkingBudget: "0",
      priceInput: "",
      priceOutput: "",
      priceCacheRead: "",
      priceCacheWrite: "",
      keyless: false,
    });
  };

  const modelSuggestions = useMemo(() => {
    const set = new Set<string>();
    const builtin = builtins.find((b) => b.id === form.kind);
    builtin?.models?.forEach((m) => set.add(m));
    if (mode === "edit" && provider?.models) provider.models.forEach((m) => set.add(m));
    if (form.model.trim()) set.add(form.model.trim());
    return Array.from(set);
  }, [builtins, form.kind, form.model, mode, provider]);

  const idConflict = useMemo(() => {
    const id = form.id.trim().toLowerCase();
    if (!id) return undefined;
    const hit = existing.find((p) => p.id === id);
    if (!hit) return undefined;
    if (mode === "edit" && provider?.id === hit.id) return undefined;
    return hit;
  }, [existing, form.id, mode, provider]);

  const validate = (): boolean => {
    const next: EditorErrors = {};
    const id = form.id.trim();
    if (!id) next.id = "必须填写提供商 ID。";
    else if (!ID_RE.test(id)) next.id = "请使用小写字母、数字、点、短横线或下划线（最多 64 个字符）。";
    const urlErr = validateBaseURL(form.baseURL);
    if (urlErr) next.baseURL = urlErr;
    if (!form.model.trim()) next.model = "必须填写模型 ID。";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const buildInput = (): ProviderInput => {
    const input: ProviderInput = {
      id: form.id.trim().toLowerCase(),
      kind: form.kind,
      baseURL: form.baseURL.trim(),
      model: form.model.trim(),
      apiKeyEnv: form.apiKeyEnv.trim(),
      reasoningEffort: form.reasoningEffort === "default" ? "" : form.reasoningEffort,
      maxTokens: toNonNegInt(form.maxTokens),
      contextWindow: toNonNegInt(form.contextWindow),
      thinkingBudget: toNonNegInt(form.thinkingBudget),
      requiresAPIKey: !form.keyless,
      prices: {
        input: toPrice(form.priceInput),
        output: toPrice(form.priceOutput),
        cache_read: toPrice(form.priceCacheRead),
        cache_write: toPrice(form.priceCacheWrite),
      },
    };
    const key = form.apiKey.trim();
    if (key) input.apiKey = key;
    return input;
  };

  const runTest = async () => {
    if (testing || saving) return;
    if (!validate()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await call("TestProvider", buildInput());
      if (res && typeof res === "object") {
        setTestResult(res);
      } else {
        setTestResult({ ok: false, status: 0, message: "连接测试未返回响应。", endpoint: "", latencyMs: 0, model: "" });
      }
    } catch (e) {
      setTestResult({
        ok: false,
        status: 0,
        message: errMessage(e, "连接测试失败"),
        endpoint: "",
        latencyMs: 0,
        model: "",
      });
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (saving || testing) return;
    if (!validate()) return;
    setSaving(true);
    try {
      const next = await call("SaveProvider", { ...buildInput(), makeDefault: form.makeDefault });
      toast(mode === "edit" ? "提供商已更新" : "提供商已保存", "success");
      onSaved(next);
    } catch (e) {
      toastError(e, mode === "edit" ? "无法更新提供商" : "无法保存提供商");
    } finally {
      setSaving(false);
    }
  };

  const title = mode === "edit" && provider ? `编辑 ${provider.displayName}` : "添加提供商";
  const subtitle =
    mode === "edit" && provider
      ? `更新“${provider.id}”的端点、模型和凭据。`
      : "连接内置提供商或任意 OpenAI 兼容端点。";
  const alreadyDefault = Boolean(mode === "edit" && provider?.isDefault);

  const keyStateLabel = provider?.credentialSet
    ? "密钥已保存"
    : form.keyless
      ? "无需密钥"
      : form.apiKeyEnv.trim()
        ? `使用 ${form.apiKeyEnv.trim()}`
        : "未设置";

  const target = document.getElementById("portal-root") || document.body;

  return createPortal(
    <div
      className="providers-dialog-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        className="providers-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="providers-dialog-head">
          <span className="providers-dialog-icon">
            <Cpu />
          </span>
          <div className="providers-dialog-titles">
            <h3 className="providers-dialog-title">{title}</h3>
            <p className="providers-dialog-sub">{subtitle}</p>
          </div>
          <IconButton label="关闭编辑器" onClick={onClose} disabled={saving}>
            <X />
          </IconButton>
        </header>

        <div className="providers-dialog-body">
          {mode === "add" && (
            <Field
              label="模板"
              hint="从内置提供商开始，或配置任意 OpenAI 兼容端点。"
            >
              <select className="select" value={form.template} onChange={(e) => applyTemplate(e.target.value)}>
                {builtins.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.displayName}
                  </option>
                ))}
                <option value="custom">自定义端点…</option>
              </select>
            </Field>
          )}

          <div className="providers-form-grid">
            <Field
              label="提供商 ID"
              error={errors.id}
              hint={
                mode === "edit"
                  ? "提供商 ID 一经创建不可更改。"
                  : idConflict
                    ? <span className="providers-warn-text">已有提供商使用此 ID；保存将更新该提供商。</span>
                    : "用于配置和模型引用的小写标识。"
              }
            >
              <input
                className="input input-mono"
                value={form.id}
                disabled={mode === "edit"}
                placeholder="例如 ollama"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                onChange={(e) => update({ id: e.target.value.toLowerCase().replace(/\s+/g, "-") })}
              />
            </Field>
            <Field label="适配器类型" hint="OpenAI 兼容服务器使用 OpenAI 适配器。">
              <select className="select" value={form.kind} onChange={(e) => update({ kind: e.target.value })}>
                {ADAPTERS.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
                {!ADAPTERS.some((a) => a.value === form.kind) && <option value={form.kind}>{form.kind}</option>}
              </select>
            </Field>
          </div>

          <Field label="基础 URL" error={errors.baseURL} hint="端点根地址 — Mote 会自动追加 /chat/completions 或 /v1/messages。">
            <input
              className="input input-mono"
              value={form.baseURL}
              placeholder="https://api.example.com/v1"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              onChange={(e) => update({ baseURL: e.target.value })}
            />
          </Field>

          <Field label="模型" error={errors.model} hint="请求中发送的模型 ID。可选择建议项或输入任意 ID。">
            <input
              className="input input-mono"
              list="providers-model-options"
              value={form.model}
              placeholder="例如 gpt-4.1-mini"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              onChange={(e) => update({ model: e.target.value })}
            />
            <datalist id="providers-model-options">
              {modelSuggestions.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </Field>
          {modelSuggestions.length > 0 && (
            <div className="providers-model-chips" aria-label="模型建议">
              {modelSuggestions.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={cx("providers-model-chip", form.model === m && "active")}
                  onClick={() => update({ model: m })}
                >
                  {m}
                </button>
              ))}
            </div>
          )}

          <Field
            label="API 密钥"
            extra={<span className={cx("providers-key-state", (provider?.credentialSet || provider?.hasKey || form.keyless) && "ok")}>{keyStateLabel}</span>}
            hint={
              form.keyless
                ? "无需密钥的本地端点不需要填写。"
                : provider?.credentialSet
                  ? "存储在 credentials.json 中 — 留空则保留现有密钥。"
                  : "以受限权限存储在 credentials.json 中。保存后不会再显示。"
            }
          >
            <div className="providers-key-wrap">
              <input
                className="input input-mono providers-key-input"
                type={form.showKey ? "text" : "password"}
                value={form.apiKey}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder={
                  provider?.credentialSet
                    ? "已存储在 credentials.json — 留空则保留"
                    : form.keyless
                      ? "无需填写"
                      : "粘贴 API 密钥"
                }
                onChange={(e) => update({ apiKey: e.target.value })}
              />
              <button
                type="button"
                className="icon-btn sm providers-key-toggle"
                aria-label={form.showKey ? "隐藏 API 密钥" : "显示 API 密钥"}
                title={form.showKey ? "隐藏 API 密钥" : "显示 API 密钥"}
                onClick={() => update({ showKey: !form.showKey })}
              >
                {form.showKey ? <EyeOff /> : <Eye />}
              </button>
            </div>
          </Field>

          <div className="providers-form-grid">
            <Field label="API 密钥环境变量" hint="可选。当 credentials.json 中未存储密钥时使用。">
              <input
                className="input input-mono"
                value={form.apiKeyEnv}
                placeholder="例如 OPENAI_API_KEY"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                onChange={(e) => update({ apiKeyEnv: e.target.value })}
              />
            </Field>
            <Field label="推理强度" hint="默认由模型自行决定。">
              <select
                className="select"
                value={form.reasoningEffort}
                onChange={(e) => update({ reasoningEffort: e.target.value })}
              >
                {EFFORTS.map((x) => (
                  <option key={x.value} value={x.value}>
                    {x.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="providers-form-grid">
            <Field label="上下文窗口" hint="模型接受的最大上下文 token 数。">
              <NumberInput
                value={toNum(form.contextWindow)}
                min={1000}
                step={1000}
                placeholder="128000"
                onChange={(n) => update({ contextWindow: String(Math.max(0, Math.round(n))) })}
              />
            </Field>
            <Field label="最大输出 token 数" hint="每次模型响应的上限。">
              <NumberInput
                value={toNum(form.maxTokens)}
                min={1}
                step={1000}
                placeholder="32768"
                onChange={(n) => update({ maxTokens: String(Math.max(0, Math.round(n))) })}
              />
            </Field>
          </div>

          <div className={cx("providers-advanced", form.advanced && "open")}>
            <button
              type="button"
              className="providers-advanced-toggle"
              aria-expanded={form.advanced}
              onClick={() => update({ advanced: !form.advanced })}
            >
              <ChevronDown className="providers-advanced-chevron" />
              <span>高级选项</span>
              <span className="providers-advanced-summary">思考预算 · 价格 · 无需密钥 · 默认</span>
            </button>
            {form.advanced && (
              <div className="providers-advanced-body">
                <Field label="思考预算（token 数）" hint="可选，用于限制扩展推理模型的思考量。0 表示使用模型默认值。">
                  <NumberInput
                    value={toNum(form.thinkingBudget)}
                    min={0}
                    step={1024}
                    placeholder="0"
                    onChange={(n) => update({ thinkingBudget: String(Math.max(0, Math.round(n))) })}
                  />
                </Field>
                <div className="providers-prices">
                  <div className="providers-prices-title">
                    价格 <span>每百万 token 的美元价格 — 用于费用估算</span>
                  </div>
                  <div className="providers-prices-grid">
                    <Field label="输入">
                      <NumberInput
                        value={toNum(form.priceInput)}
                        min={0}
                        step={0.01}
                        placeholder="0.00"
                        onChange={(n) => update({ priceInput: String(Math.max(0, n)) })}
                      />
                    </Field>
                    <Field label="输出">
                      <NumberInput
                        value={toNum(form.priceOutput)}
                        min={0}
                        step={0.01}
                        placeholder="0.00"
                        onChange={(n) => update({ priceOutput: String(Math.max(0, n)) })}
                      />
                    </Field>
                    <Field label="缓存读取">
                      <NumberInput
                        value={toNum(form.priceCacheRead)}
                        min={0}
                        step={0.01}
                        placeholder="0.00"
                        onChange={(n) => update({ priceCacheRead: String(Math.max(0, n)) })}
                      />
                    </Field>
                    <Field label="缓存写入">
                      <NumberInput
                        value={toNum(form.priceCacheWrite)}
                        min={0}
                        step={0.01}
                        placeholder="0.00"
                        onChange={(n) => update({ priceCacheWrite: String(Math.max(0, n)) })}
                      />
                    </Field>
                  </div>
                </div>
                <div className="providers-checks">
                  <label className="providers-check">
                    <input
                      type="checkbox"
                      className="checkbox"
                      checked={form.keyless}
                      onChange={(e) => update({ keyless: e.target.checked })}
                    />
                    <span className="providers-check-text">
                      <strong>无需密钥的本地端点（无需 API 密钥）</strong>
                      <span>对 Ollama 或 LM Studio 等本地服务器跳过 API 密钥检查（仅限 OpenAI 适配器）。</span>
                    </span>
                  </label>
                  <label className={cx("providers-check", alreadyDefault && "disabled")}>
                    <input
                      type="checkbox"
                      className="checkbox"
                      checked={form.makeDefault}
                      disabled={alreadyDefault}
                      onChange={(e) => update({ makeDefault: e.target.checked })}
                    />
                    <span className="providers-check-text">
                      <strong>设为默认</strong>
                      <span>{alreadyDefault ? "这已经是默认提供商。" : "将此提供商用于新会话和 CLI 运行。"}</span>
                    </span>
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>

        {testResult && (
          <div className={cx("providers-test-banner", testResult.ok ? "ok" : "fail")} role="status">
            {testResult.ok ? <CheckCircle2 /> : <XCircle />}
            <div className="providers-test-text">
              <strong>
                {testResult.ok ? `已连接，耗时 ${formatDuration(testResult.latencyMs ?? 0) || "0ms"}` : "连接失败"}
              </strong>
              <span>
                {testResult.message || (testResult.ok ? "提供商响应成功。" : "提供商未能成功响应。")}
                {testResult.status > 0 ? ` · HTTP ${testResult.status}` : ""}
              </span>
              {(testResult.endpoint || testResult.model) && (
                <span className="providers-test-meta mono">
                  {testResult.endpoint}
                  {testResult.endpoint && testResult.model ? " · " : ""}
                  {testResult.model}
                </span>
              )}
            </div>
            <IconButton label="关闭测试结果" size="sm" onClick={() => setTestResult(null)}>
              <X />
            </IconButton>
          </div>
        )}

        <footer className="providers-dialog-foot">
          <div className="providers-dialog-foot-note">
            <Info />
            <span>保存会重启工作区服务器；正在运行的轮次可能会被中断。</span>
          </div>
          <div className="providers-dialog-foot-actions">
            <Button variant="ghost" onClick={onClose} disabled={saving || testing}>
              取消
            </Button>
            <Button onClick={() => void runTest()} disabled={saving || testing}>
              {testing ? <Spinner /> : <Zap />} 测试连接
            </Button>
            <Button variant="primary" onClick={() => void save()} disabled={saving || testing}>
              {saving ? <Spinner /> : <Check />} {mode === "edit" ? "保存更改" : "添加提供商"}
            </Button>
          </div>
        </footer>
      </div>
    </div>,
    target,
  );
}

/* ----------------------------------------------------------------- skeleton */

function ProvidersSkeleton() {
  return (
    <div className="providers-skeleton" aria-label="正在加载提供商">
      <div className="providers-skel-head">
        <Skeleton width={170} height={14} />
        <Skeleton width={110} height={28} radius={9} />
      </div>
      <div className="card providers-list">
        {[0, 1, 2].map((i) => (
          <div key={i} className="providers-skel-row">
            <Skeleton width={36} height={36} radius={11} />
            <div className="providers-skel-lines">
              <Skeleton width="36%" height={12} />
              <Skeleton width="58%" height={10} />
              <Skeleton width="46%" height={10} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------- tab */

export function ProvidersTab({ onDataChanged }: { onDataChanged: () => void }) {
  const [state, setState] = useState<ProvidersState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ mode: "add" | "edit"; provider?: ProviderView } | null>(null);
  const reqSeq = useRef(0);

  const load = useCallback(async (silent = false) => {
    const seq = ++reqSeq.current;
    if (!silent) setLoading(true);
    try {
      const raw = await call("Providers");
      if (seq !== reqSeq.current) return;
      setState(normalizeState(raw));
      setLoadError(null);
    } catch (e) {
      if (seq !== reqSeq.current) return;
      setLoadError(errMessage(e, "无法加载提供商"));
      if (!silent) toastError(e, "无法加载提供商");
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setDefault = async (p: ProviderView) => {
    if (busyAction) return;
    setBusyAction(`default:${p.id}`);
    try {
      const next = await call("SetDefaultProvider", p.id);
      setState(normalizeState(next));
      toast(`${p.displayName} 现在是默认提供商`, "success");
      onDataChanged();
    } catch (e) {
      toastError(e, "无法设置默认提供商");
    } finally {
      setBusyAction(null);
    }
  };

  const remove = async (p: ProviderView) => {
    if (busyAction) return;
    const parts = [
      `这将移除提供商配置“${p.id}”，并从 credentials.json 中删除其存储的所有 API 密钥。`,
    ];
    if (p.isDefault) parts.push("它是当前的默认提供商；系统会自动选择另一个已配置的提供商。");
    if (p.builtin) parts.push("内置默认项将重新出现，但不保留您的自定义设置。");
    const ok = await confirmAction({
      title: `移除 ${p.displayName}？`,
      message: parts.join(" "),
      confirmLabel: "移除提供商",
      danger: true,
    });
    if (!ok) return;
    setBusyAction(`remove:${p.id}`);
    try {
      const next = await call("SaveProvider", { id: p.id, remove: true });
      setState(normalizeState(next));
      toast(`已移除 ${p.displayName}`, "success");
      onDataChanged();
    } catch (e) {
      toastError(e, "无法移除提供商");
    } finally {
      setBusyAction(null);
    }
  };

  const revealConfig = async () => {
    if (busyAction) return;
    setBusyAction("reveal");
    try {
      await call("RevealMoteConfig");
    } catch (e) {
      toastError(e, "无法打开配置文件夹");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaved = (next: ProvidersState) => {
    setState(normalizeState(next));
    setEditor(null);
    onDataChanged();
  };

  if (loading && !state) return <ProvidersSkeleton />;

  if (loadError && !state) {
    return (
      <div className="providers-error">
        <Hint tone="danger">{loadError}</Hint>
        <Button onClick={() => void load()}>
          <RefreshCw /> 重试
        </Button>
      </div>
    );
  }

  const providers = state?.providers ?? [];
  const builtins = state?.builtins ?? FALLBACK_BUILTINS;
  const configuredCount = providers.filter((p) => p.configured).length;
  const defaultProvider = providers.find((p) => p.isDefault) ?? providers.find((p) => p.id === state?.default);

  return (
    <>
      {loadError && state && <Hint tone="warn">无法刷新提供商：{loadError}</Hint>}

      <div className="providers-toolbar">
        <div className="providers-toolbar-info">
          <span className="providers-count">
            {providers.length} 个提供商
          </span>
          <span className="providers-dot">·</span>
          <span className="providers-count-sub">
            {configuredCount} 个已就绪{defaultProvider ? ` · 默认：${defaultProvider.displayName}` : ""}
          </span>
        </div>
        <div className="providers-toolbar-actions">
          <IconButton label="重新加载提供商" onClick={() => void load(true)} disabled={loading || !!busyAction}>
            <RefreshCw className={cx(loading && "providers-spin")} />
          </IconButton>
          <Button variant="primary" size="sm" onClick={() => setEditor({ mode: "add" })}>
            <Plus /> 添加提供商
          </Button>
        </div>
      </div>

      {providers.length === 0 ? (
        <div className="card providers-empty">
          <EmptyState
            icon={<Cpu />}
            title="尚未配置提供商"
            description="添加 DeepSeek、OpenAI、Anthropic 或本地 OpenAI 兼容端点，即可开始使用 Mote。"
            action={
              <Button variant="primary" onClick={() => setEditor({ mode: "add" })}>
                <Plus /> 添加提供商
              </Button>
            }
          />
        </div>
      ) : (
        <div className="card providers-list">
          {providers.map((p) => {
            const st = providerStatus(p);
            const ks = keyStatus(p);
            return (
              <div key={p.id} className={cx("providers-row", p.isDefault && "is-default")} data-tone={providerTone(p)}>
                <div className="providers-avatar" aria-hidden="true">
                  <span>{monogram(p.displayName, p.id)}</span>
                </div>
                <div className="providers-row-main">
                  <div className="providers-row-title">
                    <span className="providers-name">{p.displayName}</span>
                    {p.isDefault && (
                      <span className="badge badge-accent">
                        <Star size={10} /> 默认
                      </span>
                    )}
                    <span className={cx("badge", st.cls)}>{st.label}</span>
                    <span className="badge badge-plain providers-kind">{kindLabel(p.kind)}</span>
                    {p.builtin && <span className="badge badge-plain">内置</span>}
                  </div>
                  <div className="providers-row-meta">
                    <span className="providers-meta-id mono">{p.id}</span>
                    <span className="providers-meta-sep">·</span>
                    <span className="providers-meta-model mono" title={p.model || undefined}>
                      {p.model || "无模型"}
                    </span>
                    {p.reasoningEffort && (
                      <span className="providers-chip" title="推理强度">
                        <Zap size={10} /> {p.reasoningEffort}
                      </span>
                    )}
                    {p.contextWindow > 0 && (
                      <span className="providers-chip" title={`上下文窗口 ${p.contextWindow.toLocaleString()} tokens`}>
                        {formatNumber(p.contextWindow)} 上下文
                      </span>
                    )}
                  </div>
                  <div className="providers-row-sub">
                    <span className="providers-url mono" title={p.baseURL || undefined}>
                      {p.baseURL || "无基础 URL"}
                    </span>
                    <span className={cx("providers-key", ks.ok && "ok")} title={ks.tip}>
                      <KeyRound />
                      {ks.label}
                    </span>
                  </div>
                </div>
                <div className="providers-row-actions">
                  {!p.isDefault && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="providers-setdefault"
                      onClick={() => void setDefault(p)}
                      disabled={!!busyAction}
                      title="将此提供商设为新会话的默认提供商"
                    >
                      {busyAction === `default:${p.id}` ? <Spinner /> : <Star />} 设为默认
                    </Button>
                  )}
                  <IconButton
                    label={`编辑 ${p.displayName}`}
                    onClick={() => setEditor({ mode: "edit", provider: p })}
                    disabled={!!busyAction}
                  >
                    <Pencil />
                  </IconButton>
                  <IconButton
                    label={`移除 ${p.displayName}`}
                    danger
                    onClick={() => void remove(p)}
                    disabled={!!busyAction}
                  >
                    {busyAction === `remove:${p.id}` ? <Spinner /> : <Trash2 />}
                  </IconButton>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <SettingsSection
        title="配置文件"
        description="提供商配置保存在 config.json 中。API 密钥单独保存在 credentials.json 中（权限 0600），保存后不会再显示。"
      >
        <div className="card settings-path-list providers-paths">
          <PathRow label="配置文件" path={state?.configPath ?? ""} icon={<FileJson />} />
          <PathRow label="凭据文件" path={state?.credentialsPath ?? ""} icon={<KeyRound />} />
        </div>
        <div className="providers-paths-actions">
          <Button size="sm" onClick={() => void revealConfig()} disabled={busyAction === "reveal"}>
            {busyAction === "reveal" ? <Spinner /> : <FolderOpen />} 打开配置文件夹
          </Button>
          <span className="providers-paths-note">
            更改提供商会重启工作区服务器；正在运行的轮次可能会被中断。
          </span>
        </div>
      </SettingsSection>

      {editor && (
        <ProviderEditor
          key={`${editor.mode}:${editor.provider?.id ?? "new"}`}
          mode={editor.mode}
          provider={editor.provider}
          builtins={builtins}
          existing={providers}
          onClose={() => setEditor(null)}
          onSaved={handleSaved}
        />
      )}
    </>
  );
}
