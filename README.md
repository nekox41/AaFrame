<table>
  <tr>
    <td width="42%" align="center" valign="middle">
      <img src="assets/logo.png" alt="AaFrame" width="140">
      <h1>Aa的WF助手</h1>
      <p><b>AaFrame</b> · Windows 桌面助手</p>
      <p>
        <a href="https://github.com/nekox41/AaFrame"><img alt="Stars" src="https://img.shields.io/github/stars/nekox41/AaFrame?style=flat-square&color=e7a3c3"></a>
        <a href="https://github.com/nekox41/AaFrame/blob/master/LICENSE"><img alt="License" src="https://img.shields.io/github/license/nekox41/AaFrame?style=flat-square&color=91a9cf"></a><br>
        <a href="https://github.com/nekox41/AaFrame"><img alt="v0.2.21" src="https://img.shields.io/badge/version-v0.2.21-c5a4dc?style=flat-square"></a>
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

打开虚空遗物后，助手从 `EE.log` 识别奖励事件，捕获游戏窗口并用 Warframe-PPOCR 读取奖励。置顶卡片先显示缓存的白金价格和杜卡德金币价值，再直接向 Warframe.market 查询最新报价。日志解析、OCR 和缓存均在本地完成，不依赖第三方价格聚合服务器。

## 当前开发进度

**v0.2.21**

| 模块 | 状态 | 功能 |
| --- | --- | --- |
| 虚空遗物 | 可用 | 实时识别奖励，置顶 Overlay 标出最高白金和杜卡德价值 |
| 奖励历史 | 可用 | 按轮次统计奖励，根据鼠标点击推测选择，支持手动更正 |
| 库存同步 | 可用 | 只读游戏内存同步和手动导入。每次同步前需阅读风险说明满 3 秒并确认 |
| Warframe.market | 可用 | 实时行情、订单簿、成交统计、账号登录和订单管理 |
| 世界状态 | 可用 | 世界轮换、赏金活动和仲裁排期 |
| 装备与成长 | 可用 | 个人资料、精通段位进度、铸造规划和材料缺口 |
| 紫卡与配装 | 规划与开发中 | 紫卡管理与监控、配装与模组规划 |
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
├── worker/    Warframe.market Worker 源码
├── scripts/   构建、OCR 打包与冒烟测试
│   └── data/  数据生成脚本
├── tests/     Node.js 回归测试
└── docs/      运行说明、兼容清单与开发计划
```

## 快速开始

在安装了 WebView2 的 Windows 上双击 `Start.cmd`。它会优先启动现有程序，缺少程序时自动构建。

构建脚本会优先使用本机的 `target/dev/` 开发环境。首次克隆后，请按[运行说明](docs/PORT.md)准备 Rust stable-gnu、GCC、windres、Node.js 和本地 OCR 源目录。可用 `AA_OCR_ROOT` 指定 OCR 源目录。在仓库根目录执行以下命令。

```powershell
# 首次构建安装市场 worker 的打包依赖
npm install --prefix target/wm-build --ignore-scripts ws@8.23.4 esbuild@0.25.12
# 修改 worker 源码后运行 node scripts/make-wm-worker.cjs 并核对生成差异
powershell -NoProfile -File .\scripts\build.ps1
.\target\model\aa-warframe.exe
```

迁移程序时请保留整个 `target/model/` 目录，其中包含运行时和识别模型。

## 相关项目

- [Warframe-PPOCR](https://github.com/nekox41/Warframe-PPOCR) — Warframe 专用轻量 OCR 模型。
- [Warframe.market](https://warframe.market/) — 游戏物品市场与成交统计数据来源。
- [warframe-api-helper](https://github.com/hex-call/warframe-api-helper) — 库存同步的内存会话扫描与官方接口拉取参考实现。

## 声明

Aa的WF助手（AaFrame）是由社区作者制作的非官方辅助工具，与 Digital Extremes 或 Warframe.market 均无隶属关系。Warframe 及其相关素材的权利归各自权利人所有。
