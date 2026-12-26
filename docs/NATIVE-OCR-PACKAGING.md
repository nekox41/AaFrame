# Rust 原生 OCR 资源打包准备（#27 子任务）

此脚本只准备独立 OCR 资源目录，不修改应用、现有 build.ps1/pack-ocr.ps1、根 Cargo、生产包或市场运行时。**尚未把 Python/Node 从发行包删除。** 在 #26 原生 OCR 入口、市场服务迁移和真实 Windows 验收完成前不得以这份 stage 替代现有 target/model。

## 离线构建候选

先单独下载官方项目的 [v0.2.21 Windows x64 ZIP](https://github.com/nekox41/AaFrame/releases/download/v0.2.21/AaFrame-v0.2.21-windows-x64.zip) 至任意开发缓存。脚本本身不联网。首次选择全新的候选目录（父目录必须存在，不使用符号链接或目录联接）：

```powershell
powershell -NoProfile -File scripts/pack-native-ocr.ps1 -SourceZip D:/cache/AaFrame-v0.2.21-windows-x64.zip -StageDirectory D:/cache/aaframe-native-ocr-candidate
powershell -NoProfile -File tests/native-ocr-package.ps1 -SourceZip D:/cache/AaFrame-v0.2.21-windows-x64.zip -TestParent D:/cache
```

`scripts/native-ocr-assets.json` 固定原 ZIP 235,350,564 B 及 SHA-256 `a306c9b52c4a4aaae04489607ebea70207b6df49ef0b37ef043f387dde002359`。在一个只读打开的 ZIP 流上完成哈希核对和精确条目 extraction；每个目标文件独立校验长度和 SHA-256、PE x64/PE32+、模型元信息和 3497 项 UTF-8 字典。变更模型或原生库需要显式审查更新固定清单，而不是信任新包自带的 manifest。

只提取清单允许文件；使用同一父目录中的 GUID 临时目录，逐项验证后用 Directory.Move 提升为全新 stage。任何已有 stage 不覆盖，不清空目标，不删除 target/model，不执行 ZIP 内脚本或 DLL。失败后的独立 scratch 会提示位置供开发排查；没有破坏旧安装。拒绝以 target/model 或其子目录为输出，拒绝已有目录、路径穿越、目录联接及符号链接祖先。

## 与 #26 的布局约定

```text
<stage>/
  runtime/ocr-native/
    onnxruntime.dll
    msvcp140.dll
    msvcp140_1.dll
    vcruntime140.dll
    vcruntime140_1.dll
    models/
      det.onnx
      rec.onnx
      keys.txt
      manifest.json
    licenses/
      [模型卡、上游归属、模型与 ORT 许可证和第三方通知、Rust 绑定及直接相关依赖许可]
```

将应用 Release exe、WebView2Loader.dll 及最终必需的数据资源放在最终 stage 的适当位置，是后续完整打包任务。原生 OCR 集成以 exe 旁的 `runtime/ocr-native` 为根；ORT 1.32.0 CPU 使用与 #14 已验证二进制相同的 DLL，版本没有升级。Windows 必须以可信绝对路径安全加载 ORT，依赖搜索仅限其 DLL 目录及系统目录，不依赖 CWD/PATH。静态导入交叉检查显示上述 VC 四文件满足这个 ORT DLL 的非系统静态依赖闭包；UCRT/API sets 由 Windows 10+ 系统提供。仍须在干净的 Windows 实机确认动态依赖、原生 ABI、VC 文件发布者以及实际加载路径。

清单包含来自原 ZIP 的完整模型归属、PaddleOCR Apache-2.0、Warframe-PPOCR MIT、ONNX Runtime MIT 及第三方通知；另保留 ORT Rust 绑定等许可。VC++ 四文件不是 MIT 资源；在公开发版前，必须核验 [Microsoft Visual C++ 再分发条款](https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files) 和 [REDIST 文件范围](https://learn.microsoft.com/en-us/cpp/windows/determining-which-dlls-to-redistribute)。本脚本不签署、安装、更新或发布运行库，不代表已核验适用于本发行人的再分发权利。完整应用其他依赖许可证仍在最终 #27 审查范围内。

## 实测与未验证项

Debian x64、PowerShell 7.7.1 使用 v0.2.21 实物完成五项回归：正例完整白名单、已存在 stage 保留、错误 ZIP 拒绝且无输出、拒绝 target/model 路径、拒绝目录链接路径。脚本提取的五个 DLL 逐件 objdump 核对 x86-64 静态依赖；未执行原生 Windows DLL。

| 指标 | 字节 |
| --- | ---: |
| v0.2.21 原 ZIP | 235,350,564 |
| 新的 OCR-only stage（20 个文件） | 29,126,437 |
| OCR-only ZIP（Python ZipFile DEFLATE level 9，开发测量） | 12,745,634 |

新值仅为实际 OCR 子树，并非新版完整发行包或应用 exe 的体积。旧版 OCR/Node/Python 原目录在过渡时不受此工具影响；双后端过渡包不能当作最终轻量包。待完整应用接线后，需独立 clean staging，按最终白名单验证无重复模型、不含旧脚本运行时、许可证完整；报告 Release 主程序/压缩包/解压体积，并在没有 Python 和 Node 的 Windows 上离线完成 OCR 及启动、界面/热键回归。不可用本 Linux 提取测试代替 Windows 运行验收。
