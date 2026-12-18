import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  Blocks,
  Brain,
  Clock,
  Cpu,
  Keyboard,
  Palette,
  Plug,
  ScrollText,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { Accent, ThemeMode } from "../types";
import { call } from "../bridge";
import { cx } from "../lib/format";
import { IconButton } from "./ui";
import { AppearanceTab } from "./settings/AppearanceTab";
import { ProvidersTab } from "./settings/ProvidersTab";
import { PermissionsTab } from "./settings/PermissionsTab";
import { ShortcutsTab } from "./settings/ShortcutsTab";
import { AboutTab } from "./settings/AboutTab";
import { RulesPanel } from "./settings/RulesPanel";
import { MemoriesPanel } from "./settings/MemoriesPanel";
import { SkillsPanel } from "./settings/SkillsPanel";
import { MCPPanel } from "./settings/MCPPanel";
import { AutomationsPanel } from "./settings/AutomationsPanel";
import { ExtensionsPanel } from "./settings/ExtensionsPanel";

export type SettingsTab =
  | "appearance"
  | "providers"
  | "permissions"
  | "rules"
  | "memories"
  | "skills"
  | "mcp"
  | "automations"
  | "extensions"
  | "shortcuts"
  | "about";

interface NavItem {
  id: SettingsTab;
  label: string;
  icon: React.ReactNode;
}

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: "工作区",
    items: [
      { id: "rules", label: "规则", icon: <ScrollText /> },
      { id: "memories", label: "记忆", icon: <Brain /> },
      { id: "skills", label: "技能", icon: <Sparkles /> },
      { id: "mcp", label: "MCP 服务器", icon: <Plug /> },
      { id: "automations", label: "自动化任务", icon: <Clock /> },
      { id: "extensions", label: "扩展", icon: <Blocks /> },
    ],
  },
  {
    label: "运行时",
    items: [
      { id: "providers", label: "提供商与模型", icon: <Cpu /> },
      { id: "permissions", label: "权限与沙箱", icon: <ShieldCheck /> },
    ],
  },
  {
    label: "应用",
    items: [
      { id: "appearance", label: "外观", icon: <Palette /> },
      { id: "shortcuts", label: "快捷键", icon: <Keyboard /> },
      { id: "about", label: "关于与诊断", icon: <Activity /> },
    ],
  },
];

const NAV_TITLE_ZH: Record<SettingsTab, string> = {
  rules: "规则",
  memories: "记忆",
  skills: "技能",
  mcp: "MCP 服务器",
  automations: "自动化任务",
  extensions: "扩展",
  providers: "提供商与模型",
  permissions: "权限与沙箱",
  appearance: "外观",
  shortcuts: "快捷键",
  about: "关于与诊断",
};

const TAB_META: Record<SettingsTab, { title: string; description: string }> = {
  appearance: {
    title: "外观",
    description: "主题、强调色与 MoteBench 的界面风格。",
  },
  providers: {
    title: "提供商与模型",
    description: "连接模型提供商、选择默认模型并管理 API 凭据。",
  },
  permissions: {
    title: "权限与沙箱",
    description: "控制智能体的操作权限、命令沙箱方式与生效规则。",
  },
  rules: {
    title: "规则",
    description: "塑造智能体行为的全局规则与工作区规则。",
  },
  memories: {
    title: "记忆",
    description: "跨会话保存的长期偏好与约定，自动注入全局指令。",
  },
  skills: {
    title: "技能",
    description: "智能体可按需加载的可复用指令与工作流。",
  },
  mcp: {
    title: "MCP 服务器",
    description: "通过 Model Context Protocol 服务器为智能体扩展外部工具。",
  },
  automations: {
    title: "自动化任务",
    description: "按周期自动运行 Mote 的定时提示词。",
  },
  extensions: {
    title: "扩展",
    description: "网页工具、浏览器访问、插件与自定义命令。",
  },
  shortcuts: {
    title: "快捷键",
    description: "在工作区中快速操作的键盘快捷键。",
  },
  about: {
    title: "关于与诊断",
    description: "运行时健康状态、配置路径与诊断工具。",
  },
};

export interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  dir: string;
  theme: ThemeMode;
  accent: Accent;
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeAccent: (accent: Accent) => void;
  onClose: () => void;
  onDataChanged: () => void;
  onTrustWorkspace?: (dir: string, trusted: boolean) => Promise<void>;
}

