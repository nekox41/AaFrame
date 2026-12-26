# Rust ort 备选验证（#14 补测）

**建议优先选择 Rust ort 候选**：当前原始检测图的 tract 完全动态宽高编译失败，而 Rust ort 的真实模型动态批次与尺寸实验 7/7 通过。仍不应在用户选择、完整 Windows 验收前修改生产代码。

新增独立的 `rust-ort/` 子 crate，固定 `ort = 2.0.0-rc.15`，关闭默认特性，只启用 `load-dynamic`、`api-31`。Cargo 无自动原生库下载、无 ndarray/GPU EP。Rust 直接加载与旧 Python 引擎同一版本的官方 ORT 1.32.0 CPU 原生库，本身不需要 Python。这份 Python 驱动只是开发用输入生成与核对工具。

## 复现（先按原 README 安装测试依赖）
```sh
cargo build --release --manifest-path rust-ort/Cargo.toml
python probe_rust_ort.py PATH/TO/models PATH/TO/libonnxruntime.so.1.32.0 rust-ort/target/release/aaframe-ort-probe --font /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc
cargo check --release --target x86_64-pc-windows-gnu --manifest-path rust-ort/Cargo.toml
```
实际测试使用 Rust 1.101.0、ort 和 ort-sys 2.0.0-rc.15、libloading 0.9.1、smallvec 1.16.7、cfg-if 1.0.5（Linux）/ windows-link 0.2.1（Windows）；先 fetch，再 locked offline build / check。测试机在文档整理时重启，原临时 Cargo.lock 丢失，因此这里保留直接版本、已观察到的必要依赖树和原始测试数据，不声称完全锁定所有传递依赖。

## 实测结果

[rust-ort-linux-x64.json](rust-ort-linux-x64.json) 保留终端已返回的结果。
7/7 组成功，每种模型复用同一个动态 session，输出与旧 Python ORT 逐元素完全相同（最大绝对误差 0），CTC 逐字一致、检测阈值掩码零差异。CPU EP，intra=2、inter=1，无模型改写。5 次计时、取中位数；包含 ORT run / 提取视图，不含测试文件序列化。

| 输入 | 中位耗时 |
| --- | --- |
| rec 1×48×96 / 2×48×161 / 8×48×480 | 1.52 / 4.55 / 51.46 ms |
| det 1×64×128 / 2×64×128 / 1×96×160 / 1×320×640 | 1.12 / 2.10 / 1.97 / 20.73 ms |

共享机器负载并不相同，不作为与原 tract 实验公平速度对比。Linux Release ELF 779,712 B，未 strip；Windows GNU Release cargo check 通过，但未链接或运行 Windows EXE，不将 Linux ELF 大小当作 Windows 应用增量。

## 已发布 Windows 原生库成本

v0.2.21 两份 ORT DLL SHA-256 一致：bf0927ca8efb68ad67f6cad3851641dc78e21a687a3fd959ae262d3252e9fa0a。通过 objdump -p 检查包内实际 PE64 的静态导入：MSVCP140、MSVCP140_1、VCRUNTIME140、VCRUNTIME140_1 和 Windows 系统 DLL；未见 CUDA/DirectML 或 providers_shared DLL 的直接导入。动态依赖尚未在 Windows 实际运行验证，不能据此排除额外依赖。应使用固定绝对资源路径动态加载官方可再分发 CPU 库。

| 来源文件 | 解压 B | 旧 ZIP 内压缩 B |
| --- | ---: | ---: |
| onnxruntime.dll | 22,668,600 | 7,663,716 |
| msvcp140.dll | 652,224 | 204,852 |
| msvcp140_1.dll | 35,688 | 17,815 |
| vcruntime140.dll | 176,496 | 83,243 |
| vcruntime140_1.dll | 50,624 | 26,495 |
| licenses/onnxruntime.txt | 1,094 | 637 |
| licenses/ThirdPartyNotices.txt | 341,120 | 32,222 |
| 合计 | 23,925,846 | 8,028,980 |

这只是旧包中单份库及已发现许可文件条目的实际用量，不含模型、应用 EXE、其它 Rust 许可证、ZIP 目录开销，不是新发行包实测。ORT 为 MIT、ort/ort-sys 为 MIT OR Apache-2.0；继续保留模型许可与第三方通知，额外 redistributable 授权、VC++/UCRT 和完整依赖清单需核验。实际 Windows Release 的启动、内存、真实截图整图流程、压缩包预算仍是上线门槛。
