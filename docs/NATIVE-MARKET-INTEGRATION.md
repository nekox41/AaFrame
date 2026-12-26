# Rust 市场接线（#26）
主窗口 `wm_account` 命令维持现有 action 与 JSON 字段。所有其它窗口/未知 action 在获取客户端前拒绝。不增加前端账号权限、不修改库存同步保护。

- 单例 PublicMarket 共享 HTTP client/固定域名、400 ms permit、429/509 保守退避。公开订单、统计、紫卡搜索和目录、奖励即时最低价、ducats 历史批量、私有订单/紫卡都复用这个实例；不依赖旧 curl/Node 市场进程。
- 公共 WebSocket 在独立后台线程，首次 feed 才启动，pause 关闭；私有账号 actor 独占会话、vault、私有 WS 及普通/紫卡订单所有权。后台持续 drain/reconnect；state 只读及时快照，慢私有查询不会占用公开请求锁。
- 账号写操作最多一个前台命令在途，不把失败重试为第二次订单修改、不允许大量排队跨会话执行。正在处理其它私有命令时明确提示忙；调用方可重新刷新后操作。登录与恢复返回后异步连接 presence；注销清除会话、所有权及连接，拒绝同一次进程自动复活失效会话。
- 静态 `log` max_level_info 和 release_max_level_info 屏蔽 DEBUG/TRACE（底层 WebSocket/HTTP 调试帧可能含认证数据）；Account::new 原 fail-closed guard 不移除。如果编译特性冲突，构造失败不能回退旧进程。应用主包测试静态 guard，不打开 vault。密码只随明确登录 command，Zeroizing 缩短存在时间；不打印认证参数或原始响应。
- DPAPI 仅当前用户且旧文件格式同；四个私有紫卡 action 使用同一状态、JWT 授权和安全订单约束。公开搜索跳过不可绘制的畸形属性行，若所有合格挂单均畸形则报 provider error，不伪装成空市场；真实 Chromium 对照同一共享 Rust fixture。
- Build 包根只包含 exe、WebView2Loader.dll、项目 LICENSE、原生 OCR 固定白名单。Node/Python 不随最终候选出包；保留旧 worker 和生成/回归工具作为开发协议对照，不在正常 Tauri 路径执行。

验证：运行 market-public crate + 全量 Node tests；Windows root `cargo test --locked --release`（含主窗口 allowlist、实际特性日志 guard）。`python tests/riven-native-render.py` 使用 Playwright 安装的 Chromium 或 CHROME_BIN，页面实际 go(13)，只接受 mock bridge，禁止外网。所有账户/订单/WS 测试仅合成、随机回环端口或内存 vault；无真实交易、真实游戏、通知/库存操作。Windows DPAPI 双向交互验证复用 #39 synthetic suite。最终发行仍需完整候选 Windows build、同 ZIP hash、clean 环境启动/识别与体积验收。
