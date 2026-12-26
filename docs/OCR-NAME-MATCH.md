# OCR 名称索引与保守纠错（#20）

独立 Rust 模块 `src/ocr_name_match.rs`，仅标准库，不接入现有主入口，不读取库存、游戏或行情。依赖 #15（PR #36）实拍/跨平台基线验收；此阶段是供后续 Rust OCR 消费的候选模块，Windows 和真实截图尚未验收。

## 数据与用法

不新增或复制词库。后续调用者可复用现有 `runtime/item-translations.normalized.runtime.json` 的英文 canonical name 与中文名对：用已有 serde_json 读取为 `Vec<(String, String)>`，再建立索引。例如：

```rust
let index = NameIndex::from_pairs(translations.iter().map(|(en, zh)| {
    (en.as_str(), zh.as_str())
}));
match index.resolve("布莱顿 Prime 枪管") {
    NameMatch::Exact(name) => { /* 精确名称 */ }
    NameMatch::Corrected(name) => { /* 标明纠错来源，供后续评估 */ }
    NameMatch::Ambiguous(candidates) => { /* 保留原字串，提示候选，不估价 */ }
    NameMatch::Unknown => { /* 保留未识别状态，不估价 */ }
}
```

每种业务建立一次索引并共享给同类槽位；例如遗物奖励应从现有 `ui/reward-data.js` 对应的合法奖励目录筛选译名，不把整张 UI 文案表、MOD 或其他项目冒充奖励，不用当前用户的库存或缓存。紫卡武器由官方可用武器目录筛选。用户需要的语言别名可通过同一 canonical name 的多个明确定义数据对导入。

## 规则

- 先保留完整名称进行精确匹配：英文大小写、中文空格、全角 ASCII 与标点归一。碰撞保留所有不同的 canonical names，不依赖词库排列顺序。
- 只有确定的数量前缀与已知精确名称组合才剥离数量，保留实际名称中的数字; 数量本身由卡片解析模块单独处理。
- 只对有完整 Prime 或部件结构标记、且不少于 6 个归一字符的完整标题尝试 Unicode 单字增删改；不搜索无关长度的别名，不做无限制近似匹配，不拼接不存在于词库的假 canonical name。
- 任意候选有不同且完整的部件标记则不按近似匹配替换；错字使两个真实部件同样可能时必须返回 `Ambiguous`。未知和歧义的 `canonical()` 都返回 `None`，不能进入估价。唯一纠错不等同于高置信度，实机验收前仍应区分显示和精确匹配。

例如，错写「布莱炖 Prime 枪管」在已知字典中可唯一恢复；「布莱顿 Prime 枪宮」若枪管、枪机均只差一字，不能擅自选其中之一。

## 测试与边界

不依赖桌面构建即可在 Rust 2021 上测试：
```powershell
rustc --edition 2021 --test src/ocr_name_match.rs -o target/ocr-name-tests.exe
./target/ocr-name-tests.exe
```

本次 rustc 1.101.0 Linux 独立测试 7/7 通过，覆盖中英文精确、全角、Prime 部件、单字纠错、数量、同别名和等距歧义以及未知/错误部件不返回价格用名称。基于 v0.2.21 已发布翻译表（10044 条）和现有仓库奖励表（619 条）准备全量检查输入，但云机重连后编译工具链暂不可用，未执行完整实际词库测试。后续需与 #15 的实拍回放对照错识、漏识、歧义及性能，才接入 #18/#19。无生产应用、Cargo 依赖、打包和用户数据改动。
