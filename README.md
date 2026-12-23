# MoteBench

> 面向开发者的原生 Agent 桌面工作台 — 以 [Mote](https://github.com/zhimoe/mote) 为内核，MyGo 提供原生窗口与 IPC，Go 宿主负责工作区、会话、Git、终端、规则、技能、MCP 与自动化，WebView 承载全新设计的「招行红 + 白色」默认浅色界面与低饱和石墨深色界面，所有菜单与悬停提示均为中文。

参考 `niya-bench` 的产品形态，但围绕 **Mote** 重写并全面扩展：多标签并行会话、流式思考与工具时间线、审批与结构化提问、会话内快照 Diff / 回退 / 分叉、Git 分支与逐 Hunk 暂存、CodeMirror 文件编辑、多标签 PTY 终端、Skills / MCP / 全局与工作区规则管理、Cron 自动化、子代理查看、产物中心、命令面板、明暗双主题与 5 套强调色。无需 Node.js 运行时即可运行 Mote 内核。

## 亮点能力

### 对话与任务
- **多标签会话**：跨工作区多标签、草稿页、后台任务完成/待审批提醒、系统通知与 Dock 角标。切换标签自动恢复会话与草稿。
- **完整事件流**：`thinking_delta` / `text_delta` / 工具调用 / 流式命令输出 / 计划更新 / 用量 / 审批 / 提问全部实时呈现；SSE 断线自动重连与 `resync` 快照恢复。
- **队列与插话**：运行中可「排队（Queue）」下一条消息或「插话（Steer）」注入当前轮次，队列可单项撤回或一键清空。
- **审批与提问卡片**：`approval_required` 展示工具、风险级别、原因与 Diff/参数预览，支持拒绝 / 允许一次 / 本会话总是允许；`ask_required` 支持单选、多选、自定义输入与多问题结构。
- **计划看板**：`update_plan` 实时步骤进度条 + 可展开清单。
- **精细控制**：模型选择、推理强度（effort）、权限模式（Auto / Plan / YOLO）随会话保存；草稿会话也可预设。
- **会话管理**：重命名、搜索（标题 + 全文消息）、克隆/分叉（含从任意消息分叉）、压缩上下文、从消息回退文件（先预览影响文件）、导出 Markdown / JSON、Token 与费用统计、子代理（Agents）报告与 Steering。
- **图片与文件附件**：图片支持原生选择器、拖放与剪贴板粘贴（最多 4 张，8 MiB 内）；txt / md / csv / 代码 / PDF 等文件（最多 6 个，单文件 8 MiB 内）会先上传到会话工作区 `mote-upload-*` 并登记为输入产物，对话中仅显示附件卡片与路径清单，不内联文件正文；点击卡片可预览文本或内置查看 PDF。规划模式直接引用当前工作区内的原文件，预览显示文件的最新内容。外部文件需要先放入工作区或切换到可写模式。

### 工作区与代码
- **Git 中心**：工作区变更列表、分支切换/新建、提交历史、统一 Diff 查看、逐文件 Stage/Unstage、逐 Hunk Stage/Discard、Revert、Commit staged / Commit all、通过 `gh` 创建 PR；无 Git 项目自动回退到 Mote 会话快照 Diff。
- **会话快照 Diff**：直接读取 Mote 的 `SessionDiff`，无需 Git 即可审阅 Agent 产生的全部文件修改。
- **文件浏览器 + 编辑器**：懒加载文件树、多标签、CodeMirror 6 语法高亮、脏状态与 `Cmd/Ctrl+S` 保存、乐观并发 revision 校验、重命名 / 删除 / 新建、二进制识别、CSV/TSV 表格视图、Reveal。
- **工作区搜索**：文件名 + 文本内容搜索，结果一键在编辑器打开（命令面板与侧栏搜索均支持）。
- **隔离 Worktree 任务**：一句话从最新提交创建 `mote/<slug>` 分支与 worktree 工作区，任务互不干扰。
- **SQLite 检查点**：独立于 Mote 快照的额外安全网，支持手动保存、预览 Diff 与恢复（恢复前自动留存当前状态）。
- **内置 Terminal**：多标签 PTY（`xterm.js` + FitAddon）、可拖拽高度、最大化、主题跟随明暗切换，关闭抽屉后会话保持存活。

### 扩展与配置
- **Providers & Models**：可视化编辑 DeepSeek / OpenAI / Anthropic 适配器与任意 OpenAI 兼容端点；模板预填、模型建议、API Key 仅写入 `credentials.json`（0600）、密钥留空保持原值、真实连通性测试（返回延迟/状态/端点）、默认模型切换。与 `mote login` / CLI 共享同一份配置。
- **Rules**：
  - **全局规则**：写入 `~/.config/mote/AGENTS.md` 并自动接入 `agent.system_prompt_file`，对所有工作区生效。
  - **工作区规则**：编辑 `MOTE.md` / `AGENTS.md` / `AGENTS.override.md` / `CLAUDE.md`，带 32 KB 预算进度、加载顺序说明与信任状态提示。
- **Skills**：扫描 Mote 实际加载的用户 / 共享 / 配置 / 工作区技能；支持搜索、筛选、新建、编辑（自动生成 frontmatter）、删除、将共享技能复制到个人库；附带自定义命令（Commands）浏览与复制。
- **MCP Servers**：结构化添加 / 编辑 / 删除（stdio / http / sse）、启用开关、Required / Deferred / Require confirmation、超时、实时连接状态与工具数量，保留 `env` / `headers` 等手写字段。
- **Permissions & Sandbox**：权限模式卡片、沙箱模式卡片、Require sandbox、禁网、私有网络/浏览器访问、受保护路径、额外可写目录、Allow/Ask/Deny 规则、Agent 限制（最大轮次/超时/费用/压缩阈值/并发）。
- **Automations（定时任务）**：Cron 表达式与预设、实时校验下次运行时间、启用/暂停、立即运行、复用会话、模型选择、开机自启；应用关闭窗口后驻留托盘继续调度。附带 `scheduled-tasks` 技能，可在对话中通过本机回环 API 管理任务。
- 浏览器自动化使用内置的 `browser-automation` 技能和 Mote 工具，支持动作后观察、独立任务页及经批准的流程录制。默认会话上限为 8，含共享 Chrome 管理会话。更新应用时自动补充新增技能，仅更新内容未修改的内置指南，保留用户编辑和删除。
- **Extensions**：浏览器与 Web 抓取配置、内置 `agent-browser` 状态检测、插件列表、运行时能力矩阵。
- **命令面板（⌘K）**：命令、会话（本地 + 全文检索）、文件（名称 + 行内容）、工作区统一检索，全键盘操作。
- **外观**：默认「招行红 + 白色」浅色主题 / 石墨深色主题 / 跟随系统；招行红（默认）、宝石蓝、翡翠绿、琥珀橙、玫瑰粉 5 套强调色即时切换；深色主题采用纯色平面，不使用泛滥渐变；统一表面、按钮、输入框、卡片与自定义浮层；所有菜单、设置页与悬停提示均为中文。
- **诊断与审计**：运行时 / 配置 / 沙箱 / 工具 / 技能 / MCP 概览，原始 `config.json` 编辑，诊断包导出，宿主操作写入本地 `audit.jsonl`。

## 界面与导航（单一职责，不再重复）

- **最左导航轨**：会话、工作区搜索；分隔线之后是技能与 MCP、规则、自动化任务快捷入口；底部为主题切换与设置。
- **左侧边栏**：工作区切换菜单、新建任务、会话列表（分组 / 搜索 / 右键菜单）或工作区文件搜索。
- **顶部栏**：会话标签页与新建标签 `+`；右侧只保留当前分支、集成终端、工具面板开关与命令面板。
- **右侧工具面板**：工作区工具的唯一入口，分 5 个页签——Context（上下文 / 用量 / 计划 / 检查点）、Changes（Git 暂存与提交 / 会话快照 Diff）、Files（文件树 + CodeMirror 编辑器）、Artifacts（产物预览）、Agents（子代理）。
- **设计语言**：默认浅色为「招行红（#C7000B）+ 白色」——纯白面板、浅灰画布、墨色文字、招行红强调色；深色为主题石墨灰 + 招行红强调；所有表面、边框、阴影、圆角、按钮、输入、菜单与终端均取自同一套设计 token；无毛玻璃、无霓虹渐变、深色主题不使用装饰性渐变；macOS 与 niya-bench 一致：使用 MyGo `TitleBarHidden` + `TrafficLightPosition {12, 16}` 放置原生红黄绿按钮，并结合 `--mygo-titlebar-*` CSS 变量让导航轨与工作区图标自动避开按钮。
- **语言**：菜单、设置、命令面板、右键菜单、对话框与悬停提示全部为中文；错误信息等动态内容保持后端/模型原文。

## 架构

```
┌──────────────────────────── MoteBench (MyGo native app) ────────────────────────────┐
│  WebView (React 19 + Vite + CodeMirror + xterm)                                      │
│      │  window.mygo.call("Desktop.*")   ▲ sessionEvent / terminalData / imageDrop    │
│      ▼                                   │                                          │
│  Go Host (internal/desktop: Desktop, watchers, files, git, terminals, scheduler, audit) │
│      │  m.config (config.json + credentials.json)                                    │
│      │  m.mote.Manager ── per-workspace `mote serve --port 0 --files` (MOTE_SERVE_TOKEN) │
│      ▼                                   │                                          │
│  Mote Kernel (HTTP + SSE, credentials shared with `mote` CLI)                        │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

- 每个工作区按需启动独立的 `mote serve` 进程（随机端口 + 随机 Bearer Token，仅监听 `127.0.0.1`），`--exit-on-stdin-close` 保证应用退出时优雅关闭。
- 宿主通过 SSE 订阅会话事件并转发给 WebView；连接断开后按游标自动重连，游标过期时触发前端快照重载。
- 绑定二进制优先顺序：设置页指定路径 → `MOTE_BENCH_MOTE` → 安装包内置 runtime（首次启动自动解压）→ `PATH` 中的 `mote`。

## 快速开始（开发）

需要 Go 1.27+、Node.js 20+（仅构建前端需要）与 Git；Mote 二进制位于 `../mote`。

```sh
# 1. 打包内置 Mote runtime（从 ../mote 读取二进制）
./scripts/package-runtime.sh --os darwin --arch arm64

# 2. 构建前端（输出到 webapp/dist/app/，通过 go:embed 打入应用）
npm ci --prefix webapp
npm run build --prefix webapp

# 3. 开发运行（可直接使用 ../mote/bin/mote 或内置 runtime）
MOTE_BENCH_MOTE=/abs/path/to/mote/bin/mote go run .

# 4. 打包 macOS 应用与 DMG（MoteBench.app + mote-bench-<version>-<arch>.dmg）
./scripts/build-macos.sh

# 5. 打包 Windows x64（MoteBench.exe + mote-bench-setup-<version>-amd64.exe 安装包）
./scripts/build-windows-amd64.sh
```

Windows x64 打包脚本会交叉编译内置的 `mote.exe` 运行时、把 `agent-browser.exe`、`rg.exe`、`fd.exe` 与技能资源一并复制到可执行文件旁，并在检测到 `makensis`（或 Windows 上的 mygo 自动下载）时生成 NSIS 安装包；设置 `MOTE_SKIP_INSTALLER=1` 可只生成便携目录。

构建脚本会调用 `scripts/package-tools.sh`，按目标平台把固定版本的 ripgrep（`rg`）、`fd` 与 `agent-browser` 下载/复制到 `resources/<os>-<arch>/tools/`；该目录会被注入内置 Mote 运行时的 `PATH` 与 `MOTE_TOOLS_DIR`，因此 shell 命令、`grep` 工具与浏览器控制无需系统预装即可使用，且 grep 会优先使用内置 ripgrep 的 ignore 规则。离线构建可设置 `MOTE_TOOLS_PREFER_LOCAL=1` 复用宿主机同架构二进制，或用 `RG_BIN` / `FD_BIN` / `AGENT_BROWSER_BIN` 指定本地文件。升级固定版本可设置 `RG_VERSION` / `FD_VERSION` / `AGENT_BROWSER_VERSION` 并配合对应的 `*_SHA256`（或 `--force` 重新下载）。

应用数据目录：macOS `~/Library/Application Support/MoteBench`，Windows `%APPDATA%\MoteBench`，可用 `MOTE_BENCH_DATA_DIR` 覆盖。
Mote 配置目录：`~/.config/mote`（遵循 `MOTE_CONFIG_DIR`），数据目录遵循 `MOTE_DATA_DIR`。

### 常用环境变量

| 变量 | 说明 |
| --- | --- |
| `MOTE_BENCH_DATA_DIR` | MoteBench 应用数据（工作区列表、检查点、自动化、日志） |
| `MOTE_BENCH_MOTE` | 指定 Mote 可执行文件（覆盖内置 runtime） |
| `MOTE_CONFIG_DIR` / `MOTE_DATA_DIR` | 覆盖 Mote 的配置与会话数据库位置（与 CLI 共享） |

## 快捷键

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 命令面板 | ⌘K | Ctrl+K |
| 新建任务 | ⌘N | Ctrl+N |
| 设置 | ⌘, | Ctrl+, |
| 切换侧栏 | ⌘B | Ctrl+B |
| 终端抽屉 | ⌘J / ⌘` | Ctrl+J / Ctrl+` |
| 变更面板 | ⌘⇧G | Ctrl+Shift+G |
| 文件面板 | ⌘⇧F | Ctrl+Shift+F |
| 切换右侧面板 | ⌘⇧E | Ctrl+Shift+E |
| 关闭标签 | ⌘W | Ctrl+W |
| 会话 / 文件面板 / 搜索 / 变更面板 | ⌘1 / ⌘2 / ⌘3 / ⌘4 | Ctrl+1…4 |
| 发送 / 换行 | Enter / Shift+Enter | 同左 |
| 停止当前轮次 / 关闭弹层 | Esc | Esc |

输入框中还支持 `/` 调用内置动作与自定义命令、`@` 引用工作区文件。

## 测试与校验

运行 `python3 desktop-eval/run.py` 可自动构建 WebView 资源并验证桌面与宿主场景。依赖、单项复测、覆盖范围和报告说明见 [desktop-eval](desktop-eval/README.md)。

```sh
# Go 单元测试 + 真实 Mote 集成测试（使用 ../mote/bin/mote 或 MOTE_BENCH_MOTE）
go test ./... -count=1

# 前端类型检查与构建
npm run build --prefix webapp
node --test webapp/tests/*.mjs

# 真机桌面 E2E（打开真实 MyGo 窗口 + 内置/外部 Mote + Mock 模型端点）
MYGO_E2E=1 go test -run '^TestDesktopE2E$' -count=1 -v .
MYGO_E2E=1 MOTE_E2E_BUNDLED=1 go test -run '^TestDesktopE2E$' -count=1 -v .   # 验证内置 runtime 解压与运行

# 浏览器 Demo（无 MyGo 时自动启用内存 Mock 宿主，便于 UI 开发与截图）
npm run dev --prefix webapp
```

真实桌面 E2E 覆盖：欢迎页输入 → 创建会话并调用真实 `mote serve` → Mock 模型流式回复 → 侧栏会话与连接状态 → Changes 面板 → Files 面板打开 README 进入 CodeMirror → Settings（Providers / Rules）→ 页面重载后从磁盘恢复会话。

## 目录结构

```text
.
├── main.go                # 嵌入前端并启动桌面应用
├── desktop_*_test.go      # 原生窗口验收入口与场景
├── internal/
│   ├── desktop/           # MyGo 窗口、IPC、会话、附件、产物与宿主测试
│   ├── mote/              # HTTP/SSE 客户端、进程管理与运行时解压
│   ├── moteconfig/        # 与 CLI 共享的配置与凭据
│   ├── testutil/          # 桌面与宿主测试共用的模拟模型
│   └── …                  # Git、工作区、检查点、终端、调度等
├── webapp/
│   ├── src/               # React 与 TypeScript 源码
│   ├── tests/             # 前端回归测试
│   └── dist/app/          # Vite 生成，Git 忽略
├── desktop-eval/          # 验收运行器、夹具与本地报告
├── brand/                 # 图标源文件、macOS 图标及共享静态资源
├── resources/             # 内置技能和各平台运行时、工具
├── scripts/               # 构建、打包、文档导出
├── docs/                  # 使用指南与图片
└── licenses/              # 第三方许可
```

前端只维护 `webapp/src/` 和 `webapp/index.html`。应用、网页和托盘共用 `brand/public/icons/mote-app.png`。Vite 将静态资源和编译结果写入 `webapp/dist/app/`，Go 在编译时嵌入这个目录。根目录的 `dist/` 单独存放各平台安装包。

首次启动桌面应用前需要构建前端。修改界面后，重新执行 `npm run build --prefix webapp` 和 `go run .`。两端的打包脚本和完整桌面验收会自行构建前端。只跑 `go test ./...` 可以跳过前端构建，保留 `webapp/dist/.gitignore` 即可。

## 安全说明

- Mote 子进程只监听回环地址，Bearer Token 每次启动随机生成；不向 WebView 暴露任何令牌或 API Key。
- API Key 保存于 `~/.config/mote/credentials.json`（0600），界面永不回显；`config.json` 仅保存环境变量名。
- 未信任工作区的项目规则、技能、MCP、插件与 `.mote/config.json` 不会被加载；可在工作区菜单或对话顶部横幅中显式信任。
- 审批模式、OS 沙箱（macOS Seatbelt / Linux bubblewrap）、Deny 规则与受保护路径由 Mote 内核强制执行；桌面只负责呈现与提交决定。
- 诊断导出仅包含白名单字段，不包含环境变量、凭据或对话正文。
