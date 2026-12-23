import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { call } from "../bridge";
import { cx } from "../lib/format";

/* ------------------------------------------------------------------ toasts */

export type ToastKind = "success" | "error" | "info";
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

let toastSeq = 0;
let toasts: ToastItem[] = [];
const toastListeners = new Set<() => void>();
function emitToasts() {
  for (const l of toastListeners) l();
}

export function toast(message: string, kind: ToastKind = "info", duration?: number) {
  const id = ++toastSeq;
  toasts = [...toasts.slice(-4), { id, kind, message }];
  emitToasts();
  window.setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    emitToasts();
  }, duration ?? (kind === "error" ? 7000 : 3800));
}

export function toastError(error: unknown, fallback = "出了点问题") {
  let message = fallback;
  if (typeof error === "string" && error.trim()) message = error;
  else if (error instanceof Error && error.message.trim()) message = error.message;
  else if (error && typeof error === "object" && "message" in error && String((error as any).message).trim()) {
    message = String((error as any).message);
  }
  toast(message, "error");
}

export function Toaster() {
  const items = useSyncExternalStore(
    (cb) => {
      toastListeners.add(cb);
      return () => toastListeners.delete(cb);
    },
    () => toasts,
  );
  return (
    <div className="toast-stack" aria-live="polite">
      {items.map((t) => (
        <div
          key={t.id}
          className={cx("toast-item", t.kind)}
          onClick={() => {
            toasts = toasts.filter((x) => x.id !== t.id);
            emitToasts();
          }}
        >
          {t.kind === "success" ? <CheckCircle2 /> : t.kind === "error" ? <AlertCircle /> : <Info />}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- confirms */

export interface ConfirmOptions {
  title: string;
  message?: string;
  detail?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface ConfirmState {
  opts: ConfirmOptions;
  resolve: (ok: boolean) => void;
}

let confirmState: ConfirmState | null = null;
const confirmListeners = new Set<() => void>();
function emitConfirm() {
  for (const l of confirmListeners) l();
}

export function confirmAction(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (confirmState) confirmState.resolve(false);
    confirmState = { opts, resolve };
    emitConfirm();
  });
}

export function ConfirmHost() {
  const state = useSyncExternalStore(
    (cb) => {
      confirmListeners.add(cb);
      return () => confirmListeners.delete(cb);
    },
    () => confirmState,
  );
  if (!state) return null;
  const close = (ok: boolean) => {
    const s = confirmState;
    confirmState = null;
    emitConfirm();
    s?.resolve(ok);
  };
  const { opts } = state;
  return (
    <Modal open onClose={() => close(false)} title={opts.title} size="sm" hideClose>
      {opts.message && <p style={{ color: "var(--text-2)", fontSize: 13, lineHeight: 1.6 }}>{opts.message}</p>}
      {opts.detail && <div style={{ marginTop: 12 }}>{opts.detail}</div>}
      <div className="modal-footer" style={{ margin: "18px -20px -18px", padding: "12px 20px" }}>
        <Button variant="ghost" onClick={() => close(false)}>
          {opts.cancelLabel || "取消"}
        </Button>
        <Button variant={opts.danger ? "danger" : "primary"} onClick={() => close(true)} autoFocus>
          {opts.confirmLabel || "确认"}
        </Button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ buttons */

type ButtonVariant = "default" | "primary" | "ghost" | "soft" | "danger" | "success";

export function Button({
  variant = "default",
  size,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "sm" | "lg" }) {
  return (
    <button
      className={cx(
        "btn",
        variant !== "default" && `btn-${variant}`,
        size === "sm" && "btn-sm",
        size === "lg" && "btn-lg",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function IconButton({
  label,
  size,
  active,
  danger,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  size?: "sm";
  active?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx("icon-btn", size === "sm" && "sm", active && "active", danger && "danger", className)}
      {...rest}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------- modal */

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  icon,
  size,
  children,
  footer,
  hideClose,
  className,
  bodyClassName,
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  size?: "sm" | "lg" | "xl";
  children: React.ReactNode;
  footer?: React.ReactNode;
  hideClose?: boolean;
  className?: string;
  bodyClassName?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  const target = document.getElementById("portal-root") || document.body;
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cx("modal", size && `modal-${size}`, className)}
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {(title || !hideClose) && (
          <header className="modal-header">
            {icon && <div className="modal-icon">{icon}</div>}
            <div style={{ flex: 1, minWidth: 0 }}>
              {title && <div className="modal-title">{title}</div>}
              {subtitle && <div className="modal-subtitle">{subtitle}</div>}
            </div>
            {!hideClose && (
              <IconButton label="关闭" onClick={onClose}>
                <X />
              </IconButton>
            )}
          </header>
        )}
        <div className={cx("modal-body", bodyClassName)}>{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    target,
  );
}

/* ---------------------------------------------------------------- controls */

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="toggle"
      onClick={() => onChange(!checked)}
    />
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  extra,
  className,
}: {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  children: React.ReactNode;
  extra?: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cx("field", className)}>
      {(label || extra) && (
        <span className="field-label">
          <span>{label}</span>
          {extra}
        </span>
      )}
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: Array<{ value: T; label: React.ReactNode; icon?: React.ReactNode; title?: string }>;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div className={cx("segmented", className)} role="tablist">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="tab"
          title={opt.title}
          aria-selected={value === opt.value}
          className="seg-option"
          onClick={() => onChange(opt.value)}
        >
          {opt.icon}
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action && <div style={{ marginTop: 8 }}>{action}</div>}
    </div>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <span className="kbd">{children}</span>;
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cx("spinner", className)} aria-label="加载中" />;
}

/* ---------------------------------------------------------------- markdown */

marked.setOptions({ gfm: true, breaks: false });

export function Markdown({ text, className, onOpenLink }: { text: string; className?: string; onOpenLink?: (href: string) => void }) {
  const html = React.useMemo(() => {
    try {
      const raw = marked.parse(text || "", { async: false }) as string;
      return DOMPurify.sanitize(raw, {
        ADD_ATTR: ["rel"],
        FORBID_TAGS: ["form", "input", "button", "select", "textarea", "iframe", "object", "embed", "style"],
      });
    } catch {
      return "";
    }
  }, [text]);
  const ref = useRef<HTMLDivElement>(null);
  const handleClick = (e: React.MouseEvent) => {
    const anchor = (e.target as HTMLElement).closest("a");
    if (!anchor) return;
    e.preventDefault();
    const href = (anchor.getAttribute("href") || "").trim();
    if (/^https?:\/\//i.test(href)) {
      if (onOpenLink) onOpenLink(href);
      else void call("OpenLink", href).catch(() => {});
    } else if (href.startsWith("#") && href.length > 1) {
      const target = document.getElementById(href.slice(1));
      target?.scrollIntoView({ behavior: "smooth" });
    }
  };
  return <div ref={ref} className={cx("markdown", className)} onClick={handleClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

/* ------------------------------------------------------------- click-outside */

export function useClickOutside<T extends HTMLElement>(
  active: boolean,
  onOutside: () => void,
): React.RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!active) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOutside();
    };
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOutside();
    };
    document.addEventListener("mousedown", handler, true);
    document.addEventListener("keydown", keyHandler);
    return () => {
      document.removeEventListener("mousedown", handler, true);
      document.removeEventListener("keydown", keyHandler);
    };
  }, [active, onOutside]);
  return ref;
}

/* --------------------------------------------------------- input helpers */

export function SearchInput({
  value,
  onChange,
  placeholder,
  icon,
  onKeyDown,
  autoFocus,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  icon?: React.ReactNode;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  autoFocus?: boolean;
  className?: string;
}) {
  return (
    <div className={cx("input-wrap", className)}>
      {icon}
      <input
        className="input input-sm"
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}

export function useLocalState<T>(key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw != null ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = (next: T | ((prev: T) => T)) => {
    setValue((prev) => {
      const resolved = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      try {
        localStorage.setItem(key, JSON.stringify(resolved));
      } catch {
        /* ignore quota */
      }
      return resolved;
    });
  };
  return [value, set];
}

/** Small inline icon+text hint used across settings and empty panels. */
export function Hint({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "warn" | "danger" | "accent" }) {
  const Icon = tone === "warn" ? AlertTriangle : tone === "danger" ? AlertCircle : tone === "accent" ? Info : Info;
  return (
    <div className={cx("hint", `hint-${tone}`)}>
      <Icon size={14} />
      <div>{children}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- tooltips */

/**
 * Single floating tooltip layer for the whole app. Any element with a `title`
 * (or `data-tooltip`) gets a styled, consistently localized tooltip; the
 * native browser tooltip is suppressed once converted.
 */
export function TooltipLayer() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tipEl = () => ref.current;
    let timer = 0;
    let current: HTMLElement | null = null;

    const hide = () => {
      window.clearTimeout(timer);
      timer = 0;
      current = null;
      const t = tipEl();
      if (t) t.classList.remove("visible", "wrap");
    };

    const place = (el: HTMLElement, text: string) => {
      const t = tipEl();
      if (!t) return;
      t.textContent = text;
      t.classList.toggle("wrap", text.length > 24 || text.includes("\n"));
      t.classList.add("visible");
      const r = el.getBoundingClientRect();
      const tr = t.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let x: number;
      let y: number;
      if (el.closest(".rail")) {
        x = r.right + 10;
        y = r.top + (r.height - tr.height) / 2;
      } else if (el.closest(".sidebar-head") || el.closest(".topbar")) {
        x = r.left + (r.width - tr.width) / 2;
        y = r.bottom + 8;
      } else {
        x = r.left + (r.width - tr.width) / 2;
        y = r.bottom + 8;
        if (y + tr.height > vh - 8) y = r.top - tr.height - 8;
      }
      x = Math.max(8, Math.min(vw - tr.width - 8, x));
      y = Math.max(8, Math.min(vh - tr.height - 8, y));
      t.style.left = `${Math.round(x)}px`;
      t.style.top = `${Math.round(y)}px`;
    };

    const show = (el: HTMLElement) => {
      const liveTitle = el.getAttribute("title");
      if (liveTitle) {
        const trimmed = liveTitle.trim();
        el.removeAttribute("title");
        if (trimmed) el.setAttribute("data-tooltip", trimmed);
      }
      const text = (el.getAttribute("data-tooltip") || "").trim();
      if (!text) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      current = el;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (current === el && el.isConnected) place(el, text);
      }, 280);
    };

    const onOver = (ev: PointerEvent) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".desktop-tooltip")) return;
      const el = target.closest<HTMLElement>("[data-tooltip], [title]");
      if (!el) {
        hide();
        return;
      }
      if (el === current) return;
      hide();
      show(el);
    };

    const onOut = (ev: PointerEvent) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;
      const el = target.closest<HTMLElement>("[data-tooltip], [title]");
      if (!el) return;
      const related = ev.relatedTarget;
      if (related instanceof Node && el.contains(related)) return;
      hide();
    };

    const onDown = () => hide();
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    window.addEventListener("blur", hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("blur", hide);
    };
  }, []);

  return <div ref={ref} className="desktop-tooltip" role="tooltip" aria-hidden="true" />;
}
