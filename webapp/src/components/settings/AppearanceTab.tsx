import React from "react";
import { Check, Info, Monitor, Moon, Palette, Send, Sparkles, Sun, Terminal } from "lucide-react";
import type { Accent, ThemeMode } from "../../types";
import { cx } from "../../lib/format";
import { SettingsSection } from "./shared";

const THEMES: Array<{ value: ThemeMode; label: string; sub: string; icon: React.ReactNode }> = [
  { value: "light", label: "浅色", sub: "Lumen", icon: <Sun /> },
  { value: "dark", label: "深色", sub: "Nocturne", icon: <Moon /> },
  { value: "system", label: "跟随系统", sub: "跟随系统", icon: <Monitor /> },
];

const ACCENTS: Array<{ value: Accent; label: string }> = [
  { value: "red", label: "招行红" },
  { value: "blue", label: "宝石蓝" },
  { value: "emerald", label: "翡翠绿" },
  { value: "amber", label: "琥珀橙" },
  { value: "rose", label: "玫瑰粉" },
];

function MiniScene({ tone }: { tone: "dark" | "light" }) {
  return (
    <div className={cx("settings-mini", `tone-${tone}`)}>
      <div className="settings-mini-side">
        <span className="settings-mini-orb" />
        <span className="settings-mini-line w70" />
        <span className="settings-mini-line w50" />
        <span className="settings-mini-line w60" />
        <span className="settings-mini-line w40" />
      </div>
      <div className="settings-mini-main">
        <div className="settings-mini-top">
          <span className="settings-mini-line w30" />
          <span className="settings-mini-pill" />
        </div>
        <div className="settings-mini-body">
          <div className="settings-mini-bubble" />
          <span className="settings-mini-block w85" />
          <span className="settings-mini-block w65" />
          <div className="settings-mini-card">
            <span className="settings-mini-dot" />
            <span className="settings-mini-line w55" />
          </div>
        </div>
        <div className="settings-mini-composer">
          <span className="settings-mini-line w40" />
          <span className="settings-mini-send" />
        </div>
      </div>
    </div>
  );
}

function ThemePreview({ mode }: { mode: ThemeMode }) {
  if (mode === "system") {
    return (
      <div className="settings-mini-split" aria-hidden="true">
        <MiniScene tone="dark" />
        <MiniScene tone="light" />
      </div>
    );
  }
  return (
    <div aria-hidden="true">
      <MiniScene tone={mode === "light" ? "light" : "dark"} />
    </div>
  );
}

export function AppearanceTab({
  theme,
  accent,
  onChangeTheme,
  onChangeAccent,
}: {
  theme: ThemeMode;
  accent: Accent;
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeAccent: (accent: Accent) => void;
}) {
  return (
    <>
      <SettingsSection
        title="主题"
        description="选择 MoteBench 的外观。更改会立即生效并自动保存。"
      >
        <div className="settings-theme-grid" role="radiogroup" aria-label="主题">
          {THEMES.map((t) => {
            const selected = theme === t.value;
            return (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={selected}
                className={cx("settings-theme-card", selected && "selected")}
                onClick={() => onChangeTheme(t.value)}
              >
                <div className="settings-theme-preview">
                  <ThemePreview mode={t.value} />
                  <span className="settings-theme-check">
                    <Check size={13} strokeWidth={3} />
                  </span>
                </div>
                <div className="settings-theme-meta">
                  <span className="settings-theme-name">
                    {t.icon}
                    {t.label}
                  </span>
                  <span className="settings-theme-sub">{t.sub}</span>
                </div>
              </button>
            );
          })}
        </div>
      </SettingsSection>

      <SettingsSection
        title="强调色"
        description="用于应用中的高亮、焦点环和主要操作。"
      >
        <div className="settings-accent-row" role="radiogroup" aria-label="强调色">
          {ACCENTS.map((a) => {
            const selected = accent === a.value;
            return (
              <button
                key={a.value}
                type="button"
                role="radio"
                aria-checked={selected}
                data-accent={a.value}
                className={cx("settings-accent", selected && "selected")}
                onClick={() => onChangeAccent(a.value)}
              >
                <span className="settings-accent-dot">{selected && <Check size={13} strokeWidth={3} />}</span>
                <span className="settings-accent-name">{a.label}</span>
              </button>
            );
          })}
        </div>
      </SettingsSection>

      <SettingsSection
        title="实时预览"
        description="使用当前主题和强调色呈现的工作区预览。"
        icon={<Palette />}
      >
        <div className="settings-live-preview" aria-hidden="true">
          <div className="settings-lp-chrome">
            <span className="settings-lp-orb" />
            <span className="settings-lp-title">MoteBench</span>
            <span className="settings-lp-pill">aurora</span>
            <span className="settings-lp-win">
              <i />
              <i />
              <i />
            </span>
          </div>
          <div className="settings-lp-body">
            <div className="settings-lp-msg user">
              <div className="settings-lp-bubble">重构提供方编辑器并运行测试套件。</div>
            </div>
            <div className="settings-lp-msg assistant">
              <span className="settings-lp-avatar">
                <Sparkles size={13} />
              </span>
              <div className="settings-lp-content">
                <div className="settings-lp-name">Mote</div>
                <p>我会更新组件、验证类型并立即运行测试。</p>
                <div className="settings-lp-tool">
                  <Terminal size={12} />
                  <span className="mono">run_command</span>
                  <span className="settings-lp-cmd mono">npm test</span>
                  <span className="settings-lp-ok">
                    <Check size={11} strokeWidth={3} /> 通过
                  </span>
                </div>
              </div>
            </div>
          </div>
          <div className="settings-lp-composer">
            <span className="settings-lp-placeholder">让 Mote 做点什么…</span>
            <span className="settings-lp-model mono">deepseek-flash</span>
            <span className="settings-lp-send">
              <Send size={12} />
            </span>
          </div>
        </div>
      </SettingsSection>

      <div className="settings-appearance-note">
        <Info />
        <span>主题和强调色偏好设置存储在此设备上。提示信息以中文显示。</span>
      </div>
    </>
  );
}
