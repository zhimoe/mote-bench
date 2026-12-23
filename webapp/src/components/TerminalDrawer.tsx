/* Integrated terminal drawer — xterm.js tabs backed by the Go host's PTY sessions. */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import type { ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { AlertTriangle, Copy, Maximize2, Minimize2, MessageSquare, Plus, SquareTerminal, X } from "lucide-react";
import { call, on } from "../bridge";
import type { TerminalDataEvent, TerminalExitEvent, TerminalSessionInfo } from "../types";
import { basename, cx } from "../lib/format";
import { Button, Spinner, toast, toastError } from "./ui";

export interface TerminalDrawerProps {
  open: boolean;
  onClose: () => void;
  /** Workspace directory used for new tabs. */
  dir: string;
  /** Resolved effective theme. */
  theme: "dark" | "light";
  /** Persisted/controlled height in px (e.g. 280). */
  height: number;
  onHeightChange: (height: number) => void;
  onInjectText?: (text: string) => void;
}

const MAX_OUTPUT_BUF = 32 * 1024;
const ERROR_LINE_RE =
  /(?:\b(?:FAIL|FAILED|FATAL|PANIC|Traceback|SyntaxError|TypeError|ReferenceError|ValueError|ImportError|ModuleNotFoundError|AssertionError|ERR!|Segmentation fault|Permission denied|command not found|No such file or directory|cannot find|undefined reference)\b|\bError:\s|\bexit status [1-9]|\bexited with code [1-9]|编译失败|构建失败|测试失败|执行失败)/i;

function stripAnsi(input: string): string {
  // Strip CSI/OSC/single-char escape sequences so injected snippets stay readable.
  return input
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b[@-_]/g, "")
    .replace(/\r/g, "");
}

function decodeBase64Text(data: string): string {
  try {
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return data;
  }
}

function extractRecentError(buf: string): string {
  const lines = buf.split("\n");
  // Trim trailing blank lines.
  while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop();
  const tail = lines.slice(-60).join("\n").trim();
  return tail.length > 4000 ? tail.slice(-4000) : tail;
}

const MIN_HEIGHT = 140;
const DEFAULT_HEIGHT = 280;
const MAX_HEIGHT_RATIO = 0.72;
const MAXIMIZED_HEIGHT = "70vh";

interface TabMeta {
  id: string;
  title: string;
  dir: string;
  exited: boolean;
  exitCode?: number;
}

interface TermInstance {
  term: Terminal;
  fit: FitAddon;
  paneEl: HTMLDivElement;
  dataDisp: { dispose(): void } | null;
  selDisp: { dispose(): void } | null;
  lastCols: number;
  lastRows: number;
  exited: boolean;
}

/* --------------------------------------------------------- terminal palette */

function hexToRgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return `rgba(139, 124, 255, ${alpha})`;
  let h = m[1];
  if (h.length === 3) {
    h = h
      .split("")
      .map((c) => c + c)
      .join("");
  }
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function currentAccent(): string {
  try {
    if (typeof window === "undefined") return "#8b7cff";
    const v = window.getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v) ? v : "#8b7cff";
  } catch {
    return "#8b7cff";
  }
}

function buildTermTheme(mode: "dark" | "light"): ITheme {
  const accent = currentAccent();
  if (mode === "light") {
    return {
      background: "#fbfaf8",
      foreground: "#1c1b18",
      cursor: accent,
      cursorAccent: "#ffffff",
      selectionBackground: hexToRgba(accent, 0.2),
      selectionInactiveBackground: hexToRgba(accent, 0.1),
      black: "#3b3a36",
      red: "#c33d4e",
      green: "#16855a",
      yellow: "#a96a0a",
      blue: "#2563d9",
      magenta: "#8c4bb0",
      cyan: "#0f8a8f",
      white: "#d6d3cb",
      brightBlack: "#8a877f",
      brightRed: "#d95566",
      brightGreen: "#22a06f",
      brightYellow: "#c07d14",
      brightBlue: "#3d78e8",
      brightMagenta: "#a05ec4",
      brightCyan: "#19a0a5",
      brightWhite: "#a09d95",
    };
  }
  return {
    background: "#17181c",
    foreground: "#ecedf1",
    cursor: accent,
    cursorAccent: "#101121",
    selectionBackground: hexToRgba(accent, 0.28),
    selectionInactiveBackground: hexToRgba(accent, 0.14),
    black: "#262a33",
    red: "#f47c8a",
    green: "#4bcf99",
    yellow: "#e5b05c",
    blue: "#69adf7",
    magenta: "#d99be8",
    cyan: "#4fc9c4",
    white: "#d7dae2",
    brightBlack: "#6b7280",
    brightRed: "#ff9eaa",
    brightGreen: "#79dfb3",
    brightYellow: "#f3c67c",
    brightBlue: "#8cc2ff",
    brightMagenta: "#e9b7f3",
    brightCyan: "#76dcd6",
    brightWhite: "#ffffff",
  };
}

