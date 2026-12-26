# Aa Warframe · Windows 实验版

以下命令均从仓库根目录运行。双击 `Start.cmd` 优先启动现有程序，源码更新后需手动重新构建。

### 项目内开发环境

本机已将开发环境集中在 Git 忽略的 `target/dev/` 下。该目录不随仓库分发。构建脚本检测到 `bin/cargo.exe` 时优先使用以下布局。

| 目录 | 内容 |
| --- | --- |
| `bin/` | Node.js、rustup 及 Cargo、rustc、rustdoc 入口 |
| `rustup/toolchains/stable-x86_64-pc-windows-gnu/` | Rust stable GNU 工具链 |
| `w64devkit/` | 便携 GCC、windres 和 GNU 工具。若缺少 `libgcc_eh.a`，从上方工具链的 `lib/rustlib/x86_64-pc-windows-gnu/lib/self-contained/` 复制到 `w64devkit/lib/gcc/x86_64-w64-mingw32/<版本>/` |
| `cargo/`、`build/`、`tmp/` | Cargo 缓存、编译工作区与临时文件 |
| `ocr-source/` | OCR 服务、模型、翻译表及便携 Python，可用 `AA_OCR_ROOT` 覆盖 |

路径含单引号时，脚本用 `subst` 将开发目录临时映射为可用盘符，构建结束后解除。本机的 `bin/aa-link.exe` 和 `bin/windres.exe` 处理链接参数及图标路径中的单引号，对应 C 源文件保存在同一目录。无需修改系统 PATH。可用 `.\target\dev\bin\node.exe --test tests/*.test.cjs` 直接运行测试。项目结束后关闭构建进程，清理 `target/dev/` 即可移除这套环境。请保留 `target/model/` 中的程序和运行依赖。

### 使用系统环境

编译使用 Rust stable-gnu、GCC、windres 和开发用 Node.js。按 [原生 OCR 打包说明](NATIVE-OCR-PACKAGING.md) 准备两份固定版本资源，使用 build.ps1 的 -NativeSourceZip、-OrtWheel 参数（或 AA_NATIVE_OCR_ZIP、AA_ORT_WHEEL）。新版本默认从 exe 旁的 runtime/ocr-native 加载已验证的 ORT CPU 库和模型，Windows 需要官方 VC++ x64 运行库和 WebView2。侧栏读取同一个后台识别工作线程的状态，空闲时可重新加载会话。旧 Python/本地 HTTP OCR 不进入新候选；仅用非 Release 的 cargo build --features legacy-ocr-dev 构建且显式设置 AA_OCR_BACKEND=legacy、AA_OCR_ROOT=旧版公开运行目录时供开发对照。诊断日志位于 LOCALAPPDATA/AaWarframe/app.log。

粘贴 PNG/JPEG 路径后点击开始识别。留空时请在三秒内切回游戏。勾选自动识别后跟读当前用户 Warframe/EE.log 的新增行，匹配 Got rewards 后延迟 650 毫秒请求前台截图。成功后显示 12 秒置顶窗。精炼和紫卡仅展示服务返回数据。

## 接口边界

仅在应用主窗口提供 window.plugin.get()。支持 SetNewRelicScreenshot(path, debug, callback)、GetRelicWindowData(sizeTestingMode, callback)、onRelicScreenshotRequest 和 onRelicOpenRequest。两个测试参数保留位置，尚无模拟模式。数据可读 15 秒，返回 success、JSON 字符串和剩余秒数。relicRewards 仅含 name 和 displayName。globalData 的 platinum、ducats 为 -1 表示未知。

未接入 Overwolf 宿主、原版 DLL、账户、库存、市场、价格和推荐系统。请勿用它替换原版安装目录。

## 开发验证

