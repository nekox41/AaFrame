# 旧版 OCR 回归基线（#15）

这是迁移到 Rust 前的**开发测试工具**，不进入安装包，不改生产入口。使用旧版与桌面「文件识别」相同的 `/process-reward`、`/process-refinement`、`/process-riven` 文件端点，不读取游戏进程、日志、账户或库存，也不打开市场。结果是 OCR 服务层基线，不等同于桌面启动时间、抓屏或浮层验收。

## 在隔离环境复现

1. 下载 [v0.2.21](https://github.com/nekox41/AaFrame/releases/tag/v0.2.21) Windows ZIP 并核对附带的 SHA-256。**另解压至测试目录**，不要使用正在运行的安装目录。
2. 使用断外网但保留本机回环的测试机或沙盒。脚本只对自己启动的 localhost 服务发请求，传入空测试配置，不读用户的 AlecaFrame 缓存；启动旧 worker 前禁用 ONNX Runtime 遥测。不要把应用已有的截图、日志或配置复制进测试目录。
3. Node ≥ 20 和 Pillow 仅供开发。准备支持中文的字体，例如 Noto Sans CJK；记录版本，前后比较须使用同一组生成后截图及清单。

```powershell
python scripts/ocr-baseline/fixtures.py --output target/ocr-baseline/fixtures --font "C:/Windows/Fonts/msyh.ttc"
node scripts/ocr-baseline/replay.cjs --runtime "D:/aa-baseline/v0.2.21/runtime" --manifest target/ocr-baseline/fixtures/manifest.json --output target/ocr-baseline/legacy-v0.2.21.json --label v0.2.21 --runs 20
node --test tests/*.test.cjs
```

Windows 默认使用解压目录中的 Node/Python；Linux 测试只可通过 `--python <独立虚拟环境中的 Python 绝对路径>` 使用旧版依赖（安装依赖时联网，运行基准之前断外网），不能代替 Windows 路径。可用 `--kind reward|refinement|riven` 单独执行一种场景。基线采集默认写出失败，不把旧版错识当作断言；`--strict` 在任一断言落空或请求错误时退出非零，适用于已有全绿标注集的回归。输出文件须为新路径，不覆盖旧测量。

## 标注集与指标

- 生成的 10 张图片均为自绘，不包含游戏素材或用户信息。奖励覆盖 1–4 槽、1920×1080 / 2560×1440 / 3840×2160，另有相同尺寸、标题字号放大 15% 的四槽变体；**这不是 Windows DPI 实测**。精炼标注 `Lith`，紫卡标注沙皇、两个带符号百分比词条及段位；三个端点各有空图负例。
- 新增实拍样本时，先脱敏玩家名、聊天、账号、条码、个人库存等；图片留在本地，人工标注后将图片和清单 SHA-256 固定。清单字段参照生成的 `manifest.json`：`id`、`kind`、清单目录内相对 `input`、`width`、`height`、`sha256`、`source`（`synthetic`/`redacted`）、`expected.detected`、正例的 `expected.fields`。`rivenWeapons` 是只含公开武器名的本地测试目录，不是账户数据。标签不能来自 OCR 输出；非目标界面用 `expected.detected: false`，不要把 API 资源不足、超时或 fallback 不可用标成正确拒绝。
- 判定：奖励严格对照物品、槽位顺序和完整性；`missingSlots` 按物品出现次数计算，换序另由逐槽正确数体现；在旧端点未提供数量时不声称验证了数量。精炼比较纪元，紫卡诊断以 `parsed.success` 而非顶层 HTTP 成功为准，并核对武器、数值和正负号等标注字段。输出逐次结构化预测、漏槽、错误、误报；不持久化 OCR 原文、截图或临时路径。
- 冷启动是**启动服务到模型就绪**，首个请求另计；预热后以完成传输的请求测 nearest-rank P95，含文件处理、解析和回环开销，不把无法运行的端点填成 0 ms。内存是操作系统提供的 Node 与可观测 Python 进程各自峰值 RSS（非同时采样的合计峰值），若采样前发生重启，可能漏掉短暂进程的峰值。记录 worker PID 数量判断是否换进程。正式对比须在同一 Windows 设备、同一截图字节和模型版本下分别运行旧/新后端，多次冷启并报告分布；吞吐/体积整体验收见 #28。

## v0.2.21 探索数据（非发布门槛）

发布 ZIP SHA-256：`a306c9b52c4a4aaae04489607ebea70207b6df49ef0b37ef043f387dde002359`。首轮使用发布包原 Node 服务及原 worker、模型和翻译表，在 Debian x64（AMD EPYC 9V74、9 逻辑核）用 Node 24.24.0 / Python 3.12.16 / RapidOCR 3.10.0 / ONNX Runtime 1.32.0，以 9 张初版自绘图、每例预热后 3 次测得；不是 Windows 性能承诺，也不代表真实游戏准确率。此轮不含随后增加的放大标题变体。

| 场景 | 旧版实际输出 | 冷启到就绪 / 首张 | 预热 P95 | 观测峰值 RSS：Node / Python |
|---|---|---:|---:|---:|
| 奖励 | 二槽：Forma Blueprint、Rhino Prime Blueprint；四槽：前述二项、Braton Prime Barrel、Fang Prime Blade；一槽和三槽未形成完整识别；空图未触发 | 1379 / 458 ms | 1628 ms（15 次） | 62.8 / 732.5 MiB |
| 精炼 | 直跑原模型读出「虚空遗物 精炼 / 古纪 A1 / 古纪 B2」；完整端点依赖 Windows 字体及回退，Linux 不计精度或耗时 | 模型 1378 ms；端点不计 | 未测 | 不纳入比较 |
| 紫卡 | Zarr，段位 12，+123.4% 暴击几率、-56.7% 伤害；空图未触发 | 1386 / 1086 ms | 1232 ms（6 次） | 61.7 / 599.3 MiB |

奖励正例 2/4 张完全命中（6/12 次正例请求，三次一致）；一槽及三槽未入结果，合计 12 个漏槽（4 个期望槽 × 3 次）。奖励与紫卡的空图共 6 次完成，未误报。精炼 6 次全部因 Linux 缺少 Windows 回退能力而不可判定，不能记为「0 误报」或「0% 识别率」。

待补：在完全受控的 Windows 测试机复跑新脚本及放大标题样本，补齐允许用于测试的各分辨率/DPI 实拍数据、紫卡双卡/弱置信度、精炼完整结果和真实界面避误报；不要用合成样本代替发布前实机对照。此工具未改动运行时、发行体积或用户数据。