/* ---------------------------------------------------------- bridge plumbing */

let terminalBridgeReady = false;
let activeDataHandler: ((ev: TerminalDataEvent) => void) | null = null;
let activeExitHandler: ((ev: TerminalExitEvent) => void) | null = null;

/**
 * Subscribe to host terminal events exactly once for the page lifetime.
 * mygo has no `off`, so re-subscribing on StrictMode remounts would duplicate writes;
 * a module-level trampoline forwards to whichever drawer instance is mounted.
 */
function ensureTerminalBridge() {
  if (terminalBridgeReady) return;
  terminalBridgeReady = true;
  on("terminalData", (payload: any) => {
    activeDataHandler?.(payload as TerminalDataEvent);
  });
  on("terminalExit", (payload: any) => {
    activeExitHandler?.(payload as TerminalExitEvent);
  });
}

function terminalFontFamily(): string {
  // Put pure ASCII-width monospace fonts first so xterm.js's cell-width probe
  // in macOS WKWebView never measures a CJK or proportional fallback font.
  return "'SFMono-Regular', 'SF Mono', Consolas, DuoCode, 'DejaVu Sans Mono', 'JetBrains Mono', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', monospace";
}

function decodeBase64(data: string): Uint8Array {
  const bin = atob(data);
  const len = bin.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function writeTermData(term: Terminal, data: string) {
  if (!data) return;
  try {
    term.write(decodeBase64(data));
  } catch {
    // Not base64 (or malformed) — fall back to writing the raw string.
    try {
      term.write(data);
    } catch {
      /* terminal disposed */
    }
  }
}

function exitNotice(code?: number): string {
  const suffix = code != null ? `，退出码 ${code}` : "";
  return `\r\n\x1b[2m[进程已退出${suffix}]\x1b[0m\r\n`;
}

/* ------------------------------------------------------------------ component */

export function TerminalDrawer({ open, onClose, dir, theme, height, onHeightChange, onInjectText }: TerminalDrawerProps) {
  const [tabs, setTabs] = useState<TabMeta[]>([]);
  const [activeId, setActiveId] = useState("");
  const [opening, setOpening] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [selectionByTab, setSelectionByTab] = useState<Record<string, boolean>>({});
  const [errorTabs, setErrorTabs] = useState<Record<string, boolean>>({});
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; text: string } | null>(null);

  const rootRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const panesRef = useRef<HTMLDivElement>(null);

  const instRef = useRef(new Map<string, TermInstance>());
  const pendingDataRef = useRef(new Map<string, string[]>());
  const outputBufRef = useRef(new Map<string, string>());
  const exitedIdsRef = useRef(new Set<string>());
  const exitCodesRef = useRef(new Map<string, number>());

  const tabsRef = useRef<TabMeta[]>(tabs);
  tabsRef.current = tabs;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const maximizedRef = useRef(maximized);
  maximizedRef.current = maximized;
  const openingRef = useRef(false);
  const prevOpenRef = useRef(false);

  const latestRef = useRef({ open, dir, theme, height, onHeightChange });
  latestRef.current = { open, dir, theme, height, onHeightChange };

  /* ----- fit / resize */

  const fitNow = useCallback((tabId: string) => {
    const inst = instRef.current.get(tabId);
    if (!inst) return;
    const el = inst.paneEl;
    if (!el.isConnected || el.clientWidth <= 0 || el.clientHeight <= 0) return;
    try {
      inst.fit.fit();
    } catch {
      return;
    }
    const cols = inst.term.cols;
    const rows = inst.term.rows;
    if (cols > 0 && rows > 0 && (cols !== inst.lastCols || rows !== inst.lastRows)) {
      inst.lastCols = cols;
      inst.lastRows = rows;
      if (!inst.exited) {
        try {
          void call("TerminalResize", tabId, cols, rows).catch(() => {});
        } catch {
          /* ignore */
        }
      }
    }
  }, []);

  /* ----- create the xterm instance for a mounted pane */

  const initTerminal = useCallback((tab: TabMeta, paneEl: HTMLDivElement) => {
    if (instRef.current.has(tab.id)) return;
    const term = new Terminal({
      allowProposedApi: false,
      allowTransparency: false,
      convertEol: false,
      cursorBlink: true,
      cursorStyle: "bar",
      cursorInactiveStyle: "outline",
      fontFamily: terminalFontFamily(),
      fontSize: 13,
      fontWeight: "400",
      fontWeightBold: "600",
      lineHeight: 1.28,
      letterSpacing: 0,
      macOptionIsMeta: true,
      scrollback: 5000,
      theme: buildTermTheme(latestRef.current.theme),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(paneEl);

    const exited = exitedIdsRef.current.has(tab.id);
    const inst: TermInstance = {
      term,
      fit,
      paneEl,
      dataDisp: null,
      selDisp: null,
      lastCols: 0,
      lastRows: 0,
      exited,
    };
    if (exited) {
      try {
        term.options.disableStdin = true;
      } catch {
        /* ignore */
      }
    }
    inst.dataDisp = term.onData((data) => {
      if (inst.exited) return;
      try {
        void call("TerminalWrite", tab.id, data).catch(() => {});
      } catch {
        /* ignore */
      }
    });
    inst.selDisp = term.onSelectionChange(() => {
      const hasSel = Boolean(term.hasSelection() && term.getSelection().trim());
      setSelectionByTab((prev) => (Boolean(prev[tab.id]) === hasSel ? prev : { ...prev, [tab.id]: hasSel }));
    });
    instRef.current.set(tab.id, inst);

    // Re-fit once web fonts are ready; xterm measures cell width from the loaded font.
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (instRef.current.get(tab.id) === inst) fitNow(tab.id);
      });
    }

    // Flush any output that arrived between TerminalOpen resolving and this pane mounting.
    const buffered = pendingDataRef.current.get(tab.id);
    if (buffered && buffered.length > 0) {
      pendingDataRef.current.delete(tab.id);
      for (const chunk of buffered) writeTermData(term, chunk);
    }
    // Process already exited before the terminal was mounted.
    if (exited) {
      try {
        term.write(exitNotice(exitCodesRef.current.get(tab.id)));
      } catch {
        /* ignore */
      }
    }
  }, []);

  /* ----- tab lifecycle */

  const openTab = useCallback(async () => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    try {
      const info: TerminalSessionInfo = await call("TerminalOpen", latestRef.current.dir, 80, 24);
      if (!info || !info.id) throw new Error("终端未返回会话 ID");
      const exists = tabsRef.current.some((t) => t.id === info.id);
      if (!exists) {
        const meta: TabMeta = {
          id: info.id,
          title: info.title || "终端",
          dir: info.dir || latestRef.current.dir,
          exited: exitedIdsRef.current.has(info.id),
        };
        const next = [...tabsRef.current, meta];
        tabsRef.current = next;
        setTabs(next);
      }
      setActiveId(info.id);
    } catch (err) {
      toastError(err, "无法打开终端");
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  }, []);

  const closeTab = useCallback((id: string) => {
    const inst = instRef.current.get(id);
    instRef.current.delete(id);
    pendingDataRef.current.delete(id);
    outputBufRef.current.delete(id);
    exitedIdsRef.current.delete(id);
    exitCodesRef.current.delete(id);
    setSelectionByTab((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setErrorTabs((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (inst) {
      if (inst.dataDisp) {
        try {
          inst.dataDisp.dispose();
        } catch {
          /* ignore */
        }
        inst.dataDisp = null;
      }
      if (inst.selDisp) {
        try {
          inst.selDisp.dispose();
        } catch {
          /* ignore */
        }
        inst.selDisp = null;
      }
      try {
        inst.term.dispose();
      } catch {
        /* ignore */
      }
    }
    try {
      void call("TerminalClose", id).catch(() => {});
    } catch {
      /* ignore */
    }
    const cur = tabsRef.current;
    const idx = cur.findIndex((t) => t.id === id);
    const next = cur.filter((t) => t.id !== id);
    tabsRef.current = next;
    setTabs(next);
    setActiveId((curr) => {
      if (curr !== id) return curr;
      if (next.length === 0) return "";
      const pick = next[Math.min(idx < 0 ? 0 : idx, next.length - 1)];
      return pick ? pick.id : next[0].id;
    });
  }, []);

  /* ----- mount: host events (once) */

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

  useEffect(() => {
    const handleData = (ev: TerminalDataEvent) => {
      if (!ev || typeof ev.id !== "string") return;
      const rawChunk = ev.data || "";
      if (rawChunk) {
        const clean = stripAnsi(decodeBase64Text(rawChunk));
        if (clean) {
          const prevBuf = outputBufRef.current.get(ev.id) || "";
          const nextBuf = (prevBuf + clean).slice(-MAX_OUTPUT_BUF);
          outputBufRef.current.set(ev.id, nextBuf);
          if (ERROR_LINE_RE.test(clean) && !/0\s+errors?/i.test(clean)) {
            setErrorTabs((prev) => (prev[ev.id] ? prev : { ...prev, [ev.id]: true }));
          }
        }
      }
      const inst = instRef.current.get(ev.id);
      if (!inst) {
        // Early PTY output can beat the TerminalOpen response or the xterm pane
        // mount. Buffer it by terminal id; entries are flushed on mount and
        // cleared when the tab closes, so stray ids only cost a few KB.
        const q = pendingDataRef.current.get(ev.id);
        if (q) {
          if (q.length < 200) q.push(rawChunk);
        } else {
          pendingDataRef.current.set(ev.id, [rawChunk]);
        }
        return;
      }
      writeTermData(inst.term, rawChunk);
    };

    const handleExit = (ev: TerminalExitEvent) => {
      if (!ev || typeof ev.id !== "string") return;
      const code = typeof ev.code === "number" ? ev.code : 0;
      exitedIdsRef.current.add(ev.id);
      exitCodesRef.current.set(ev.id, code);
      if (code !== 0) {
        setErrorTabs((prev) => ({ ...prev, [ev.id]: true }));
      }
      const inst = instRef.current.get(ev.id);
      if (inst && !inst.exited) {
        inst.exited = true;
        try {
          inst.term.options.disableStdin = true;
        } catch {
          /* ignore */
        }
        try {
          inst.term.write(exitNotice(code));
        } catch {
          /* ignore */
        }
      }
      setTabs((prev) => {
        const hit = prev.find((t) => t.id === ev.id);
        if (!hit || (hit.exited && hit.exitCode === code)) return prev;
        return prev.map((t) => (t.id === ev.id ? { ...t, exited: true, exitCode: code } : t));
      });
    };

    activeDataHandler = handleData;
    activeExitHandler = handleExit;
    ensureTerminalBridge();
    return () => {
      if (activeDataHandler === handleData) activeDataHandler = null;
      if (activeExitHandler === handleExit) activeExitHandler = null;
    };
  }, []);

  // Make sure the resize cursor, xterm instances, rAF handles, and PTYs are cleaned up on unmount.
  useEffect(
    () => () => {
      document.body.classList.remove("term-resizing");
      if (dragRafRef.current) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = 0;
      }
      const entries = Array.from(instRef.current.entries());
      instRef.current.clear();
      for (const [id, inst] of entries) {
        try { inst.dataDisp?.dispose(); } catch { /* ignore */ }
        try { inst.selDisp?.dispose(); } catch { /* ignore */ }
        try { inst.term.dispose(); } catch { /* ignore */ }
        void call("TerminalClose", id).catch(() => {});
      }
    },
    [],
  );

  /* ----- first open: create a default tab */

  useEffect(() => {
    const was = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open && !was) {
      setMaximized(false);
      if (tabsRef.current.length === 0 && !openingRef.current) {
        void openTab();
      }
    }
  }, [open, openTab]);

  /* ----- layout: mount xterm instances once panes are visible */

  useLayoutEffect(() => {
    if (!open) return;
    const panes = panesRef.current;
    if (!panes) return;
    const els = new Map<string, HTMLDivElement>();
    panes.querySelectorAll<HTMLDivElement>(".term-pane").forEach((el) => {
      const id = el.dataset.tab;
      if (id) els.set(id, el);
    });
    const active = activeIdRef.current || tabs[tabs.length - 1]?.id || "";
    let activeInitialized = false;
    for (const tab of tabs) {
      if (instRef.current.has(tab.id)) continue;
      const el = els.get(tab.id);
      if (!el) continue;
      // Only open xterm into panes that are laid out; hidden panes measure 0x0.
      if (el.clientWidth <= 0 || el.clientHeight <= 0) continue;
      initTerminal(tab, el);
      if (tab.id === active) activeInitialized = true;
    }
    if (activeInitialized && active) {
      fitNow(active);
      const inst = instRef.current.get(active);
      if (inst && !inst.exited) inst.term.focus();
      const raf = requestAnimationFrame(() => fitNow(active));
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [open, tabs, activeId, initTerminal, fitNow]);

  /* ----- active tab or visibility change: fit + focus */

  useLayoutEffect(() => {
    if (!open || !activeId) return;
    const inst = instRef.current.get(activeId);
    if (!inst) return;
    fitNow(activeId);
    if (!inst.exited) inst.term.focus();
    const raf = requestAnimationFrame(() => fitNow(activeId));
    return () => cancelAnimationFrame(raf);
  }, [open, activeId, fitNow]);

  /* ----- height / maximize changes: refit on next frame */

  useLayoutEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      const id = activeIdRef.current;
      if (id) fitNow(id);
    });
    return () => cancelAnimationFrame(raf);
  }, [open, height, maximized, fitNow]);

  /* ----- container resizes (drag, window, layout shifts) */

  useEffect(() => {
    const body = bodyRef.current;
    if (!body || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!latestRef.current.open) return;
        const id = activeIdRef.current;
        if (id) fitNow(id);
      });
    });
    ro.observe(body);
    return () => {
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [fitNow]);

  /* ----- theme switching */

  useEffect(() => {
    const palette = buildTermTheme(theme);
    for (const inst of instRef.current.values()) {
      try {
        inst.term.options.theme = palette;
      } catch {
        /* ignore */
      }
    }
  }, [theme]);

  /* ----- drag to resize */

  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
    wasMaximized: boolean;
  } | null>(null);
  const dragRafRef = useRef(0);
  const dragPendingRef = useRef<number | null>(null);

  const cancelDragRaf = useCallback(() => {
    if (dragRafRef.current) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = 0;
    }
  }, []);

  const endDragCleanup = useCallback(() => {
    dragRef.current = null;
    cancelDragRaf();
    dragPendingRef.current = null;
    document.body.classList.remove("term-resizing");
    rootRef.current?.classList.remove("is-resizing");
  }, [cancelDragRaf]);

  const onHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const rect = rootRef.current?.getBoundingClientRect();
    const startHeight =
      rect && rect.height > 0
        ? rect.height
        : maximizedRef.current
          ? window.innerHeight * 0.7
          : latestRef.current.height;
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeight,
      wasMaximized: maximizedRef.current,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    document.body.classList.add("term-resizing");
    rootRef.current?.classList.add("is-resizing");
  };

  const onHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dy = d.startY - e.clientY;
    if (Math.abs(dy) < 2) return;
    const maxH = Math.max(MIN_HEIGHT, Math.round(window.innerHeight * MAX_HEIGHT_RATIO));
    const next = Math.min(maxH, Math.max(MIN_HEIGHT, Math.round(d.startHeight + dy)));
    if (d.wasMaximized) {
      // Dragging out of the maximized state: switch back to px immediately so there is no jump.
      d.wasMaximized = false;
      setMaximized(false);
      cancelDragRaf();
      dragPendingRef.current = null;
      latestRef.current.onHeightChange(next);
      return;
    }
    dragPendingRef.current = next;
    if (!dragRafRef.current) {
      dragRafRef.current = requestAnimationFrame(() => {
        dragRafRef.current = 0;
        const h = dragPendingRef.current;
        if (h != null) {
          dragPendingRef.current = null;
          latestRef.current.onHeightChange(h);
        }
      });
    }
  };

  const onHandlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const pending = dragPendingRef.current;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    endDragCleanup();
    if (pending != null) latestRef.current.onHeightChange(pending);
  };

  const onHandleDoubleClick = () => {
    endDragCleanup();
    if (maximizedRef.current) setMaximized(false);
    latestRef.current.onHeightChange(DEFAULT_HEIGHT);
  };

  /* ----- render */

  const sendTerminalText = (snippet: string, reason: string) => {
    if (!onInjectText || !snippet.trim()) return;
    const clipped = snippet.length > 4500 ? snippet.slice(-4500) : snippet;
    onInjectText(`${reason}\n\`\`\`text\n${clipped.trim()}\n\`\`\``);
    setCtxMenu(null);
    toast("终端内容已发送到对话输入框", "success", 1800);
  };

  const sendActiveSelection = () => {
    const inst = instRef.current.get(activeId);
    const sel = inst?.term.getSelection() || "";
    if (!sel.trim()) return;
    sendTerminalText(sel, "请帮我分析并修复以下终端输出/报错：");
  };

  const sendActiveError = () => {
    const buf = outputBufRef.current.get(activeId) || "";
    const recent = extractRecentError(buf);
    if (!recent) return;
    const code = exitCodesRef.current.get(activeId);
    const header =
      code != null && code !== 0
        ? `终端命令非 0 退出（退出码 ${code}），请帮我分析并修复：`
        : "检测到以下终端报错输出，请帮我分析并修复：";
    sendTerminalText(recent, header);
    setErrorTabs((prev) => {
      const next = { ...prev };
      delete next[activeId];
      return next;
    });
  };

  const activeHasSelection = Boolean(activeId && selectionByTab[activeId]);
  const activeHasError = Boolean(activeId && errorTabs[activeId]);

  const safeHeight = Number.isFinite(height) ? Math.max(MIN_HEIGHT, Math.round(height)) : DEFAULT_HEIGHT;
  const rootHeight = maximized ? MAXIMIZED_HEIGHT : `${safeHeight}px`;

  return (
    <section
      ref={rootRef}
      className={cx("term-drawer", maximized && "is-maximized")}
      data-theme={theme}
      aria-label="终端"
      aria-hidden={!open}
      style={{ display: open ? "flex" : "none", height: rootHeight }}
    >
      <div
        className="term-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="调整终端高度"
        title="拖拽调整高度 · 双击恢复默认"
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerEnd}
        onPointerCancel={onHandlePointerEnd}
        onDoubleClick={onHandleDoubleClick}
      >
        <span className="term-handle-grip" aria-hidden="true" />
      </div>

      <div className="term-bar">
        <div
          className="term-tabs"
          role="tablist"
          aria-label="终端会话"
          onDoubleClick={(e) => {
            if (e.target === e.currentTarget && !opening) void openTab();
          }}
        >
          {tabs.map((tab) => {
            const active = tab.id === activeId;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={active}
                tabIndex={-1}
                className={cx("term-tab", active && "active", tab.exited && "exited")}
                title={`${tab.title}${tab.dir ? " — " + tab.dir : ""}`}
                onClick={() => setActiveId(tab.id)}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    closeTab(tab.id);
                  }
                }}
              >
                <SquareTerminal className="term-tab-icon" aria-hidden="true" />
                <span className="term-tab-title">{tab.title || "终端"}</span>
                {tab.exited && (
                  <span
                    className="term-tab-exit"
                    title={tab.exitCode != null ? `进程已退出，退出码 ${tab.exitCode}` : "进程已退出"}
                  >
                    已退出
                  </span>
                )}
                <button
                  type="button"
                  className="term-tab-close"
                  aria-label={`关闭 ${tab.title || "终端"}`}
                  title="关闭终端"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="term-new"
            aria-label="新建终端"
            title="新建终端"
            disabled={opening}
            onClick={() => void openTab()}
          >
            {opening ? <Spinner /> : <Plus />}
          </button>
        </div>

        <div className="term-actions">
          {onInjectText && activeHasSelection && (
            <button
              type="button"
              className="term-fix-btn"
              title="将当前选中文本发给 Agent 修复"
              onClick={sendActiveSelection}
            >
              <MessageSquare size={12} />
              <span>发送选区修复</span>
            </button>
          )}
          {onInjectText && activeHasError && (
            <div className="term-error-pill">
              <button
                type="button"
                className="term-fix-btn is-error"
                title="一键将最近终端报错输出带入对话输入框"
                onClick={sendActiveError}
              >
                <AlertTriangle size={12} />
                <span>发给 Agent 修复</span>
              </button>
              <button
                type="button"
                className="term-error-dismiss"
                aria-label="忽略报错提示"
                onClick={() =>
                  setErrorTabs((prev) => {
                    const next = { ...prev };
                    delete next[activeId];
                    return next;
                  })
                }
              >
                <X size={11} />
              </button>
            </div>
          )}
          <button
            type="button"
            className={cx("term-action", maximized && "active")}
            aria-label={maximized ? "恢复终端高度" : "最大化终端"}
            aria-pressed={maximized}
            title={maximized ? "恢复终端高度" : "最大化终端"}
            onClick={() => setMaximized((m) => !m)}
          >
            {maximized ? <Minimize2 /> : <Maximize2 />}
          </button>
          <button
            type="button"
            className="term-action"
            aria-label="隐藏终端"
            title="隐藏终端"
            onClick={onClose}
          >
            <X />
          </button>
        </div>
      </div>

      <div
        className="term-body"
        ref={bodyRef}
        onContextMenu={(e) => {
          const inst = instRef.current.get(activeId);
          const sel = inst?.term.getSelection() || "";
          if (!sel.trim()) return;
          e.preventDefault();
          setCtxMenu({ x: e.clientX, y: e.clientY, text: sel });
        }}
      >
        <div className="term-panes" ref={panesRef}>
          {tabs.map((tab) => {
            const active = tab.id === activeId;
            return (
              <div
                key={tab.id}
                className={cx("term-pane", active && "active")}
                data-tab={tab.id}
                role="tabpanel"
                aria-hidden={!active}
              />
            );
          })}
        </div>
        {ctxMenu && (
          <div
            className="menu ctx-float-menu"
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {onInjectText && (
              <button
                type="button"
                className="menu-item"
                onClick={() => sendTerminalText(ctxMenu.text, "请帮我分析并修复以下终端报错：")}
              >
                <MessageSquare size={13} />
                <span>发给 Agent 修复</span>
              </button>
            )}
            <button
              type="button"
              className="menu-item"
              onClick={async () => {
                try {
                  await navigator.clipboard?.writeText(ctxMenu.text);
                  toast("已复制终端选中内容", "success", 1500);
                } catch {
                  toastError("复制失败");
                }
                setCtxMenu(null);
              }}
            >
              <Copy size={13} />
              <span>复制</span>
            </button>
          </div>
        )}

        {tabs.length === 0 && (
          <div className="term-empty">
            {opening ? (
              <>
                <Spinner />
                <div className="term-empty-title">正在启动 Shell…</div>
              </>
            ) : (
              <>
                <div className="term-empty-icon" aria-hidden="true">
                  <SquareTerminal />
                </div>
                <div className="term-empty-title">暂无终端会话</div>
                <div className="term-empty-desc">
                  在 {basename(dir) || "此工作区"} 中打开 Shell。隐藏抽屉后，会话仍会继续运行。
                </div>
                <Button variant="soft" size="sm" onClick={() => void openTab()}>
                  <Plus />
                  新建终端
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
