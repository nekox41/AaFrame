# Rust 批量文字识别（#17，未接管生产）

输入是 #16 透视矫正后的紧凑、无行填充的 **RGB8** 裁片，不是整屏。调用方从受信任资源目录用绝对路径显式加载 ORT CPU 动态库（1.32.0），关闭遥测；在 OCR 后台线程中用同一环境创建检测和识别会话，随后每次识别不重建会话。不在 Tauri UI 线程直接调用。实际接线见后续迁移任务。

```rust,ignore
let crop = RecCrop::new(&rectified_rgb, width, height)?;
let mut rec = RecognitionSession::open(&env, &models_dir)?; // 每个后台 worker 初始化一次
let lines = rec.recognize(&[crop])?; // 与传入顺序相同，包含空文本
```

- 核对 v0.2.21 的实际配置（不是 RapidOCR 默认值）：宽高比排序、每批至多 8、BGR/NCHW、统一高 48，批宽至少 480。批宽取同批最大比例乘高后向下取整；每张图等比宽度向上取整、不超批宽。8 位线性插值后归一化到 [-1,1]、右侧补 0.0。
- 先验证两份文件字节数及 SHA-256，再从刚刚验证的字节载入会话；固定文件对应已发布模型，升级权重/字典须一起核准新指纹、尺寸、输出类别并重跑对照。启动检查模型输入/输出个数、dtype、维度和类别数。模型文件均不复制进仓库。
- 3499 类：blank=0、中间 3497 类严格对应 UTF-8 字典行序，最后一类是可输出空格。CTC 先合并紧邻同类，再去掉 blank，因此中间有 blank 的重复字保留。每个保留时间步的最大概率先舍入五位，再求均值、舍入五位；空文本置信度为零。不在识别层过滤低分或修剪首尾空格。
- 边界：一张裁片至多 4000 万像素，归一化批宽至多 8192，每次调用至多 4096 张；超限返回错误，不静默裁剪或跳过。动态原生库由调用方定位，本 crate 不搜索/下载权重，不依赖 Python/OpenCV、不启动子进程或服务。依赖与 #14 相同的最小 ORT 特性，并复用根锁中已有版本的纯 Rust sha2 用于校验。

## 复现

在本目录运行：

```sh
cargo test --locked
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo build --release --example parity --locked
cargo check --locked --all-targets --target x86_64-pc-windows-gnu
```

真实模型对照是独立的开发测试（不是应用依赖）：

1. 从 [AaFrame v0.2.21](https://github.com/nekox41/AaFrame/releases/tag/v0.2.21) 下载并核验发布 ZIP（SHA-256：`a306c9b52c4a4aaae04489607ebea70207b6df49ef0b37ef043f387dde002359`），在测试目录另解压其 `runtime/ocr/models` 及 `runtime/ocr/warframe_ocr`。
2. 在隔离的 Python 3.12 venv 安装 `rapidocr==3.10.0 onnxruntime==1.32.0 opencv-python-headless==4.14.0.94 pillow`，准备一份 Noto Sans CJK 字体。准备结束后离线运行，勿使用真实游戏/账号或私人截图。测试脚本禁用 Python ORT 遥测并拒绝 Python 的出站 socket 连接，Rust 驱动也关闭 ORT 遥测。
3. `python tests/parity.py /test/runtime/ocr /absolute/path/to/libonnxruntime.so.1.32.0 ./target/release/examples/parity /path/to/NotoSansCJK-Regular.ttc`。Windows 使用对应的 CPU `onnxruntime.dll` 和 `parity.exe`。命令的 library 参数必须指向可信的本地库。测试动态生成带颜色的 RGB 裁片，将相同像素喂给旧版识别入口及单独后台线程中的 Rust 识别器；不将参考模型的错误输出当成人工标签。

## 实测

Linux x64，Rust 1.101.0，ORT CPU intra=2 / inter=1，真实 rec.onnx 与 keys.txt。4 个 Rust 测试通过：包含 5 个形状的整张量逐字节与 OpenCV 对照（等大、上采样、下采样、2 倍和动态宽）、CTC 边界、非有限值、维度与预算错误。单会话连续 3 个请求，12+3+1=16 张裁片（12 张组跨 8 张批界），中文、连续字、空白、空格、混合文字宽度及原顺序均有覆盖。与原版逐项 **16/16 文本相同，五位置信度最大绝对差 0**。分别篡改模型/字典一个字节且文件大小不变，均明确拒绝。旧版和新版都会把合成图中的 `Forma Blueprint` 读成 `Forma Blue print`，这不是准确率评测。

Linux Release 对照驱动 867,808 B（含开发驱动，不含原生库/模型），不作为 Windows 大小。未引入第二份模型/动态库，未改应用入口与打包流程；**未实测** Windows 应用、发行包的体积/启动/吞吐、授权实拍及端到端 UI。Windows GNU `cargo check` 只是交叉编译检查，不是 Windows 运行证据。保留旧生产路径。
