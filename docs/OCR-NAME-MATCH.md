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

本次 rustc 1.101.0 Linux 独立测试 8/8 通过，覆盖中英文精确、全角、Prime 部件、单字纠错、数量、同别名和等距歧义以及未知/错误部件；额外验证 canonical ID 里的空格不被改写。

### 完整实际词库回查

| 范围（v0.2.21 ZIP 哈希见 #15） | 精确回查 | 歧义，不返回名称 | 未知，不返回名称 | 错回其他名称 |
| --- | ---: | ---: | ---: | ---: |
| 双语翻译表英文 canonical（10044 对） | 9950 | 83 | 11 | 0 |
| 双语翻译表中文/别名（10044 对） | 9849 | 175 | 20 | 0 |
| 仓库奖励目录英文（619 项） | 619 | 0 | 0 | 0 |
| 仓库奖励目录中文（619 项） | 619 | 0 | 0 | 0 |

实际表中「布莱顿 Prime 枪宮」的三个候选为 Braton Prime Barrel、Receiver 和 Stock，canonical 为 None。「布莱炖 Prime 枪管」明确保留枪管部件并唯一恢复；#15 的四个奖励标题全部精确解析。回查验证词库身份，不是截图 OCR 准确率。

生成本地 TSV 并执行已提交的独立探针：使用解压出的经校验发布包路径作为 `runtime`，不提交数据文件或访问真实账号。

```python
import json
from pathlib import Path
runtime = Path("D:/aa-baseline/v0.2.21/runtime")
pairs = json.loads((runtime / "item-translations.normalized.runtime.json").read_text(encoding="utf-8"))
catalog = json.JSONDecoder().raw_decode(
    Path("ui/reward-data.js").read_text(encoding="utf-8").split("const rewardCatalog=", 1)[1]
)[0]
for label, rows in [("all", pairs), ("reward", [(k, v.get("zh") or k) for k, v in catalog.items()])]:
    assert all(isinstance(x, str) and not any(ch in x for ch in "\t\r\n") for row in rows for x in row)
    Path("target", f"{label}.tsv").write_text(
        "".join(f"{en}\t{zh}\n" for en, zh in rows), encoding="utf-8"
    )
```

```powershell
rustc --edition 2021 -O scripts/ocr-name-probe.rs -o target/ocr-name-probe.exe
./target/ocr-name-probe.exe target/all.tsv target/reward.tsv
```

现有 Node 回归 80/80 通过。后续需与 #15 的实拍回放对照错识、漏识、歧义及性能，才接入 #18/#19。无生产应用、Cargo 依赖、打包和用户数据改动。
