import React from "react";
import { Compass, GitPullRequest, Map, ShieldAlert, Sparkles, TestTube2 } from "lucide-react";
import { cx } from "../lib/format";
import type { WorkspaceStatus } from "../types";

export function MoteOrb({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span className={cx("mote-orb", className)} style={{ width: size, height: size, flexBasis: size }} aria-hidden="true">
      <Sparkles size={Math.round(size * 0.5)} strokeWidth={2.2} />
    </span>
  );
}

const SUGGESTIONS: Array<{ icon: React.ReactNode; title: string; desc: string; prompt: string }> = [
  {
    icon: <Compass size={17} />,
    title: "解释这个代码库",
    desc: "架构、入口与编码约定",
    prompt: "探索此工作区，解释它的架构、关键入口与编码约定，并引用确切的文件路径。",
  },
  {
    icon: <GitPullRequest size={17} />,
    title: "审查我的更改",
    desc: "查找缺陷、风险与缺失测试",
    prompt: "审查当前未提交的更改，找出缺陷、风险与缺失的测试。不要修改任何文件。",
  },
  {
    icon: <TestTube2 size={17} />,
    title: "修复失败的测试",
    desc: "诊断并修复测试套件",
    prompt: "运行测试套件，定位失败的根本原因，并用最小化、有针对性的修改修复它们。",
  },
  {
    icon: <Map size={17} />,
    title: "规划新功能",
    desc: "拆解实现计划",
    prompt: "为下一个功能或改进起草具体的实现计划。暂时不要编辑文件。",
  },
];

export function DraftHero({
  workspaceName,
  workspaceStatus,
  onPickSuggestion,
  onTrust,
  compact,
}: {
  workspaceName?: string;
  workspaceStatus?: WorkspaceStatus | null;
  onPickSuggestion: (prompt: string) => void;
  onTrust?: () => void;
  compact?: boolean;
}) {
  const needsTrust = Boolean(workspaceStatus?.projectConfig && !workspaceStatus?.trusted);
  return (
    <div className={cx("draft-hero", compact && "compact")}>
      {needsTrust && (
        <div className="trust-banner">
          <span className="trust-banner-icon">
            <ShieldAlert size={16} />
          </span>
          <div className="trust-banner-text">
            <strong>此工作区包含项目配置</strong>
            <span>在信任此工作区之前，其中的规则、技能、MCP 服务器与插件将保持禁用。</span>
          </div>
          {onTrust && (
            <button type="button" className="btn btn-sm btn-soft" onClick={onTrust}>
              信任工作区
            </button>
          )}
        </div>
      )}
      <div className="draft-hero-top">
        <MoteOrb size={46} className="glow" />
        <h1 className="draft-title">{workspaceName ? `我们要在 ${workspaceName} 中构建什么？` : "我们要构建什么？"}</h1>
        <p className="draft-sub">
          Mote 会读取、修改并运行你的项目——在发生任何敏感操作前都会先征求确认。
        </p>
        <div className="draft-chips">
          <span className="draft-chip">
            <kbd>@</kbd> 引用文件
          </span>
          <span className="draft-chip">
            <kbd>/</kbd> 命令
          </span>
          <span className="draft-chip">
            <kbd>⌘K</kbd> 命令面板
          </span>
        </div>
      </div>
      <div className="draft-suggestions">
        {SUGGESTIONS.map((s) => (
          <button type="button" key={s.title} className="draft-suggestion" onClick={() => onPickSuggestion(s.prompt)}>
            <span className="draft-suggestion-icon">{s.icon}</span>
            <span className="draft-suggestion-text">
              <strong>{s.title}</strong>
              <small>{s.desc}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
