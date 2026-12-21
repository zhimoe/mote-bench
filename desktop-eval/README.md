# MoteBench 桌面验收

从仓库根目录执行。运行器只使用 Python 标准库，分别调用 Go 测试和原生桌面测试进程。模型端点由本机 HTTP 测试服务提供，使用固定回复和工具调用。无需真实 API Key。

## 运行

需要 Python 3.9+、项目要求的 Go 工具链、Git、Node.js 和 npm。原生测试需要有图形桌面。默认查找相邻仓库的 `../mote/bin/mote` 或 `mote.exe`，也可以通过 `MOTE_BENCH_MOTE` 指定绝对路径。

```sh
# 首次运行先安装前端依赖
npm ci --prefix webapp

# 构建前端，编译一次测试程序，再逐个执行
python3 desktop-eval/run.py

# 查看列表、仅运行宿主测试或复测指定用例
python3 desktop-eval/run.py --list
python3 desktop-eval/run.py --host
python3 desktop-eval/run.py drafts attachments plan external queue
```

Windows PowerShell 示例

```powershell
$env:MOTE_BENCH_MOTE = (Resolve-Path ..\mote\bin\mote.exe).Path
python desktop-eval/run.py paths drafts attachments
```

默认构建会生成用于 Go 嵌入的 `webapp/dist/app/`，Git 忽略该目录。只验证已有资源时可加 `--no-build`。每次运行的 `report.json`、日志和截图保存在 `desktop-eval/results/<时间>/`。任一用例失败或跳过都会返回非零退出码。编译失败时先查看 build.log 或 compile.log。宿主层的 session 测试目前仅适用于 Unix 类环境。

## 验收范围

| 用例 | 自动检查 | 层级 |
|---|---|---|
| setup | 空提供商配置，测试并保存首个模型，重载后发送 | 桌面 IPC 与界面 |
| smoke | 欢迎页发送、连接、Git、CodeMirror、PTY、设置、历史重载 | 桌面 |
| drafts | 两个新标签的文字和文件互不覆盖，重载后恢复，发送后清空，已有会话保持草稿 | 桌面 |
| attachments | 无文字发送两个同名文件、PDF、XLSX，检查上传目录、模型请求、卡片及文本预览 | 桌面 |
| plan / external | 工作区内原文件可预览且无上传副本，工作区外文件被拒绝并保留草稿 | 桌面 |
| queue | 文字插话、撤回、带图自动切回排队、文件队列摘要、停止 | 桌面 |
| parallel | 两个工作区并发调用真实运行时，分别检查用户消息及回复，其中一个目录无 Git | 桌面 IPC |
| restart | 挂起模型请求，关闭窗口再显示，退出进程，复用临时数据启动新进程，重开会话后继续发送 | 桌面 |
| approval | 本地模型请求命令审批，切换标签后拒绝并完成回合 | 桌面 |
| long | 900 行中文代码，检查末尾标记、滚动和手动压缩 | 桌面 |
| artifact | 调用 publish_artifact 发布测试文件，界面预览，另存后比对字节 | 桌面 |
| preview | 表格、SVG、Mermaid 与 HTML 在附件、文件面板和产物面板中的预览与沙箱边界 | 桌面 |
| skills | 技能斜杠排序、绑定后发送、禁用持久化，以及从 ~/.claude/skills 导入 | 桌面 |
| browser | 持久化 Chrome Profile 设置保存、重载恢复、非法 URL 拒绝与清除登录态 | 桌面 |
| actions | Changes Diff/更改块、编辑器行和终端报错一键带入对话 | 桌面 |
| provider / faults | 配置生命周期、连通性、401、429、500 和超时 | 宿主 |
| settings | 浏览器 Profile 默认值与设置往返、技能禁用去重 | 宿主 |
| conflict / rollback | 并发保存冲突、拒绝过期恢复、保留无关新增文件、恢复前自动备份 | 宿主 |
| sheets | XLSX 多工作表/截断、XLS BIFF8、示例夹具预览 | 宿主 |
| paths / plain | 中文、空格、长路径、只读预览边界和无 Git 状态 | 宿主 |
| features | Profile 清理保护、SVG/Mermaid/XLSX 预览判定、Claude 技能扫描导入与开关 | 宿主 |
| session / runtime | 真实服务启动、消息、附件、分叉、压缩、审批、事件流与重启 | 宿主与内核 |

## 如何解读结果

原生测试使用临时工作区、配置目录、数据目录和独立 WebView。每个用例独立启动，restart 只在自己的两个阶段间共享磁盘数据。测试窗口会前置，建议在专用桌面执行。日志和截图可能包括本机路径与终端提示符，分享前请检查。

附件用例从桌面文件读取接口和投递事件进入输入框，长文本通过输入事件注入，另存对话框由固定测试路径替代。PDF 和 XLSX 夹具用于验证文件传递。用例不衡量模型理解质量、系统拖放手势、系统剪贴板或 Office 渲染。错误码测试检查提供商连接层，未模拟每种流式会话故障。

发布前还应在干净的 macOS 和 Windows 上运行实际安装包，检查安装升级、原生文件选择、无开发工具环境、长用户名目录和真实供应商请求。当前的路径测试构造了长目录，不能替代 Windows 用户配置文件测试。
