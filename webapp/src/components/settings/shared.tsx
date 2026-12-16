import React, { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { cx } from "../../lib/format";
import { Toggle, toast } from "../ui";

/* ------------------------------------------------------------------ utils */

export function errMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (error && typeof error === "object" && "message" in error) {
    const msg = String((error as { message?: unknown }).message ?? "").trim();
    if (msg) return msg;
  }
  return fallback;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to execCommand */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/* --------------------------------------------------------------- sections */

export function SettingsSection({
  title,
  description,
  icon,
  action,
  children,
  className,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("settings-section", className)}>
      {(title || action) && (
        <div className="settings-section-head">
          <div className="settings-section-heading">
            {icon && <span className="settings-section-icon">{icon}</span>}
            <div style={{ minWidth: 0 }}>
              {title && <h3 className="settings-section-title">{title}</h3>}
              {description && <p className="settings-section-desc">{description}</p>}
            </div>
          </div>
          {action && <div className="settings-section-action">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/* -------------------------------------------------------------- skeletons */

export function Skeleton({
  width,
  height = 12,
  radius = 6,
  style,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  style?: React.CSSProperties;
}) {
  return (
    <span
      className="settings-skel"
      style={{ width: width ?? "100%", height, borderRadius: radius, ...style }}
      aria-hidden="true"
    />
  );
}

/* --------------------------------------------------------------- controls */

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step,
  placeholder,
  className,
  ariaLabel,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number | string;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState<string>(() => (Number.isFinite(value) ? String(value) : ""));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setText(Number.isFinite(value) ? String(value) : "");
  }, [value]);

  return (
    <input
      type="number"
      className={cx("input", className)}
      value={text}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      aria-label={ariaLabel}
      disabled={disabled}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={() => {
        focused.current = false;
        const n = Number(text);
        if (text.trim() === "" || !Number.isFinite(n)) setText(Number.isFinite(value) ? String(value) : "");
        else setText(String(n));
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        if (raw.trim() === "") return;
        const n = Number(raw);
        if (Number.isFinite(n)) onChange(n);
      }}
    />
  );
}

export function ToggleRow({
  title,
  description,
  checked,
  onChange,
  disabled,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className={cx("settings-toggle-row", disabled && "disabled")}>
      <div className="settings-toggle-text">
        <span className="settings-toggle-title">{title}</span>
        {description && <span className="settings-toggle-desc">{description}</span>}
      </div>
      <Toggle checked={checked} onChange={onChange} disabled={disabled} label={typeof title === "string" ? title : "Toggle"} />
    </div>
  );
}

/* -------------------------------------------------------------- path rows */

export function PathRow({ label, path, icon }: { label: string; path: string; icon?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const onCopy = async () => {
    if (!path) return;
    const ok = await copyText(path);
    if (!ok) {
      toast("复制到剪贴板失败", "error");
      return;
    }
    setCopied(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="settings-path-row">
      {icon && <span className="settings-path-icon">{icon}</span>}
      <div className="settings-path-text">
        <span className="settings-path-label">{label}</span>
        <span className="settings-path-value mono selectable" title={path || undefined}>
          {path || "不可用"}
        </span>
      </div>
      <button
        type="button"
        className={cx("icon-btn sm settings-path-copy", copied && "copied")}
        onClick={() => void onCopy()}
        disabled={!path}
        aria-label={copied ? `${label}已复制` : `复制${label}`}
        title={copied ? "已复制" : "复制路径"}
      >
        {copied ? <Check /> : <Copy />}
      </button>
    </div>
  );
}
