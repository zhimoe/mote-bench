import React, { useCallback, useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import {
  AlertCircle,
  Check,
  ChevronRight,
  ChevronsDownUp,
  Code2,
  File,
  FileArchive,
  FileCode,
  FileCog,
  FileImage,
  FileJson,
  FilePlus,
  FileSpreadsheet,
  FileTerminal,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  MessageSquare,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { call } from "../../bridge";
import type { Entry, Preview, Session, SheetPreview } from "../../types";
import {
  Button,
  EmptyState,
  Hint,
  IconButton,
  Segmented,
  Spinner,
  confirmAction,
  toast,
  toastError,
} from "../ui";
import { basename, cx, dirname, fileKind, isMac } from "../../lib/format";
import CodeEditor from "./CodeEditor";
import { SpreadsheetPreview } from "./SpreadsheetPreview";
import {
  CopyButton,
  PanelLoading,
  SectionHead,
  errText,
  parseDelimited,
  useResolvedTheme,
} from "./shared";

export interface FilesPanelProps {
  dir: string;
  session?: Session | null;
  onChanged?: () => void;
  onInjectText?: (text: string) => void;
}

interface EditorTab {
  path: string;
  text: string;
  savedText: string;
  revision: string;
  rows: string[][];
  sheets?: SheetPreview[];
  binary: boolean;
  partial: boolean;
  tableable: boolean;
  loading: boolean;
  error: string | null;
  view: "table" | "source";
}

interface CreatingState {
  mode: "file" | "rename";
  parentDir: string; // "" for workspace root
  target?: string;
  value: string;
  saving?: boolean;
}

const TABLE_ROW_LIMIT = 200;

function joinRel(parent: string, child: string): string {
  return parent ? `${parent}/${child}` : child;
}

function ancestorDirs(path: string): string[] {
  const parts = path.split("/");
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}

function normalizeRel(raw: string): string {
  let p = raw.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  while (p.startsWith("/")) p = p.slice(1);
  p = p.replace(/\/{2,}/g, "/");
  if (p.endsWith("/")) p = p.slice(0, -1);
  return p;
}

function makeTab(path: string): EditorTab {
  return {
    path,
    text: "",
    savedText: "",
    revision: "",
    rows: [],
    binary: false,
    partial: false,
    tableable: false,
    loading: true,
    error: null,
    view: "source",
  };
}

function tabIsDirty(tab: EditorTab): boolean {
  return !tab.binary && !tab.partial && !tab.loading && !tab.error && tab.text !== tab.savedText;
}

function FileGlyph({
  name,
  dir = false,
  open = false,
  size = 15,
}: {
  name: string;
  dir?: boolean;
  open?: boolean;
  size?: number;
}) {
  if (dir) {
    return open ? (
      <FolderOpen size={size} className="files-ico kind-folder" />
    ) : (
      <Folder size={size} className="files-ico kind-folder" />
    );
  }
  const base = (name.split("/").pop() || name).toLowerCase();
  const ext = base.includes(".") ? base.split(".").pop() || "" : "";
  const kind = fileKind(name);
  let Icon = File;
  let cls = "kind-file";
  switch (ext) {
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "webp":
    case "bmp":
    case "ico":
    case "svg":
    case "avif":
      Icon = FileImage;
      cls = "kind-image";
      break;
    case "zip":
    case "tar":
    case "gz":
    case "tgz":
    case "bz2":
    case "xz":
    case "rar":
    case "7z":
      Icon = FileArchive;
      cls = "kind-archive";
      break;
    default:
      break;
  }
  if (Icon === File) {
    switch (kind) {
      case "ts":
      case "tsx":
        Icon = FileCode;
        cls = "kind-ts";
        break;
      case "js":
        Icon = FileCode;
        cls = "kind-js";
        break;
      case "html":
        Icon = FileCode;
        cls = "kind-html";
        break;
      case "css":
        Icon = FileCode;
        cls = "kind-css";
        break;
      case "json":
        Icon = FileJson;
        cls = "kind-json";
        break;
      case "yml":
      case "toml":
        Icon = FileJson;
        cls = "kind-config";
        break;
      case "cfg":
        Icon = FileCog;
        cls = "kind-config";
        break;
      case "md":
      case "txt":
        Icon = FileText;
        cls = "kind-text";
        break;
      case "py":
      case "go":
      case "rs":
      case "sql":
        Icon = FileCode;
        cls = "kind-code";
        break;
      case "sh":
        Icon = FileTerminal;
        cls = "kind-shell";
        break;
      case "csv":
        Icon = FileSpreadsheet;
        cls = "kind-csv";
        break;
      case "xml":
        Icon = FileCode;
        cls = "kind-xml";
        break;
      default:
        break;
    }
  }
  return <Icon size={size} className={cx("files-ico", cls)} />;
}

export function FilesPanel({ dir, session: _session, onChanged, onInjectText }: FilesPanelProps): JSX.Element {
  const theme = useResolvedTheme();

  const [tree, setTree] = useState<Record<string, Entry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(new Set());
  const [treeLoading, setTreeLoading] = useState(true);
  const [treeError, setTreeError] = useState<string | null>(null);

  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [creating, setCreating] = useState<CreatingState | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [busyNode, setBusyNode] = useState<string | null>(null);
  const [editorSelection, setEditorSelection] = useState<{ text: string; fromLine: number; toLine: number } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; selection: { text: string; fromLine: number; toLine: number } } | null>(null);

  const tabsRef = useRef<EditorTab[]>([]);
  const activePathRef = useRef<string | null>(null);
  const expandedRef = useRef<Set<string>>(new Set());
  const treeRef = useRef<Record<string, Entry[]>>({});
  const genRef = useRef(0);

  const updateTabs = useCallback((updater: (prev: EditorTab[]) => EditorTab[]) => {
    const next = updater(tabsRef.current);
    tabsRef.current = next;
    setTabs(next);
  }, []);

  const updateActive = useCallback((path: string | null) => {
    activePathRef.current = path;
    setActivePath(path);
  }, []);

  const updateExpanded = useCallback((updater: (prev: Set<string>) => Set<string>) => {
    const next = updater(expandedRef.current);
    expandedRef.current = next;
    setExpanded(next);
  }, []);

  const updateTree = useCallback((updater: (prev: Record<string, Entry[]>) => Record<string, Entry[]>) => {
    const next = updater(treeRef.current);
    treeRef.current = next;
    setTree(next);
  }, []);

  const fetchChildren = useCallback(
    async (path: string): Promise<Entry[]> => {
      const res = await call("Files", dir, path);
      return Array.isArray(res) ? res : [];
    },
    [dir],
  );

  const reloadTree = useCallback(
    async (expandedSet?: Set<string>, opts?: { silent?: boolean }) => {
      const gen = genRef.current;
      if (!opts?.silent) setTreeLoading(true);
      try {
        const rootEntries = await fetchChildren(".");
        if (gen !== genRef.current) return;
        const next: Record<string, Entry[]> = { ".": rootEntries };
        const exp = expandedSet ?? expandedRef.current;
        const dirs = Array.from(exp);
        const results = await Promise.all(
          dirs.map(async (p) => {
            try {
              return [p, await fetchChildren(p)] as const;
            } catch {
              return [p, null] as const;
            }
          }),
        );
        if (gen !== genRef.current) return;
        const surviving = new Set<string>();
        for (const [p, entries] of results) {
          if (entries) {
            next[p] = entries;
            surviving.add(p);
          }
        }
        expandedRef.current = surviving;
        setExpanded(surviving);
        treeRef.current = next;
        setTree(next);
        setTreeError(null);
      } catch (e) {
        if (gen !== genRef.current) return;
        const msg = errText(e, "无法加载文件");
        setTreeError(msg);
        if (!opts?.silent) toastError(e, msg);
      } finally {
        if (gen === genRef.current) setTreeLoading(false);
      }
    },
    [fetchChildren],
  );

  // Reset everything and load the root when the workspace changes.
  useEffect(() => {
    genRef.current += 1;
    tabsRef.current = [];
    setTabs([]);
    activePathRef.current = null;
    setActivePath(null);
    expandedRef.current = new Set();
    setExpanded(new Set());
    treeRef.current = {};
    setTree({});
    setCreating(null);
    setSaving(null);
    setBusyNode(null);
    setTreeError(null);
    setTreeLoading(true);
    void reloadTree(new Set());
    return () => {
      genRef.current += 1;
    };
  }, [dir, reloadTree]);

  /* ------------------------------------------------------------------- tree */

  const toggleDir = async (path: string) => {
    const gen = genRef.current;
    if (expandedRef.current.has(path)) {
      updateExpanded((prev) => {
        const n = new Set(prev);
        n.delete(path);
        return n;
      });
      return;
    }
    updateExpanded((prev) => new Set(prev).add(path));
    if (treeRef.current[path]) return;
    setLoadingDirs((prev) => new Set(prev).add(path));
    try {
      const entries = await fetchChildren(path);
      if (gen !== genRef.current) return;
      updateTree((prev) => ({ ...prev, [path]: entries }));
    } catch (e) {
      if (gen !== genRef.current) return;
      toastError(e, `无法打开 ${basename(path)}`);
      updateExpanded((prev) => {
        const n = new Set(prev);
        n.delete(path);
        return n;
      });
    } finally {
      setLoadingDirs((prev) => {
        const n = new Set(prev);
        n.delete(path);
        return n;
      });
    }
  };

  /* ------------------------------------------------------------------- tabs */

  const loadTabContent = async (path: string, mode: "open" | "reload") => {
    const gen = genRef.current;
    try {
      const pv: Preview = await call("Preview", dir, path);
      if (gen !== genRef.current) return;
      const text = pv.text ?? "";
      const rows = Array.isArray(pv.rows) ? pv.rows : [];
      const tableable = rows.length > 0 && !pv.binary;
      updateTabs((prev) =>
        prev.map((t) => {
          if (t.path !== path) return t;
          const view: "table" | "source" = tableable
            ? mode === "reload" && t.tableable
              ? t.view
              : "table"
            : "source";
          return {
            ...t,
            text,
            savedText: text,
            revision: pv.revision || "",
            rows,
            sheets: Array.isArray(pv.sheets) ? pv.sheets : undefined,
            binary: !!pv.binary,
            partial: !!pv.partial,
            tableable,
            loading: false,
            error: null,
            view,
          };
        }),
      );
    } catch (e) {
      if (gen !== genRef.current) return;
      const msg = errText(e, "无法打开文件");
      updateTabs((prev) => prev.map((t) => (t.path === path ? { ...t, loading: false, error: msg } : t)));
      if (mode === "reload") toastError(e, msg);
    }
  };

  const openFile = async (path: string) => {
    if (!path) return;
    updateActive(path);
    const existing = tabsRef.current.find((t) => t.path === path);
    if (existing) {
      if (existing.error) {
        updateTabs((prev) =>
          prev.map((t) => (t.path === path ? { ...t, loading: true, error: null } : t)),
        );
        await loadTabContent(path, "reload");
      }
      return;
    }
    updateTabs((prev) => [...prev, makeTab(path)]);
    await loadTabContent(path, "open");
  };

  // Open a file requested from outside the panel (workspace search, command palette).
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ directory?: string; path?: string }>).detail;
      if (!detail?.path) return;
      if (detail.directory && detail.directory !== dir) return;
      void openFile(detail.path);
    };
    window.addEventListener("mote:open-file", handler as EventListener);
    return () => window.removeEventListener("mote:open-file", handler as EventListener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir]);

  const reloadTab = async (path: string) => {
    const tab = tabsRef.current.find((t) => t.path === path);
    if (!tab) return;
    if (tabIsDirty(tab)) {
      const ok = await confirmAction({
        title: `重新加载 ${basename(path)}？`,
        message: "未保存的更改将被丢弃，文件将从磁盘重新加载。",
        confirmLabel: "丢弃并重新加载",
        danger: true,
      });
      if (!ok) return;
    }
    updateTabs((prev) => prev.map((t) => (t.path === path ? { ...t, loading: true, error: null } : t)));
    await loadTabContent(path, "reload");
  };

  const saveTab = async (path: string) => {
    const tab = tabsRef.current.find((t) => t.path === path);
    if (!tab || saving) return;
    if (tab.loading || tab.binary || tab.partial || !tab.revision) return;
    if (tab.text === tab.savedText) return;
    setSaving(path);
    const snapshotText = tab.text;
    const gen = genRef.current;
    try {
      await call("SaveFile", dir, tab.path, tab.revision, snapshotText, null);
      if (gen !== genRef.current) return;
      let pv: Preview | null = null;
      try {
        pv = await call("Preview", dir, tab.path);
      } catch {
        pv = null;
      }
      if (gen !== genRef.current) return;
      updateTabs((prev) =>
        prev.map((t) => {
          if (t.path !== path) return t;
          const next: EditorTab = { ...t, savedText: snapshotText };
          if (pv) {
            const rows = Array.isArray(pv.rows) ? pv.rows : [];
            next.revision = pv.revision || t.revision;
            next.rows = rows;
            next.tableable = rows.length > 0 && !pv.binary;
            next.binary = !!pv.binary;
            next.partial = !!pv.partial;
            if (t.text === snapshotText) {
              next.text = pv.text ?? snapshotText;
              next.savedText = next.text;
              if (!next.tableable) next.view = "source";
            }
          }
          return next;
        }),
      );
      toast(`已保存 ${basename(path)}`, "success");
      onChanged?.();
    } catch (e) {
      toastError(e, `保存 ${basename(path)} 失败`);
    } finally {
      setSaving(null);
    }
  };

  const closeTab = async (path: string) => {
    const tab = tabsRef.current.find((t) => t.path === path);
    if (!tab) return;
    if (tabIsDirty(tab)) {
      const ok = await confirmAction({
        title: `关闭 ${basename(path)}？`,
        message: "此文件有未保存的更改，关闭标签页将丢弃这些更改。",
        confirmLabel: "丢弃并关闭",
        danger: true,
      });
      if (!ok) return;
    }
    const cur = tabsRef.current;
    const idx = cur.findIndex((t) => t.path === path);
    if (idx < 0) return;
    const next = cur.filter((t) => t.path !== path);
    tabsRef.current = next;
    setTabs(next);
    if (activePathRef.current === path) {
      const neighbor = next[Math.min(idx, next.length - 1)];
      updateActive(neighbor ? neighbor.path : null);
    }
  };

  /* ------------------------------------------------------------ mutations */

  const startNewFileIn = async (folder: string) => {
    if (folder && !expandedRef.current.has(folder)) {
      updateExpanded((prev) => new Set(prev).add(folder));
      if (!treeRef.current[folder]) {
        const gen = genRef.current;
        try {
          const entries = await fetchChildren(folder);
          if (gen === genRef.current) updateTree((prev) => ({ ...prev, [folder]: entries }));
        } catch {
          /* the inline input will still work; reload will surface issues */
        }
      }
    }
    setCreating({ mode: "file", parentDir: folder, value: "" });
  };

  const submitCreating = async () => {
    if (!creating || creating.saving) return;
    const raw = creating.value.trim();
    if (!raw) {
      setCreating(null);
      return;
    }
    if (creating.mode === "file") {
      const rel = normalizeRel(raw);
      if (!rel) return;
      const fullPath = joinRel(creating.parentDir, rel);
      setCreating((prev) => (prev ? { ...prev, saving: true } : prev));
      try {
        await call("CreateFile", dir, fullPath, "");
        toast(`已创建 ${fullPath}`, "success");
        setCreating(null);
        onChanged?.();
        const nextExp = new Set(expandedRef.current);
        ancestorDirs(fullPath).forEach((a) => nextExp.add(a));
        expandedRef.current = nextExp;
        setExpanded(nextExp);
        await reloadTree(nextExp, { silent: true });
        await openFile(fullPath);
      } catch (e) {
        toastError(e, "创建文件失败");
        setCreating((prev) => (prev ? { ...prev, saving: false } : prev));
      }
      return;
    }

    const target = creating.target || "";
    const name = normalizeRel(raw);
    if (!name) return;
    const newPath = joinRel(creating.parentDir, name);
    if (newPath === target) {
      setCreating(null);
      return;
    }
    setCreating((prev) => (prev ? { ...prev, saving: true } : prev));
    try {
      await call("RenameFile", dir, target, newPath);
      toast(`已重命名为 ${newPath}`, "success");
      setCreating(null);
      onChanged?.();
      const remap = (p: string) =>
        p === target ? newPath : p.startsWith(target + "/") ? newPath + p.slice(target.length) : p;
      updateTabs((prev) => prev.map((t) => ({ ...t, path: remap(t.path) })));
      if (activePathRef.current) updateActive(remap(activePathRef.current));
      const nextExp = new Set<string>();
      expandedRef.current.forEach((p) => {
        if (p === target || p.startsWith(target + "/")) nextExp.add(remap(p));
        else nextExp.add(p);
      });
      ancestorDirs(newPath).forEach((a) => nextExp.add(a));
      expandedRef.current = nextExp;
      setExpanded(nextExp);
      await reloadTree(nextExp, { silent: true });
    } catch (e) {
      toastError(e, "重命名失败");
      setCreating((prev) => (prev ? { ...prev, saving: false } : prev));
    }
  };

  const deleteEntry = async (entry: Entry) => {
    if (busyNode || entry.directory) return;
    const ok = await confirmAction({
      title: `删除 ${entry.name}？`,
      message: "此文件将被永久删除，且无法撤销。",
      confirmLabel: "删除文件",
      danger: true,
    });
    if (!ok) return;
    setBusyNode(entry.path);
    try {
      await call("DeleteFile", dir, entry.path);
      toast(`已删除 ${entry.path}`, "success");
      onChanged?.();
      const cur = tabsRef.current;
      const idx = cur.findIndex((t) => t.path === entry.path);
      const remaining = cur.filter((t) => t.path !== entry.path);
      tabsRef.current = remaining;
      setTabs(remaining);
      if (activePathRef.current === entry.path) {
        const neighbor = remaining[Math.min(Math.max(idx, 0), remaining.length - 1)];
        updateActive(neighbor ? neighbor.path : null);
      }
      await reloadTree(expandedRef.current, { silent: true });
    } catch (e) {
      toastError(e, "删除文件失败");
    } finally {
      setBusyNode(null);
    }
  };

  const reveal = async (path: string) => {
    try {
      await call("Reveal", dir, path);
    } catch (e) {
      toastError(e, "无法在文件管理器中显示");
    }
  };

  const setTabView = (path: string, view: "table" | "source") => {
    updateTabs((prev) => prev.map((t) => (t.path === path ? { ...t, view } : t)));
  };

  /* ----------------------------------------------------------------- render */

  useEffect(() => {
    setEditorSelection(null);
    setCtxMenu(null);
  }, [activePath]);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [ctxMenu]);

  const formatCodeReference = (path: string, sel: { text: string; fromLine: number; toLine: number }) => {
    const snippet = sel.text.length > 4000 ? sel.text.slice(0, 4000) + "…" : sel.text;
    const loc = sel.fromLine === sel.toLine ? `L${sel.fromLine}` : `L${sel.fromLine}-L${sel.toLine}`;
    const lang = fileKind(path);
    const fenceLang = lang && lang !== "text" ? lang : "";
    return `@${path}#${loc}\n\`\`\`${fenceLang}\n${snippet}\n\`\`\``;
  };

  const quoteSelection = (sel?: { text: string; fromLine: number; toLine: number } | null) => {
    const target = sel ?? editorSelection;
    if (!activeTab || !target?.text.trim() || !onInjectText) return;
    onInjectText(formatCodeReference(activeTab.path, target));
    setCtxMenu(null);
    toast("选中代码已添加到对话输入框", "success", 1800);
  };

  const activeTab = activePath ? tabs.find((t) => t.path === activePath) || null : null;
  const dirtyPaths = new Set<string>();
  for (const t of tabs) if (tabIsDirty(t)) dirtyPaths.add(t.path);

  const pad = (depth: number) => 8 + depth * 12;

  const renderInlineInput = (key: string, depth: number, placeholder: string, icon: React.ReactNode) => (
    <div key={key} className="files-tree-row files-tree-inputrow" style={{ paddingLeft: pad(depth) }}>
      <span className="files-chev" />
      <span className="files-inline-glyph">{icon}</span>
      <input
        className="input input-sm files-inline-input"
        value={creating?.value || ""}
        placeholder={placeholder}
        autoFocus
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        disabled={!!creating?.saving}
        onChange={(e) => setCreating((prev) => (prev ? { ...prev, value: e.target.value } : prev))}
        onFocus={(e) => {
          if (creating?.mode === "rename") {
            const v = e.currentTarget.value;
            const dot = v.lastIndexOf(".");
            if (dot > 0) e.currentTarget.setSelectionRange(0, dot);
            else e.currentTarget.select();
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void submitCreating();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setCreating(null);
          }
          e.stopPropagation();
        }}
      />
      <IconButton
        size="sm"
        label="确认"
        disabled={!!creating?.saving || !creating?.value.trim()}
        onClick={() => void submitCreating()}
      >
        {creating?.saving ? <Spinner /> : <Check size={13} />}
      </IconButton>
      <IconButton size="sm" label="取消" disabled={!!creating?.saving} onClick={() => setCreating(null)}>
        <X size={13} />
      </IconButton>
    </div>
  );

  const renderChildren = (parentPath: string, depth: number): React.ReactNode[] => {
    const nodes: React.ReactNode[] = [];
    const folderKey = parentPath === "." ? "" : parentPath;

    if (creating && creating.mode === "file" && creating.parentDir === folderKey) {
      nodes.push(
        renderInlineInput(
          `__new__:${folderKey}`,
          depth,
          folderKey ? "new-file.ts" : "src/new-file.ts",
          <FilePlus size={14} className="files-ico kind-accent" />,
        ),
      );
    }

    const entries = tree[parentPath];
    if (!entries) {
      if (loadingDirs.has(parentPath)) {
        nodes.push(
          <div key={`__loading__:${parentPath}`} className="files-tree-row files-tree-msg" style={{ paddingLeft: pad(depth) }}>
            <Spinner />
            <span>正在加载…</span>
          </div>,
        );
      }
      return nodes;
    }
    if (entries.length === 0 && nodes.length === 0) {
      nodes.push(
        <div key={`__empty__:${parentPath}`} className="files-tree-row files-tree-msg" style={{ paddingLeft: pad(depth) }}>
          （空文件夹）
        </div>,
      );
      return nodes;
    }

    for (const entry of entries) {
      if (creating?.mode === "rename" && creating.target === entry.path) {
        nodes.push(
          renderInlineInput(
            `__rename__:${entry.path}`,
            depth,
            "新名称",
            <FileGlyph name={entry.name} dir={entry.directory} open={expanded.has(entry.path)} size={14} />,
          ),
        );
        continue;
      }
      const open = entry.directory && expanded.has(entry.path);
      const isActiveFile = !entry.directory && activePath === entry.path;
      nodes.push(
        <div
          key={entry.path}
          className={cx("files-tree-row", entry.directory && "is-dir", isActiveFile && "is-active")}
          style={{ paddingLeft: pad(depth) }}
          role="treeitem"
          aria-expanded={entry.directory ? open : undefined}
          aria-selected={isActiveFile || undefined}
          tabIndex={0}
          title={entry.path}
          onClick={() => {
            if (entry.directory) void toggleDir(entry.path);
            else void openFile(entry.path);
          }}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (entry.directory) void toggleDir(entry.path);
              else void openFile(entry.path);
            }
          }}
        >
          <span className="files-chev">
            {entry.directory &&
              (loadingDirs.has(entry.path) ? (
                <Spinner />
              ) : (
                <ChevronRight size={13} className={cx("files-chev-icon", open && "is-open")} />
              ))}
          </span>
          <FileGlyph name={entry.name} dir={entry.directory} open={open} />
          <span className="files-name truncate">{entry.name}</span>
          {!entry.directory && dirtyPaths.has(entry.path) && (
            <span className="files-dirty-dot" title="未保存的更改" />
          )}
          <div className="files-node-actions" onClick={(e) => e.stopPropagation()}>
            {entry.directory && (
              <IconButton
                size="sm"
                label={`在 ${entry.name} 中新建文件`}
                onClick={() => void startNewFileIn(entry.path)}
              >
                <FilePlus size={12} />
              </IconButton>
            )}
            <IconButton
              size="sm"
              label={`重命名 ${entry.name}`}
              onClick={() =>
                setCreating({
                  mode: "rename",
                  parentDir: dirname(entry.path),
                  target: entry.path,
                  value: entry.name,
                })
              }
            >
              <Pencil size={12} />
            </IconButton>
            {!entry.directory && (
              <IconButton
                size="sm"
                label={`删除 ${entry.name}`}
                className="rp-icon-danger"
                disabled={busyNode === entry.path}
                onClick={() => void deleteEntry(entry)}
              >
                {busyNode === entry.path ? <Spinner /> : <Trash2 size={12} />}
              </IconButton>
            )}
          </div>
        </div>,
      );
      if (entry.directory && open) {
        nodes.push(...renderChildren(entry.path, depth + 1));
      }
    }
    return nodes;
  };

  const rootFiles = (tree["."] || []).filter((e) => !e.directory).slice(0, 5);

  // Table data derived from the active tab.
  let tableRows: string[][] = [];
  let tableCols = 0;
  let tableHeader: string[] = [];
  let tableBody: string[][] = [];
  if (activeTab && activeTab.tableable && !activeTab.binary) {
    const delim = /\.tsv$/i.test(activeTab.path) ? "\t" : ",";
    const parsed = activeTab.partial ? activeTab.rows : parseDelimited(activeTab.text, delim);
    tableRows = parsed.length > 0 ? parsed : activeTab.rows;
    const sample = tableRows.slice(0, TABLE_ROW_LIMIT + 1);
    tableCols = sample.reduce((m, r) => Math.max(m, r.length), 0);
    tableHeader = tableRows[0] || [];
    tableBody = tableRows.slice(1, 1 + TABLE_ROW_LIMIT);
  }
  const showTableToggle = !!activeTab && activeTab.tableable && !activeTab.binary && tableCols > 0;
  const showTable = showTableToggle && activeTab?.view === "table";
  const modLabel = isMac() ? "⌘" : "Ctrl+";
  const activeDirty = activeTab ? tabIsDirty(activeTab) : false;

  return (
    <div className="files-root">
      {/* ------------------------------------------------------------ explorer */}
      <div className="files-explorer">
        <div className="files-explorer-head">
          <div className="files-explorer-title">
            <FolderTree size={13} />
            <span className="files-explorer-label">资源管理器</span>
            <span className="files-explorer-root truncate" title={dir}>
              {basename(dir) || dir}
            </span>
          </div>
          <div className="files-explorer-actions">
            <IconButton
              size="sm"
              label="新建文件"
              onClick={() => setCreating({ mode: "file", parentDir: "", value: "" })}
            >
              <FilePlus size={14} />
            </IconButton>
            <IconButton
              size="sm"
              label="刷新文件"
              disabled={treeLoading}
              onClick={() => void reloadTree()}
            >
              <RefreshCw size={14} className={treeLoading ? "ctx-spin" : undefined} />
            </IconButton>
            <IconButton
              size="sm"
              label="折叠所有文件夹"
              disabled={expanded.size === 0}
              onClick={() => updateExpanded(() => new Set())}
            >
              <ChevronsDownUp size={14} />
            </IconButton>
          </div>
        </div>
        <div className="files-tree" role="tree" aria-label="工作区文件">
          {treeLoading && !tree["."] ? (
            <div className="files-tree-loading">
              <Spinner />
              <span>正在加载文件…</span>
            </div>
          ) : treeError && !tree["."] ? (
            <div className="files-tree-error">
              <Hint tone="danger">{treeError}</Hint>
              <Button size="sm" variant="ghost" onClick={() => void reloadTree()}>
                <RefreshCw size={13} />
                重试
              </Button>
            </div>
          ) : (
            renderChildren(".", 0)
          )}
        </div>
      </div>

      {/* -------------------------------------------------------------- editor */}
      <div className="files-editor">
        {tabs.length > 0 && (
          <div className="files-tabs" role="tablist" aria-label="已打开文件">
            {tabs.map((tab) => {
              const isActive = tab.path === activePath;
              const dirty = dirtyPaths.has(tab.path);
              return (
                <div
                  key={tab.path}
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={0}
                  className={cx("files-tab", isActive && "is-active")}
                  title={tab.path}
                  onClick={() => updateActive(tab.path)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      updateActive(tab.path);
                    }
                  }}
                >
                  <FileGlyph name={tab.path} size={13} />
                  <span className="files-tab-name truncate">{basename(tab.path)}</span>
                  {dirty && <span className="files-tab-dirty" title="未保存的更改" />}
                  <button
                    type="button"
                    className="files-tab-close"
                    aria-label={`关闭 ${basename(tab.path)}`}
                    title="关闭标签页"
                    onClick={(e) => {
                      e.stopPropagation();
                      void closeTab(tab.path);
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {!activeTab ? (
          <div className="files-editor-body files-empty">
            <EmptyState
              icon={<FileCode />}
              title="选择要查看或编辑的文件"
              description="点击资源管理器中的任意文件。文本文件会在编辑器中打开，CSV/TSV 文件以表格展示，二进制文件显示信息卡片。"
            />
            {rootFiles.length > 0 && (
              <div className="files-quick">
                <SectionHead title="快速打开" />
                <div className="files-quick-list">
                  {rootFiles.map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      className="files-quick-item"
                      title={f.path}
                      onClick={() => void openFile(f.path)}
                    >
                      <FileGlyph name={f.name} size={14} />
                      <span className="truncate">{f.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="files-empty-hint">
              <span className="kbd">{modLabel}S</span>
              <span>在编辑器中保存当前标签页</span>
            </div>
          </div>
        ) : activeTab.loading ? (
          <div className="files-editor-body">
            <PanelLoading label="正在打开文件…" />
          </div>
        ) : activeTab.error ? (
          <div className="files-editor-body files-empty">
            <EmptyState
              icon={<AlertCircle />}
              title="无法打开文件"
              description={activeTab.error}
              action={
                <Button size="sm" variant="soft" onClick={() => void reloadTab(activeTab.path)}>
                  <RotateCcw size={13} />
                  重试
                </Button>
              }
            />
          </div>
        ) : activeTab.sheets && activeTab.sheets.length > 0 ? (
          <div className="files-editor-body">
            <div className="files-toolbar">
              <div className="files-crumb truncate" title={activeTab.path}>
                {dirname(activeTab.path) && (
                  <span className="files-crumb-dir">{dirname(activeTab.path)}/</span>
                )}
                <span className="files-crumb-base">{basename(activeTab.path)}</span>
              </div>
              <span className="badge badge-plain">只读表格</span>
              <span className="spacer" />
              <div className="files-toolbar-actions">
                <IconButton
                  size="sm"
                  label="在文件管理器中显示"
                  onClick={() => void reveal(activeTab.path)}
                >
                  <FolderOpen size={14} />
                </IconButton>
                <CopyButton text={activeTab.path} label="复制路径" toastLabel="路径" />
                <IconButton size="sm" label="关闭标签页" onClick={() => void closeTab(activeTab.path)}>
                  <X size={14} />
                </IconButton>
              </div>
            </div>
            <SpreadsheetPreview sheets={activeTab.sheets} />
          </div>
        ) : activeTab.binary ? (
          <div className="files-editor-body files-empty">
            <EmptyState
              icon={<File size={22} />}
              title="二进制文件 — 无法预览"
              description={<span className="mono files-binary-path">{activeTab.path}</span>}
              action={
                <div className="files-binary-actions">
                  <Button size="sm" variant="soft" onClick={() => void reveal(activeTab.path)}>
                    <FolderOpen size={13} />
                    在文件夹中显示
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void closeTab(activeTab.path)}>
                    <X size={13} />
                    关闭标签页
                  </Button>
                </div>
              }
            />
          </div>
        ) : (
          <>
            <div className="files-toolbar">
              <div className="files-crumb truncate" title={activeTab.path}>
                {dirname(activeTab.path) && (
                  <span className="files-crumb-dir">{dirname(activeTab.path)}/</span>
                )}
                <span className="files-crumb-base">{basename(activeTab.path)}</span>
              </div>
              {activeDirty && (
                <span className="files-dirty-badge" title="未保存的更改">
                  <span className="files-dirty-dot" />
                  已修改
                </span>
              )}
              {activeTab.partial && <span className="badge badge-amber">只读</span>}
              <span className="spacer" />
              <div className="files-toolbar-actions">
                {!showTable && onInjectText && editorSelection?.text.trim() && (
                  <Button
                    size="sm"
                    variant="soft"
                    className="files-quote-btn"
                    title={`一键带入对话 (${modLabel}L) · @${activeTab.path}#${editorSelection.fromLine === editorSelection.toLine ? `L${editorSelection.fromLine}` : `L${editorSelection.fromLine}-L${editorSelection.toLine}`}`}
                    onClick={() => quoteSelection(editorSelection)}
                  >
                    <MessageSquare size={13} />
                    发送到对话 {modLabel}L
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="soft"
                  className="files-save-btn"
                  disabled={!activeDirty || !!saving || activeTab.partial || !activeTab.revision}
                  title={`保存 (${modLabel}S)`}
                  onClick={() => void saveTab(activeTab.path)}
                >
                  {saving === activeTab.path ? <Spinner /> : <Save size={13} />}
                  保存
                </Button>
                <IconButton
                  size="sm"
                  label="从磁盘重新加载"
                  onClick={() => void reloadTab(activeTab.path)}
                >
                  <RotateCcw size={14} />
                </IconButton>
                <IconButton
                  size="sm"
                  label="在文件管理器中显示"
                  onClick={() => void reveal(activeTab.path)}
                >
                  <FolderOpen size={14} />
                </IconButton>
                <CopyButton text={activeTab.path} label="复制路径" toastLabel="路径" />
                <IconButton size="sm" label="关闭标签页" onClick={() => void closeTab(activeTab.path)}>
                  <X size={14} />
                </IconButton>
              </div>
            </div>

            {activeTab.partial && (
              <div className="files-readonly-hint">
                <Hint tone="warn">大文件预览（仅只读显示前 512 KiB）</Hint>
              </div>
            )}

            {showTableToggle && (
              <div className="files-viewbar">
                <Segmented
                  value={activeTab.view}
                  options={[
                    { value: "table", label: "表格", icon: <Table2 size={13} /> },
                    { value: "source", label: "源码", icon: <Code2 size={13} /> },
                  ]}
                  onChange={(v) => setTabView(activeTab.path, v)}
                />
                <span className="files-viewbar-meta">
                  {showTable
                    ? `${tableBody.length} 行${activeTab.partial ? "（部分）" : ""}`
                    : `${activeTab.text.split("\n").length} 行`}
                </span>
              </div>
            )}

            {showTable ? (
              <div className="files-table-wrap selectable">
                <table className="files-table mono">
                  <thead>
                    <tr>
                      <th className="files-table-rownum">#</th>
                      {Array.from({ length: tableCols }, (_, c) => (
                        <th key={c} title={tableHeader[c] ?? ""}>
                          {tableHeader[c] ?? ""}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {tableBody.map((row, r) => (
                      <tr key={r}>
                        <td className="files-table-rownum">{r + 1}</td>
                        {Array.from({ length: tableCols }, (_, c) => (
                          <td key={c} title={row[c] ?? ""}>
                            {row[c] ?? ""}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {tableBody.length === 0 && <div className="files-table-note">表头下方没有数据行。</div>}
                {(tableRows.length - 1 > TABLE_ROW_LIMIT || activeTab.partial) && (
                  <div className="files-table-note">
                    显示前 {tableBody.length} 行，共{" "}
                    {tableRows.length > 0 ? tableRows.length - 1 : 0} 行
                    {activeTab.partial ? "（部分预览）" : ""}
                  </div>
                )}
              </div>
            ) : (
              <div className="files-code-wrap">
                <CodeEditor
                  key={activeTab.path}
                  value={activeTab.text}
                  fileName={activeTab.path}
                  readOnly={activeTab.partial}
                  theme={theme}
                  onChange={(value) =>
                    updateTabs((prev) =>
                      prev.map((t) => (t.path === activeTab.path ? { ...t, text: value } : t)),
                    )
                  }
                  onSave={() => void saveTab(activeTab.path)}
                  onSelectionChange={setEditorSelection}
                  onSendSelection={(sel) => quoteSelection(sel)}
                  onContextMenu={(pos, sel) => {
                    if (onInjectText) setCtxMenu({ x: pos.x, y: pos.y, selection: sel });
                  }}
                />
                {ctxMenu && (
                  <div
                    className="menu ctx-float-menu"
                    style={{ left: ctxMenu.x, top: ctxMenu.y }}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <button type="button" className="menu-item" onClick={() => quoteSelection(ctxMenu.selection)}>
                      <MessageSquare size={13} />
                      <span>发送到对话（{modLabel}L）</span>
                    </button>
                    <button
                      type="button"
                      className="menu-item"
                      onClick={async () => {
                        const ref = `@${activeTab.path}#${ctxMenu.selection.fromLine === ctxMenu.selection.toLine ? `L${ctxMenu.selection.fromLine}` : `L${ctxMenu.selection.fromLine}-L${ctxMenu.selection.toLine}`}`;
                        try {
                          await navigator.clipboard?.writeText(ref);
                          toast("代码引用已复制", "success", 1600);
                        } catch {
                          toastError("复制失败");
                        }
                        setCtxMenu(null);
                      }}
                    >
                      <Code2 size={13} />
                      <span>复制行号引用</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default FilesPanel;
