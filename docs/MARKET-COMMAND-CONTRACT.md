# 公共市场命令接线前验收（#26）
本阶段未修改 Tauri 的 `wm_account`、`wm_price` 或发行包。没有新的运行时依赖。仅为七个公开只读操作准备 Rust 协议适配器。不可将此阶段视为登录迁移或移除 Node 已完成。

| 前端输入 | 协议与边界 |
| --- | --- |
| recent / book / history | 保留 rows、history、空订单簿 404、429/509 和 retryAfter；强制刷新绕过已完成的响应缓存，仍遵守限速并合并在途请求。 |
| rivenItems / rivenAttrs / rivenSearch | 现有 rows、slug、本地化名称、搜索参数及错误；不传账号。 |
| feed | 异步连接由独立线程维护。轮询返回 live/paused/rows/activity；暂停仅停止公开订阅。 |
| 所有其它操作 | 适配器返回 None，不启动网络，不转发未知命令。私有挂单、订单管理及登录保留现有路径和守卫。 |

离线回放：同一个 JSON 文件驱动旧 Node 的 public worker 和 Rust 入口；另测手动刷新、真实本地 WebSocket 的订阅→收一条→暂停，以及拒绝所有私有 action。不会写账户、通知或订单。运行：
```
node --test tests/*.test.cjs
cargo test --locked --offline --manifest-path crates/market-public/Cargo.toml
```

**仍不能直接切流：**
- Tauri 主窗口校验仍是授权边界。单例 public HTTP client 应复用，HTTP/关闭线程的 join 要放到 spawn_blocking；feed 不得被持有账号锁的慢查询阻塞。需与 wm_price 和尚存的 worker 共用应用级限流，不能各自按 400 ms 发请求。
- 有意保留安全差异：统计字段缺失不应伪造为空历史；损坏且不能绘制的紫卡行跳过；WS 未确认订阅前不接受交易事件、暂停后不重放旧队列。限速响应未给有效 Retry-After 时 Rust 会返回保守退避值；网络失败不复制旧 worker 的可选账号状态字段。这些不是逐字节等价。
- 离线 JSON 和本地回环不等于 Windows WebView2/线上 TLS/用户真实交互验收。需验证窗口权限、登录/注销、私有紫卡维护、DPAPI 双向互通、认证帧日志屏蔽及桌面断线恢复，再考虑移除旧 worker。未访问真实 WFM/游戏/凭据或测量最终集成包体积。
