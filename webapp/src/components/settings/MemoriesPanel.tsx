import { useCallback, useEffect, useState } from "react";
import type { JSX } from "react";
import { Brain, FolderGit2, Globe, Pencil, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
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
  { value: 3, label: "高（关键约定 / 核心网址）" },
  { value: 2, label: "中（常用偏好 / 习惯）" },
  { value: 1, label: "低（补充说明）" },
];

const CATEGORY_OPTIONS = [
  { value: "workflow", label: "工作流程 / 约定" },
  { value: "fact", label: "架构 / 基础信息" },
  { value: "url", label: "常用网址" },
  { value: "preference", label: "个人偏好" },
];

function importanceMeta(imp?: number): { label: string; cls: string } {
  if ((imp ?? 2) >= 3) return { label: "高重要度", cls: "badge-accent" };
  if (imp === 1) return { label: "低重要度", cls: "badge-plain" };
  return { label: "中重要度", cls: "badge-plain" };
}

function categoryLabel(cat?: string): string {
  return CATEGORY_OPTIONS.find((c) => c.value === cat)?.label ?? "架构 / 基础信息";
}

type MemoryScope = "project" | "user";

export function MemoriesPanel({ dir }: { dir: string }): JSX.Element {
  const hasProject = Boolean(dir && dir.trim());
  const [scope, setScope] = useState<MemoryScope>(hasProject ? "project" : "user");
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

  const activeScope: MemoryScope = hasProject ? scope : "user";

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const list =
          activeScope === "project" && hasProject
            ? await call("ProjectMemories", dir)
            : await call("Memories");
        setMemories(Array.isArray(list) ? list : []);
        setError(null);
      } catch (e) {
        const msg = errMessage(e, "无法加载记忆");
        setError(msg);
        if (!silent) toastError(e, msg);
      } finally {
        setLoading(false);
      }
    },
    [activeScope, dir, hasProject],
  );

  useEffect(() => {
    setEditing(null);
    setMemories(null);
    void load();
  }, [load]);

  const save = async () => {
    if (!editing || saving) return;
    const text = editing.text.trim();
    if (!text) return;
    setSaving(true);
    try {
      const payload = {
        id: editing.id || "",
        text,
        category: editing.category,
        importance: editing.importance,
        enabled: editing.enabled,
        source: editing.source,
      };
      if (activeScope === "project" && hasProject) {
        await call("SaveProjectMemory", dir, payload);
      } else {
        await call("SaveMemory", payload);
      }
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
      if (activeScope === "project" && hasProject) {
        await call("SaveProjectMemory", dir, { ...mem, enabled: !mem.enabled });
      } else {
        await call("SaveMemory", { ...mem, enabled: !mem.enabled });
      }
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
      if (activeScope === "project" && hasProject) {
        await call("DeleteProjectMemory", dir, mem.id);
      } else {
        await call("DeleteMemory", mem.id);
      }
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
          双层记忆按重要度动态注入每轮对话：<strong>项目记忆</strong>按 Git 主仓根隔离（同仓库多 Worktree 自动共享且不污染工作区 Git），<strong>全局记忆</strong>跨所有项目记住你的通用偏好与常用网址。
        </p>
        <div className="sp-toolbar-actions">
          {hasProject && (
            <div className="segmented" role="tablist" aria-label="记忆作用域">
              <Button
                variant={activeScope === "project" ? "primary" : "ghost"}
                onClick={() => setScope("project")}
              >
                <FolderGit2 /> 当前项目
              </Button>
              <Button
                variant={activeScope === "user" ? "primary" : "ghost"}
                onClick={() => setScope("user")}
              >
                <Globe /> 全局个人
              </Button>
            </div>
          )}
          <Button variant="ghost" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={loading ? "sp-spin" : undefined} /> 刷新
          </Button>
          <Button
            variant="primary"
            onClick={() =>
              setEditing({
                text: "",
                category: activeScope === "project" ? "workflow" : "url",
                importance: 3,
                enabled: true,
              })
            }
          >
            <Plus /> 新建记忆
          </Button>
        </div>
      </div>

      <Hint tone="accent">
        {activeScope === "project"
          ? "当前项目记忆保存在 ~/.config/mote/projects/<project-key>/memories.json 中，仅对本仓库及其 Git Worktree 生效，不会弄脏仓库 git status。"
          : "全局个人记忆保存在 ~/.config/mote/memories.json 中，对所有工作区实时生效。系统会自动拒绝密码、Token 或验证码等敏感凭据。"}
      </Hint>

      {editing && (
        <div className="sp-card memory-editor-card">
          <div className="sp-card-head">
            <div className="sp-card-icon accent">
              <Brain />
            </div>
            <div className="sp-card-titles">
              <div className="sp-card-title">
                {editing.id ? "编辑" : "新建"}
                {activeScope === "project" ? "项目记忆" : "全局记忆"}
              </div>
              <div className="sp-card-desc">用简洁、可执行的自然语言记录跨会话长期有效的约定或事实。</div>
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
            placeholder={
              activeScope === "project"
                ? "例如：沙箱测试需附带 MOTE_REQUIRE_NATIVE=1；前端构建执行 npm run build --prefix webapp…"
                : "例如：公司邮箱地址：https://mail.company.com；回答使用简体中文…"
            }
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
            title={activeScope === "project" ? "当前项目尚无记忆" : "尚无全局个人记忆"}
            description={
              activeScope === "project"
                ? "记录当前仓库专属的构建测试命令、模块架构事实或历史踩坑，仅在本项目生效。"
                : "添加跨项目通用的编码偏好、常用系统网址或工作习惯，在所有工作区自动生效。"
            }
            action={
              <Button
                variant="primary"
                onClick={() =>
                  setEditing({
                    text: "",
                    category: activeScope === "project" ? "workflow" : "url",
                    importance: 3,
                    enabled: true,
                  })
                }
              >
                <Plus /> 新建记忆
              </Button>
            }
          />
        </div>
      ) : (
        <>
          <div className="memory-summary">
            {activeScope === "project" ? "当前项目" : "全局个人"} · 共 {list.length} 条 · 已启用 {activeCount} 条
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
                      <span className="badge badge-plain">{activeScope === "project" ? "项目专属" : "全局个人"}</span>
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
                      label="启用记忆"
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
