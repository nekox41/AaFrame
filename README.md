<div align="center">

<a href="assets/logo.png">
  <img src="assets/logo.png" alt="Aa's Warframe Tools project logo" width="180">
</a>

# Aa's Warframe Tools

### 让 Warframe 奖励识别更快、更准，也更直观。

面向 Warframe 的本地优先辅助工具，首个重点是**虚空裂缝遗物奖励识别与市场数据展示**。

<p>
  <a href="https://github.com/nekox41/Aa-s-Warframe-Tools"><img alt="Stars" src="https://img.shields.io/github/stars/nekox41/Aa-s-Warframe-Tools?style=flat-square&color=e7a3c3"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/nekox41/Aa-s-Warframe-Tools?style=flat-square&color=91a9cf"></a>
  <img alt="Status" src="https://img.shields.io/badge/status-planning-c5a4dc?style=flat-square">
  <a href="https://github.com/nekox41/Warframe-PPOCR"><img alt="OCR" src="https://img.shields.io/badge/OCR-Warframe--PPOCR-8fa9d7?style=flat-square"></a>
</p>

<p>
  <a href="#项目简介">项目简介</a> ·
  <a href="#工作流程">工作流程</a> ·
  <a href="#主要设计目标">设计目标</a> ·
  <a href="#ocr-引擎">OCR 引擎</a> ·
  <a href="#技术方向">技术方向</a> ·
  <a href="#项目进度">项目进度</a>
</p>

<a href="assets/right.png">
  <img src="assets/right.png" alt="Aa original character — painterly project hero illustration" width="85%">
</a>

</div>

> [!NOTE]
> **当前状态：规划阶段。** 本仓库目前记录产品目标与实现路线，以上能力均为待实现内容，不代表已有可用版本。

---

## 项目简介

在虚空裂缝任务中，奖励选择往往需要在有限时间内判断部件价值。Aa's Warframe Tools 希望把这件事提前做好：

| 步骤 | 做什么 | 说明 |
| :-: | :-- | :-- |
| **1** | **从游戏日志识别队友遗物** | 监听 `EE.log` 中的资源加载记录，利用 `VoidProjection` 相关信息尽早整理当前队伍携带的遗物。 |
| **2** | **提前构建奖励候选池** | 根据遗物奖励表汇总本局可能出现的 Prime 部件，并去重。 |
| **3** | **使用自训练 OCR 识别实际奖励** | 在奖励结算画面调用专门针对 Warframe 中文界面训练的轻量 OCR 模型，将识别结果与候选池匹配。 |
| **4** | **展示市场成交数据** | 从 Warframe.market 获取奖励部件及对应 Prime 套装的近 48 小时均价和成交量。 |
| **5** | **本地缓存并通过现代 UI 展示** | 将市场数据缓存到本地，减少重复请求；通过简洁的 Overlay 及时呈现结果。 |

项目采用**本地优先**的设计：日志解析、奖励候选池、OCR 和缓存都在用户设备上完成；市场数据直接从 Warframe.market 获取，不依赖第三方价格聚合服务器。

## 工作流程

```mermaid
flowchart TD
    subgraph A["任务前：准备阶段"]
        direction TB
        A1["Warframe EE.log"] --> A2["识别队伍 VoidProjection 资源"]
        A2 --> A3["整理队友遗物"]
        A3 --> A4["遗物奖励候选池"]
        A4 --> A5["预取部件 / Prime 套装统计"]
        A5 --> A6[("本地 SQLite 缓存")]
    end

    subgraph B["奖励结算：识别阶段"]
        direction TB
        B1["奖励结算画面"] --> B2["Warframe-PPOCR 识别奖励文字"]
        B2 --> B3["与候选奖励池匹配"]
        B3 --> B4["读取缓存中的市场统计"]
        B4 --> B5["Overlay 展示实际奖励与价值信息"]
    end

    A4 -.-> B3
    A6 -.-> B4
```

## 主要设计目标

| | 目标 | 说明 |
| :-: | :-- | :-- |
| 📜 | **日志识别** | 从游戏日志提前获取队伍遗物信息，尽可能在奖励出现前完成准备。 |
| 🔍 | **奖励识别** | 使用 Warframe 专用自训练 OCR，识别奖励界面的中文物品名称。 |
| 📈 | **市场统计** | 展示部件与 Prime 套装各自的 48 小时成交均价、成交量。 |
| 💾 | **智能缓存** | 按需请求、请求去重、过期刷新，并保留可用的旧缓存。 |
| 🎨 | **现代 UI** | 使用轻量、清晰的桌面界面与游戏内 Overlay 展示结果。 |
| 🔒 | **本地优先** | 不上传游戏日志或截图到自建服务器，不依赖第三方聚合服务。 |

## OCR 引擎

本项目计划使用独立维护的 [**Warframe-PPOCR**](https://github.com/nekox41/Warframe-PPOCR) 作为奖励文字识别基础。

Warframe-PPOCR 基于 PP-OCRv6 tiny 针对 Warframe 简体中文界面进行微调，覆盖紫卡、虚空遗物奖励及仓库等场景，提供轻量 ONNX 模型，并支持通过 RapidOCR / ONNX Runtime 在 CPU 上推理。其仓库公开的模型文件合计约 **4.92 MiB**；在该 OCR 项目自己的 1,311 条验证文字上，忽略空白后的整条匹配率为 **100%**。

> [!IMPORTANT]
> 这些数字是 Warframe-PPOCR 的模型验证结果，并非 Aa's Warframe Tools 集成后的端到端准确率。集成后仍会针对真实游戏截图、多人奖励布局和候选池匹配进行独立测试。

## 技术方向

以下为当前规划中的技术方向，具体实现方式会在可行性验证后确定：

| 模块 | 方向 |
| :-- | :-- |
| **桌面应用** | Tauri 2 + Rust 核心，现代化前端界面。 |
| **日志处理** | 增量读取 `EE.log`，解析资源加载与任务状态事件。 |
| **OCR** | 复用 Warframe-PPOCR 的模型与推理能力，优先保证本地 CPU 推理。 |
| **市场数据** | 通过 Warframe.market API 获取部件与套装统计。 |
| **数据缓存** | SQLite 持久化缓存，内存索引服务实时查询。 |
| **Overlay** | 轻量、可调整位置与尺寸的置顶奖励信息卡片。 |

## 项目进度

项目目前处于早期规划阶段，暂未开始本体功能开发。具体阶段、验收目标和待验证事项见 [**Todo.md**](Todo.md)。

## 相关项目

- [Warframe-PPOCR](https://github.com/nekox41/Warframe-PPOCR) — Warframe 专用轻量 OCR 模型。
- [Warframe.market](https://warframe.market/) — 游戏物品市场与成交统计数据来源。

## 声明

Aa's Warframe Tools 是由社区作者制作的非官方辅助工具，与 Digital Extremes 或 Warframe.market 均无隶属关系。Warframe 及其相关素材的权利归各自权利人所有。
