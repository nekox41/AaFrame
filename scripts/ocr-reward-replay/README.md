# 离线奖励截图回放

仅供开发。组合 #16 检测、#17 识别、#18 槽位解析、#20 词典，不使用旧 Python/Node 服务、不扫描游戏或账户。请先取得这三项前置模块；#15 的 fixtures.py 生成自绘图，Pillow 仅用于准备测试数据。不要把运行时动态库、模型或生成的测试图提交到仓库。

1. 校验并解压项目官方 v0.2.21 ZIP，找到模型目录（det.onnx、rec.onnx、keys.txt）及 runtime/item-translations.normalized.runtime.json。选择与 #14 ORT 探针验证相同的可信本地 CPU 运行库；参数必须传库的绝对路径。Linux 记录使用 ORT 1.32.0、NotoSansCJK-Regular.ttc；Windows 应使用匹配架构的 onnxruntime.dll。
2. 执行（将变量替换为实际路径；`$OUT` 用独立测试目录）：

```sh
python scripts/ocr-baseline/fixtures.py --output "$OUT/source" --font "$CJK_FONT"
python scripts/ocr-reward-replay/prepare.py "$OUT/source/manifest.json" "$OUT/reward-input" --font "$CJK_FONT"
cargo run --locked --release --manifest-path scripts/ocr-reward-replay/Cargo.toml -- "$ORT_LIBRARY" "$MODEL_DIR" "$TRANSLATIONS" "$OUT/reward-input"
```

回放先按输入清单 SHA-256 校验原图；额外自绘包含重复物品、换行数量、缺失中间栏。按槽位名称、顺序、数量和状态严格对照人工标注，任何不符均非零退出。运行时只初始化一次模型；打印逐图结果和耗时，不记录原始 OCR 字串。PNG 解码发生在准备阶段，单次用时不代表客户端端到端速度。

本次 Linux x64 真实模型结果：#15 自绘的 1 槽 1080p、2 槽 1440p、3 槽 2160p、4 槽 1440p 及 4 槽大字全部逐槽匹配；4K 空图未误报；多行数量与重复物品输出 [2,1,1]；中间缺失返回 missingSlots:[2] 且无奖励结果。共 8/8，不代表实拍识别率；Windows 实机、DPI、游戏抓屏、快捷键和发行包体积尚未测量。
