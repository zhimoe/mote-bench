import { useCallback, useEffect, useState } from "react";
import type { JSX } from "react";
import { Brain, Check, Pencil, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { call } from "../../bridge";
import { cx, relativeTime } from "../../lib/format";
import type { Memory } from "../../types";
import {
  Button,
  EmptyState,
  Hint,
  IconButton,
  Spinner,
  Toggle,
  confirmAction,
  toast,
  toastError,
} from "../ui";

function errMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (error && typeof error === "object" && "message" in error) {
    const m = String((error as { message?: unknown }).message ?? "").trim();
    if (m) return m;
  }
  return fallback;
}

const IMPORTANCE_OPTIONS = [
  { value: 3, label: "高（核心网址 / 常用系统）" },
  { value: 2, label: "中（常用偏好 / 习惯）" },
  { value: 1, label: "低（补充说明）" },
];

const CATEGORY_OPTIONS = [
  { value: "url", label: "常用网址" },
  { value: "preference", label: "个人偏好" },
  { value: "workflow", label: "工作流程" },
  { value: "fact", label: "基础信息" },
];

function importanceMeta(imp?: number): { label: string; cls: string } {
  if ((imp ?? 2) >= 3) return { label: "高重要度", cls: "badge-accent" };
  if (imp === 1) return { label: "低重要度", cls: "badge-plain" };
  return { label: "中重要度", cls: "badge-plain" };
}

function categoryLabel(cat?: string): string {
  return CATEGORY_OPTIONS.find((c) => c.value === cat)?.label ?? "基础信息";
}

