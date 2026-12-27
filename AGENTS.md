# Agent 保护规则：库存内存同步集成

本文件适用于 `D:\Codes\Aa's Warframe Tools` 及其实际应用仓库 `upstream/`。`upstream/AGENTS.md` 必须与本文件保持一致。任何 Agent（包括 ChatGPT、Codex、Claude 等）在修改本项目前必须先阅读并遵守本文件。

## 界面设计

- 所有页面、弹窗和动态模板一律禁止使用 HTML `<detail>`、`<details>` 和 `<summary>`。禁止用自制折叠块复刻这种交互。必要信息直接展示，辅助说明、示例和日志按需使用独立弹窗。
- 优先用简洁的布局、图标和状态色传达信息。图标按钮须有可访问名称，状态不得仅靠颜色区分。保留完整的风险说明和同意流程。

## 轻量化与 Rust 原生优先

- 新功能优先复用现有 Rust 模块、标准库和系统 API。Rust 能直接实现时就用 Rust，避免新增脚本运行时、常驻子进程和本地服务。保留 Tauri 前端及必要的开发、测试工具。
- 入口文件必须小而轻。Rust 主入口 `src/main.rs` 和前端入口只负责初始化、注册与必要的调用衔接。业务逻辑、协议、推理、数据解析及大型静态数据放入独立模块或资源文件。修改已有入口时逐步拆分，避免启动时加载非必需资源。
- 引入依赖前检查是否已有等价能力，仅启用必要特性。确需非 Rust 组件或重量级依赖时，在提交说明中写明原因、替代方案及对体积和启动性能的影响。
- 正式发布使用优化后的 Release 构建，只打包运行必需的文件和许可。避免重复模型、调试产物、缓存和开发工具。涉及构建、运行时依赖或大型资源的改动应记录主程序、压缩包和解压体积的前后对比，未实测时明确标注。
- 轻量化不得削弱功能、测试、凭据保护或库存同步的安全约束。替换既有实现前先验证兼容性和性能。

## 集成基线

- 上游仓库：https://github.com/hex-call/warframe-api-helper
- 上游分支：`senpai`
- 当前核对提交：`2bef4d309c1041a759632ca9912324f7c533bcc2`（2026-12-19 核对时远程 HEAD 仍是此提交）
- 本项目使用 Rust 重新实现其内存会话扫描和库存拉取思路，不引入上游的 C++/Soup 构建链，也不依赖其外部 `inventory.json` 输出。
- 集成入口在 `upstream/`，不要把应用源码或受保护文件移动到其他目录。

## 受保护文件与符号

除非用户明确要求修改或同步上游，否则禁止修改、删除、重命名、清空、覆盖或绕过以下内容。

- `upstream/src/game_memory.rs`：完整文件均受保护，包括 `SESSION`、`session`、`invalidate`、`warframe_pids`、`scan_process`、`ScanOutcome`、`scan_address_space`、`scan_region`、`scan_view`、`parse_direct_auth`、`parse_legacy_nonce`、`parse_legacy_id` 及全部测试。
- `upstream/src/inventory.rs`：受保护符号为 `valid_authz`、`curl_inventory`、`parse_curl_inventory`、`fetch_inventory_with_session`、`fetch_inventory_from_memory`、`sync` 中的 `"memory"` 分支、`parses_curl_inventory_status_and_payload`、`only_accepts_generated_auth_query_shape`、`memory_payload_becomes_snapshot_without_account_fields`。
- `upstream/src/main.rs`：必须保留 `mod game_memory;`、库存命令及 `inventory::inventory` 注册。
- `upstream/Cargo.toml` 与 `upstream/Cargo.lock`：保留 `windows-sys` 的 Windows 依赖特性和 `ureq` 的 JSON 特性，除非上游更新确实需要且已有等价替代。
- `upstream/ui/stock-consent.js`：完整文件受保护，不得删除或削弱。
- `upstream/ui/inventory.js`：受保护逻辑为 `stockGate`、`consentReady`、`resetConsent`、`updateStock` 的首次 3 秒禁用/倒计时判定、`openStock`、`syncAfterConsent`、`syncStock` 的 `approved` 守卫以及管理员权限检查。
- `upstream/ui/index.html`：受保护节点为 `#stockDialog`、`.syncWarning` 风险说明、`#memorySource`、`#riskAccepted`（初始必须为 `disabled`）、`#consentText`、`#scanStock`，以及 `stock-consent.js` 必须先于 `inventory.js` 加载。
- `upstream/ui/world.css`：保留 `#stockConsent`、`#riskAccepted:disabled`、`#consentText` 与库存弹窗滚动规则。
- `upstream/tests/inventory.test.cjs`、`upstream/tests/stock-consent.test.cjs`：不得删除、跳过、放宽断言或修改测试来掩盖回归。
- `upstream/docs/PORT.md` 的“库存同步”章节、`upstream/docs/REFERENCES.md` 的集成来源记录、`upstream/README.md` 的“相关项目”条目，以及本文件和 `upstream/AGENTS.md`。

