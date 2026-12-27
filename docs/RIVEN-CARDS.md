# 同步紫卡

“我的紫卡”只展示游戏内存同步产生的逐卡记录。原有手动记录不读取、不迁移。旧快照仅有数量时显示“暂无数据”。

库存归一化从 Upgrades 中读取已揭示的随机模组。只接受已知武器、极性、词条和范围有效的数值。快照保留标准化数值和本地目录键，不保存原始属性串、对象 ID 或接口响应。以匹配武器的倾向性计算面板值，其他变体的面板可能不同。评级只对应单条属性。

## 本地数据

[riven_catalog.json](../src/riven_catalog.json) 提取自 [ExportWeapons](https://browse.wf/warframe-public-export-plus/ExportWeapons.json)、[ExportUpgrades](https://browse.wf/warframe-public-export-plus/ExportUpgrades.json) 和 [英文词典](https://browse.wf/warframe-public-export-plus/dict.en.json)。仅保留本地精通目录可匹配的武器倾向性、七类随机模组、词缀及计算所需的属性数据。更新时按武器完整路径关联精通目录，按标签匹配 WM 词条。

计算和字段参考 [RivenParser](https://github.com/calamity-inc/warframe-riven-info/blob/senpai/RivenParser.js)、[库存字段示例](https://forums.warframe.com/topic/1316375-lets-talk-about-the-biggest-issue-since-websites-like-warframemarket-exist/) 和 [极性对照](https://warframe.huijiwiki.com/wiki/Data%3AMods.tab)。运行时不下载这些文件。
