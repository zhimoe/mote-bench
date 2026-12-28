import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  AtSign,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ClipboardList,
  Cpu,
  FileCode2,
  Gauge,
  GitBranch,
  GitFork,
  ImagePlus,
  Laptop,
  Paperclip,
  ShieldCheck,
  Slash,
  SlidersHorizontal,
  Square,
  Target,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import { draftAttachments } from "../lib/draftAttachments";
import { call } from "../bridge";
import { attachmentLabel, isPdfAttachment } from "../lib/attachments";
import { cx, formatBytes, formatCost, formatNumber } from "../lib/format";
import type {
  CustomCommandView,
  GoalRequest,
  ImageAttachment,
  ModelInfo,
  ModelsReport,
  PickedAttachment,
  PromptRequest,
  ProvidersState,
  SkillRecord,
  Usage,
} from "../types";
import { toastError } from "./ui";

export interface ComposerProps {
  dir: string;
  draftId?: string;
  sessionId: string; // "" for a draft / new task
  busy: boolean;
  stopping?: boolean;
  catalog: ModelsReport | null;
  providers: ProvidersState | null;
  currentModel: { provider: string; model: string } | null;
  effort: string;
  mode: string;
  commands?: CustomCommandView[];
  skills?: SkillRecord[];
  hero?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  prefill?: string;
  prefillNonce?: number;
  usage?: Usage | null;
  contextTokens?: number;
  injectText?: string;
  injectNonce?: number;
  draftEnv?: "local" | "worktree";
  draftBaseBranch?: string;
  goalSupported?: boolean;
  onSelectDraftEnv?: (env: "local" | "worktree", baseBranch?: string) => void;
  onSelectDraftBaseBranch?: (branch: string) => void;
  onSend: (req: PromptRequest) => Promise<boolean> | boolean | void;
  onStartGoal?: (req: GoalRequest) => Promise<boolean> | boolean | void;
  onStop: () => void;
  onSelectModel: (provider: string, model: string) => void;
  onSelectEffort: (level: string) => void;
  onSelectMode: (mode: string) => void;
  onSlashAction?: (action: string) => void;
  onOpenProviders?: () => void;
}

export const MODES: Array<{ value: string; label: string; desc: string; icon: React.ReactNode }> = [
  { value: "auto", label: "自动", desc: "自动批准读取、工作区写入与普通命令；敏感文件、凭据访问与破坏性命令仍需批准", icon: <ShieldCheck size={14} /> },
  { value: "plan", label: "规划", desc: "只读的规划与审查模式", icon: <ClipboardList size={14} /> },
  { value: "yolo", label: "全部放行", desc: "跳过常规文件与命令审批；拒绝规则、敏感路径与凭据访问仍受保护", icon: <Zap size={14} /> },
];

function effortLabel(level: string): string {
  switch (level) {
    case "off":
      return "关闭";
    case "low":
      return "低";
    case "medium":
      return "中";
    case "high":
      return "高";
    case "xhigh":
      return "极高";
    case "max":
      return "最高";
    case "default":
      return "默认";
    default:
      return level;
  }
}

function modeLabel(mode: string): string {
  return MODES.find((m) => m.value === (mode || "auto"))?.label || "自动";
}

function heuristicLevels(kind: string, model: string): string[] {
  const m = model.toLowerCase();
  if (kind === "deepseek") {
    if (m.includes("v4-pro")) return ["off", "high", "max"];
    if (m.includes("flash")) return ["off", "low", "high", "max"];
    return [];
  }
  if (kind === "openai") {
    if (/^(o1|o3|o4|gpt-5|gpt-6)/.test(m)) return ["low", "medium", "high"];
    return [];
  }
  return [];
}

interface ProviderModels {
  id: string;
  displayName: string;
  kind: string;
  configured: boolean;
  keyless?: boolean;
  models: ModelInfo[];
}

function skillSourceLabel(scope: string): string {
  switch (scope) {
    case "user":
      return "我的技能";
    case "workspace":
      return "工作区";
    case "shared":
      return "共享";
    case "configured":
      return "内置";
    default:
      return scope || "技能";
  }
}

function stripFrontmatter(content: string): string {
  const text = content.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  if (!text.startsWith("---\n")) return text.trim();
  const idx = text.indexOf("\n---", 4);
  if (idx < 0) return text.trim();
  return text.slice(idx + 4).trim();
}

const BUILTIN_SLASH: Array<{ id: string; label: string; desc: string; icon: React.ReactNode }> = [
  { id: "goal", label: "目标模式", desc: "设定可验收目标，自动多轮执行直至通过", icon: <Target size={14} /> },
  { id: "plan", label: "规划模式", desc: "切换到只读规划", icon: <ClipboardList size={14} /> },
  { id: "auto", label: "自动模式", desc: "自动批准读取、工作区写入与普通命令", icon: <ShieldCheck size={14} /> },
  { id: "yolo", label: "全部放行模式", desc: "跳过常规审批，保留拒绝规则与敏感保护", icon: <Zap size={14} /> },
  { id: "compact", label: "压缩上下文", desc: "总结当前对话", icon: <Brain size={14} /> },
  { id: "export", label: "导出会话", desc: "将当前对话保存为 Markdown", icon: <FileCode2 size={14} /> },
  { id: "fork", label: "分叉会话", desc: "在会话的新副本中继续", icon: <Terminal size={14} /> },
  { id: "clear", label: "清空输入", desc: "清空输入框", icon: <X size={14} /> },
];

