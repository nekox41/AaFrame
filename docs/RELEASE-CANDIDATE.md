# #26/#27 Windows x64 Release：候选构建与发布门槛
此方案**不会发布**，也不会覆盖旧安装；先完成 OCR 生产路径、资源、实际 Windows 验证，再做发布。#39 独立 Windows 验证分支证明旧 Tauri/GNU 运行路径；其旧 Python/Node OCR ZIP 不是新版候选。#30 已改用 Release 优化构建，旧 `pack-ocr.ps1` 仍不能用于移除 Python 的候选。

## 1. 冻结来源
- 由唯一合并协调者确认目标 PR 都已合入、工作树 clean，记录完整 master commit SHA。统一 Cargo.toml、Cargo.lock 的应用项、tauri.conf.json 与 README 版本；确认远程从未存在同名 tag/Release，禁止覆盖历史版本。
- Windows 免费标准托管 runner，精确检出这个 SHA；contents:read + checkout persist-credentials:false。仅明确手动 dispatch；不要在所有 push / 任意 PR 上启动发行构建。锁定第三方 action SHA、Rust toolchain 和 Cargo.lock。记录 runner image、rustc/cargo/GCC/Node 版本。
- GNU 路径使用已实测的 C:\msys64\mingw64\bin，显式设 GNU linker；不要用 runner 默认 MinGW-Builds 14.2（已遇到 build script 的 0xc0000139）。MSVC 是另一路径，要独立验收不能沿用 GNU 结论。
- 使用已审查的公开资产 URL、SHA-256 和字节数。#47 的 `pack-native-ocr.ps1` 只提取经过验证的唯一模型、微软官方发布的 ORT CPU 1.32.0 DLL及其许可。先运行 `tests/native-ocr-package.ps1`；VC++ x64 Redistributable 为用户自行安装的前置条件，不将旧 ZIP 中四个 VC DLL 或其他 VC runtime 随包再分发（检查器会拒绝旧 pin）。干净 Windows 需使用此官方再发行组件，核对安装/缺失时的行为。开发环境先安装工具，禁止把开发工具、缓存、测试样本包到产物。

## 2. 同一 checkout 构建候选
1. 检查生成的 WM worker 与源代码一致（过渡期仍需它；禁止从旧 ZIP 复制旧 worker），Node 全量回归及所有 Rust crates/tests；cargo --locked。任何失败或跳过必测项均不可发布。独立 OCR speed/accuracy 回归、真实模型文件哈希、Windows DPAPI 合成与公开/私有模拟市场回归。
2. 从精确源 SHA 构建 `cargo build --release --locked`（或合并后的等价、已验证的新 build.ps1）。新目录中仅放 aa-warframe.exe、与该构建匹配的 WebView2Loader.dll、项目 LICENSE、#47 的 OCR 白名单。需保留其他系统运行库则先明确记录合法来源/哈希及白名单；不从旧 ZIP 整目录复制。
3. 若市场未切换 Rust，**只能发布明确的 Rust OCR + Node 市场过渡包**，不得称为全原生。仅额外保留 `runtime/node.exe`、`runtime/wm-worker.cjs` 和与 Node 精确版本匹配的完整 `runtime/node-LICENSE.txt`（包含相关第三方许可）；先在独立 PR 审查并固定 `scripts/market-node-assets.json`（JSON 对象恰好包含 `node.exe` 和 `node-LICENSE.txt` 两项，各有 bytes: 正整数、sha256: 小写64字符），不要把 pin 作为未跟踪文件注入。若旧运行时许可未查明，候选只能内部测试。纯 Rust 市场路径通过后删除这些市场文件并用原生目标验收。
4. 无 Python、旧 OCR HTTP server/脚本、旧模型或任何真实账号/缓存/访问凭据。若保留 developer-only legacy 路径，不打包其依赖；确保默认 native、无环境变量污染、缺文件时明确报错。使用空白 Windows 用户目录、空白暂存目录，从最终 ZIP 解压后测试，不从源码目录或旧安装借用缺失文件。
5. 包根直接含 EXE；创建 ZIP 时不加入额外目录前缀。审核命令（仅开发者/CI 工具，Python 不随 app 分发）：

