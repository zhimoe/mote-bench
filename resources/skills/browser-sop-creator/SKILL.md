---
name: browser-sop-creator
description: 仅当用户明确要求“编写/沉淀/保存浏览器 SOP”或“把某内网流程做成可复用技能”时使用，用于生成带人工接管与高风险审批的 SKILL.md 文档。如果用户只是想立即打开浏览器访问网页、查看邮箱或抓取信息，请直接调用 browser 工具，不要加载此技能。
---

# 浏览器自动化 SOP 创建器

将高频、重复的网页/内网操作（如 OA 审批、企业邮箱巡检、报销、CRM 录入、定时数据采集）沉淀为安全、稳定、可跨 macOS / Windows 复用的 Skill（SOP）。

> **触发边界**：如果用户只是临时访问某个网页、查一次邮箱或看一次页面内容，直接调用 `browser` 工具完成即可，不要进入本 SOP 编写流程。

## 核心原则

1. **复用登录态（macOS / Windows 通用）**
   - 默认模式：使用 MoteBench 持久化工作台 Chrome Profile（默认有头模式可见窗口）。用户可在「设置 → 扩展 → 浏览器」点击「打开工作台 Chrome（提前登录）」完成扫码/SSO，**无需关闭窗口**即可在对话中无缝复用。
   - 已有浏览器模式：若内网限制独立 Profile，可引导用户在「设置 → 扩展 → 浏览器」开启「自动连接已打开的 Chrome」或填写 CDP 端口（如 `9222`）。
2. **遇登录 / 扫码 / 验证码 / MFA 立即人工接管**
   - 调用 `browser(action="handoff", value="请在可见的 Chrome 窗口完成 <系统名> 登录/扫码/验证，完成后点击继续。")`。
   - **严禁**索取、记录或硬编码明文密码、短信验证码、Cookie 或二步验证密钥。
3. **区分只读与高风险写操作**
   - **只读巡检类**（查看待办、拉取邮件摘要、抓取榜单/报表）：正常 `open → wait/snapshot → get_text/screenshot`，无需 `confirm=true`。
   - **高风险写操作**（审批通过/驳回、提交表单、发送邮件/消息、删除记录、资金/合同操作）：必须在 `browser` 调用中传 `confirm=true` 与清晰的 `reason` 供用户审批后执行，并按需在提交前后截图留证。
4. **克制截图、防空白截图与防盲点护栏**
   - 读取页面文字与定位元素一律优先用 `snapshot` / `get_text` / `eval`（纯 CDP 文本，快且准），**不要把 `screenshot` 当作读字手段**；仅在 UI 视觉检查、高风险提交留证、异常排查或用户明确要求时才截图。
   - 需要 `screenshot` 时，每次 `open` 或触发跳转后先 `wait` / `snapshot` 确认目标区域已渲染完成再截，避免截到空白过渡页。
   - 定位元素时记录**稳定语义文案 / ARIA 角色 / 区域标题**，**禁止**把单次运行生成的 `@e1` 编号写死进 SOP。
   - 若页面改版、找不到目标按钮、出现未预期弹窗或中途登录态失效，**禁止盲猜点击**——立即截图并调用 `browser(action="handoff", ...)` 交由人工确认。
5. **收尾规范**
   - 流程结束后按需保存/发布产物（截图、下载文件、结构化汇总）；用 `browser(action="close")` 释放已完成的任务页，持久化登录态会保留。

## 经授权录制和复用

仅在用户希望录制且页面无需输入凭据时，使用全新标签调用 `browser(action="open", session="demo", url="<目标网址>", capture=true, observe="auto")`。批准后会记录该标签的工具操作及相关网络活动。不要录制登录、个人敏感表单或支付。遇到此类页面先关闭录制标签。录制范围仅限工具操作，不假设已捕获人在窗口内的点击。

在关闭前调用 `browser(action="flow_steps", session="demo")` 取得脱敏 SOP 草稿。结合实际观察补全语义定位、输入参数、成功信号和中断条件，删除失败尝试。保存 SOP 前检查没有令牌、原始请求、固定 ref 或个人数据。用 close 结束录制。不要直接保存或重放 HTTP 请求。

用户明确要求周期执行时，使用 scheduled-tasks 将已验证的 SOP 名称、非敏感参数、结果校验及失败退出条件写入定时提示词。使用独立会话，遇到登录、审批或异常则报告并退出。录制许可不代表定时执行或写操作许可。

## SOP 编写流程

1. **确认需求与边界**
   - 确认目标系统 URL、任务类型（只读巡检 vs 写操作/审批）、输入参数、预期产出（文本汇总 / 截图 / 下载文件）以及高风险确认点。
2. **真机试跑与采样（默认优先）**
   - 只要目标系统当前可访问，先用 `browser` 实跑一遍主路径（`open → wait → snapshot`；遇到登录页立刻 `handoff`），记录真实的页面标题、登录态判定特征（如重定向 `/signin` 或特定元素）、关键按钮文案与加载等待点。
   - 若目标内网当前不可达，则基于用户描述起草 SOP，并在文档顶部标注「待首次运行校准页面文案」。
3. **落盘生成 SOP Skill**
   - 优先保存到 `~/.config/mote/skills/<sop-slug>/SKILL.md`（Windows 为 `%USERPROFILE%\.config\mote\skills\<sop-slug>\SKILL.md`）；若为项目专属流程，可保存到项目根目录 `.mote/skills/<sop-slug>/SKILL.md`。
   - 使用下方标准模板生成，保持简洁可执行。
4. **验收清单**
   - 无硬编码密码、Token、Cookie 或易变的 `@eN` 编号；
   - 包含明确的登录态检测与 `handoff` 触发条件；
   - 所有高风险提交/审批/发送/删除步骤都标明 `confirm=true` 和 `reason`；
   - 告知用户下次可在输入框通过 `/<sop-slug>` 直接调用该 SOP。

## 生成 SOP 的标准模板

```markdown
---
name: <sop-slug>
description: <一句话说明适用系统与触发场景，明确触发边界>
---

# <SOP 标题>

## 适用系统与前置条件
- 目标地址：<https://...>
- 任务类型：<只读巡检 / 表单提交 / 审批处理>
- 登录态要求：复用 MoteBench 持久化 Chrome Profile（或已连接的 Chrome CDP）

## 登录检查与人工接管点
- 打开目标地址后先 `wait` 并 `snapshot` 检查页面状态。
- 若跳转到登录页/SSO/扫码/验证码（特征：<如 URL 含 /signin 或页面出现“扫码登录”>），立即调用：
  `browser(action="handoff", value="请在 Chrome 窗口完成 <系统名> 登录，完成后点击继续。")`

## 分步操作
1. `browser(action="open", url="<URL>")` → `browser(action="wait", condition="text", value="<页面就绪标志>", observe="snapshot")`。
2. 按语义文案定位并操作：<描述按钮/输入框的可见文案与校验条件，不写死 @e1>。
3. <高风险步骤示例>：`browser(action="click", ref="<当前 snapshot 中的提交按钮>", confirm=true, reason="即将提交 <具体对象与内容>")`。
4. 确认结果出现后再执行 `browser(action="screenshot", value="<result.png>")` 留证。

## 高风险审批清单
- <列出所有需要 confirm=true 的动作；只读类 SOP 写“无写操作”>

## 异常处理与收尾
- 页面结构变化、未找到预期文案或出现未知弹窗时，禁止盲猜点击，立即截图并 `handoff`。
- 产出整理完成后，调用 `browser(action="close")` 释放当前任务页。
```