- powershell -NoProfile -File .\scripts\build.ps1 -NativeSourceZip <旧公开 ZIP> -OrtWheel <官方固定 wheel>
- node --test tests/*.test.cjs 使用模拟 OCR 验证回调。
- 新路径用 [原生运行时回放](OCR-RUST-INTEGRATION.md) 在合成图上离线测试。旧 scripts/smoke.cjs 仅用于隔离旧版本对照，不是产品运行入口。


## 总览数据与打卡

- 周常记录以 UTC 周一为界，仅存于当前设备。每日任务、每周兑换留作占位。保存打卡图片导出当前页的 PNG。
- 三帐篷、扎里曼与 1999 采用官方 Seed 和参考插件的任务配置推算。静态数据来自 nonebot-plugin-aawarframe 的 e3eb219，许可见 ui/AAW-LICENSE.txt 与 ui/BROWSE-LICENSE.txt。上游任务表调整后需重新核对。
- Tau 熔城的刷新时间取自 TauFornaxSyndicate，枢纽任务范围见 [更新 45](https://www.warframe.com/en/patch-notes/psn/45-0-0)。没有对应配置时不推测动态目标和等级。
- 运行 node --test tests/*.test.cjs 验证逻辑。WORLD_FIXTURE 可指向官方原始快照，CHALLENGE_REFERENCE 可指向插件 tests/fixtures/challenge-bounties-reference.json。

## 库存同步

点击侧栏「库存」选择数据来源。未同步时库存、铸造、精通、资源、遗物规划、紫卡管理和配装入口只显示同步引导。同步后这些页面提供按类别筛选的库存记录，配方、精通计算和配装编辑仍需单独开发。

- 内存同步（默认模式）集成 [hex-call/warframe-api-helper](https://github.com/hex-call/warframe-api-helper) 的会话扫描思路：在 Windows 上只读扫描 `Warframe.x64.exe` 的内存，兼容 `?accountId=...&nonce=...` 直接查询串以及上游 `"Nonce":` / `"id":"` JSON 布局，提取当前登录会话后请求 `api.warframe.com` / `mobile.warframe.com` 的 `inventory.php`。会话凭据仅缓存在当前游戏进程生命周期内，不写入磁盘；整理后只保存物品快照。需要游戏已登录，游戏更新、权限不足或反作弊限制可能导致失败。
- 自动模式默认检查 %APPDATA%\wfhelper\api-helper\inventory.json 与 %LOCALAPPDATA%\AaWarframe\Inbox\inventory.json，优先选择修改时间较新的快照。可用 AA_INVENTORY_DIR 增加目录。
- 每次打开库存同步、切换数据来源或重新同步前，都必须重新完整阅读风险说明至少 3 秒，之后才能勾选同意并执行同步。自动同步可随时停止；切换数据来源会暂停自动同步。自动模式与手动模式仅读取本地 JSON，内存模式才会访问游戏进程。
- 手动选择已有 JSON 后停止自动接收文件。支持带有 MiscItems、Recipes、Suits 等数组的库存或 aa-items-v1。仅导出已识别的物品和数量，不能代替完整账号备份。
- %LOCALAPPDATA%\AaWarframe\inventory.json 是本工具整理后的本地快照。已同步表示存在有效快照，不表示游戏在线。更换账号时需确认来源与更新时间。

## 仲裁查询

仲裁使用 [browse.wf 社区预测](https://browse.wf/arbys.txt)，以游戏内实际任务为准。按设备本地时间显示，每小时切换。内置排期和中文节点取自 nonebot-plugin-aawarframe 的 e3eb219 版本，覆盖 2024-10-02 16:00 至 2029-10-12 08:00 UTC（结束时间不含）。在线更新失败时继续使用可用缓存或内置排期。评级仅供参考。

评级和生息/h 采用 [arbi.wf.wiki 排行榜总览](https://arbi.wf.wiki/leaderboard) 全时期各节点最佳成绩的 grade 和 perHour。客户端独立更新榜单和排期，榜单缺页时保留已有数据。
