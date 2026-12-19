# Aa Warframe · Windows 实验版

双击 Start.cmd。编译使用 Rust stable-gnu、GCC、windres、Node.js 和本地 OCR 源目录（默认 D:/Codes/AlecaFrame_ZH，可用 AA_OCR_ROOT 指定）。pack-ocr.ps1 将 PP-OCRv6 tiny、便携 Python、Node.js、识别服务和翻译表打包到 target/model/runtime。保留整个 target/model 目录即可在已安装 WebView2 的 Windows 上启动。设置 AA_OCR_ROOT 会优先使用该目录。侧栏读取推理进程状态，点击可重新加载。诊断日志位于临时目录 aa-warframe。

粘贴 PNG/JPEG 路径后点击开始识别。留空时请在三秒内切回游戏。勾选自动识别后跟读当前用户 Warframe/EE.log 的新增行，匹配 Got rewards 后延迟 650 毫秒请求前台截图。成功后显示 12 秒置顶窗。精炼和紫卡仅展示服务返回数据。

## 接口边界

仅在应用主窗口提供 window.plugin.get()。支持 SetNewRelicScreenshot(path, debug, callback)、GetRelicWindowData(sizeTestingMode, callback)、onRelicScreenshotRequest 和 onRelicOpenRequest。两个测试参数保留位置，尚无模拟模式。数据可读 15 秒，返回 success、JSON 字符串和剩余秒数。relicRewards 仅含 name 和 displayName。globalData 的 platinum、ducats 为 -1 表示未知。

未接入 Overwolf 宿主、原版 DLL、账户、库存、市场、价格和推荐系统。请勿用它替换原版安装目录。

## 开发验证

- powershell -File build.ps1
- node --test bridge.test.cjs 使用模拟 OCR 验证回调。
- node smoke.cjs "截图路径" 启动本机 OCR 服务测试完整奖励画面，测试端口 49872。


## 总览数据与打卡

- 周常记录以 UTC 周一为界，仅存于当前设备。每日任务、每周兑换留作占位。保存打卡图片导出当前页的 PNG。
- 三帐篷、扎里曼与 1999 采用官方 Seed 和参考插件的任务配置推算。静态数据来自 nonebot-plugin-aawarframe 的 e3eb219，许可见 ui/AAW-LICENSE.txt 与 ui/BROWSE-LICENSE.txt。上游任务表调整后需重新核对。
- Tau 熔城的刷新时间取自 TauFornaxSyndicate，枢纽任务范围见 [更新 45](https://www.warframe.com/en/patch-notes/psn/45-0-0)。没有对应配置时不推测动态目标和等级。
- 运行 node --test activities.test.cjs world.test.cjs bridge.test.cjs 验证逻辑。WORLD_FIXTURE 可指向官方原始快照，CHALLENGE_REFERENCE 可指向插件 tests/fixtures/challenge-bounties-reference.json。

## 库存同步

点击侧栏「库存」选择数据来源。未同步时库存、铸造、精通、资源、遗物规划、紫卡管理和配装入口只显示同步引导。同步后这些页面提供按类别筛选的库存记录，配方、精通计算和配装编辑仍需单独开发。

- 自动模式默认检查 %APPDATA%\wfhelper\api-helper\inventory.json 与 %LOCALAPPDATA%\AaWarframe\Inbox\inventory.json，优先选择修改时间较新的快照。可用 AA_INVENTORY_DIR 增加目录。
- 首次启用自动同步或手动导入前需确认来源风险。自动同步可随时停止，切换至手动导入会暂停自动同步。仅读取本地 JSON，不访问游戏进程。
- 手动选择已有 JSON 后停止自动接收文件。支持带有 MiscItems、Recipes、Suits 等数组的库存或 aa-items-v1。仅导出已识别的物品和数量，不能代替完整账号备份。
- %LOCALAPPDATA%\AaWarframe\inventory.json 是本工具整理后的本地快照。已同步表示存在有效快照，不表示游戏在线。更换账号时需确认来源与更新时间。

## 仲裁查询

仲裁使用 [browse.wf 社区预测](https://browse.wf/arbys.txt)，以游戏内实际任务为准。按设备本地时间显示，每小时切换。内置排期和中文节点取自 nonebot-plugin-aawarframe 的 e3eb219 版本，覆盖 2024-10-02 16:00 至 2029-10-12 08:00 UTC（结束时间不含）。在线更新失败时继续使用可用缓存或内置排期。评级仅供参考。

评级和生息/h 采用 [arbi.wf.wiki 排行榜总览](https://arbi.wf.wiki/leaderboard) 全时期各节点最佳成绩的 grade 和 perHour。客户端独立更新榜单和排期，榜单缺页时保留已有数据。
