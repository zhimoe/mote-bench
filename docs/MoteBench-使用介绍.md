# MoteBench 使用介绍

> **面向研发与企业日常办公的原生 Agent 桌面工作台**
> 以 [Mote](https://github.com/zhimoe/mote) 为内核，把「会读代码、会处理报表与文档、会操作 Chrome 内网系统、会跑命令与定时任务」的 AI 搭子装进原生桌面——开箱内置运行时、办公工具链与精选技能，无需安装 Node.js。

![MoteBench 工作台总览：多标签会话、实时进度与输入框 / 菜单显式调用 Skills](images/01-workbench.png)

---

## 一分钟上手

1. **安装并打开**：macOS 使用 `mote-bench-*-arm64.dmg`，Windows 使用 `mote-bench-setup-*-amd64.exe` 安装包（或便携版 `MoteBench.exe`）。Mote 内核、`rg`、`fd`、`agent-browser` 与精选技能已随包内置。
2. **配置模型**：在 **设置 → 提供商与模型** 中配置一次即可，支持 DeepSeek / OpenAI / Anthropic 及任意 OpenAI 兼容端点，可一键测试连通性，并与 `mote` CLI 共享同一份配置。
3. **选择工作区并开始**：在左侧选择代码仓库或工作目录，在底部输入框用自然语言描述任务：
   - 输入 `/` 显式调用内置命令、自定义命令或已启用的 **Skill**；
   - 输入 `@` 引用工作区文件；
   - 点击 `📎` 或直接拖入图片、Excel、PDF、代码等附件。

---

## 核心能力

### 1. 全过程透明：思考、工具卡片与可控交互

Agent 的每一步执行都清晰可见、随时可干预：

- **流式思考与工具时间线**：思考过程实时展开计时，结束后自动收起为摘要；工具卡片折叠即展示关键统计（读取行数、匹配数、补丁增删、命令输出与退出码），展开可看完整代码、彩色 Diff 与实时命令日志。
- **可控交互**：内置计划看板进度条、**审批卡片**（拒绝 / 始终允许 / 允许一次，附带参数与 Diff 预览）、结构化多选/单选提问，以及运行中的 **排队（Queue）** 与 **插话（Steer）**。
- **多工作区并行**：多标签跨工作区并发运行会话，后台任务完成或等待审批时触发系统通知与 Dock 角标。

---

### 2. 办公与研发产物预览（Artifacts 升级）

Mote 内核自带共享 Python 办公运行时与 `pdf` / `docx` / `xlsx` / `pptx` 四件套底层技能，MoteBench 在右侧 **产物（Artifacts）** 面板与附件卡片中补齐了完整的原生预览体验：

![产物中心：Excel 多 Sheet 表格直接预览与 HTML 看板产物](images/02-artifacts-preview.png)

- **Excel（`.xlsx` / `.xls`）多 Sheet 预览**：无需打开本地 Office，直接在右侧切换工作表、查看表头与行列数据及统计信息，大表自动安全截断提示。
- **HTML / SVG / Mermaid 沙箱实时渲染**：Agent 生成的数据看板、流程图、原型页或图表产物可在安全沙箱 `iframe` 中直接交互预览，支持「预览 / 源码」一键切换与导出。
- **PDF 与通用附件**：图片支持视觉输入（最多 4 张，8 MB 内）；文本、CSV、代码、PDF、Excel 等附件（最多 6 个，单文件 8 MB 内）上传至会话工作区 `mote-upload-*` 并以卡片呈现，**不内联正文、不污染 Git 变更**，PDF 支持内置阅读器翻页与缩放。

---

### 3. 面板上下文联动：Git、编辑器与终端一键带入对话

右侧工具面板（`⌘⇧E`）与底部终端不再只是“只读展示”，而是与聊天框打通的**一体工作台**：

![Git 变更面板：统一 Diff、逐 Hunk 暂存与一键「发送到对话」](images/03-changes-context.png)

- **Git 变更与 Hunk 联动**：支持分支切换/新建、逐文件与逐 Hunk 暂存/丢弃、提交、通过 `gh` 创建 PR 以及无 Git 项目的 Mote 会话快照 Diff；**每个文件与每个 Hunk 均可一键「发送到对话」**，直接让 Agent 审查或修改指定改动块。
- **文件编辑器选区联动**：懒加载文件树 + 多标签 CodeMirror 6 编辑器（支持 `⌘S` 保存、CSV 表格视图）；选中代码后右键或按 **`⌘L`（Windows/Linux `Ctrl+L`）**，即可将 `@文件路径#L起-L止` 与选区直接带入输入框。
- **终端报错一键修复**：`⌘J` 呼出多标签 PTY 终端（关闭抽屉仍保持存活）；选中输出或命令非 0 退出报错时，可一键将报错日志发给 Agent 排查修复。
- **随时回退与隔离**：支持一句话创建独立 `mote/<slug>` Worktree 任务、从任意消息分叉会话、按消息回退文件，以及独立 SQLite 检查点快照恢复。

---

### 4. Skills 闭环：预装场景技能、开关管理与一键导入

Skills 让 Agent 稳定复用团队和个人的标准作业流程（SOP）：

![技能管理：启用/禁用开关、内置场景技能库与一键导入](images/04-skills-manager.png)

- **输入框 `/` 显式调用**：在聊天输入框打 `/` 即可直接搜索并选中已启用的 Skill（按精确名/前缀匹配优先排序），不必依赖模型猜测触发。
- **启用 / 禁用开关**：在 **设置 → 技能** 中可随时开启或关闭单个 Skill；关闭后**保留原文件不删除**，同时跳过注入系统提示词，不占用 16 KB 技能目录预算。
- **精选预装场景技能**：随应用内置覆盖办公与研发高频场景的技能包——包括 `data-analysis`（报表分析）、`browser-sop-creator`（内网浏览器流程沉淀）、`code-review`（代码审查）、`commit-and-pr`（提交与 PR）、`systematic-debug`（系统排障）、`project-init`（生成项目规则）、`skill-creator`（创建新技能）、`web-ui-verify`（页面验收）与 `scheduled-tasks`（定时任务）。
- **一键导入 `~/.claude/skills`**：支持扫描本机 Claude Code 技能目录并一键勾选导入到 Mote 个人技能库（自动检测重名）。

---

### 5. Chrome 浏览器自动化：持久化登录态与人工接管

面向企业内网办公系统（如审批系统、内部邮箱、CRM、BI 后台等强依赖 SSO / 扫码登录的网页），MoteBench 在 **设置 → 扩展** 中对基于 `agent-browser` 的 Chrome 控制进行了专门优化：

![扩展与浏览器设置：有头模式、持久化登录态（复用 Profile）与提前登录管理](images/05-browser-chrome.png)

- **有头模式（可见窗口）**：打开真实可见的 Chrome 窗口，每一步点击与填表过程全程可视。
- **持久化登录态（复用 Profile）**：跨 macOS 和 Windows 统一维护独立的工作台专用 Chrome Profile 目录，不污染个人日常 Chrome。**每天首次打开完成一次 SSO / 扫码登录后，关闭由 Agent 打开的 Chrome 窗口，后续再次启动仍自动复用已保存的 Cookie 与登录态，无需频繁重复扫码。**
- **提前登录与一键清理**：设置页提供「打开工作台 Chrome（提前登录）」与「清除登录态」按钮，方便随时初始化或重置账号状态。
- **人工接管与自动化调度**：遇到二次验证/扫码时可直接在可见窗口人工操作后继续；配合 **设置 → 自动化任务（Cron）** 与托盘常驻，可实现周期性巡检与日报汇总。

---

### 6. 安全、权限与 OS 沙箱

![权限与沙箱设置：三档权限模式、OS 沙箱与访问控制](images/06-settings-permissions.png)

- **三档权限模式**：**自动**（工作区读写与常规命令放行，高风险操作弹窗审批）、**计划**（只读规划）、**YOLO**（跳过常规审批，仍保留拒绝规则与敏感路径保护）。
- **OS 级沙箱与访问控制**：macOS 使用 Seatbelt、Linux 使用 bubblewrap 强制限制文件写入与网络边界（并自动放行持久 Chrome Profile 目录）；支持受保护路径、额外可写目录与 Allow / Ask / Deny 规则。
- **本地隔离与可审计**：
  - Mote 子进程仅监听 `127.0.0.1` 随机端口 + 随机 Bearer Token，WebView 不接触任何密钥；
  - API Key 仅存 `~/.config/mote/credentials.json`（`0600`），界面永不回显；
  - 未信任工作区不加载其项目规则、技能、MCP 与插件；
  - 宿主关键操作写入本地 `audit.jsonl`，诊断包自动脱敏。

---

## 常用快捷键

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 命令面板（命令 / 会话 / 文件统一检索） | `⌘K` | `Ctrl+K` |
| 将编辑器选中代码发送到对话 | `⌘L` | `Ctrl+L` |
| 新建任务 / 关闭标签 | `⌘N` / `⌘W` | `Ctrl+N` / `Ctrl+W` |
| 打开设置 | `⌘,` | `Ctrl+,` |
| 切换侧边栏 / 右侧面板 | `⌘B` / `⌘⇧E` | `Ctrl+B` / `Ctrl+Shift+E` |
| 变更面板 / 文件面板 | `⌘⇧G` / `⌘⇧F` | `Ctrl+Shift+G` / `Ctrl+Shift+F` |
| 集成终端抽屉 | `⌘J` / `` ⌘` `` | `Ctrl+J` / `` Ctrl+` `` |
| 会话 / 文件 / 搜索 / 变更快速切换 | `⌘1` / `⌘2` / `⌘3` / `⌘4` | `Ctrl+1…4` |
| 发送 / 换行 / 停止当前轮次 | `Enter` / `Shift+Enter` / `Esc` | 同左 |

---

## 数据与配置位置

| 数据 | 位置 |
| --- | --- |
| MoteBench 应用数据（工作区、检查点、定时任务、日志） | macOS `~/Library/Application Support/MoteBench`<br>Windows `%APPDATA%\MoteBench` |
| Mote 配置与凭据（与 CLI 共享） | `~/.config/mote`（`config.json` / `credentials.json` / `skills/`） |
| Mote 会话数据与 Chrome 持久 Profile | 遵循 `MOTE_DATA_DIR`（默认 `~/.local/share/mote`，Profile 位于 `browser-profile/`） |

---

## 常见问题

**Q：使用 Chrome 操作公司内网系统时，每次都要重新扫码登录吗？**
A：不需要。在 **设置 → 扩展** 中开启「有头模式」和「持久化登录态（复用 Profile）」后，点击「打开工作台 Chrome」完成一次登录，即使关闭浏览器窗口，后续 Agent 再次打开时也会自动复用已保存的登录信息。如需切换账号，点击「清除登录态」即可重置。

**Q：Excel、PDF 和网页图表产物需要额外装软件才能预览吗？**
A：不需要。右侧 **产物** 面板内置了 `.xlsx`/`.xls` 多 Sheet 表格视图、PDF 阅读器以及 HTML / SVG / Mermaid 安全沙箱预览，上传的附件和 Agent 生成的成果都可以直接查看与另存。

**Q：已有 Claude Code 的 Skills，或者想暂时停用某个 Skill 怎么办？**
A：在 **设置 → 技能** 中点「导入」即可扫描并一键导入 `~/.claude/skills` 下的技能；每个 Skill 旁都有独立开关，关闭后立即生效且不删除原文件。

**Q：项目里已有 `AGENTS.md` / `CLAUDE.md` 会生效吗？**
A：信任该工作区后，会按 `MOTE.md → AGENTS.md → AGENTS.override.md → CLAUDE.md` 顺序合并加载（总计 32 KB 预算），可在 **设置 → 规则** 中直接查看和编辑。

> 截图来自内置演示工作区 `aurora`（示例数据），实际使用时展示的是你自己的项目与文件。
