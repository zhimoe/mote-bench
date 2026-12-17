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

export function MemoriesPanel({ dir: _dir }: { dir: string }): JSX.Element {
  const [memories, setMemories] = useState<Memory[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id?: string; text: string; enabled: boolean } | null>(null);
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
      await call("SaveMemory", { id: editing.id || "", text, enabled: editing.enabled });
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
          记忆会以受管区块写入全局规则文件并注入 Mote 的系统提示，让偏好与约定在之后的所有会话中持续生效。
        </p>
        <div className="sp-toolbar-actions">
          <Button variant="ghost" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={loading ? "sp-spin" : undefined} /> 刷新
          </Button>
          <Button variant="primary" onClick={() => setEditing({ text: "", enabled: true })}>
            <Plus /> 新建记忆
          </Button>
        </div>
      </div>

      <Hint tone="accent">
        记忆仅追加到全局 AGENTS.md 的受管区块中，不会改动你在“规则”页手动编辑的内容；修改后活动工作区会重新加载。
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
            placeholder="例如：提交前总是运行 go test ./...；回答使用简体中文…"
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
          />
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
              <Button variant="primary" onClick={() => setEditing({ text: "", enabled: true })}>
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
            {list.map((mem) => (
              <article key={mem.id} className={cx("sp-card memory-card", !mem.enabled && "is-disabled")}>
                <div className="memory-card-main">
                  <div className="memory-card-text selectable">{mem.text}</div>
                  <div className="memory-card-meta">
                    <span className={cx("badge", mem.enabled ? "badge-green" : "badge-plain")}>
                      {mem.enabled ? "已启用" : "已停用"}
                    </span>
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
                    onClick={() => setEditing({ id: mem.id, text: mem.text, enabled: mem.enabled })}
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
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export default MemoriesPanel;
