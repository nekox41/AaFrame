# 实现参考

## NoneBot 插件

[nekox41/nonebot-plugin-aawarframe](https://github.com/nekox41/nonebot-plugin-aawarframe) 的本地检阅版本为 0.24.12，固定在 [ac84279](https://github.com/nekox41/nonebot-plugin-aawarframe/tree/ac842794d0d7dced32cf5c52a5e08ccabb32df4e)。下表路径相对该仓库的 nonebot_plugin_aawarframe/。桌面客户端运行时不依赖 Python 插件。

|桌面功能|插件源码入口|对照要点|
|---|---|---|
|总览与缓存|services/worldstate.py、worldstate/parsers/cycles.py|有效时间窗、周期切换、过期数据提示|
|平原赏金|services/bounties.py、services/cetus.py、worldstate/parsers/bounties.py|区分常规、无尽、钢铁、合一众和隔离库。地球赏金按阶段数选择掉落池|
|回廊与灵化|services/circuit.py、services/weekly.py|优先展示官方本周选项。预测下周时完整匹配轮换组，无法匹配时停止推算|
|世界活动|services/fissures.py、arbitration.py、nightwave.py、void_trader.py、steel_path.py|裂缝、仲裁、电波、虚空商人和钢铁之路|
|市场与紫卡|services/market.py、trend.py、riven_market.py、riven_values.py、riven_analysis.py|价格来源、历史趋势、词条和估值|
|中文检索|localization/resolver.py、services/wiki.py、services/relics.py|中文名、别名和游戏资源映射|

本次已核对 ui/world.js 的金星周期基准、双衍王境情绪顺序与偏移、夜灵平野与魔胎之境联动。后续修改时可对照插件 tests/test_cycles.py、tests/test_bounties.py、tests/test_bounty_summary.py 与 tests/test_worldstate.py。插件的部分测试快照仅含单个集团，不能直接作为完整三地数据集。

## 各来源的用途

- AlecaFrame 3.0.7 用于核对原版用户流程、窗口和接口，见 [兼容清单](COMPATIBILITY.md)。
- [Warframe 官方世界状态](https://api.warframe.com/cdn/worldState.php) 提供实际生效的赏金与每周回廊数据。
- NoneBot 插件用于交叉验证解析、中文显示及异常处理。引用其源码时保留对应 MIT 许可与版权声明。
- [hex-call/warframe-api-helper](https://github.com/hex-call/warframe-api-helper)（`senpai` 分支，核对提交 `2bef4d3`）用于库存内存同步：只读定位 `Warframe.x64.exe` 中的当前会话凭据并请求官方 `inventory.php`。本项目在 Rust 中实现扫描与拉取，不打包其 C++/Soup 构建产物，并补充直接 `?accountId=...&nonce=...` 查询串的兼容扫描；会话凭据按游戏进程生命周期缓存且不落盘。

## WFHelper 桌面客户端

[WFHelper/WFHelper](https://github.com/WFHelper/WFHelper) 的本地参考版本为 [06fa689](https://github.com/WFHelper/WFHelper/tree/06fa689715b0488eb6345b3b1649425cd5a268c8)，位于本仓库同级的 references/WFHelper。路径均相对该参考仓库。项目采用 MIT 许可，复用代码时保留版权声明和许可文本。

|功能|源码入口|对照重点|
|---|---|---|
|总览与赏金|config/runtime/worldState.ts、services/worldStateFetch.ts、services/worldStateParser.ts、src/views/WorldView.svelte|备用数据源、请求超时、轮换计算和页面呈现|
|库存|services/inventorySync.ts、services/alecaFrameInventory.ts、src/stores/inventoryHydration.ts、src/views/InventoryView.svelte|已有库存快照的导入、初始化和刷新|
|遗物与识别|services/relicService.ts、services/rewardScanner.ts、services/rewardOcrOnnx.ts、src/modals/RelicDetailModal.svelte|奖励识别、遗物数据和弹窗交互|
|市场与仲裁|services/marketAlerts.ts、services/marketStatsHistory.ts、services/arbiRunParser.ts、services/arbiRunTracker.ts|行情提醒、历史统计和仲裁场次跟踪|

### 待实机核对的差异

奥布山谷的周期均为 1600 秒，温暖期均为 400 秒。WFHelper 的基准为 2018-11-10 08:13:48 UTC，本项目采用 2026-02-04 19:46:48 UTC。折算到同一周期后，本项目的切换点早 20 秒。核对游戏内实际切换时间后再决定是否调整。
