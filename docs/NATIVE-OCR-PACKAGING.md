# Rust 原生 OCR 资源打包准备（#27 子任务）

此脚本只准备独立 OCR 资源目录，不修改应用、现有 build.ps1/pack-ocr.ps1、根 Cargo、生产包或市场运行时。**尚未把 Python/Node 从发行包删除。** 在 #26 原生 OCR 入口、市场服务迁移和真实 Windows 验收完成前不得以这份 stage 替代现有 target/model。

## 离线构建候选

先单独下载官方项目的 [v0.2.21 Windows x64 ZIP](https://github.com/nekox41/AaFrame/releases/download/v0.2.21/AaFrame-v0.2.21-windows-x64.zip)（只作模型和原始许可来源），及 Microsoft 发布的 [官方 ORT 1.32.0 CPU Windows x64 wheel](https://files.pythonhosted.org/packages/6f/ee/a776ccc71ba54de3739c20c7c815d9695c55db1d08e2b3c621452676c23f/onnxruntime-1.32.0-cp313-cp313-win_amd64.whl)（[PyPI 版本元数据](https://pypi.org/pypi/onnxruntime/1.32.0/json)）。wheel 仅作为 ZIP 格式的官方原生库来源，无需安装 Python 或 wheel。脚本本身不联网。首次选择全新的候选目录（父目录必须存在，不使用符号链接或目录联接）：

```powershell
powershell -NoProfile -File scripts/pack-native-ocr.ps1 -SourceZip D:/cache/AaFrame-v0.2.21-windows-x64.zip -OrtWheel D:/cache/onnxruntime-1.32.0-cp313-cp313-win_amd64.whl -StageDirectory D:/cache/aaframe-native-ocr-candidate
powershell -NoProfile -File tests/native-ocr-package.ps1 -SourceZip D:/cache/AaFrame-v0.2.21-windows-x64.zip -OrtWheel D:/cache/onnxruntime-1.32.0-cp313-cp313-win_amd64.whl -TestParent D:/cache
```

`scripts/native-ocr-assets.json` 固定原 ZIP 235,350,564 B 及 SHA-256 `a306c9b52c4a4aaae04489607ebea70207b6df49ef0b37ef043f387dde002359`。官方 wheel 固定 16,697,937 B 和 SHA-256 `c7f9aa98036ba2a47aa041a4a8c6d0a1f7bfe1bde44c131dcd15ce334f2f148d`。在分别保持只读打开的两个 ZIP 流上完成哈希核对和精确条目提取；每个目标文件独立校验长度和 SHA-256、PE x64/PE32+、模型元信息和 3497 项 UTF-8 字典。变更模型或原生库需要显式审查更新固定清单，而不是信任新包自带的 manifest。

只提取清单允许文件；使用同一父目录中的 GUID 临时目录，逐项验证后用 Directory.Move 提升为全新 stage。任何已有 stage 不覆盖，不清空目标，不删除 target/model，不执行 ZIP 内脚本或 DLL。失败后的独立 scratch 会提示位置供开发排查；没有破坏旧安装。拒绝以 target/model 或其子目录为输出，拒绝已有目录、路径穿越、目录联接及符号链接祖先。

## 与 #26 的布局约定

```text
<stage>/
  runtime/ocr-native/
    onnxruntime.dll
    models/
      det.onnx
      rec.onnx
      keys.txt
      manifest.json
    licenses/
      [模型卡、上游归属、模型与 ORT 许可证和第三方通知、Rust 绑定及直接相关依赖许可]
```

将应用 Release exe、WebView2Loader.dll 及最终必需的数据资源放在最终 stage 的适当位置，是后续完整打包任务。原生 OCR 集成以 exe 旁的 `runtime/ocr-native` 为根。官方 wheel 内 DLL 22,668,600 B、SHA-256 `bf0927ca8efb68ad67f6cad3851641dc78e21a687a3fd959ae262d3252e9fa0a`；与 #14 已验证旧 DLL 逐字节相同，MIT LICENSE/ThirdPartyNotices 也与 DLL 版本一致。Windows 必须以可信绝对路径安全加载 ORT，依赖搜索仅限其 DLL 目录及系统目录，不依赖 CWD/PATH。静态导入交叉检查确认需要 VC 四 DLL，但 UCRT/API sets 由 Windows 10+ 系统提供；不复制任何 VC DLL。仍须在干净 Windows 实机确认动态依赖、原生 ABI 与实际加载路径。

清单包含来自原 ZIP 的完整模型归属、PaddleOCR Apache-2.0、Warframe-PPOCR MIT、ONNX Runtime MIT 及第三方通知；另保留 ORT Rust 绑定、原生解码、哈希及 OpenCV caliper 参考算法（BSD）等许可。旧包 VC++ 四文件不是 MIT 资源，不能从旧包证明再分发授权；**本 stage 不包含 VC DLL、安装器或任何 Python wheel 内容（ORT 三个原生库/许可文件除外）**。缺少 VC++ x64 前置时，用户应按应用清楚的缺库提示自行从 [Microsoft 官方 VC++ Redistributable 页面](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist) 安装适用的 x64 运行库；脚本不自动安装。完整应用其他依赖许可证仍在最终 #27 审查范围内。

## 实测与未验证项

Debian x64、PowerShell 7.7.1 使用 v0.2.21 实物完成六项回归：正例完整白名单、已存在 stage 保留、错误 ZIP 拒绝且无输出、错误 wheel 拒绝且无输出、拒绝 target/model 路径、拒绝目录链接路径；检查只有一个 DLL。官方 ORT 逐字节核对、objdump 静态导入；未执行原生 Windows DLL。

| 指标 | 字节 |
| --- | ---: |
| v0.2.21 原 ZIP | 235,350,564 |
| 新的 OCR-only stage（38 个文件） | 28,236,228 |
| OCR-only ZIP（Python ZipFile DEFLATE level 9，开发测量） | 12,432,261 |

新值仅为实际 OCR 子树，并非新版完整发行包或应用 exe 的体积。旧版 OCR/Node/Python 原目录在过渡时不受此工具影响；双后端过渡包不能当作最终轻量包。待完整应用接线后，需独立 clean staging，按最终白名单验证无重复模型、不含旧脚本运行时、许可证完整；报告 Release 主程序/压缩包/解压体积，并在没有 Python 和 Node 的 Windows 上离线完成 OCR 及启动、界面/热键回归。不可用本 Linux 提取测试代替 Windows 运行验收。
