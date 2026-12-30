import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ClipboardList,
  Flame,
  FolderLock,
  Gauge,
  ListChecks,
  Lock,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Zap,
} from "lucide-react";
import { call } from "../../bridge";
import type { RuntimeSettings } from "../../types";
import { cx } from "../../lib/format";
import { Button, Field, Hint, Spinner, toast, toastError } from "../ui";
import { NumberInput, SettingsSection, Skeleton, ToggleRow, errMessage } from "./shared";

/* --------------------------------------------------------------- defaults */

const DEFAULT_SETTINGS: RuntimeSettings = {
  defaultProvider: "deepseek",
  permissionsMode: "auto",
  allow: [],
  ask: [],
  deny: [],
  protectedPaths: [],
  allowPrivateNet: true,
  sandboxMode: "workspace-write",
  sandboxRequire: true,
  sandboxNoNetwork: false,
  writeRoots: [],
  maxTurns: 50,
  turnTimeoutSec: 600,
  maxCostUsd: 0,
  compactThreshold: 100000,
  maxParallelAgents: 4,
  maxSubagentDepth: 2,
  maxParallelTools: 4,
  showThoughts: true,
  webFetchEnabled: true,
  webSearchProvider: "duckduckgo",
  webBrowserEnabled: true,
  webBrowserMaxSessions: 8,
  webBrowserBinary: "agent-browser",
  webBrowserHeaded: true,
  webBrowserPersistProfile: true,
  webBrowserProfileDir: "",
  webBrowserAutoConnect: false,
  webBrowserCdp: "",
  pluginsEnabled: true,
};

const PERMISSION_MODES = ["auto", "plan", "yolo"];
const SANDBOX_MODES = ["off", "read-only", "workspace-write"];

const PERM_MODE_CARDS: Array<{
  value: string;
  label: string;
  tone: string;
  icon: React.ReactNode;
  desc: string;
  tag?: string;
}> = [
  {
    value: "auto",
    label: "自动",
    tone: "accent",
    icon: <Zap />,
    desc: "自动批准读取、工作区写入与普通命令；敏感文件、凭据访问与破坏性命令仍会询问",
  },
  {
    value: "plan",
    label: "计划",
    tone: "green",
    icon: <ClipboardList />,
    desc: "只读规划与审查",
  },
  {
    value: "yolo",
    label: "YOLO",
    tone: "amber",
    icon: <Flame />,
    desc: "完全宿主访问：跳过常规审批与默认 OS 沙箱，放开工作区外及敏感路径；仍保留毁灭性系统抹除黑名单与显式拒绝 / 询问规则",
    tag: "谨慎",
  },
];

const SANDBOX_MODE_CARDS: Array<{
  value: string;
  label: string;
  icon: React.ReactNode;
  desc: string;
}> = [
  {
    value: "off",
    label: "关闭",
    icon: <ShieldOff />,
    desc: "命令直接在你的机器上运行，不进行操作系统隔离。",
  },
  {
    value: "workspace-write",
    label: "工作区写入",
    icon: <FolderLock />,
    desc: "仅允许写入工作区和额外的写入根目录。",
  },
  {
    value: "read-only",
    label: "只读",
    icon: <Lock />,
    desc: "命令可以读取文件，但绝不能修改文件。",
  },
];

/* ---------------------------------------------------------------- helpers */

function parseLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function normalizeSettings(raw: Partial<RuntimeSettings> | null | undefined): RuntimeSettings {
  const r = raw ?? {};
  const num = (v: unknown, fallback: number, min = -Infinity) =>
    typeof v === "number" && Number.isFinite(v) && v >= min ? v : fallback;
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  const str = (v: unknown, fallback: string) => (typeof v === "string" && v ? v : fallback);
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    defaultProvider: str(r.defaultProvider, DEFAULT_SETTINGS.defaultProvider),
    permissionsMode:
      typeof r.permissionsMode === "string" && PERMISSION_MODES.includes(r.permissionsMode) ? r.permissionsMode : "auto",
    allow: list(r.allow),
    ask: list(r.ask),
    deny: list(r.deny),
    protectedPaths: list(r.protectedPaths),
    allowPrivateNet: bool(r.allowPrivateNet, true),
    sandboxMode:
      typeof r.sandboxMode === "string" && SANDBOX_MODES.includes(r.sandboxMode) ? r.sandboxMode : "workspace-write",
    sandboxRequire: bool(r.sandboxRequire, true),
    sandboxNoNetwork: bool(r.sandboxNoNetwork, false),
    writeRoots: list(r.writeRoots),
    maxTurns: Math.round(num(r.maxTurns, 50, 1)),
    turnTimeoutSec: Math.round(num(r.turnTimeoutSec, 600, 1)),
    maxCostUsd: num(r.maxCostUsd, 0, 0),
    compactThreshold: Math.round(num(r.compactThreshold, 100000, 1)),
    maxParallelAgents: Math.round(num(r.maxParallelAgents, 4, 1)),
    maxSubagentDepth: Math.round(num(r.maxSubagentDepth, 2, 1)),
    maxParallelTools: Math.round(num(r.maxParallelTools, 4, 1)),
    showThoughts: bool(r.showThoughts, true),
    webFetchEnabled: bool(r.webFetchEnabled, true),
    webSearchProvider: str(r.webSearchProvider, "duckduckgo"),
    webBrowserEnabled: bool(r.webBrowserEnabled, true),
    webBrowserMaxSessions: r.webBrowserMaxSessions ?? 8,
    webBrowserBinary: typeof r.webBrowserBinary === "string" ? r.webBrowserBinary : "agent-browser",
    webBrowserHeaded: bool(r.webBrowserHeaded, true),
    webBrowserPersistProfile: bool(r.webBrowserPersistProfile, true),
    webBrowserProfileDir: typeof r.webBrowserProfileDir === "string" ? r.webBrowserProfileDir : "",
    webBrowserAutoConnect: bool(r.webBrowserAutoConnect, false),
    webBrowserCdp: typeof r.webBrowserCdp === "string" ? r.webBrowserCdp : "",
    pluginsEnabled: bool(r.pluginsEnabled, true),
  };
}