## 不得破坏的行为约束

1. 首次使用库存内存同步时，必须展示完整风险说明并进入 3 秒单调时钟阅读期；完成首次阅读并手动勾选同意后，允许持久化已授权状态（`localStorage.inventoryConsentV1 = '1'`）。已授权后再次打开弹窗或重复同步时无需重复等待 3 秒，但仍须保留精简风险提示且不得移除首次同意门槛。
2. 首次风险阅读期使用单调时钟 `performance.now()`；未满 3000 ms 时 `#riskAccepted` 必须禁用且未勾选，同步按钮必须禁用。仅靠 CSS 隐藏或禁用不算防护，事件处理函数必须再次校验同意状态。
3. 库存同步仅保留“游戏内存同步”单一来源，不再提供自动目录监控或本地文件导入入口。
4. 内存扫描只能只读访问当前用户自己的 `Warframe.x64.exe`；不得注入、写入、挂起或调试游戏进程。
5. 会话查询串（`?accountId=...&nonce=...`）只能保存在内存中并随游戏进程生命周期缓存；不得写入快照、日志、错误消息、URL 参数记录、文件或进程命令行，也不得通过进度事件发送到前端。
6. 拉取请求只能访问官方 HTTPS 主机 `api.warframe.com` 和 `mobile.warframe.com` 的 `/api/inventory.php`；不得接受用户传入的 URL 或 HTTP 地址，响应上限保持 32 MB。
7. 写盘的库存快照只能是 `aa-items-v1` 归一化结果，包含 `source: "游戏内存"` 和 `updated`，不得保存原始接口响应、`AccountId`、`Nonce` 或认证查询串。
8. 认证被拒绝时最多失效缓存、重新扫描并重试一轮；错误信息必须保持面向用户且不泄露凭据。

## 禁止操作

- 禁止执行 `git reset --hard`、`git clean -fd`、`git checkout -- .`、递归删除 `upstream/`、批量覆盖 `src/` 或 `ui/`、删除 `target/model/`。
- 禁止为了通过编译或测试而删除受保护文件、移除测试、添加 `#[ignore]`、跳过断言或弱化首次 3 秒等待。
- 禁止把认证查询串改成命令行参数、写入临时文件、打印到日志、返回给前端或存入 `localStorage`。
- 禁止将上游 C++/Soup 源码或外部 helper 二进制作为替代方案直接替换当前 Rust 实现，除非用户明确改变集成方案。
- 禁止在未核对差异的情况下直接 `git pull`、复制整个上游覆盖本项目，或把 `upstream/` 的 origin 改成 `warframe-api-helper`。

## 上游更新后的集成步骤