export function MemoriesPanel({ dir: _dir }: { dir: string }): JSX.Element {
  const [memories, setMemories] = useState<Memory[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{
    id?: string;
    text: string;
    category: string;
    importance: number;
    enabled: boolean;
    source?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const list = await call("Memories");
      setMemories(Array.isArray(list) ? list : []);
      setError(null);
    } catch (e) {
      const msg = errMessage(e, "无法加载记忆");
      setError(msg);
      if (!silent) toastError(e, msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!editing || saving) return;
    const text = editing.text.trim();
    if (!text) return;
    setSaving(true);
    try {
      await call("SaveMemory", {
        id: editing.id || "",
        text,
        category: editing.category,
        importance: editing.importance,
        enabled: editing.enabled,
        source: editing.source,
      });
      toast(editing.id ? "记忆已更新" : "记忆已添加", "success");
      setEditing(null);
      await load(true);
    } catch (e) {
      toastError(e, "无法保存记忆");
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (mem: Memory) => {
    if (busy) return;
    setBusy(`toggle:${mem.id}`);
    try {
      await call("SaveMemory", { ...mem, enabled: !mem.enabled });
      await load(true);
    } catch (e) {
      toastError(e, "无法更新记忆");
    } finally {
      setBusy(null);
    }
  };

  const remove = async (mem: Memory) => {
    if (busy) return;
    const ok = await confirmAction({
      title: "删除这条记忆？",
      message: mem.text.length > 80 ? `${mem.text.slice(0, 80)}…` : mem.text,
      confirmLabel: "删除记忆",
      danger: true,
    });
    if (!ok) return;
    setBusy(`delete:${mem.id}`);
    try {
      await call("DeleteMemory", mem.id);
      toast("记忆已删除", "success");
      await load(true);
    } catch (e) {
      toastError(e, "无法删除记忆");
    } finally {
      setBusy(null);
    }
  };

  const list = memories ?? [];
  const activeCount = list.filter((m) => m.enabled).length;

  return (
    <div className="sp-panel memories-panel">
      <div className="sp-toolbar">
        <p className="sp-toolbar-desc">
          极简个人记忆按重要度排序并实时注入每轮对话。Mote 也会在对话中自动记住你提到的常用邮箱、OA 网址与偏好，新开会话无需重复说明。
        </p>
        <div className="sp-toolbar-actions">
          <Button variant="ghost" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={loading ? "sp-spin" : undefined} /> 刷新
          </Button>
          <Button
            variant="primary"
            onClick={() => setEditing({ text: "", category: "url", importance: 3, enabled: true })}
          >
            <Plus /> 新建记忆
          </Button>
        </div>
      </div>

      <Hint tone="accent">
        记忆保存在全局 memories.json 中并按重要度实时生效（无需重启工作区）。系统会拒绝保存密码、Token 或验证码等敏感凭据。
      </Hint>

      {editing && (
        <div className="sp-card memory-editor-card">
          <div className="sp-card-head">
            <div className="sp-card-icon accent">
              <Brain />
            </div>
            <div className="sp-card-titles">
              <div className="sp-card-title">{editing.id ? "编辑记忆" : "新建记忆"}</div>
              <div className="sp-card-desc">用简洁、可执行的自然语言描述你将来的期望行为。</div>
            </div>
            <IconButton label="取消" onClick={() => !saving && setEditing(null)}>
              <X />
            </IconButton>
          </div>
          <textarea
            className="textarea memory-input"
            rows={3}
            autoFocus
            value={editing.text}
            placeholder="例如：公司邮箱地址：https://mail.company.com；回答使用简体中文…"
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
          />
          <div className="ext-form-grid" style={{ marginTop: 10 }}>
            <label className="sp-field">
              <span className="sp-field-label">重要度</span>
              <select
                className="select"
                value={editing.importance}
                onChange={(e) => setEditing({ ...editing, importance: Number(e.target.value) })}
              >
                {IMPORTANCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="sp-field">
              <span className="sp-field-label">分类</span>
              <select
                className="select"
                value={editing.category}
                onChange={(e) => setEditing({ ...editing, category: e.target.value })}
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="memory-editor-foot">
            <div className="sp-toggle-row memory-enable-row">
              <div className="sp-toggle-text">
                <span className="sp-toggle-label">启用</span>
                <span className="sp-toggle-hint">停用后保留文本但不再注入提示词。</span>
              </div>
              <Toggle checked={editing.enabled} onChange={(next) => setEditing({ ...editing, enabled: next })} label="启用记忆" />
            </div>
            <div className="memory-editor-actions">
              <Button variant="ghost" disabled={saving} onClick={() => setEditing(null)}>
                取消
              </Button>
              <Button variant="primary" disabled={saving || !editing.text.trim()} onClick={() => void save()}>
                {saving ? <Spinner /> : <Save />} 保存记忆
              </Button>
            </div>
          </div>
        </div>
      )}

      {loading && !memories ? (
        <div className="sp-loading">
          <Spinner /> 正在加载记忆…
        </div>
      ) : error && !memories ? (
        <Hint tone="danger">{error}</Hint>
      ) : list.length === 0 ? (
        <div className="sp-card">
          <EmptyState
            icon={<Brain />}
            title="尚无记忆"
            description="添加你的编码偏好、项目约定或常用流程，Mote 会在之后的会话中自动遵循。"
            action={
              <Button
                variant="primary"
                onClick={() => setEditing({ text: "", category: "url", importance: 3, enabled: true })}
              >
                <Plus /> 新建记忆
              </Button>
            }
          />
        </div>
      ) : (
        <>
          <div className="memory-summary">
            共 {list.length} 条 · 已启用 {activeCount} 条
          </div>
          <div className="memory-list">
            {list.map((mem) => {
              const imp = importanceMeta(mem.importance);
              return (
              <article key={mem.id} className={cx("sp-card memory-card", !mem.enabled && "is-disabled")}>
                <div className="memory-card-main">
                  <div className="memory-card-text selectable">{mem.text}</div>
                  <div className="memory-card-meta">
                    <span className={cx("badge", mem.enabled ? "badge-green" : "badge-plain")}>
                      {mem.enabled ? "已启用" : "已停用"}
                    </span>
                    <span className={cx("badge", imp.cls)}>{imp.label}</span>
                    <span className="badge badge-plain">{categoryLabel(mem.category)}</span>
                    {mem.source === "agent" ? <span className="badge badge-plain">自动记忆</span> : null}
                    {mem.updatedAt ? <span>{relativeTime(mem.updatedAt)}</span> : null}
                  </div>
                </div>
                <div className="memory-card-actions">
                  <Toggle
                    checked={mem.enabled}
                    onChange={() => void toggle(mem)}
                    label={`启用记忆`}
                    disabled={Boolean(busy)}
                  />
                  <IconButton
                    label="编辑记忆"
                    disabled={Boolean(busy)}
                    onClick={() =>
                      setEditing({
                        id: mem.id,
                        text: mem.text,
                        category: mem.category || "fact",
                        importance: mem.importance || 2,
                        enabled: mem.enabled,
                        source: mem.source,
                      })
                    }
                  >
                    <Pencil />
                  </IconButton>
                  <IconButton
                    label="删除记忆"
                    danger
                    disabled={Boolean(busy)}
                    onClick={() => void remove(mem)}
                  >
                    {busy === `delete:${mem.id}` ? <Spinner /> : <Trash2 />}
                  </IconButton>
                </div>
              </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export default MemoriesPanel;
