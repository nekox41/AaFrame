# AaFrame native OCR · 文本检测（#16）

可独立测试的 Rust 后端库，不改变应用入口、配置、UI、抓屏、旧 OCR 或发行物。仅依赖固定版本的 `ort`，无 Python、OpenCV、图片解码器或新常驻服务。开发对照脚本不打包。默认工作流与 v0.2.21 的 `runtime/ocr/aa_worker.py` + `warframe_ocr.load_engine(crop_scale=1.0)` 对齐：

* 接收紧凑 RGB8，40,000,000 像素输入预算；未裁切/未缩放时直接借用原缓冲，裁切支持绝对/相对坐标。整图最大边 2560；指定 ROI 时以 Lanczos 缩放、最多 2×/最长 1920。检测前按旧规则补黑边、对齐 32、线性插值；平面 BGR + 专用 mean/std。
* 一个调用方管理的 ORT 环境 + 可复用 CPU session（intra 2/inter 1）。`ort 2.0.0-rc.15`、`load-dynamic/api-31`，非 Tract。集成时应从可信绝对资源路径加载经验证的 ORT 1.32.0 及 det.onnx，不使用工作目录搜索 DLL。
* DB 阈值 0.2，框分数 0.4，最多 1000 个候选；无膨胀。通过连通成分（含内轮廓）、凸包、旋转矩形和整数圆角外扩（1.4 × 面积/周长）取得行框。检测框光栅化及插值的独立实现不保证对所有 OpenCV/Clipper 边界情形逐位相同。
* `Detector::detect(rgb,w,h,Some(Region{bounds:[l,t,r,b],relative:false}))` 返回按阅读顺序的 `Line`。四角为原始输入图坐标 TL/TR/BR/BL，已加 ROI 偏移，右/下 ROI 边界不含。行图使用工作分辨率、透视立方插值、复制边界；高宽比 ≥1.5 时逆时针旋转。给 #17 的是 `line.crop.rgb/width/height`；最终文字可信度要用识别器结果，不是 `line.det_score`。不读取进程/账号/库存。
* 畸形输入、空尺寸和超预算显式报错；合法无文字图返回空向量。一次调用总裁剪像素数也受限，不返回部分行。

## 开发验证

```sh
cargo test --locked --manifest-path crates/ocr-det/Cargo.toml
cargo clippy --locked --manifest-path crates/ocr-det/Cargo.toml --all-targets -- -D warnings
cargo build --locked --release --example compare --manifest-path crates/ocr-det/Cargo.toml
cargo check --locked --all-targets --release --target x86_64-pc-windows-gnu --manifest-path crates/ocr-det/Cargo.toml
```

生成 #15 的合成图；仅在隔离的开发 Python 环境安装 rapidocr==3.10.0、onnxruntime==1.32.0、Pillow。准备已验证的 v0.2.21 发布包（ZIP SHA-256 `a306c9b52c4a4aaae04489607ebea70207b6df49ef0b37ef043f387dde002359`），保留旧 `runtime/ocr/{models,warframe_ocr}`：

```sh
python scripts/ocr-baseline/fixtures.py --output /tmp/aa-fixtures --font /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc
python crates/ocr-det/validation/compare.py --fixtures /tmp/aa-fixtures --font /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc --ocr-root /absolute/v0.2.21/runtime/ocr --library /absolute/libonnxruntime.so.1.32.0 --exe crates/ocr-det/target/release/examples/compare
```

[Linux x64 逐图测量](validation/linux-v0.2.21.json)：13/13 张自绘图框数一致，24/24 行顺序、四角与裁剪尺寸一致。三张 4K 空图零框；含 14° 倾斜、边界外 ROI、标题上下填充。最差单裁剪的每通道像素平均绝对误差 0.3402/255，不是逐像素完全相同。测试入口对框数/原序坐标、裁剪尺寸、像素误差设门槛。Rust 1.101.0，CPU ORT 1.32.0，旧对照 OpenCV 5.1.0.95、Pillow 13.0.0；检测器使用发布包原始 det.onnx（SHA-256 `7104c7f5ba36f51d73e3a2bb1e19d22bb8b8fe8756e7f9db17618e64d85a0494`）。

独立 Linux 开发用 Release 对照驱动实测 875,320 字节（未 strip，不含 ORT/model/测试图片），**不是 Windows 应用体积或性能承诺**。Windows x64 GNU 交叉 `cargo check` 不代替 Windows 实机执行。不含真实游戏、DPI、Windows 捕获/部署、整套识别准确率或端到端提速测量；#15 脱敏实拍与集成验收未完成前，旧生产链保持不变。

## 轴对齐矩形浮点兼容回归

Windows runner 使用微软雅黑生成的自绘紫卡截图触发一个旧/新裁剪边界差异：[严格 13 图差分](https://github.com/nekox41/AaFrame/actions/runs/51982883090)，[逐行诊断](https://github.com/nekox41/AaFrame/actions/runs/51983385694)。问题行的旧框 x=1060..1305、新框 x=1061..1306，宽高相同；两种 CTC 读文均为 `+123.4%`，但原版识别置信 0.97331 / 新裁片 0.94874，像素 MAE 16.2996/255，原严格验证失败。

[再生的 Windows 合成图](https://github.com/nekox41/AaFrame/actions/runs/51984107063) 与同一 runner 镜像、字体路径及 Pillow 版本生成；原运行没有记录图像哈希，不能声称两个运行图像逐字节相同。再生 PNG SHA-256 `67abaab5aa347bb1b21e03ecf110323c628d714a82263ade5ce91081cc6ce63b`（无真实截图、无字体文件，短期 CI artifact）。该 PNG 在 Linux 实际复现相同 1px/16.2996 偏差。旧 OpenCV 凸包的 41px 轴边在浮点归一化时得到 0.99999994，导致旋转矩形中心/角点略低于整数、Clipper 截断到相邻像素。兼容实现对轴对齐最小矩形使用旧 caliper 支持边选择及 FP32 运算次序，保留一般旋转矩形路径；并非针对图像做硬编码偏移。另一 Noto 精炼轮廓用于防止错误地选取未被 caliper sweep 访问的边。两个凸包作为数值单测，不依赖字体或重新下载截图。参考算法的版权与许可见 [LICENSE-OpenCV-CALIPERS.txt](LICENSE-OpenCV-CALIPERS.txt)，最终发行须随原生 OCR 许可附带。

[修复后 Linux 14 图报告](validation/linux-axis-compat.json) 保留已有 13 图和额外 YaHei 自绘图，后者可用验证脚本的 `--yahei-fixture <PNG>` 参数（校验其哈希）附加复现。29/29 行框原序四角、裁片尺寸一致；YaHei MAE 降至 0.2501/255，原 13 图测量结果不变，最差 0.3402/255。9 项单测、Clippy 全目标通过，严格门槛没有修改。Windows 修复提交尚待针对精确 head 复验。
