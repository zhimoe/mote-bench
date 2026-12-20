---
name: web-ui-verify
description: 使用 Mote browser 工具（agent-browser）对本地或测试环境 Web 应用进行交互式 UI 验证、截图留证与问题排查。当用户要求“验证页面”、“检查 UI”、“点测流程”、“截图验收”时使用。
---

# Web UI 实测验收

基于 `browser` 工具的 `open → snapshot → interact → screenshot` 闭环验证真实页面表现。

## 工作流程

1. **前置检查**：
   - 确认目标服务已启动且地址可访问（若为本地开发服务器，先检查端口或启动命令）。
   - 若需要登录态，优先复用 Mote 持久化 Chrome Profile；遇到扫码/SSO/验证码时调用 `browser(action="handoff", value="请完成登录...")` 等待用户确认。
2. **逐项验收核心路径**：
   - `browser(action="open", url="...")` 打开页面。
   - `browser(action="snapshot")` 获取可交互元素 ref（如 `@e1`、`@e2`）。
   - 使用 `click` / `fill` / `type` / `press` / `wait` 走通关键用户流程；每次导航或关键状态切换后重新 `snapshot`。
   - 检查页面文本（`get_text`）及空态、加载态、报错态是否符合预期。
3. **留证与发布产物**：
   - 对关键页面与修复前后状态调用 `browser(action="screenshot", value="verify-xxx.png", full=true)`，截图会保存并自动发布到产物面板。
   - 结束任务后调用 `browser(action="close")` 正常关闭浏览器以落盘状态（不会清除持久 Profile）。
4. **汇报**：
   - 列出已测试的流程、通过/失败项、发现的视觉或交互缺陷以及截图产物名称。