export function SettingsModal({
  open,
  initialTab,
  dir,
  theme,
  accent,
  onChangeTheme,
  onChangeAccent,
  onClose,
  onDataChanged,
  onTrustWorkspace,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? "appearance");
  const [version, setVersion] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Switch tabs when the modal opens or the requested initial tab changes.
  useEffect(() => {
    if (open) setTab(initialTab ?? "appearance");
  }, [open, initialTab]);

  // Load the desktop app version for the nav footer badge.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    call("Version")
      .then((v) => {
        if (alive && typeof v === "string" && v.trim()) setVersion(v.trim());
      })
      .catch(() => {
        /* version badge is optional */
      });
    return () => {
      alive = false;
    };
  }, [open]);

  // Escape closes the settings dialog unless a nested dialog is open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector(".providers-dialog-backdrop")) return;
      if (document.querySelector(".modal-backdrop")) return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Move focus into the dialog and restore it on close.
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const raf = window.requestAnimationFrame(() => {
      dialogRef.current?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (previous && typeof previous.focus === "function") {
        try {
          previous.focus({ preventScroll: true });
        } catch {
          /* ignore */
        }
      }
    };
  }, [open]);

  // Reset scroll position when switching sections.
  useEffect(() => {
    if (open && bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [tab, open]);

  if (!open) return null;

  const target = document.getElementById("portal-root") || document.body;
  const meta = TAB_META[tab];

  const renderTab = () => {
    switch (tab) {
      case "appearance":
        return (
          <AppearanceTab
            theme={theme}
            accent={accent}
            onChangeTheme={onChangeTheme}
            onChangeAccent={onChangeAccent}
          />
        );
      case "providers":
        return <ProvidersTab onDataChanged={onDataChanged} />;
      case "permissions":
        return <PermissionsTab onDataChanged={onDataChanged} />;
      case "shortcuts":
        return <ShortcutsTab />;
      case "about":
        return <AboutTab dir={dir} onDataChanged={onDataChanged} />;
      case "rules":
        return <RulesPanel dir={dir} onTrustWorkspace={onTrustWorkspace} />;
      case "memories":
        return <MemoriesPanel dir={dir} />;
      case "skills":
        return <SkillsPanel dir={dir} onTrustWorkspace={onTrustWorkspace} />;
      case "mcp":
        return <MCPPanel dir={dir} />;
      case "automations":
        return <AutomationsPanel dir={dir} />;
      case "extensions":
        return <ExtensionsPanel dir={dir} />;
    }
  };

  return createPortal(
    <div
      className="settings-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <nav className="settings-nav" aria-label="设置分区">
          <div className="settings-nav-brand">
            <span className="settings-brand-orb" aria-hidden="true" />
            <div className="settings-brand-text">
              <span className="settings-brand-name">MoteBench</span>
              <span className="settings-brand-sub">设置</span>
            </div>
          </div>

          <div className="settings-nav-groups">
            {NAV_GROUPS.map((group) => (
              <div key={group.label} className="settings-nav-group">
                <div className="settings-nav-label">{group.label}</div>
                {group.items.map((item) => {
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={cx("settings-nav-item", active && "active")}
                      aria-current={active ? "page" : undefined}
                      title={item.label}
                      onClick={() => setTab(item.id)}
                    >
                      <span className="settings-nav-icon">{item.icon}</span>
                      <span className="settings-nav-text">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="settings-nav-foot">
            <div className="settings-nav-badge">
              <span className="settings-nav-status" aria-hidden="true" />
              <span className="settings-nav-version">MoteBench{version ? ` v${version}` : ""}</span>
            </div>
            <span className="settings-nav-cap">智能体桌面运行时</span>
          </div>
        </nav>

        <div className="settings-main">
          <header className="settings-header">
            <div className="settings-header-text">
              <h2 className="settings-title">{meta.title}</h2>
              <p className="settings-desc">{meta.description}</p>
            </div>
            <IconButton label="关闭设置" className="settings-close" onClick={onClose}>
              <X />
            </IconButton>
          </header>
          <div ref={bodyRef} className="settings-body">
            <div className="settings-body-inner">
              <div key={tab} className="settings-pane">
                {renderTab()}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>,
    target,
  );
}

export default SettingsModal;
