<div align="center">
  <img src="brand/public/icons/mote-app.png" width="84" height="84" alt="MoteBench">
  <h1>MoteBench</h1>
  <p><strong>基于 Mote 的原生桌面工作台，支持 macOS 和 Windows。</strong></p>
  <p>
    <a href="#快速开始">快速开始</a> ·
    <a href="docs/MoteBench-使用介绍.md">图文指南</a> ·
    <a href="#本地开发">本地开发</a> ·
    <a href="desktop-eval/README.md">桌面验收</a> ·
    <a href="docs/pitfalls.md">历史踩坑</a>
  </p>
</div>

[MoteBench 2.5.0](https://github.com/zhimoe/mote-bench/releases/tag/v2.5.0) 内置 Mote 2.5.0，新增自主目标验收卡片（Goal）、顶栏跨工作区全局待处理收件箱、隔离 Worktree 补丁查看与恢复，以及项目级与全局双层记忆管理。最多同时打开 5 个会话标签页；打开第 6 个时，工作台会关闭最久未使用的标签页，右键标签选择「关闭其他标签页」即可集中处理当前任务。

在同一个窗口里把任务交给 [Mote](https://github.com/zhimoe/mote)，查看执行过程，审批命令，逐块审查代码，预览生成的文档和报表。安装包自带内核和常用工具，可与 Mote CLI 共用模型配置。

![MoteBench 工作台，左侧切换项目与会话，中间查看执行过程，右侧检查任务上下文](docs/images/01-workbench.png)

## 快速开始

1. **安装应用**。macOS 打开 DMG，将 MoteBench 拖入「应用程序」。Windows x64 运行安装程序，便携版需保留整个目录。
2. **连接模型**。在「设置 → 提供商与模型」配置 DeepSeek、OpenAI、Anthropic 或兼容端点，测试连接后保存。
3. **选择可信目录**。首次手选新目录会默认信任该项目，允许加载项目规则、技能、MCP 和插件。可在工作区菜单中撤销。
4. **试一次只读任务**。切到规划模式，输入「阅读 @README.md，列出启动项目和运行测试需要的步骤」。用 `/` 选择技能或命令。

## 常用工作流

| 任务 | 在工作台中操作 |
| --- | --- |
| 目标验收长任务 | 在输入框开启「目标（Goal）」，设定验证命令、最大轮数与费用预算；测试失败时自动带着输出继续修复，并在卡片与上下文面板追踪进度。 |
| 并行处理与审批 | 用标签页与独立 Git Worktree 并行推进；顶栏「待处理收件箱」跨工作区汇总所有待审批与待回答事项，可就地批准或一键跳回来源会话。 |
| 排查报错 | 将终端输出、编辑器选区或 Git 变更块发送到对话，保留定位问题所需的上下文。 |
| 审查与恢复 | 在变更面板逐块查看和暂存修改；子代理隔离 Worktree 即使跨重启也能查看、复制与导出差异补丁；恢复检查点前可预览影响。 |
| 处理文件与记忆 | 拖入报表或文档，在产物面板预览 Excel、PDF、HTML、SVG 和 Mermaid；在「设置 → 记忆」分别管理当前项目专属记忆与全局个人记忆。 |
| 自动化重复任务 | 在工作台 Chrome 完成登录，用技能保存流程，再按计划运行。应用退出后停止调度。 |

[图文指南](docs/MoteBench-使用介绍.md)包含附件限制、浏览器账号隔离、权限、快捷键和数据位置。

## 本地开发

准备 Git、[go.mod](go.mod) 指定的 Go 工具链、Node.js 22 和 npm。以下命令从仓库根目录执行，假设已将 Mote 源码放在相邻的 `../mote` 目录。

```sh
(cd ../mote && go build -o bin/mote ./cmd/mote)
npm ci --prefix webapp
npm run build --prefix webapp
MOTE_BENCH_MOTE="$PWD/../mote/bin/mote" go run .
```

React 界面通过 MyGo IPC 调用 Go 宿主。宿主为每个工作区按需启动独立的 `mote serve`，通过本机回环地址和随机令牌通信。运行时按设置中的自定义路径、`MOTE_BENCH_MOTE`、内置包、系统 PATH 的顺序查找。

Go 编译时嵌入前端资源。修改界面后重新构建前端并重启宿主。只调试界面时可运行 `npm run dev --prefix webapp`，浏览器会使用模拟数据。

## 验证与打包

```sh
go vet ./...
go test -race -count=1 ./...
npm test --prefix webapp
bash scripts/test-package-tools.sh
python3 desktop-eval/run.py
```

[桌面验收](desktop-eval/README.md)使用真实窗口、真实内核和本地模拟模型，无需 API Key。升级或打包前请核对[历史踩坑](docs/pitfalls.md)，尤其是旧配置迁移和内核版本。

| 目标 | 在仓库根目录执行 | 输出 |
| --- | --- | --- |
| macOS 本机架构 | `./scripts/build-macos.sh` | 应用和 DMG |
| Windows x64 | `./scripts/build-windows-amd64.sh` | 便携目录和 NSIS 安装包 |

两个脚本都会重新构建前端和相邻工作树中的 Mote，也可用 `MOTE_BIN` 指定目标平台的内核。安装包和 DMG 的版本号始终取自内置 Mote 内核的 `VERSION`（构建时通过 `mygo build -version` 传入），会随内核版本变化；`mygo.json` 的 `version` 只在绕过脚本直接运行 `go tool mygo build` 时作为后备。跨平台构建 Windows 安装包需要 `makensis`。缺少该工具或设置 `MOTE_SKIP_INSTALLER=1` 时只生成便携目录。

构建完成后，从仓库根目录运行 `shasum -a 256 -c dist/SHA256SUMS` 校验安装包。
