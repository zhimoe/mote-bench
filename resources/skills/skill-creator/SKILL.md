---
name: skill-creator
description: 创建或优化符合 Mote / MoteBench 规范的 Agent Skill（SKILL.md 目录、frontmatter、脚本与资源引用、验证流程）。当用户要求“新建技能”、“把流程沉淀为 Skill”、“优化 SKILL.md”时使用。
---

# Skill 创建与优化指南

为 Mote / MoteBench 创建可复用的 `SKILL.md` 技能，确保目录结构清晰、描述精准、不会浪费 16 KiB catalog 预算。

## 目录与存放位置

- 个人全局技能：`~/.config/mote/skills/<slug>/SKILL.md`
- 项目工作区技能：`<workspace>/.mote/skills/<slug>/SKILL.md`（需受信任工作区）
- 目录名与 `name` 使用小写字母、数字、短横线、下划线或点（例如 `weekly-report`、`browser-sop-creator`）。
- 附加脚本/模板/检查清单放入 `scripts/`、`references/` 或 `assets/`，在 `SKILL.md` 中使用相对路径引用，运行时由模型通过 `read_skill_resource` 读取。

## Frontmatter 规范

```yaml
---
name: my-skill
description: 用 1-2 句说明“做什么 + 何时触发（含典型中文/英文关键词）”。控制在 500 字符内。
---
```

## 编写步骤

1. **先明确触发条件与边界**：向用户确认（必要时用 `ask_question`）目标任务、输入/输出、依赖工具（`read`/`edit`/`bash`/`browser`/`publish_artifact`）及风险点。
2. **编写精炼正文**：
   - 开头写清适用场景和前置检查。
   - 按编号步骤给出可执行流程，优先复用项目现有脚本或内置技能（如 `xlsx`/`pdf`/`docx`/`pptx`）。
   - 写明错误处理与高风险确认边界（不可逆操作需人工确认）。
   - 明确验证步骤和验收标准。
3. **落盘与验证**：
   - 使用 `write` 创建 `SKILL.md` 与辅助文件。
   - 检查 YAML frontmatter 可正常解析、`name` 无冲突、无硬编码密钥或本机私密路径。
   - 提醒用户可在「设置 → 技能」中刷新查看、启停或在输入框使用 `/` 显式调用。
