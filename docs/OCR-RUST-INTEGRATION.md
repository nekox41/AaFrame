# 原生 OCR 接线验收（#26 OCR 子链）

桌面 recognize(path, kind, trigger) 和 model_status(restart) 命令名、参数、事件、抓屏/快捷键、奖励时限及库存同意保护保持原样。在新候选中默认 rust-ort，不会失败后自动启动旧 OCR；仅开发对照可用非 Release 的 cargo build --features legacy-ocr-dev 构建，并显式设置 AA_OCR_BACKEND=legacy 及旧版专用目录 AA_OCR_ROOT。新资源从 exe 旁 runtime/ocr-native 读取；开发覆盖 AA_OCR_NATIVE_ROOT 必须为绝对路径。旧包保留，不将比较路径混入新发行包。

## 边界

- crates/ocr-runtime 是桌面命令与离线回放共用的入口。只支持 PNG/JPEG，输入 40,000,000 像素和 160 MB 文件上限；RGBA/灰阶转为 RGB8，JPEG 不执行 EXIF 重定向（与旧解码接口一致）。PNG 使用项目已有 png，JPEG 仅增加 zune-jpeg/zune-core 纯 Rust 解码器；不附 OpenCV、不启动 HTTP 服务或 Python。
- 从已验证原字节加载检测与识别模型，固定 ORT 1.32.0 CPU DLL。Windows 先校验并保持 canonical 绝对 DLL 路径的只读句柄（禁止写入/删除共享）直至 ORT 初始化完成，依赖仅用 System32 搜索标志加载。直接用已加载模块的 API 表注册 ort，不重新打开 DLL，缺 VC x64 前置时明确提示官方安装链接；不在 cwd/PATH 搜索。Linux 开发回放固定同版官方 wheel 的 so。复用同一个进程级禁遥测环境和两个会话。
- 有界单 worker，不并行重复模型或堆积队列；冷启等待期间也只准入一份任务，忙时明确拒绝。Windows Graphics Capture 已获得的 RGB8 紧凑缓冲及宽高直接 move 到 worker，正式构建不生成临时截图 PNG。文件导入仍使用 PNG/JPEG 解码；只有 debug opt-in legacy 对照才生成临时 PNG。状态读取不等待算法；普通识别/失败不重建会话，显式重载仅在空闲/错误状态执行，复用进程级环境。状态 generation 可区分重载，native 无独立子进程 privateBytes 值（不伪报内存测量）。调用方收到 deadline/忙/加载错误；超时后正在运行的单次原生调用可能尚未返回，期间不开始第二个任务，晚到的结果不会作为成功。更细粒度的 ORT 中断和压力实测仍需验收。
- 奖励用当前仓库已有奖励目录（不查询库存）；紫卡用公共段位装备表中主要/次要/近战/重武器/Archwing近战/守护武器双语映射。模型不下载，纠错有歧义则弃权，不取第一个候选。对低置信度、缺槽、无卡图不会返回可记录的成功奖励。紫卡负例遵守 parsed.success=false 的旧外层诊断结构。
- 新包不附 VC DLL（用户前置官方 VC Redistributable）；仅过渡市场 Node 26.13.1 和 wm-worker.cjs 暂保留。旧 ZIP 中 Node.exe 与 [官方 SHA256](https://nodejs.org/dist/v26.13.1/SHASUMS256.txt) 完全相同，附原版完整 [LICENSE](https://raw.githubusercontent.com/nodejs/node/v26.13.1/LICENSE)。scripts/pack-market-node.ps1 校验精确长度、哈希和许可，不执行它或访问市场。Node 100,089,160 B 本身超过最终解压预算；过渡包不可当作最终全 Rust 版本发布。

## 复现（开发，无游戏/账号）

准备 [#15 合成标注](OCR-BASELINE.md) 与固定发布模型，Windows 使用新的 [原生资源 stage](NATIVE-OCR-PACKAGING.md)，Linux 开发目录仅将固定 v0.2.21 四个模型文件及官方 wheel onnxruntime 1.32.0 的 libonnxruntime.so.1.32.0 放到相同布局。Python/Pillow 仅供生成测试数据。

```sh
python scripts/ocr-baseline/fixtures.py --output /tmp/aa-fixtures --font /path/NotoSansCJK-Regular.ttc
python crates/ocr-runtime/tests/prepare.py /tmp/aa-fixtures/manifest.json
cargo test --locked --manifest-path crates/ocr-runtime/Cargo.toml
cargo clippy --locked --all-targets --manifest-path crates/ocr-runtime/Cargo.toml -- -D warnings
cargo build --locked --release --example replay --manifest-path crates/ocr-runtime/Cargo.toml
crates/ocr-runtime/target/release/examples/replay /absolute/stage/runtime/ocr-native /tmp/aa-fixtures/native-manifest.json 10
```

Windows 使用 replay.exe 及对应绝对路径。每组重复 RUNS 次（默认1）；RUNS>1 时每组第一次额外预热单列，每次记录 id/run/结果/elapsedMs，另记独立冷加载和显式重载。附加的 rawRGB 路径校验原始像素与文件 SHA，在相同 worker 逐项验证完整 JSON 与 PNG 路径一致；rawParity 单列计时、不混入旧版文件基准。验证 fixture 字节 SHA256，不把资源失败当成空白图拒识；全部回归必须符合独立人工标签。测试不会调用实际游戏、市场、账户、库存或进程存储。

模拟抓屏的原始 RGB 与 PNG 逐一对照，可通过以下命令将 TEMP/TMP/TMPDIR 全部指向不可用于创建文件的路径，明确验证原生两条输入路径无需可写临时截图目录：

```sh
python crates/ocr-runtime/tests/run_rgb_parity.py /path/to/replay /absolute/stage/runtime/ocr-native /tmp/aa-fixtures/native-manifest.json --runs 2
```

## 已验证与剩余门槛

Linux CPU ORT 实际 v0.2.21 模型：基础十张 PNG（五奖励、精炼 Lith、紫卡 Zarr/12/+123.4%/-56.7%、三空白）及同一两槽截图 JPEG 共 11/11 通过；显式重载后的真实奖励再识别通过。RGB 直接 move 的补测在不可用临时目录中完成 22/22 文件测量（11×2）、11 次预热、10/10 PNG 与同像素 RGB 完整 JSON 相同，重载再次通过。未调用实际 WGC 捕获，不能将色序单测或合成回放冒充实际游戏验证。另外 12 项原生 runtime 单测（含 8 项名称边界）通过。真实 Windows GNU 根 Tauri cargo check 使用独立官方 Debian MinGW windres，传入同一 Cargo.lock，成功；不等于 Windows 链接或执行。各 crate 原有模型、精度断言和库存回归保留。

尚需 Windows 新旧同设备实测全链性能和稳定性、Windows 原生 Release 实际加载/启动、授权脱敏实拍、热键/浮层、最终市场 Rust 接线及无旧进程检查、最终整包实际大小。以这些门槛通过后才算完成 #26/#27/#28；没有做任何真实账户或游戏验证，不把合成图 11/11 当作真实游戏准确率或正式发版保证。