export function Composer(props: ComposerProps) {
  const {
    dir,
    sessionId,
    busy,
    stopping,
    catalog,
    providers,
    currentModel,
    effort,
    mode,
    commands,
    skills,
    hero,
    autoFocus,
    placeholder,
    prefill,
    prefillNonce,
    usage,
    contextTokens,
    injectText,
    injectNonce,
    draftEnv,
    draftBaseBranch,
    goalSupported,
    onSelectDraftEnv,
    onSelectDraftBaseBranch,
    onSend,
    onStartGoal,
    onStop,
    onSelectModel,
    onSelectEffort,
    onSelectMode,
    onSlashAction,
    onOpenProviders,
  } = props;

  const draftKey = `mote.draft.${dir}::${sessionId || props.draftId || "new"}`;
  const [text, setText] = useState(() => {
    try {
      return localStorage.getItem(draftKey) || "";
    } catch {
      return "";
    }
  });
  const [images, setImages] = useState<ImageAttachment[]>([]);
  const [files, setFiles] = useState<PickedAttachment[]>([]);
  const [boundSkill, setBoundSkill] = useState<SkillRecord | null>(null);
  const [queueMode, setQueueMode] = useState<"queue" | "steer">("queue");
  const [goalMode, setGoalMode] = useState(false);
  const [goalAdvanced, setGoalAdvanced] = useState(false);
  const [goalVerify, setGoalVerify] = useState("");
  const [goalMaxCycles, setGoalMaxCycles] = useState("");
  const [goalMaxCost, setGoalMaxCost] = useState("");
  const [sending, setSending] = useState(false);
  const [openMenu, setOpenMenu] = useState<"model" | "mode" | "effort" | "env" | "branch" | null>(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [repoInfo, setRepoInfo] = useState<{ current: string; branches: string[] } | null>(null);
  const lastInject = useRef<number>(injectNonce ?? 0);
  const [menuQuery, setMenuQuery] = useState("");
  const [mention, setMention] = useState<{ kind: "slash" | "file"; query: string; start: number; index: number } | null>(null);
  const [fileMatches, setFileMatches] = useState<string[]>([]);
  const [fileLoading, setFileLoading] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const filesCache = useRef<{ dir: string; files: string[]; at: number } | null>(null);
  const composingRef = useRef(false);
  // The parent keys each composer by tab/workspace, including the welcome page.
  const lastPrefill = useRef(prefillNonce);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    let active = true;
    draftAttachments(draftKey).then((saved) => {
      if (!active || !saved) return;
      setImages((current) => [...saved.images, ...current].slice(0, 4));
      setFiles((current) => [...saved.files, ...current].slice(0, 6));
    }).catch(() => toastError("无法恢复草稿附件")).finally(() => {
      if (active) setRestored(true);
    });
    return () => { active = false; };
  }, [draftKey]);

  useEffect(() => {
    if (restored) void draftAttachments(draftKey, { images, files }).catch(() => toastError("无法保存草稿附件"));
  }, [draftKey, restored, images, files]);

  const hasAttachments = images.length + files.length > 0;
  const canGoal = Boolean(onStartGoal) && goalSupported !== false;
  useEffect(() => {
    if (hasAttachments || !busy) setQueueMode("queue");
  }, [busy, hasAttachments]);
  useEffect(() => {
    if (busy || !canGoal) setGoalMode(false);
  }, [busy, canGoal]);

  // Inject text coming from panel actions (diff comments, editor selections).
  useEffect(() => {
    const nonce = injectNonce ?? 0;
    if (nonce === lastInject.current) return;
    lastInject.current = nonce;
    if (!injectText) return;
    setText((prev) => {
      const cur = prev.trimEnd();
      return cur.trim() ? `${cur}\n\n${injectText}` : injectText;
    });
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, 30);
  }, [injectNonce, injectText]);

  useEffect(() => {
    try {
      if (text) localStorage.setItem(draftKey, text);
      else localStorage.removeItem(draftKey);
    } catch {
      toastError("草稿未能保存到本机，请在离开前复制内容");
    }
  }, [text, draftKey]);

  useEffect(() => {
    if (prefill !== undefined && prefillNonce !== lastPrefill.current) {
      lastPrefill.current = prefillNonce;
      setText(prefill);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    }
  }, [prefill, prefillNonce]);

  // Load branch list for draft worktree selection.
  useEffect(() => {
    if (sessionId || !dir) {
      setRepoInfo(null);
      return;
    }
    let alive = true;
    call("GitHistory", dir)
      .then((repo) => {
        if (!alive || !repo) return;
        setRepoInfo({ current: repo.current || "", branches: Array.isArray(repo.branches) ? repo.branches : [] });
      })
      .catch(() => {
        if (alive) setRepoInfo(null);
      });
    return () => {
      alive = false;
    };
  }, [dir, sessionId]);

  const addPickedAttachments = useCallback((items: PickedAttachment[]) => {
    const nextImages: ImageAttachment[] = [];
    const nextFiles: PickedAttachment[] = [];
    for (const item of items) {
      if (item.image && item.data) {
        nextImages.push({ name: item.name, mime_type: item.mimeType, data: item.data, path: item.path });
      } else {
        nextFiles.push(item);
      }
    }
    if (nextImages.length) setImages((prev) => [...prev, ...nextImages].slice(0, 4));
    if (nextFiles.length) setFiles((prev) => [...prev, ...nextFiles].slice(0, 6));
  }, []);

  useEffect(() => {
    const handler = (ev: Event) => {
      const items = (ev as CustomEvent<PickedAttachment[]>).detail;
      if (!Array.isArray(items) || !items.length) return;
      addPickedAttachments(items);
    };
    window.addEventListener("mote:add-attachments", handler);
    return () => window.removeEventListener("mote:add-attachments", handler);
  }, [addPickedAttachments]);

  // Auto-grow textarea.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = hero ? 260 : 220;
    el.style.height = Math.min(el.scrollHeight, max) + "px";
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  }, [text, hero]);

  useEffect(() => {
    if (autoFocus) requestAnimationFrame(() => textareaRef.current?.focus());
  }, [autoFocus]);

  // Global image drop dispatch from App.
  useEffect(() => {
    const handler = (ev: Event) => {
      const items = (ev as CustomEvent<ImageAttachment[]>).detail;
      if (!Array.isArray(items) || !items.length) return;
      setImages((prev) => [...prev, ...items].slice(0, 4));
    };
    window.addEventListener("mote:add-images", handler);
    return () => window.removeEventListener("mote:add-images", handler);
  }, []);

  // Close dropdown menus on outside click.
  useEffect(() => {
    if (!openMenu && !mention && !contextOpen) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
        setMention(null);
        setContextOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [openMenu, mention, contextOpen]);

  const modelProviders = useMemo<ProviderModels[]>(() => {
    if (catalog?.providers?.length) {
      return catalog.providers.map((p) => ({
        id: p.id,
        displayName: p.display_name || p.id,
        kind: p.kind,
        configured: p.configured,
        keyless: p.keyless,
        models: p.models || [],
      }));
    }
    if (providers?.providers?.length) {
      return providers.providers.map((p) => ({
        id: p.id,
        displayName: p.displayName || p.id,
        kind: p.kind,
        configured: p.configured,
        keyless: p.keyless,
        models: (p.models || []).map((mid) => ({
          id: mid,
          thinking_levels: heuristicLevels(p.kind, mid),
          context_window: p.contextWindow,
        })),
      }));
    }
    return [];
  }, [catalog, providers]);

  const selectedProvider = modelProviders.find((p) => p.id === currentModel?.provider);
  const selectedModelInfo = selectedProvider?.models.find((m) => m.id === currentModel?.model);
  const effortLevels = useMemo(() => {
    if (!currentModel) return [];
    if (selectedModelInfo?.thinking_levels?.length) return selectedModelInfo.thinking_levels;
    if (selectedProvider) return heuristicLevels(selectedProvider.kind, currentModel.model);
    return [];
  }, [currentModel, selectedModelInfo, selectedProvider]);

  const flatModels = useMemo(() => {
    const q = menuQuery.trim().toLowerCase();
    const out: Array<{ provider: ProviderModels; model: ModelInfo }> = [];
    for (const p of modelProviders) {
      for (const m of p.models) {
        if (!q || m.id.toLowerCase().includes(q) || p.displayName.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)) {
          out.push({ provider: p, model: m });
        }
      }
    }
    return out;
  }, [modelProviders, menuQuery]);

  const slashMatches = useMemo(() => {
    const query = mention?.kind === "slash" ? mention.query.toLowerCase() : "";
    const matchRank = (keys: string[], label: string): number => {
      if (!query) return 0;
      const loweredKeys = keys.map((k) => k.toLowerCase());
      if (loweredKeys.some((k) => k === query)) return 0;
      if (loweredKeys.some((k) => k.startsWith(query))) return 1;
      if (loweredKeys.some((k) => k.includes(query)) || label.toLowerCase().includes(query)) return 2;
      return 3;
    };
    const available = BUILTIN_SLASH.filter((c) => {
      if (!sessionId && ["compact", "export", "fork"].includes(c.id)) return false;
      if (c.id === "goal" && (!canGoal || busy)) return false;
      return true;
    });
    const builtins = available
      .filter((c) => !query || c.id.includes(query) || c.label.toLowerCase().includes(query))
      .map((c) => ({
        id: c.id,
        label: c.label,
        desc: c.desc,
        sourceTag: undefined as string | undefined,
        icon: c.icon,
        kind: "builtin" as const,
        rank: matchRank([c.id], c.label),
        groupOrder: 0,
      }));
    const enabledSkills = (skills || [])
      .filter((s) => s.enabled !== false)
      .filter(
        (s) =>
          !query ||
          (s.name || "").toLowerCase().includes(query) ||
          (s.dir || "").toLowerCase().includes(query) ||
          (s.description || "").toLowerCase().includes(query),
      )
      .map((s) => ({
        id: `skill:${s.scope}:${s.dir || s.name}`,
        label: s.name || s.dir,
        desc: s.description || "Agent Skill",
        sourceTag: skillSourceLabel(s.scope),
        icon: <BookOpen size={14} />,
        kind: "skill" as const,
        skill: s,
        rank: matchRank([s.name || "", s.dir || ""], s.name || s.dir || ""),
        groupOrder: 1,
      }));
    const customs = (commands || [])
      .filter((c) => !query || c.name.toLowerCase().includes(query) || c.description.toLowerCase().includes(query))
      .map((c) => ({
        id: `cmd:${c.name}`,
        label: `/${c.name}`,
        desc: c.description || "自定义命令",
        sourceTag: "命令",
        icon: <Slash size={14} />,
        kind: "command" as const,
        command: c,
        rank: matchRank([c.name], c.name),
        groupOrder: 2,
      }));
    if (!query) {
      return [...builtins, ...enabledSkills.slice(0, 8), ...customs.slice(0, 6)].slice(0, 16);
    }
    return [...builtins, ...enabledSkills, ...customs]
      .sort((a, b) => a.rank - b.rank || a.groupOrder - b.groupOrder)
      .slice(0, 16);
  }, [mention, commands, skills, sessionId]);

  const loadFiles = useCallback(async () => {
    if (filesCache.current && filesCache.current.dir === dir && Date.now() - filesCache.current.at < 60_000) {
      return filesCache.current.files;
    }
    try {
      const files = await call("ListFiles", dir);
      filesCache.current = { dir, files, at: Date.now() };
      return files;
    } catch {
      return [];
    }
  }, [dir]);

  useEffect(() => {
    if (mention?.kind !== "file") {
      setFileMatches([]);
      return;
    }
    let cancelled = false;
    setFileLoading(true);
    const timer = window.setTimeout(async () => {
      const files = await loadFiles();
      if (cancelled) return;
      const q = mention.query.toLowerCase();
      const scored = files
        .map((f) => {
          const lower = f.toLowerCase();
          const base = lower.split("/").pop() || lower;
          let score = 0;
          if (!q) score = 1;
          else if (base.startsWith(q)) score = 4;
          else if (base.includes(q)) score = 3;
          else if (lower.includes(q)) score = 2;
          return { f, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.f.length - b.f.length)
        .slice(0, 10)
        .map((x) => x.f);
      setFileMatches(scored);
      setFileLoading(false);
      setMention((m) => (m && m.kind === "file" ? { ...m, index: Math.min(m.index, Math.max(0, scored.length - 1)) } : m));
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mention?.kind, mention?.query, dir, loadFiles]);

  const updateMention = (value: string, caret: number) => {
    const before = value.slice(0, caret);
    const slash = before.match(/^\/([^\s/]*)$/);
    if (slash) {
      setMention((m) => ({ kind: "slash", query: slash[1], start: 0, index: m?.kind === "slash" && m.query === slash[1] ? Math.min(m.index, 15) : 0 }));
      return;
    }
    const file = before.match(/(?:^|\s)@([\w./-]*)$/);
    if (file) {
      const token = file[0];
      const start = caret - (token.length - (token.startsWith("@") ? 0 : 1));
      setMention((m) => ({ kind: "file", query: file[1], start, index: m?.kind === "file" && m.query === file[1] ? m.index : 0 }));
      return;
    }
    setMention(null);
  };

  const applyMention = (index: number) => {
    if (!mention) return;
    const el = textareaRef.current;
    const caret = el?.selectionStart ?? text.length;
    if (mention.kind === "file") {
      const path = fileMatches[index];
      if (!path) return;
      const next = text.slice(0, mention.start) + "@" + path + " " + text.slice(caret);
      setText(next);
      setMention(null);
      requestAnimationFrame(() => {
        const pos = mention.start + path.length + 2;
        el?.focus();
        el?.setSelectionRange(pos, pos);
      });
      return;
    }
    const item = slashMatches[index];
    if (!item) return;
    setMention(null);
    if (item.kind === "skill") {
      setBoundSkill(item.skill);
      setText("");
      requestAnimationFrame(() => {
        el?.focus();
      });
    } else if (item.kind === "builtin") {
      if (item.id === "goal") {
        setGoalMode(true);
        setText("");
        requestAnimationFrame(() => el?.focus());
      } else if (["auto", "plan", "yolo"].includes(item.id)) {
        onSelectMode(item.id);
        setText("");
      } else if (item.id === "clear") {
        setText("");
        setBoundSkill(null);
      } else {
        setText("");
        onSlashAction?.(item.id);
      }
    } else if (item.kind === "command") {
      const body = stripFrontmatter(item.command.content);
      setText(body + (body.endsWith(" ") ? "" : " "));
      requestAnimationFrame(() => {
        el?.focus();
        const len = body.length + 1;
        el?.setSelectionRange(len, len);
      });
    }
  };

  const addFilesFromInput = async (fileList: FileList | null) => {
    if (!fileList) return;
    const accepted: ImageAttachment[] = [];
    for (const file of Array.from(fileList)) {
      if (!file.type.startsWith("image/") || images.length + accepted.length >= 4) continue;
      if (file.size > 8 << 20) {
        toastError(`${file.name} 超过 8 MiB`);
        continue;
      }
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      accepted.push({ name: file.name, mime_type: file.type, data });
    }
    if (accepted.length) setImages((prev) => [...prev, ...accepted].slice(0, 4));
  };

  const pickAttachments = async () => {
    if (images.length >= 4 && files.length >= 6) return;
    try {
      const picked = await call("PickAttachments", dir);
      if (!picked?.length) return;
      addPickedAttachments(picked);
    } catch (e) {
      toastError(e);
    }
  };

  const submit = async () => {
    if (sending || !restored) return;
    const trimmed = text.trim();
    if (goalMode && onStartGoal) {
      if (!trimmed && !boundSkill) return;
      if (hasAttachments) {
        toastError("目标模式暂不支持直接附带图片或文件，请先移除附件或用 @ 引用工作区文件");
        return;
      }
      let maxCycles: number | undefined;
      if (goalMaxCycles.trim()) {
        const parsed = Number(goalMaxCycles.trim());
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 30) {
          toastError("最大轮数需为 1 到 30 之间的整数");
          return;
        }
        maxCycles = parsed;
      }
      let maxCost: number | undefined;
      if (goalMaxCost.trim()) {
        const parsed = Number(goalMaxCost.trim());
        if (!Number.isFinite(parsed) || parsed <= 0) {
          toastError("费用上限需为大于 0 的数字");
          return;
        }
        maxCost = parsed;
      }
      const skillName = boundSkill?.name || boundSkill?.dir || "";
      const goalBody = boundSkill
        ? `请先调用 load_skill("${skillName}") 并严格遵循该技能指令完成以下目标：\n\n${trimmed || "请按该技能流程完成当前工作区目标。"}`
        : trimmed;
      setSending(true);
      try {
        const result = await onStartGoal({
          goal: goalBody,
          verify: goalVerify.trim() || undefined,
          max_cycles: maxCycles,
          max_cost_usd: maxCost,
        });
        if (result === false) return;
        setText("");
        setBoundSkill(null);
        setGoalMode(false);
        setGoalAdvanced(false);
        setMention(null);
        try {
          localStorage.removeItem(draftKey);
        } catch {
          /* ignore */
        }
      } finally {
        setSending(false);
        requestAnimationFrame(() => textareaRef.current?.focus());
      }
      return;
    }
    if (!trimmed && !boundSkill && images.length === 0 && files.length === 0) return;
    const taskBody =
      trimmed ||
      (boundSkill
        ? "请按该技能流程协助我完成当前工作区的相关任务，如缺少目标信息请先询问。"
        : files.length
          ? "请查看附件。"
          : images.length
            ? "请检查附件中的图片。"
            : "");
    const skillName = boundSkill?.name || boundSkill?.dir || "";
    const body = boundSkill
      ? `请先调用 load_skill("${skillName}") 并严格遵循该技能指令完成以下任务：\n\n${taskBody}`
      : taskBody;
    const payload: PromptRequest = {
      text: body,
      images: images.length ? images : undefined,
      files: files.length ? files : undefined,
      queueMode: busy ? (queueMode === "steer" && !hasAttachments ? "steer" : "enqueue") : undefined,
    };
    setSending(true);
    try {
      const result = await onSend(payload);
      if (result === false) return;
      setText("");
      setBoundSkill(null);
      setImages((current) => current.filter((image) => !images.includes(image)));
      setFiles((current) => current.filter((file) => !files.includes(file)));
      // Creating a session unmounts the draft composer before onSend resolves.
      void draftAttachments(draftKey, { images: [], files: [] }).catch(() => toastError("无法清除草稿附件"));
      setMention(null);
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* ignore */
      }
    } finally {
      setSending(false);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || composingRef.current || e.keyCode === 229) return;
    const menuOpen = mention && (mention.kind === "slash" ? slashMatches.length > 0 : fileMatches.length > 0);
    if (menuOpen) {
      const count = mention.kind === "slash" ? slashMatches.length : fileMatches.length;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMention({ ...mention, index: (mention.index + 1) % count });
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMention({ ...mention, index: (mention.index - 1 + count) % count });
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        applyMention(mention.index);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMention(null);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  const onInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value;
    setText(value);
    updateMention(value, e.target.selectionStart ?? value.length);
  };

  const menuOpenCount = mention?.kind === "file" ? fileMatches.length : slashMatches.length;
  const contextWindow = selectedModelInfo?.context_window || 0;
  const ctxTokens = contextTokens || 0;
  const contextPct = contextWindow > 0 && ctxTokens > 0 ? Math.min(100, Math.round((ctxTokens / contextWindow) * 100)) : 0;
  const env = draftEnv || "local";
  const canPickEnv = !sessionId && Boolean(repoInfo);
  const branchOptions = repoInfo?.branches || [];

  return (
    <div ref={rootRef} className={cx("composer", hero && "composer-hero", busy && "is-busy", goalMode && "is-goal")}>
      {goalMode && (
        <div className="composer-goal-bar">
          <div className="composer-goal-head">
            <span className="composer-goal-badge">
              <Target size={13} />
              目标模式
            </span>
            <span className="composer-goal-desc">自动多轮执行直至验收通过或达到上限</span>
            {!goalAdvanced && (goalVerify.trim() || goalMaxCycles.trim() || goalMaxCost.trim()) && (
              <span className="composer-goal-chips">
                {goalVerify.trim() && <span className="composer-goal-chip mono">验证: {goalVerify.trim()}</span>}
                {goalMaxCycles.trim() && <span className="composer-goal-chip mono">≤{goalMaxCycles.trim()} 轮</span>}
                {goalMaxCost.trim() && <span className="composer-goal-chip mono">≤${goalMaxCost.trim()}</span>}
              </span>
            )}
            <div className="composer-goal-actions">
              <button
                type="button"
                className={cx("composer-goal-btn", goalAdvanced && "active")}
                onClick={() => setGoalAdvanced((v) => !v)}
              >
                <SlidersHorizontal size={12} />
                高级选项
              </button>
              <button
                type="button"
                className="composer-goal-close"
                aria-label="退出目标模式"
                title="退出目标模式"
                onClick={() => setGoalMode(false)}
              >
                <X size={13} />
              </button>
            </div>
          </div>
          {goalAdvanced && (
            <div className="composer-goal-fields">
              <label className="composer-goal-field is-verify">
                <span>验证命令</span>
                <div className="composer-goal-input-row">
                  <input
                    className="composer-goal-input mono"
                    placeholder="留空不自动跑命令，或填 auto / go test ./..."
                    value={goalVerify}
                    onChange={(e) => setGoalVerify(e.target.value)}
                  />
                  <button
                    type="button"
                    className={cx("composer-goal-preset", goalVerify.trim() === "auto" && "active")}
                    title="自动检测项目测试命令"
                    onClick={() => setGoalVerify(goalVerify.trim() === "auto" ? "" : "auto")}
                  >
                    auto
                  </button>
                </div>
              </label>
              <label className="composer-goal-field is-num">
                <span>最大轮数</span>
                <input
                  className="composer-goal-input mono"
                  type="number"
                  min={1}
                  max={30}
                  step={1}
                  placeholder="默认 8"
                  value={goalMaxCycles}
                  onChange={(e) => setGoalMaxCycles(e.target.value)}
                />
              </label>
              <label className="composer-goal-field is-num">
                <span>费用上限 ($)</span>
                <input
                  className="composer-goal-input mono"
                  type="number"
                  min={0.01}
                  step={0.5}
                  placeholder="不限"
                  value={goalMaxCost}
                  onChange={(e) => setGoalMaxCost(e.target.value)}
                />
              </label>
            </div>
          )}
        </div>
      )}
      {images.length > 0 && (
        <div className="composer-attachments">
          {images.map((img, i) => (
            <div key={i} className="composer-attachment" title={img.name || "图片"}>
              <img src={`data:${img.mime_type};base64,${img.data}`} alt={img.name || "附件"} />
              <button
                type="button"
                aria-label="移除图片"
                className="composer-attachment-remove"
                onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== i))}
              >
                <X size={11} />
              </button>
            </div>
          ))}
          {images.length > 0 && <span className="composer-attachments-count">{images.length}/4</span>}
        </div>
      )}
      {files.length > 0 && (
        <div className="composer-files" aria-label="附件列表">
          {files.map((f, i) => (
            <span
              key={`${f.name}-${i}`}
              className={cx("composer-file-chip", isPdfAttachment(f) && "is-pdf")}
              title={`${f.mimeType || "file"}${f.path ? ` · ${f.path}` : ""}`}
            >
              <span className="composer-file-glyph">{attachmentLabel(f)}</span>
              <span className="composer-file-name truncate">{f.name}</span>
              <span className="composer-file-size">{formatBytes(f.size)}</span>
              <button
                type="button"
                aria-label="移除附件"
                className="composer-file-remove"
                onClick={() => setFiles((prev) => prev.filter((_, idx) => idx !== i))}
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}

      {boundSkill && (
        <div className="composer-skills" aria-label="已绑定技能">
          <span className="composer-skill-chip" title={boundSkill.description || boundSkill.path}>
            <BookOpen size={12} />
            <span className="composer-skill-name">/{boundSkill.name || boundSkill.dir}</span>
            <span className="composer-skill-source">{skillSourceLabel(boundSkill.scope)}</span>
            <button
              type="button"
              aria-label="取消绑定技能"
              className="composer-file-remove"
              onClick={() => setBoundSkill(null)}
            >
              <X size={11} />
            </button>
          </span>
        </div>
      )}

      <textarea
        ref={textareaRef}
        readOnly={sending}
        className="composer-input"
        value={text}
        rows={1}
        spellCheck={false}
        placeholder={
          goalMode
            ? "描述你要达成的目标（例如：修复所有失败测试并补充边界用例）…"
            : placeholder || (busy ? (queueMode === "steer" ? "引导当前回合…" : "为当前会话排队一条后续消息…") : "描述你想构建、修复或调查的内容…")
        }
        onChange={onInput}
        onKeyDown={onKeyDown}
        onCompositionStart={() => (composingRef.current = true)}
        onCompositionEnd={(e) => {
          composingRef.current = false;
          updateMention(e.currentTarget.value, e.currentTarget.selectionStart ?? e.currentTarget.value.length);
        }}
        onPaste={(e) => {
          const files = e.clipboardData?.files;
          if (files && files.length && Array.from(files).some((f) => f.type.startsWith("image/"))) {
            e.preventDefault();
            void addFilesFromInput(files);
          }
        }}
        onClick={(e) => updateMention(e.currentTarget.value, e.currentTarget.selectionStart ?? 0)}
      />

      {mention && menuOpenCount > 0 && (
        <div className="composer-popover composer-mention">
          <div className="composer-mention-head">
            {mention.kind === "slash" ? <Slash size={12} /> : <AtSign size={12} />}
            <span>{mention.kind === "slash" ? "技能与命令" : "文件"}</span>
            {mention.kind === "file" && fileLoading && <span className="spinner" style={{ width: 11, height: 11 }} />}
          </div>
          <div className="composer-mention-list">
            {mention.kind === "slash"
              ? slashMatches.map((item, i) => (
                  <button
                    type="button"
                    key={item.id}
                    className={cx("composer-mention-item", i === mention.index && "active")}
                    onMouseEnter={() => setMention({ ...mention, index: i })}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyMention(i);
                    }}
                  >
                    <span className="composer-mention-icon">{item.icon}</span>
                    <span className="composer-mention-title">{item.label}</span>
                    {item.sourceTag && (
                      <span
                        className={cx(
                          "composer-mention-tag",
                          item.kind === "skill" ? "is-skill" : "is-cmd",
                        )}
                      >
                        {item.sourceTag}
                      </span>
                    )}
                    <span className="composer-mention-desc">{item.desc}</span>
                  </button>
                ))
              : fileMatches.map((file, i) => {
                  const base = file.split("/").pop() || file;
                  const dirPart = file.slice(0, Math.max(0, file.length - base.length));
                  return (
                    <button
                      type="button"
                      key={file}
                      className={cx("composer-mention-item", i === mention.index && "active")}
                      onMouseEnter={() => setMention({ ...mention, index: i })}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applyMention(i);
                      }}
                    >
                      <span className="composer-mention-icon">
                        <FileCode2 size={14} />
                      </span>
                      <span className="composer-mention-title">{base}</span>
                      <span className="composer-mention-desc truncate">{dirPart}</span>
                    </button>
                  );
                })}
          </div>
        </div>
      )}

      <div className="composer-bar">
        <div className="composer-tools">
          <button
            type="button"
            className="composer-tool icon-only"
            title={goalMode ? "目标模式暂不支持直接添加附件，请用 @ 引用文件" : "添加附件（图片、PDF 与文件）"}
            aria-label="添加附件"
            onClick={() => void pickAttachments()}
            disabled={goalMode || (images.length >= 4 && files.length >= 6)}
          >
            <Paperclip size={15} />
          </button>

          {onStartGoal && (
            <button
              type="button"
              className={cx("composer-tool composer-goal-toggle", goalMode && "is-active")}
              title={
                goalSupported === false
                  ? "当前 Mote 内核版本不支持目标模式，请升级运行时"
                  : busy
                    ? "当前会话运行中，等待结束后可启动目标"
                    : goalMode
                      ? "退出目标模式"
                      : "目标模式：自动多轮执行并验收"
              }
              aria-pressed={goalMode}
              disabled={!canGoal || busy}
              onClick={() => {
                setGoalMode((v) => !v);
                requestAnimationFrame(() => textareaRef.current?.focus());
              }}
            >
              <Target size={14} />
              <span className="composer-tool-label">目标</span>
            </button>
          )}

          {canPickEnv && (
            <div className="composer-tool-wrap">
              <button
                type="button"
                className={cx("composer-tool composer-env-tool", openMenu === "env" && "open", env === "worktree" && "is-worktree")}
                title="运行环境"
                onClick={() => setOpenMenu(openMenu === "env" ? null : "env")}
              >
                {env === "worktree" ? <GitFork size={14} /> : <Laptop size={14} />}
                <span className="composer-tool-label">{env === "worktree" ? "工作树" : "本地"}</span>
                <ChevronDown size={12} />
              </button>
              {openMenu === "env" && (
                <div className="composer-popover composer-menu composer-menu-env">
                  <button
                    type="button"
                    className={cx("composer-menu-item", env === "local" && "selected")}
                    onClick={() => {
                      setOpenMenu(null);
                      if (env !== "local") onSelectDraftEnv?.("local");
                    }}
                  >
                    <span className="composer-mode-icon"><Laptop size={14} /></span>
                    <div className="composer-menu-item-main">
                      <span className="composer-menu-item-title">本地</span>
                      <span className="composer-menu-item-sub">直接在当前工作区中运行</span>
                    </div>
                    {env === "local" && <Check size={14} className="composer-check" />}
                  </button>
                  <button
                    type="button"
                    className={cx("composer-menu-item", env === "worktree" && "selected")}
                    onClick={() => {
                      setOpenMenu(null);
                      if (env !== "worktree") onSelectDraftEnv?.("worktree", draftBaseBranch || repoInfo?.current || undefined);
                    }}
                  >
                    <span className="composer-mode-icon"><GitFork size={14} /></span>
                    <div className="composer-menu-item-main">
                      <span className="composer-menu-item-title">工作树</span>
                      <span className="composer-menu-item-sub">
                        从 {draftBaseBranch || repoInfo?.current || "HEAD"} 创建隔离分支与工作树，避免影响当前检出
                      </span>
                    </div>
                    {env === "worktree" && <Check size={14} className="composer-check" />}
                  </button>
                </div>
              )}
            </div>
          )}

          {canPickEnv && env === "worktree" && branchOptions.length > 0 && (
            <div className="composer-tool-wrap">
              <button
                type="button"
                className={cx("composer-tool composer-branch-tool", openMenu === "branch" && "open")}
                title="选择工作树的基础分支"
                onClick={() => setOpenMenu(openMenu === "branch" ? null : "branch")}
              >
                <GitBranch size={14} />
                <span className="composer-tool-label">{draftBaseBranch || repoInfo?.current || "HEAD"}</span>
                <ChevronDown size={12} />
              </button>
              {openMenu === "branch" && (
                <div className="composer-popover composer-menu composer-menu-branch">
                  <div className="composer-menu-label">基础分支</div>
                  {branchOptions.map((b) => {
                    const selected = (draftBaseBranch || repoInfo?.current || "") === b;
                    return (
                      <button
                        type="button"
                        key={b}
                        className={cx("composer-menu-item", selected && "selected")}
                        onClick={() => {
                          setOpenMenu(null);
                          onSelectDraftBaseBranch?.(b);
                        }}
                      >
                        <div className="composer-menu-item-main">
                          <span className="composer-menu-item-title mono">{b}</span>
                          {b === repoInfo?.current && <span className="composer-menu-item-sub">当前分支</span>}
                        </div>
                        {selected && <Check size={14} className="composer-check" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="composer-tool-wrap">
            <button
              type="button"
              className={cx("composer-tool", openMenu === "model" && "open")}
              title="选择模型"
              onClick={() => {
                setMenuQuery("");
                setOpenMenu(openMenu === "model" ? null : "model");
              }}
            >
              <Cpu size={14} />
              <span className="composer-tool-label">
                {currentModel ? currentModel.model : "选择模型"}
              </span>
              {currentModel && <span className="composer-tool-provider">{currentModel.provider}</span>}
              <ChevronDown size={12} />
            </button>
            {openMenu === "model" && (
              <div className="composer-popover composer-menu composer-menu-model">
                <input
                  className="composer-menu-search"
                  autoFocus
                  placeholder="搜索模型…"
                  value={menuQuery}
                  onChange={(e) => setMenuQuery(e.target.value)}
                />
                <div className="composer-menu-scroll">
                  {flatModels.length === 0 && (
                    <div className="composer-menu-empty">
                      暂无可用的模型。
                      {onOpenProviders && (
                        <button
                          type="button"
                          className="composer-link"
                          onClick={() => {
                            setOpenMenu(null);
                            onOpenProviders();
                          }}
                        >
                          配置提供商
                        </button>
                      )}
                    </div>
                  )}
                  {flatModels.map(({ provider, model }) => {
                    const active = currentModel?.provider === provider.id && currentModel?.model === model.id;
                    return (
                      <button
                        type="button"
                        key={`${provider.id}/${model.id}`}
                        className={cx("composer-menu-item", active && "selected")}
                        onClick={() => {
                          setOpenMenu(null);
                          if (!active) onSelectModel(provider.id, model.id);
                        }}
                      >
                        <div className="composer-menu-item-main">
                          <span className="composer-menu-item-title">{model.id}</span>
                          <span className="composer-menu-item-sub">
                            {provider.displayName}
                            {model.context_window ? ` · ${Math.round(model.context_window / 1000)}k 上下文` : ""}
                            {!provider.configured ? " · 需要 API 密钥" : ""}
                          </span>
                        </div>
                        {active && <Check size={14} className="composer-check" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {effortLevels.length > 0 && (
            <div className="composer-tool-wrap">
              <button
                type="button"
                className={cx("composer-tool", openMenu === "effort" && "open")}
                title="推理强度"
                onClick={() => setOpenMenu(openMenu === "effort" ? null : "effort")}
              >
                <Gauge size={14} />
                <span className="composer-tool-label">{effort ? effortLabel(effort) : "推理强度"}</span>
                <ChevronDown size={12} />
              </button>
              {openMenu === "effort" && (
                <div className="composer-popover composer-menu">
                  <button
                    type="button"
                    className={cx("composer-menu-item", !effort && "selected")}
                    onClick={() => {
                      setOpenMenu(null);
                      onSelectEffort("");
                    }}
                  >
                    <div className="composer-menu-item-main">
                      <span className="composer-menu-item-title">默认</span>
                    </div>
                    {!effort && <Check size={14} className="composer-check" />}
                  </button>
                  {effortLevels.map((level) => (
                    <button
                      type="button"
                      key={level}
                      className={cx("composer-menu-item", effort === level && "selected")}
                      onClick={() => {
                        setOpenMenu(null);
                        if (effort !== level) onSelectEffort(level);
                      }}
                    >
                      <div className="composer-menu-item-main">
                        <span className="composer-menu-item-title">{effortLabel(level)}</span>
                      </div>
                      {effort === level && <Check size={14} className="composer-check" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="composer-tool-wrap">
            <button
              type="button"
              className={cx("composer-tool", openMenu === "mode" && "open", `mode-${mode || "auto"}`)}
              title="权限模式"
              onClick={() => setOpenMenu(openMenu === "mode" ? null : "mode")}
            >
              {MODES.find((m) => m.value === (mode || "auto"))?.icon || <ShieldCheck size={14} />}
              <span className="composer-tool-label">{modeLabel(mode)}</span>
              <ChevronDown size={12} />
            </button>
            {openMenu === "mode" && (
              <div className="composer-popover composer-menu composer-menu-mode">
                {MODES.map((m) => (
                  <button
                    type="button"
                    key={m.value}
                    className={cx("composer-menu-item mode-item", (mode || "auto") === m.value && "selected")}
                    onClick={() => {
                      setOpenMenu(null);
                      if ((mode || "auto") !== m.value) onSelectMode(m.value);
                    }}
                  >
                    <span className={`composer-mode-icon mode-${m.value}`}>{m.icon}</span>
                    <div className="composer-menu-item-main">
                      <span className="composer-menu-item-title">{m.label}</span>
                      <span className="composer-menu-item-sub">{m.desc}</span>
                    </div>
                    {(mode || "auto") === m.value && <Check size={14} className="composer-check" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="composer-actions">
          {(contextWindow > 0 || usage) && (
            <div className="composer-context">
              <button
                type="button"
                className={cx("composer-context-btn", contextOpen && "open")}
                onClick={() => setContextOpen((v) => !v)}
                title="上下文占用（按最近模型步输入 token 估算）"
                aria-expanded={contextOpen}
              >
                <Gauge size={13} />
                <span className="composer-context-label">上下文</span>
                <span className="composer-context-track" aria-hidden="true">
                  <span
                    className={cx("composer-context-fill", contextPct >= 85 && "is-high", contextPct >= 60 && contextPct < 85 && "is-mid")}
                    style={{ width: `${contextPct}%` }}
                  />
                </span>
                <span className="composer-context-pct mono">{contextWindow > 0 ? `${contextPct}%` : "—"}</span>
                <span className="composer-context-raw mono">
                  {formatNumber(ctxTokens)}
                  {contextWindow > 0 ? ` / ${formatNumber(contextWindow)}` : ""}
                </span>
              </button>
              {contextOpen && (
                <div className="composer-popover composer-context-pop">
                  <div className="composer-context-pop-head">
                    <span>上下文占用</span>
                    <span className="mono">{contextPct}%</span>
                  </div>
                  <div className="composer-context-bar">
                    <span
                      className={cx("composer-context-fill", contextPct >= 85 && "is-high", contextPct >= 60 && contextPct < 85 && "is-mid")}
                      style={{ width: `${contextPct}%` }}
                    />
                  </div>
                  <div className="composer-context-rows">
                    <div><span>最近一步输入</span><span className="mono">{formatNumber(ctxTokens)} tokens</span></div>
                    <div><span>模型上下文窗口</span><span className="mono">{contextWindow > 0 ? `${formatNumber(contextWindow)} tokens` : "未知"}</span></div>
                    {usage && (
                      <>
                        <div><span>最近回合输出</span><span className="mono">{formatNumber(usage.output_tokens || 0)} tokens</span></div>
                        {(usage.cache_read_tokens || 0) > 0 && (
                          <div><span>缓存读取</span><span className="mono">{formatNumber(usage.cache_read_tokens)} tokens</span></div>
                        )}
                        {(usage.cache_write_tokens || 0) > 0 && (
                          <div><span>缓存写入</span><span className="mono">{formatNumber(usage.cache_write_tokens)} tokens</span></div>
                        )}
                        {(usage.cost_usd || 0) > 0 && (
                          <div><span>最近回合费用</span><span className="mono">{formatCost(usage.cost_usd)}</span></div>
                        )}
                      </>
                    )}
                  </div>
                  <div className="composer-context-note">
                    占用按最近一次模型步的输入 token 近似；精确分类明细待 Mote 内核提供。
                  </div>
                </div>
              )}
            </div>
          )}
          {busy && (
            <>
              <div className="composer-queue-toggle" role="tablist" title="当前回合运行期间如何处理这条消息？">
                <button
                  type="button"
                  role="tab"
                  aria-selected={queueMode === "queue"}
                  className={cx("composer-queue-opt", queueMode === "queue" && "active")}
                  onClick={() => setQueueMode("queue")}
                >
                  排队
                </button>
                <button
                  type="button"
                  role="tab"
                  disabled={hasAttachments}
                  title={hasAttachments ? "插话仅支持文字，附件将排队发送" : undefined}
                  aria-selected={queueMode === "steer"}
                  className={cx("composer-queue-opt", queueMode === "steer" && "active")}
                  onClick={() => setQueueMode("steer")}
                >
                  插话
                </button>
              </div>
              <button
                type="button"
                className="composer-stop"
                title="停止当前回合 (Esc)"
                aria-label="停止回合"
                disabled={stopping}
                onClick={onStop}
              >
                {stopping ? <span className="spinner" style={{ width: 13, height: 13 }} /> : <Square size={12} fill="currentColor" />}
              </button>
            </>
          )}
          <button
            type="button"
            className={cx("composer-send", goalMode && "is-goal")}
            title={goalMode ? "启动目标 (↵)" : busy ? (queueMode === "steer" ? "发送引导指令" : "加入队列") : "发送 (↵)"}
            aria-label={goalMode ? "启动目标" : "发送"}
            disabled={!restored || sending || (goalMode ? !text.trim() && !boundSkill : !text.trim() && !boundSkill && !hasAttachments)}
            onClick={() => void submit()}
          >
            {sending ? <span className="spinner" style={{ width: 14, height: 14 }} /> : goalMode ? <Target size={16} /> : <ArrowUp size={17} strokeWidth={2.4} />}
          </button>
        </div>
      </div>
    </div>
  );
}

export { ImagePlus };