```
python -m unittest discover -s tests -p test_native_release_candidate.py
python scripts/verify-native-release-candidate.py --repo . --sha <40-char-reviewed-SHA> --version <X.Y.Z> --archive <candidate.zip> > inspection.json
# 过渡版明确追加 --market-node-transition；必须已核对 Node pin/许可
```

检查器只做离线白名单、尺寸、SHA-256、x64 PE 与版本验证，不执行二进制，不证明编译来源。原生包 ZIP <40 MB、解压 <80 MB；过渡版如超目标要明确报告实际值，不得宣告 #12 总目标达成。检查器默认拒绝额外文件，有合法新增依赖须独立审查扩展白名单。

## 3. 最终 ZIP 的实机 smoke / artifact
- Windows 合成测试要从该 ZIP 解压的目录加载同一 ORT DLL/模型，完成 native model_status/实际识别、多次识别与退出；核验启动时 WebView2（真正 app 进程的子进程）、文件名/版本、窗口、热键/Overlay 协议、UI 防误触回归与启动耗时。确认无旧 OCR 回环端口或 Python 服务进程。记录绝对 DLL 路径，不能依赖 runner 的旧 OCR 或 Python/Node PATH。
- **不可在真实登录环境或真实游戏做自动化。** 临时 hosted Windows 账号/目录（隔离 APPDATA、LOCALAPPDATA、WEBVIEW2_USER_DATA_FOLDER）且应用/完整 WebView2、Node/curl 子进程出站网络受阻，或经审查的安全网络隔离；必须验证没有访问真实 WFM/游戏、真实会话、库存/账号/订单或通知。已有 startup 自动 restore、公共行情/世界状态刷新，禁止单靠空白账号便假定整应用不会联网。不能为了 smoke 改动库存同意、凭据保护或游戏逻辑。合成失败不能通过弱化测试掩盖。若 runner 无法验证离线 UI/热键，记录实际证据并将其作为人工验收缺口，不能声称全过。
- 只有全部必测通过才上传唯一不可变 candidate artifact，包含 Windows ZIP、SHA-256.txt、inspection.json、测试/构建环境摘要及 version/source SHA / workflow run id。用已固定 SHA 的 actions/upload-artifact，不将源码、构建缓存、用户数据、完整过程环境变量作为 artifact；少量保留期限即可。测试日志不得含认证资料。构建 job 不授予发布权限或私有 token。
- 对照 v0.2.21：ZIP 235,350,564 B、解压约 672.37 MB。报告本次 EXE、ZIP、解压字节、首次与预热 OCR 指标，以及未经测试的真实游戏交互。不要把 OCR-only 子树大小当完整应用大小。

## 4. 单独发布（本方案没有执行此步骤）
优先由发布协调者核实 trusted artifact 的 workflow run、head SHA、run conclusion、artifact hash、版本与已核对的 master SHA 都完全一致，然后发指定 ZIP 和 SHA-256.txt。当前 GitHub connector 有 artifact 下载，但无 release asset 写入工具。若用 GitHub Actions：
- 以独立 reviewed release-only 手动任务接收**精确 SHA、版本、成功 run ID 和预期 ZIP SHA256**；默认 dry-run / 只读校验。发布 job 需明确执行参数，检查 upstream trusted workflow SHA、仓库、成功结论、artifact 唯一及没有过期；下载且独立核对 zip/hash/inspection，复查远程 master 仍同 SHA，确认 tag/Release 未使用。
- 仅明确的 publish job 获得 contents:write，使用 GitHub Actions 短期 job token（不传私人 token、不将凭据落盘）；其余全部 read。并发发布互斥。先创建唯一 draft Release（不覆盖 tag 或资产），上传已经验收的**同一份** ZIP 和 SHA-256，再核查资产/目标 commit；全部确认后将该 draft 公布。构建、测试和上传失败就保持未发布。不得重编译另一个未测试包后发布、不能把过渡包当纯 Rust Release。
- 记录 Release URL、tag commit、附件尺寸/校验值、CI URL。出现任何不一致应停止，保持旧公开 Release 不受影响。
