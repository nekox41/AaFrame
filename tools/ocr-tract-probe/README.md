# PP-OCRv6 tiny 后端探针（开发用，#14）

**结论：不要直接用 tract 0.23.12 替换现有引擎。** 识别器能复用动态计划；原检测图在符号高宽下无法准备。固定高宽后检测可运行，但新的尺寸需要重新准备计划，且本次测试中较慢。没有改应用依赖、模型、运行路径或发行包。

## 复现

使用 AaFrame [v0.2.21](https://github.com/nekox41/AaFrame/releases/tag/v0.2.21) 的 `runtime/ocr/models`。也可取 [Warframe-PPOCR v0.2.1](https://github.com/nekox41/Warframe-PPOCR/releases/tag/v0.2.1) 的 `warframe-ppocr-tiny-onnx.zip`，其中 `models/` 下两份 ONNX 与字典的 SHA-256 和 AaFrame 实物逐一一致。脚本拒绝其他版本。这是 opset 17、FP32 模型。

```sh
# 在此目录、Python 3.12 虚拟环境中；仓库或生产机器不需要安装这些依赖
python -m pip install -r requirements.txt
python probe.py PATH/TO/models --font /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc > result.json
# 升级引擎后检查「所有形状均动态」这一更严格的上线门槛（当前预期 exit 1）
python probe.py PATH/TO/models --require-dynamic-det
```

字体可省略，此时生成拉丁字符。实测使用自主生成的中文文字图，不上传截图、不启动客户端或连接游戏。每个后端使用独立子进程，读取相同 NCHW 文件。识别使用一次准备的计划处理不同宽度/批次；检测分别尝试完全动态计划和 H/W 固定、批次动态的计划。每组预热 1 次，计时 5 次取中位数。默认成功是指限定探针通过，**不表示完全动态兼容**；严格模式要求动态检测也能运行。仅预期的 Concat.2 准备错误可在非严格模式下放行；张量形状、有限性、误差（max ≤ 0.001）、CTC 文本、0.2 检测掩码均独立断言。

## 实测与边界

[完整逐项 JSON](results-linux-x64.json)。Linux x86-64 虚拟机、AMD EPYC 9V74，Python 3.12。参考使用与旧版完全相同版本的 ONNX Runtime 1.32.0 CPU EP（intra=2, inter=1），绕过 RapidOCR 图像前后处理，直接比较推理层。候选使用 tract 官方绑定，实际执行 Rust 原生引擎；计时包括绑定/输出拷贝，不是纯 Rust Windows 性能。共享机器负载有波动，请勿以此作为发行性能承诺。

| 输入 N×H×W（通道恒为 3） | 实测输出 | ORT / tract 中位耗时 |
|---|---|---|
| rec 1×48×96 | 1×12×3499 | 1.5 / 6.6 ms |
| rec 2×48×161 | 2×20×3499 | 6.1 / 16.6 ms |
| rec 8×48×480 | 8×60×3499 | 69.4 / 260.9 ms |
| det 1×64×128；2×64×128 | N×1×64×128（复用相同 H/W 计划） | 4.1 / 10.0；5.7 / 36.9 ms |
| det 1×96×160；1×320×640 | N×1×H×W | 5.5 / 16.6；82.0 / 195.2 ms |

- **识别：** 3 组共 11 个条目（4 种合成词、存在重复），两引擎的 CTC 解码完全一致，包括宽图两处共同输出的前导空格。这不是中文准确率测评。最大绝对误差 0.000010252。每个时间步 3499 类：0 空白、1–3497 对应 keys.txt 的原始行序、3498 空格；相邻去重在移除 blank 之前进行。
- **检测：** 原始动态尺寸在 #898 `Concat.2` 分支拼接的高度关系推导时失败；该版本不能统一由上采样和各级下采样生成的符号维度。不代表它不支持 ONNX Concat 本身。按具体 H/W 准备后 4 组通过，最大绝对误差 0.000064314，0.2 阈值掩码无差异。新 H/W 准备耗时 207–410 ms（首项含模块初始化）。
- **峰值 RSS：** rec ORT / tract 为 101.6 / 82.4 MiB；det ORT / tract 固定 H/W 为 104.4 / 116.3 MiB。后者保留 3 个尺寸计划。包括 Python、绑定、分配器和输出数组，不是应用启动内存。
- **ort 的代价：** 若 Rust 使用 ort 并动态加载同版本 CPU ONNX Runtime，需要提供可 redistributable 的 Windows x64 原生库、兼容的 ABI/API、许可和可能的 VC++ 运行库；仅用 Rust 绑定不会消除它们。旧包中单份 `runtime/ocr/bin/onnxruntime.dll` 为 22,668,600 B，ZIP 内 7,663,716 B；同目录四份 MSVC 运行库合计 915,032 B、压缩 332,405 B。这是已有文件的实测，不是最终包必增量，当前发行包内另有 DLL 副本。未引入 ort crate 或构建裁剪版 ORT。
- **下一道决策门槛：** 用目标 Windows Release 实测 Rust ort 和有界 H/W 缓存的 tract 路径，覆盖真实截图、全部尺寸、框/置信度及最终体积；在这些结果与授权明确前保留旧后端。此探针没有测试 RapidOCR 的整图裁剪和框后处理，也没有运行 Windows 安装包或访问真实游戏。