1. 保护现场：执行 `git -C "D:\Codes\Aa's Warframe Tools\upstream" status --short`。若有未提交改动，先保留补丁并确认哪些是本次任务改动；不要清理或重置工作区。建议另建分支或由用户确认后提交，再开始同步。
2. 在独立临时目录获取上游，不覆盖本项目：克隆或更新 `https://github.com/hex-call/warframe-api-helper.git` 的 `senpai` 分支。
3. 记录旧提交 `OLD_SHA` 和新提交 `NEW_SHA`，执行 `git log --oneline OLD_SHA..NEW_SHA`、`git diff --stat OLD_SHA NEW_SHA` 和 `git diff OLD_SHA NEW_SHA -- README.md main.cpp .gitmodules LICENSE`，逐条阅读上游差异。
4. 按差异类型移植，不整目录覆盖：
   - 进程名、进程枚举、权限或打开标志变化：更新 `game_memory.rs` 的 `warframe_pids`、`scan_process`。
   - 内存区域过滤、可读性判断变化：更新 `is_private_rw`、`is_readable`、`scan_address_space`。
   - 标记字符串、JSON 布局、查询串格式变化：更新 `scan_view`、`parse_direct_auth`、`parse_legacy_nonce`、`parse_legacy_id`，并同步更新 `game_memory.rs` 与 `inventory.rs` 的测试夹具。
   - 分块大小、重叠区、分配归属或扫描顺序变化：更新 `CHUNK_SIZE`、`OVERLAP`、`scan_region` 和 `LegacyState` 配对逻辑。
   - 会话生命周期或缓存策略变化：更新 `SESSION`、`session`、`invalidate`，仍须保证不落盘。
   - 官方接口主机、路径、方法、请求头、参数顺序或状态码语义变化：更新 `INVENTORY_HOSTS`、`curl_inventory`、`fetch_inventory_with_session`。新增认证头仍必须通过 curl 标准输入配置传递，不得进入命令行或日志。
   - 响应大小、超时、重试策略或 JSON 库存字段变化：更新 `LIMIT`、curl 参数、`fetch_inventory_from_memory` 与 `normalize` 的字段列表。
5. 检查前端保护是否被上游改动波及：`index.html`、`inventory.js` 的首次 3 秒同意门槛、已授权状态和权限检测必须完整保留。
6. 更新 `upstream/docs/REFERENCES.md` 中的核对提交，并更新本文件与 `upstream/AGENTS.md` 的“当前核对提交”。
7. 运行前端回归：在 `upstream/` 执行 `node --test tests/*.test.cjs`，全部通过才继续。
8. 运行桌面构建：执行 `powershell -NoProfile -File .\scripts\build.ps1`（不要直接在含单引号的路径中调用 Cargo，GNU 链接器参数会被引号破坏；该脚本会复制到临时目录构建）。确认 Rust 测试全部非忽略项通过、生成新的 `target/model/aa-warframe.exe`。
9. 人工验收（需要已登录游戏）：打开库存同步，确认非管理员提示与一键提权重启正常、首次 3 秒阅读期与后续免重复授权正常、阶段进度显示正常；执行内存同步，确认快照显示“游戏内存”且本机目录中没有认证查询串或原始响应副文件。
10. 汇总改动时逐项列出移植的上游提交、修改的受保护符号、测试结果和未完成的实机验证；不得声称未执行的游戏内验证已经通过。

## 快速核对命令

```powershell
$project = 'D:\Codes\Aa''s Warframe Tools\upstream'
git -C $project status --short
git -C $project diff --check

$helper = Join-Path $env:TEMP 'warframe-api-helper-upstream'
if (!(Test-Path -LiteralPath $helper)) {
  git clone --branch senpai https://github.com/hex-call/warframe-api-helper.git $helper
}
git -C $helper fetch origin senpai
$old = '2bef4d309c1041a759632ca9912324f7c533bcc2'
$new = (git -C $helper rev-parse origin/senpai).Trim()
Write-Output "OLD=$old NEW=$new"
git -C $helper log --oneline "$old..$new"
git -C $helper diff --stat "$old" "$new"
git -C $helper diff "$old" "$new" -- README.md main.cpp .gitmodules LICENSE
```

```powershell
Set-Location 'D:\Codes\Aa''s Warframe Tools\upstream'
node --test tests/*.test.cjs
powershell -NoProfile -File .\scripts\build.ps1
Get-Item .\target\model\aa-warframe.exe | Select-Object Length, LastWriteTime
```
