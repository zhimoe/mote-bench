# 桌面端升级说明 · fab6e5e 之后的工作树

首次手选的新目录默认信任。已登记的目录保留已有选择，重新选择不会撤销拒绝。需要开启时使用工作区菜单。历史目录不再批量升级。私网权限仅缺字段时使用新默认，保存设置与同一 Store 的其他受锁更新串行化。曾运行旧迁移的机器请在权限页检查私网开关，并逐个核对工作区信任。旧标记没有原值，无法可靠自动还原。

配套内核会发送 promoted_id 和 user_message_id。界面按 ID 展示已晋升的排队消息，保留图片，持久历史到达后消除临时项。普通立即发送的乐观消息在 turn_start 收到 user_message_id 时同样升级为真实消息 ID，由 reconcilePendingUser 统一按 ID 去重。删除不产生晋升。旧服务只暂存一个候选且必须匹配 turn_id，缺新消息 ID 时仍有文本匹配局限。窗口重连以服务端快照为准。

打包下载先写临时文件，校验固定 SHA-256（或显式 RG_SHA256 / FD_SHA256），解压成功并找到非空程序后才发布缓存和目标程序。已有损坏缓存会在校验阶段被拒绝，移出缓存目录后重试即可。未固定版本的覆盖需提供 SHA-256 或设置 MOTE_TOOLS_ALLOW_UNVERIFIED=1。

验证使用 go test ./... -count=1、bash scripts/test-package-tools.sh，在 webapp 执行 node --test tests/promotion.mjs 和 npm run build。断流用例预期输出下载失败。发行前应在两端同版的安装包重测老配置、停止后排队晋升、同文不同图和重连。
