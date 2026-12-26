# 遗物精炼及紫卡：独立 Rust 解析（#19）

此库不加载模型，不读取图片或账户，不调用市场。调用方在同一张 RGB8 图上向检测器传入本库的相对区域，配对检测四角（原图像素坐标）与识别行（文本及 0–1 置信度），再以原图尺寸交给 `refinement` 或 `riven`。文件、截图使用同一接口。Riven 武器由调用方提供公开中英文武器目录；不依赖本机数据库。

- 精炼按旧版左上 38% × 40% 范围，用页面标题和唯一票数最高的纪元判定；`era` 和两条英文地标文本不变。仅当明确标记「当前精炼等级」等且无冲突，才返回可选的 `refinementGrade`；不会从并列选项猜测。
- 紫卡按旧版中心区域、标题横坐标分卡，保留 `parsed.success`、阶段、候选武器、卡名、段位、各词条符号/绝对值/单位、选中侧和 `chatLinkEvidence`。负例的外层 success 表示调用完成，不是识别成功。只返回可供既有评级/市场调用方使用的字段，不触发评级、出售或挂单。精炼与紫卡判定只采纳置信度 ≥0.65 的有效行，比原紫卡诊断保守；模糊武器匹配有歧义时弃权。
- 不伪造识别引擎标识、临时源图/地标路径或抓图时间。旧版 Windows 地标制图、UI/热键、市场联网、实际游戏画面和 Rust 模型端到端联调不在此独立库内；正式入口保持不变。

## 回归
`cargo test --locked --manifest-path crates/ocr-riven-refinement/Cargo.toml`；另见仓库 `docs/OCR-BASELINE.md`。

`tests/legacy-lines.json` 为公开 v0.2.21 ZIP（SHA-256 见该文档）原检测及识别模型在 Linux CPU、RapidOCR 3.10.0 下实际生成的行，不是手抄的预期值。输入为 #36 的 `scripts/ocr-baseline/fixtures.py`、NotoSansCJK-Regular.ttc 生成的精炼/紫卡图和各自空图，按旧版两个相对裁区传给发布包 `runtime/ocr/worker.py` 的 `run(load_engine(threads=2), image, crop)`。fixture 仅含自绘内容；测试以独立人工标注的 Zarr、段位 12、+123.4% 暴击几率、−56.7% 伤害和 Lith 为断言，不从旧预测推导标注。

此库未加入产品依赖，未附模型或安装包资源。未测 Windows 正式包体积、耗时或实拍命中率。
