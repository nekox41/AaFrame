# #28 奖励 OCR 对照（Linux，开发测试子范围）

本工具不触碰生产入口、游戏、库存与账户。必须使用独立实验目录、从核验发布 ZIP 提取的旧模型与脚本、#15 / #18 自绘 PNG，严禁传真实玩家截图或用户目录。需要 #15、#16、#17、#18、#20 已集成。仅用于 Linux CPU 探索，不是 Windows 全量验收。

## 可复现步骤

1. 下载官方 v0.2.21 ZIP，校验 SHA-256 `a306c9b52c4a4aaae04489607ebea70207b6df49ef0b37ef043f387dde002359`。解压到独立目录（不使用现有安装目录）。按 #15 的隔离虚拟环境安装发布模型所需的 RapidOCR 3.10.0、ONNX Runtime 1.32.0、OpenCV 等依赖；安装步骤与运行回放分开。选用本次测试同款 NotoSansCJK-Regular.ttc；实际输出文件与标签 SHA-256 固定。
2. 确保已构建真实 det、rec、reward 模块和匹配词典，ORT 本地动态库版本与旧模型一致。以下环境变量为实际路径：`OUT` 是独立测试目录，`FONT` 是字体，`OLD` 为解压 runtime 绝对路径，`PYTHON` 为虚拟环境里的 Python 路径（不能 realpath 到系统解释器），`ORT_LIBRARY`、`MODELS`、`TRANSLATIONS` 为已核验的本地文件、目录。

```sh
python scripts/ocr-baseline/fixtures.py --output "$OUT/source" --font "$FONT"
python scripts/ocr-reward-replay/prepare.py "$OUT/source/manifest.json" "$OUT/input" --font "$FONT"
python scripts/ocr-reward-benchmark/prepare-legacy.py "$OUT/source" "$OUT/input"
cargo build --locked --release --manifest-path scripts/ocr-reward-replay/Cargo.toml
# 启动两个独立进程，顺序运行，不同时占用模型推理资源。
unshare -Urn bash scripts/ocr-reward-benchmark/offline.sh \
  node scripts/ocr-reward-benchmark/legacy.cjs "$OLD" "$PYTHON" \
  "$PWD/scripts/ocr-baseline/no_telemetry.py" "$OUT/input/legacy-cases.json" 13 > "$OUT/old.jsonl"
unshare -Urn bash scripts/ocr-reward-benchmark/offline.sh \
  env AA_REWARD_BENCH_RUNS=13 scripts/ocr-reward-replay/target/release/aaframe-reward-replay \
  "$ORT_LIBRARY" "$MODELS" "$TRANSLATIONS" "$OUT/input" > "$OUT/rust.jsonl"
python scripts/ocr-reward-benchmark/summarize.py "$OUT/input/cases.json" "$OUT/old.jsonl" "$OUT/rust.jsonl"
```

如果网络命名空间无法建立或检测到额外接口，不应运行旧后端。

## 本轮测量边界

- 两端各一次冷进程初始化（不清理磁盘缓存），首张另记，每例预热一次，再轮转每例13次、共104次。所有 8 个样本都计入延迟分位数，包括没有识别到奖励的结果；错误不当成正确拒绝，也不跳过。
- 此测试器直接调用旧版原生文件路由实际调用的 `processScreenshot(file,true,1,false)` 函数与原 WorkerManager，**仅去掉 HTTP 注册**；旧服务没有改写 OCR / 解析规则。关闭遥测选项且新 Linux network namespace 仅含未启用的 lo 接口、没有外网路由或 IPv6 地址。此机器不允许启用 lo；故不能做原 HTTP 端到端对照。发布的旧脚本内容仅在运行时由开发测试器切去 HTTP 监听部分，不保存改写版到发布资源。
- Rust 接收已解码 RGB8，从 `recognize` 调用计时；旧 Python 仍需打开 PNG、旧服务拷贝截图，含其实际文件路径成本。故两端分别是 OCR 入口而非相同解码边界，不能把差值称为纯 ONNX 提速、完整应用速度或 Windows 抓屏延迟。测试报告分别列出两端口径。冷初始化从各驱动开始定义到模型与词典就绪，非桌面启动；首张不算入稳态分位数。
- 旧版没有数量字段，正确物品与顺序可算匹配，但不能假定数量 1 或把缺槽笼统返回等价于逐槽缺失诊断。空图与缺槽分开评价。
- RSS/HWM 来自 /proc 的进程指标，旧 Node 与 Python 分别列出，不声称两者高水位之和是同时峰值；记录首轮和末轮各8个测量的 RSS 中位数观察稳定趋势，不声称已完成长时压力/泄漏证明。
- 8 张自绘图样本与实际推理全部有效，不能作为真实游戏准确率，更不能据此跳过 #28 的 Windows 端到端、实拍/DPI、发行体积/构建或触发可靠性验收。

## 本轮实测结果

测试机 Linux x64、AMD EPYC 9V74（9 逻辑 CPU，云主机共享负载未固定）；两端发布模型 det/rec/keys 的 SHA-256 一致，ORT 1.32.0。原始结果统计、8 张图标注及 SHA-256、13 次/例的各样本时延保存在 [linux-result.json](linux-result.json)。

| 指标 | 旧 Node + Python | 新 Rust ORT |
|---|---:|---:|
| 单次进程模型就绪 | 1481.41 ms | 180.61 ms |
| 首张 OCR | 154.46 ms | 68.15 ms |
| 104 次混合场景 P50 | 394.27 ms | 132.41 ms |
| 104 次混合场景 P95 | 1733.25 ms | 352.87 ms |
| 有奖励样本逐槽名称与顺序正确 | 39/78 (50%) | 78/78 (100%) |
| 两个负例拒绝 | 26/26 | 26/26 |
| 进程 RSS 观测高水位 | Node 61.52 MiB / Python 714.27 MiB | Rust 293.65 MiB |
| RSS 首轮→末轮中位数 | Node 51.18→54.89 / Python 172.66→178.60 MiB | 208.54→293.65 MiB |

旧版：单槽、三槽和四槽大字全部未形成完整结果；二槽、四槽、换行重复物品名称正确。旧协议没有数量、明确缺失槽号，不能完整核验这两项。新后端：全部 104 次均符合标签；每次换行数量为 [2,1,1]，缺中间槽均返回 [2]、不发布部分结果。两端这次均没有可观察的资源或推理错误，旧版识别失败仍全部记入分母与耗时。新进程 RSS 在这次运行中增长后达到约 294 MiB，不足以证明长期平稳。

仅 Linux 自绘回放、不同入口的观察值，不能宣称 Windows 或真实游戏 100% 准确；仍需完整发布包内资源体积、前端/快捷键联调、实拍/DPI 与长时压力验收。首轮新驱动因统计格式与重复计数错误退出，已修正并独立重跑完整104次；表中只使用格式正确且成功退出的后一轮。
