<table>
  <tr>
    <td width="42%" align="center" valign="middle">
      <img src="assets/logo.png" alt="AaFrame" width="140">
      <h1>Aa的WF助手</h1>
      <p><b>AaFrame</b> · Windows 桌面助手</p>
      <p>
        <a href="https://github.com/nekox41/AaFrame"><img alt="Stars" src="https://img.shields.io/github/stars/nekox41/AaFrame?style=flat-square&color=e7a3c3"></a>
        <a href="https://github.com/nekox41/AaFrame/blob/master/LICENSE"><img alt="License" src="https://img.shields.io/github/license/nekox41/AaFrame?style=flat-square&color=91a9cf"></a><br>
        <a href="https://github.com/nekox41/AaFrame"><img alt="v0.7.3" src="https://img.shields.io/badge/version-v0.7.3-c5a4dc?style=flat-square"></a>
        <a href="https://github.com/nekox41/AaFrame"><img alt="Rust + Tauri 2" src="https://img.shields.io/badge/Rust-Tauri%202-8fa9d7?style=flat-square"></a>
      </p>
      <p>
        <a href="#项目简介">项目简介</a> · <a href="#当前开发进度">开发进度</a> · <a href="#快速开始">快速开始</a><br>
        <a href="#开发目标与路线">开发路线</a> · <a href="#项目目录结构">目录结构</a> · <a href="#相关项目">相关项目</a>
      </p>
    </td>
    <td width="58%" align="center" valign="middle">
      <img src="assets/right.png" alt="Aa original character — painterly project hero illustration" width="100%">
    </td>
  </tr>
</table>

## 项目简介

AaFrame 是一款本地优先、基于 Rust + Tauri 2 的轻量 Warframe 桌面助手，目标是覆盖 AlecaFrame 的核心流程。

打开虚空遗物后，助手从 `EE.log` 识别奖励事件，捕获游戏窗口并用 Warframe-PPOCR 读取奖励。置顶卡片使用本地行情缓存与杜卡德金币价值；点击开核桃页的刷新图标可通过 WM Ducats 一次更新 Prime 部件参考价。历史记录保留识别时的价格。日志解析与 OCR 均在本地完成。

在侧栏 **设置** 中选择浮层推荐偏好、切换自动记录、调整主题与紧凑布局、进入事件订阅。开核桃页面保留本轮结果、待确认操作及明细筛选。

**设置 → 市场数据** 显示本地缓存、排队数量和各来源状态。首次初始化从 Relics.run 获取 UTC 昨日统计，失败后稍候重试。已有有效归档的用户沿用本地缓存。之后只为正在查看且价格缺失或过期的物品查询 WM 成交统计。库存 Prime 部件、遗物详情和精通规划的“用白金补齐”支持手动刷新当前可见物品。点击 Relics.run 行的刷新图标可重新下载昨日归档。顶部刷新图标单独更新 WM Ducats 部件行情。

参考价优先取最近 24 小时分时成交中位价的成交量加权中位数。成交不足 5 件时扩大到 48 小时，再尝试 7 天日统计。查询失败时保留旧价。最近 36 次请求记录来源、时间和状态，Relics.run 还记录统计日期、耗时和读取字节数，不记录完整 URL、响应内容或账号。

Windows 桌面事件日志在 `%LOCALAPPDATA%\AaWarframe\app.log`（轮换至 `app.previous.log`），记录奖励、识别、浮层和 Relics.run 下载结果（搜索 `market relics_run`）；行情诊断另外保存在 `%LOCALAPPDATA%\AaWarframe\market\metadata-v1.json`。旧版本没有完整逐次行情历史，仅凭“网络异常”不能定位故障源。

## 当前开发进度

**v0.7.3**

| 模块 | 状态 | 功能 |
| --- | --- | --- |
| 虚空遗物 | 可用 | 实时识别奖励，置顶 Overlay 标出最高白金和杜卡德价值 |
| 奖励历史 | 可用 | 按轮次统计奖励，根据鼠标点击推测选择，支持手动更正 |
| 库存同步 | 可用 | 只读游戏内存同步，支持管理员权限检测与一键提权重启、阶段进度提示；首次同步前需阅读风险说明满 3 秒并确认 |
| Warframe.market | 可用 | 实时行情、订单簿、成交统计、账号登录和订单管理 |
| 世界状态 | 可用 | 世界轮换、赏金活动和仲裁排期 |
| 装备与成长 | 可用 | 个人资料、精通段位进度、铸造规划和材料缺口 |
| 紫卡 | 可用 | 同步逐卡明细、词条评级、市场搜索与监听。旧快照无明细时需重新同步 |
| 协作与交易 | 规划与开发中 | 组队协同、深度交易与库存差异统计 |

## 开发目标与路线

1. 整理公共数据，建立本地缓存，让常用查询在网络不稳定时仍可使用。
2. 对照 AlecaFrame 的[接口与窗口清单](docs/COMPATIBILITY.md)，逐项补齐功能并验证完整操作流程。
3. 在识别速度、离线体验和智能建议上超越现有基线。

详见[开发路线](docs/ROADMAP.md)和[遗物模块任务](docs/Todo.md)。

## 项目目录结构

```text
AaFrame/
├── src/       Rust 桌面端与已打包的 WM Worker
├── ui/        页面、样式和本地数据
├── worker/    旧 Warframe.market 协议对照源码（仅开发测试）
├── scripts/   构建、OCR 打包与冒烟测试
│   └── data/  数据生成脚本
├── tests/     Node.js 回归测试
└── docs/      运行说明、兼容清单与开发计划
```

## 快速开始

Windows 需已安装 WebView2 和官方 Microsoft Visual C++ x64 运行库：[官方下载](https://aka.ms/vc14/vc_redist.x64.exe)。双击 Start.cmd 优先启动现有程序；构建新版本需按[原生 OCR 打包说明](docs/NATIVE-OCR-PACKAGING.md)准备固定版本资源。旧安装目录保留不覆盖。

```powershell
# Node.js 仅运行开发测试，不随应用分发
powershell -NoProfile -File .\scripts\build.ps1 -NativeSourceZip D:/cache/AaFrame-v0.2.21-windows-x64.zip -OrtWheel D:/cache/onnxruntime-1.32.0-cp313-cp313-win_amd64.whl
```

编译使用 Release 配置。首次构建可创建 target/model/；若已存在，则输出新的独立候选目录（脚本打印路径），请从该目录运行。搬移时保留整个新候选目录。原生 OCR 不自动退回旧服务。市场、价格和 OCR 全部走 Rust 原生服务，发行候选不包含 Node/Python。完整发行体积和 Windows 实机验收以最终 CI 结果为准。

## 相关项目

- [Warframe-PPOCR](https://github.com/nekox41/Warframe-PPOCR) — Warframe 专用轻量 OCR 模型。
- [Warframe.market](https://warframe.market/) — 游戏物品市场与成交统计数据来源。
- [warframe-api-helper](https://github.com/hex-call/warframe-api-helper) — 库存同步的内存会话扫描与官方接口拉取参考实现。

## 声明

Aa的WF助手（AaFrame）是由社区作者制作的非官方辅助工具，与 Digital Extremes 或 Warframe.market 均无隶属关系。Warframe 及其相关素材的权利归各自权利人所有。