interface PermForm {
  settings: RuntimeSettings;
  allowText: string;
  askText: string;
  denyText: string;
  protectedText: string;
  writeRootsText: string;
}

function formFromSettings(s: RuntimeSettings): PermForm {
  return {
    settings: s,
    allowText: s.allow.join("\n"),
    askText: s.ask.join("\n"),
    denyText: s.deny.join("\n"),
    protectedText: s.protectedPaths.join("\n"),
    writeRootsText: s.writeRoots.join("\n"),
  };
}

function buildSettings(form: PermForm): RuntimeSettings {
  return {
    ...form.settings,
    allow: parseLines(form.allowText),
    ask: parseLines(form.askText),
    deny: parseLines(form.denyText),
    protectedPaths: parseLines(form.protectedText),
    writeRoots: parseLines(form.writeRootsText),
  };
}

/* -------------------------------------------------------------------- tab */

export function PermissionsTab({ onDataChanged }: { onDataChanged: () => void }) {
  const [form, setForm] = useState<PermForm | null>(null);
  const [baseline, setBaseline] = useState<PermForm | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const reqSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++reqSeq.current;
    setLoading(true);
    setLoadError(null);
    try {
      const raw = await call("ReadSettings");
      if (seq !== reqSeq.current) return;
      const f = formFromSettings(normalizeSettings(raw));
      setForm(f);
      setBaseline(f);
    } catch (e) {
      if (seq !== reqSeq.current) return;
      setLoadError(errMessage(e, "无法加载设置"));
      toastError(e, "无法加载设置");
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = (p: Partial<RuntimeSettings>) => {
    setForm((f) => (f ? { ...f, settings: { ...f.settings, ...p } } : f));
  };

  const patchText = (
    key: "allowText" | "askText" | "denyText" | "protectedText" | "writeRootsText",
    value: string,
  ) => {
    setForm((f) => (f ? { ...f, [key]: value } : f));
  };

  const dirty = useMemo(() => {
    if (!form || !baseline) return false;
    return JSON.stringify(buildSettings(form)) !== JSON.stringify(buildSettings(baseline));
  }, [form, baseline]);

  const discard = () => {
    if (!baseline || saving) return;
    setForm(baseline);
  };

  const save = async () => {
    if (!form || !baseline || saving) return;
    const next = buildSettings(form);
    setSaving(true);
    try {
      const saved = await call("SaveSettings", next);
      const merged = saved && typeof saved === "object" ? { ...next, ...(saved as Partial<RuntimeSettings>) } : next;
      const f = formFromSettings(normalizeSettings(merged));
      setForm(f);
      setBaseline(f);
      toast("设置已保存。工作区服务器已重启。", "success");
      onDataChanged();
    } catch (e) {
      toastError(e, "无法保存设置");
    } finally {
      setSaving(false);
    }
  };

  if (loading && !form) {
    return (
      <>
        <Skeleton width={190} height={14} />
        <div className="perm-skel-grid">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} height={78} radius={13} />
          ))}
        </div>
        <Skeleton height={190} radius={12} />
        <Skeleton height={170} radius={12} />
      </>
    );
  }

  if (loadError && !form) {
    return (
      <div className="providers-error">
        <Hint tone="danger">{loadError}</Hint>
        <Button onClick={() => void load()}>
          <RefreshCw /> 重试
        </Button>
      </div>
    );
  }

  if (!form) return null;

  const s = form.settings;
  const allowCount = parseLines(form.allowText).length;
  const askCount = parseLines(form.askText).length;
  const denyCount = parseLines(form.denyText).length;

  return (
    <>
      <SettingsSection
        title="权限模式"
        description="选择智能体在未经询问时可以执行的操作范围。拒绝规则和受保护路径始终生效。"
        icon={<ShieldCheck />}
      >
        <div className="perm-modes" role="radiogroup" aria-label="权限模式">
          {PERM_MODE_CARDS.map((m) => {
            const selected = s.permissionsMode === m.value;
            return (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={selected}
                data-tone={m.tone}
                className={cx("perm-mode-card", selected && "selected")}
                onClick={() => patch({ permissionsMode: m.value })}
              >
                <span className="perm-mode-icon">{m.icon}</span>
                <span className="perm-mode-text">
                  <span className="perm-mode-name">
                    {m.label}
                    {m.tag && <span className="perm-mode-tag">{m.tag}</span>}
                  </span>
                  <span className="perm-mode-desc">{m.desc}</span>
                </span>
                <span className="perm-mode-radio" aria-hidden="true">
                  {selected && <Check size={12} strokeWidth={3} />}
                </span>
              </button>
            );
          })}
        </div>
      </SettingsSection>

      <SettingsSection
        title="命令沙箱"
        description="在支持的情况下使用操作系统级沙箱隔离 Shell 命令和文件写入。"
        icon={<FolderLock />}
      >
        <div className="perm-sandbox-grid" role="radiogroup" aria-label="沙箱模式">
          {SANDBOX_MODE_CARDS.map((m) => {
            const selected = s.sandboxMode === m.value;
            return (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={selected}
                className={cx("perm-sbox", selected && "selected")}
                onClick={() => patch({ sandboxMode: m.value })}
              >
                <span className="perm-sbox-top">
                  <span className="perm-sbox-icon">{m.icon}</span>
                  <span className="perm-sbox-check" aria-hidden="true">
                    {selected && <Check size={11} strokeWidth={3} />}
                  </span>
                </span>
                <span className="perm-sbox-name">{m.label}</span>
                <span className="perm-sbox-desc">{m.desc}</span>
              </button>
            );
          })}
        </div>

        <div className="perm-card">
          <ToggleRow
            title="强制使用沙箱"
            description="当操作系统沙箱后端不可用时拒绝运行命令。"
            checked={s.sandboxRequire}
            onChange={(v) => patch({ sandboxRequire: v })}
            disabled={s.sandboxMode === "off"}
          />
          <ToggleRow
            title="禁止网络访问"
            description="沙箱中的命令无法访问网络。"
            checked={s.sandboxNoNetwork}
            onChange={(v) => patch({ sandboxNoNetwork: v })}
            disabled={s.sandboxMode === "off"}
          />
          <ToggleRow
            title="允许访问私有网络和浏览器"
            description="默认开启：智能体的浏览器工具以及访问 localhost / 私有网络 URL 需要它。处理不受信任的提示时可按需关闭。"
            checked={s.allowPrivateNet}
            onChange={(v) => patch({ allowPrivateNet: v })}
          />
          <div className="perm-card-section">
            <Field
              label="受保护路径"
              hint="工具永不修改这些路径。每行一个路径或 glob，可使用相对于工作区的路径或绝对路径。"
            >
              <textarea
                className="textarea input-mono perm-list-input"
                rows={4}
                value={form.protectedText}
                placeholder={".env\n.env.*\nsecrets/**"}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                onChange={(e) => patchText("protectedText", e.target.value)}
              />
            </Field>
            {s.sandboxMode === "workspace-write" && (
              <div className="perm-fade-in">
                <Field
                  label="额外写入根目录"
                  hint="命令可在工作区之外写入的额外目录。每行一个绝对路径。"
                >
                  <textarea
                    className="textarea input-mono perm-list-input"
                    rows={3}
                    value={form.writeRootsText}
                    placeholder={"/tmp/scratch"}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    onChange={(e) => patchText("writeRootsText", e.target.value)}
                  />
                </Field>
              </div>
            )}
          </div>
        </div>
      </SettingsSection>

      <SettingsSection
        title="审批规则"
        description="使用模式列表匹配工具调用。拒绝规则优先于允许和询问规则。"
        icon={<ListChecks />}
      >
        <div className="perm-rules-grid">
          <div className="perm-rule-col" data-tone="green">
            <div className="perm-rule-head">
              <span className="perm-rule-dot" />
              <span className="perm-rule-name">允许</span>
              <span className="perm-rule-count" title="规则">
                {allowCount}
              </span>
            </div>
            <textarea
              className="textarea input-mono perm-rule-input"
              aria-label="允许规则"
              rows={6}
              value={form.allowText}
              placeholder={"run_command(git status)\nread_file(src/**)"}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              onChange={(e) => patchText("allowText", e.target.value)}
            />
          </div>
          <div className="perm-rule-col" data-tone="amber">
            <div className="perm-rule-head">
              <span className="perm-rule-dot" />
              <span className="perm-rule-name">询问</span>
              <span className="perm-rule-count" title="规则">
                {askCount}
              </span>
            </div>
            <textarea
              className="textarea input-mono perm-rule-input"
              aria-label="询问规则"
              rows={6}
              value={form.askText}
              placeholder={"run_command(npm publish)"}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              onChange={(e) => patchText("askText", e.target.value)}
            />
          </div>
          <div className="perm-rule-col" data-tone="red">
            <div className="perm-rule-head">
              <span className="perm-rule-dot" />
              <span className="perm-rule-name">拒绝</span>
              <span className="perm-rule-count" title="规则">
                {denyCount}
              </span>
            </div>
            <textarea
              className="textarea input-mono perm-rule-input"
              aria-label="拒绝规则"
              rows={6}
              value={form.denyText}
              placeholder={"run_command(rm -rf *)\nwrite_file(.env*)"}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              onChange={(e) => patchText("denyText", e.target.value)}
            />
          </div>
        </div>
        <div className="perm-rules-hint">
          <span>每行一条规则。示例：</span>
          <code>run_command(git status)</code>
          <code>write_file(.env*)</code>
          <code>read_file(src/**)</code>
        </div>
      </SettingsSection>

      <SettingsSection
        title="智能体限制"
        description="自主运行的防护措施：轮次预算、超时、费用上限和并发数。"
        icon={<Gauge />}
      >
        <div className="perm-card">
          <div className="perm-card-section perm-limits-grid">
            <Field label="最大轮次" hint="单轮停止前的工具循环迭代次数。">
              <NumberInput
                value={s.maxTurns}
                min={1}
                step={1}
                onChange={(n) => patch({ maxTurns: Math.max(1, Math.round(n)) })}
              />
            </Field>
            <Field label="轮次超时（秒）" hint="单个轮次的最长实际耗时。">
              <NumberInput
                value={s.turnTimeoutSec}
                min={30}
                step={30}
                onChange={(n) => patch({ turnTimeoutSec: Math.max(1, Math.round(n)) })}
              />
            </Field>
            <Field label="每轮最大费用（美元）" hint="0 表示不限制费用。">
              <NumberInput
                value={s.maxCostUsd}
                min={0}
                step={0.5}
                onChange={(n) => patch({ maxCostUsd: Math.max(0, n) })}
              />
            </Field>
            <Field label="压缩阈值（tokens）" hint="上下文用量超过此 token 数时自动压缩。">
              <NumberInput
                value={s.compactThreshold}
                min={1000}
                step={1000}
                onChange={(n) => patch({ compactThreshold: Math.max(1000, Math.round(n)) })}
              />
            </Field>
            <Field label="并行智能体" hint="可同时运行的子智能体数量。">
              <NumberInput
                value={s.maxParallelAgents}
                min={1}
                step={1}
                onChange={(n) => patch({ maxParallelAgents: Math.max(1, Math.round(n)) })}
              />
            </Field>
            <Field label="子智能体深度" hint="子智能体的最大嵌套深度。">
              <NumberInput
                value={s.maxSubagentDepth}
                min={1}
                step={1}
                onChange={(n) => patch({ maxSubagentDepth: Math.max(1, Math.round(n)) })}
              />
            </Field>
            <Field label="并行工具" hint="每一步中并发执行的工具调用数。">
              <NumberInput
                value={s.maxParallelTools}
                min={1}
                step={1}
                onChange={(n) => patch({ maxParallelTools: Math.max(1, Math.round(n)) })}
              />
            </Field>
          </div>
          <ToggleRow
            title="显示思考过程"
            description="在对话视图中显示模型的推理轨迹。"
            checked={s.showThoughts}
            onChange={(v) => patch({ showThoughts: v })}
          />
        </div>
      </SettingsSection>

      <Hint tone="warn">
        保存后会应用到新的轮次并重启工作区服务器。正在运行的轮次可能会被中断。
      </Hint>

      <div className="perm-savebar">
        <div className={cx("perm-savebar-status", dirty && "dirty")}>
          <span className="perm-save-dot" />
          <span>{dirty ? "有未保存的更改" : "所有更改已保存"}</span>
        </div>
        <div className="perm-savebar-actions">
          <Button variant="ghost" size="sm" onClick={discard} disabled={!dirty || saving}>
            放弃
          </Button>
          <Button variant="primary" size="sm" onClick={() => void save()} disabled={!dirty || saving}>
            {saving ? <Spinner /> : <Check />} 保存更改
          </Button>
        </div>
      </div>
    </>
  );
}
