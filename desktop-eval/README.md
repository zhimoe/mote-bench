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

常见回归和对应的复测场景见[历史踩坑](../docs/pitfalls.md)。

## 如何解读结果

原生测试使用临时工作区、配置目录、数据目录和独立 WebView。每个用例独立启动，restart 只在自己的两个阶段间共享磁盘数据。测试窗口会前置，建议在专用桌面执行。日志和截图可能包括本机路径与终端提示符，分享前请检查。

附件用例从桌面文件读取接口和投递事件进入输入框，长文本通过输入事件注入，另存对话框由固定测试路径替代。PDF 和 XLSX 夹具用于验证文件传递。用例不衡量模型理解质量、系统拖放手势、系统剪贴板或 Office 渲染。错误码测试检查提供商连接层，未模拟每种流式会话故障。

发布前还应在干净的 macOS 和 Windows 上运行实际安装包，检查安装升级、原生文件选择、无开发工具环境、长用户名目录和真实供应商请求。当前的路径测试构造了长目录，不能替代 Windows 用户配置文件测试。
