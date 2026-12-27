use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    env, fs,
    io::Write as _,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, OnceLock},
    time::UNIX_EPOCH,
};
use crate::game_memory;
type Result<T> = std::result::Result<T, String>;
const LIMIT: u64 = 32 * 1024 * 1024;
const INVENTORY_HOSTS: [&str; 2] = ["api.warframe.com", "mobile.warframe.com"];

#[derive(Debug)]
enum FetchFailure {
    InvalidSession,
    Other(String),
}

fn valid_authz(authz: &str) -> bool {
    authz.starts_with("?accountId=")
        && authz.contains("&nonce=")
        && authz
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'?' | b'&' | b'='))
}

/// Fetch through curl's stdin config so the temporary session query never
/// appears in a process command line. Only official HTTPS inventory endpoints
/// are accepted; the response is never logged or written raw to disk.
fn curl_inventory(host: &str, authz: &str) -> std::result::Result<String, FetchFailure> {
    if !valid_authz(authz) {
        return Err(FetchFailure::Other("游戏会话凭据格式异常".into()));
    }
    let curl = PathBuf::from(
        env::var_os("SystemRoot")
            .ok_or_else(|| FetchFailure::Other("缺少系统目录".into()))?,
    )
    .join("System32/curl.exe");
    let mut child = Command::new(curl)
        .creation_flags(0x08000000)
        .args([
            "-q",
            "--silent",
            "--show-error",
            "--compressed",
            "--max-time",
            "30",
            "--max-filesize",
            "33554433",
            "--proto",
            "=https",
            "--proto-redir",
            "=https",
            "--write-out",
            "\n%{http_code}",
            "--config",
            "-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| FetchFailure::Other("无法启动 Windows curl".into()))?;
    {
        let stdin = child
            .stdin
            .as_mut()
            .ok_or_else(|| FetchFailure::Other("无法写入库存请求".into()))?;
        let url = format!("https://{host}/api/inventory.php{authz}");
        writeln!(stdin, "url = \"{url}\"")
            .and_then(|_| stdin.flush())
            .map_err(|_| FetchFailure::Other("无法写入库存请求".into()))?;
    }
    drop(child.stdin.take());
    let output = child
        .wait_with_output()
        .map_err(|_| FetchFailure::Other("读取游戏库存响应失败".into()))?;
    if !output.status.success() {
        if output.status.code() == Some(63) {
            return Err(FetchFailure::Other("游戏库存响应超过 32 MB".into()));
        }
        return Err(FetchFailure::Other(format!(
            "无法连接游戏库存接口（curl 退出码 {}）",
            output.status.code().unwrap_or(-1)
        )));
    }
    parse_curl_inventory(&output.stdout)
}

fn parse_curl_inventory(stdout: &[u8]) -> std::result::Result<String, FetchFailure> {
    if stdout.len() < 4 || stdout[stdout.len() - 4] != b'\n' {
        return Err(FetchFailure::Other("游戏库存接口返回空响应".into()));
    }
    let split = stdout.len() - 4;
    let status = std::str::from_utf8(&stdout[split + 1..])
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .ok_or_else(|| FetchFailure::Other("游戏库存接口返回异常状态".into()))?;
    let body = &stdout[..split];
    if body.len() as u64 > LIMIT {
        return Err(FetchFailure::Other("游戏库存响应超过 32 MB".into()));
    }
    if matches!(status, 400 | 401 | 403) {
        return Err(FetchFailure::InvalidSession);
    }
    if !(200..300).contains(&status) {
        return Err(FetchFailure::Other(format!(
            "游戏库存接口返回 HTTP {status}"
        )));
    }
    let value: Value = serde_json::from_slice(body)
        .map_err(|_| FetchFailure::Other("游戏库存接口返回的数据无法解析".into()))?;
    if !value.is_object() {
        return Err(FetchFailure::Other("游戏库存接口返回的数据格式异常".into()));
    }
    String::from_utf8(body.to_vec())
        .map_err(|_| FetchFailure::Other("游戏库存接口返回的数据不是 UTF-8".into()))
}

fn fetch_inventory_with_session(authz: &str) -> std::result::Result<String, FetchFailure> {
    let mut rejected = false;
    let mut last_error = "无法连接游戏库存接口".to_string();
    for host in INVENTORY_HOSTS {
        match curl_inventory(host, authz) {
            Ok(raw) => return Ok(raw),
            Err(FetchFailure::InvalidSession) => {
                rejected = true;
                last_error = "游戏拒绝了当前会话凭据".into();
            }
            Err(FetchFailure::Other(message)) => last_error = message,
        }
    }
    if rejected {
        Err(FetchFailure::InvalidSession)
    } else {
        Err(FetchFailure::Other(last_error))
    }
}

fn fetch_inventory_from_memory() -> Result<String> {
    let authz = game_memory::session(false)?;
    match fetch_inventory_with_session(&authz) {
        Ok(raw) => Ok(raw),
        Err(FetchFailure::InvalidSession) => {
            game_memory::invalidate();
            let authz = game_memory::session(true)?;
            fetch_inventory_with_session(&authz).map_err(|failure| match failure {
                FetchFailure::InvalidSession => {
                    "游戏拒绝了当前会话凭据，请完全退出游戏并重新登录当前账号后再试".into()
                }
                FetchFailure::Other(message) => message,
            })
        }
        Err(FetchFailure::Other(message)) => Err(message),
    }
}

fn base() -> Result<PathBuf> {
    Ok(PathBuf::from(env::var_os("LOCALAPPDATA").ok_or("缺少本机数据目录")?).join("AaWarframe"))
}
fn read(path: &Path) -> Result<String> {
    let meta = fs::metadata(path).map_err(|_| "无法读取库存文件")?;
    if !meta.is_file() || meta.len() > LIMIT {
        return Err("请选择 32 MB 以内的库存文件".into());
    }
    fs::read_to_string(path).map_err(|_| "库存文件需要 UTF-8 编码".into())
}
fn replace(path: &Path, data: &[u8]) -> Result<()> {
    let temp = path.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&temp, data)
        .and_then(|_| fs::rename(temp, path))
        .map_err(|e| format!("保存失败：{e}"))
}
fn display_name(id: &str) -> String {
    if !id.starts_with("/Lotus/") {
        return id.to_string();
    }
    static NAMES: OnceLock<HashMap<String, String>> = OnceLock::new();
    let names = NAMES.get_or_init(|| {
        let mut map = HashMap::new();
        let dir = PathBuf::from(env::var_os("LOCALAPPDATA").unwrap_or_default())
            .join("AlecaFrame/cachedData/json");
        for group in [
            "Resources",
            "Relics",
            "Components",
            "Warframes",
            "Primary",
            "Secondary",
            "Melee",
            "Mods",
            "Arcanes",
            "Misc",
            "Gear",
            "Sentinels",
            "Pets",
        ] {
            if let Ok(bytes) = fs::read(dir.join(format!("{group}.json"))) {
                if let Ok(rows) = serde_json::from_slice::<Vec<Value>>(&bytes) {
                    for item in rows {
                        if let (Some(key), Some(name)) =
                            (item["uniqueName"].as_str(), item["name"].as_str())
                        {
                            map.insert(key.into(), name.into());
                        }
                    }
                }
            }
        }
        map
    });
    names
        .get(id)
        .cloned()
        .unwrap_or_else(|| id.rsplit('/').next().unwrap_or(id).into())
}
#[path = "riven_cards.rs"]
mod riven_cards;
#[path = "mastery.rs"]
mod mastery;
#[path = "profile.rs"]
mod profile;

fn normalize(raw: &str) -> Result<Value> {
    if raw.len() > LIMIT as usize {
        return Err("库存文件超过 32 MB".into());
    }
    let doc: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}'))
        .map_err(|_| "库存 JSON 格式错误或尚未写完")?;
    let data = doc
        .get("Inventory")
        .or_else(|| doc.get("inventory"))
        .unwrap_or(&doc);
    let mut counts = BTreeMap::<(String, String), u64>::new();
    for (field, kind) in [
        ("items", ""),
        ("MiscItems", "misc"),
        ("Recipes", "recipes"),
        ("Suits", "frames"),
        ("LongGuns", "weapons"),
        ("Pistols", "weapons"),
        ("Melee", "weapons"),
        ("SentinelWeapons", "weapons"),
        ("SpaceSuits", "frames"),
        ("SpaceGuns", "weapons"),
        ("SpaceMelee", "weapons"),
        ("MechSuits", "frames"),
        ("Hoverboards", "weapons"),
        ("Kubrows", "companions"),
        ("MoaPets", "companions"),
        ("Sentinels", "companions"),
        ("RawUpgrades", "mods"),
        ("Upgrades", "mods"),
        ("FusionTreasures", "misc"),
        ("Consumables", "gear"),
        ("FlavourItems", "cosmetics"),
        ("CrewShipSalvage", "misc"),
        ("Relics", "relics"),
        ("PendingRecipes", "crafting"),
    ] {
        let Some(rows) = data[field].as_array() else {
            continue;
        };
        for row in rows {
            let (id, category, amount) = if field == "items" {
                (
                    row["name"].as_str(),
                    row["category"].as_str().unwrap_or(""),
                    row.get("count")
                        .or_else(|| row.get("amountOwned"))
                        .and_then(Value::as_u64),
                )
            } else {
                let id = row["ItemType"].as_str().or_else(|| row["Recipe"].as_str());
                let category = match id.unwrap_or("") {
                    s if s.contains("/Projections/") => "relics",
                    s if s.contains("/Randomized/") || s.contains("/RandomizedMod") => "rivens",
                    s if s.contains("/Arcanes/") => "arcanes",
                    _ => kind,
                };
                (
                    id,
                    category,
                    row.get("ItemCount").map_or(Some(1), Value::as_u64),
                )
            };
            let (Some(id), Some(n)) = (id, amount) else {
                continue;
            };
            if id.trim().is_empty()
                || id.len() > 512
                || n == 0
                || n > u32::MAX as u64
                || category.len() > 32
            {
                continue;
            }
            if field == "items"
                && !matches!(
                    category,
                    "allParts"
                        | "relics"
                        | "mods"
                        | "arcanes"
                        | "misc"
                        | "recipes"
                        | "frames"
                        | "weapons"
                        | "companions"
                        | "gear"
                        | "cosmetics"
                        | "rivens"
                        | "crafting"
                )
            {
                continue;
            }
            *counts
                .entry((category.into(), id.trim().into()))
                .or_default() += n;
        }
    }
    if counts.is_empty() {
        return Err("未找到有效的库存物品，未更改现有快照".into());
    }
    let mut items = counts.into_iter().map(|((category,id),count)| {
        let name = mastery::name(&id).map(str::to_owned).unwrap_or_else(|| display_name(&id));
        json!({"name":name,"category":category,"count":count})
    }).collect();
    riven_cards::append(data, &mut items);
    mastery::append(data, &mut items);
    profile::append(&doc, data, &mut items);
    Ok(Value::Array(items))
}
fn mtime(p: &Path) -> u64 {
    fs::metadata(p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |t| t.as_millis() as u64)
}
fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn sync(dir: &Path, action: &str, input: Option<String>, auto: Vec<PathBuf>) -> Result<Value> {
    let out = dir.join("inventory.json");
    match action {
        "status" => return Ok(json!({"folder":dir,"saved":out.is_file()})),
        "memory" => {
            let raw = fetch_inventory_from_memory()?;
            let items = normalize(&raw)?;
            let snapshot = json!({
                "format": "aa-items-v1",
                "items": items,
                "source": "游戏内存",
                "updated": now_millis(),
            });
            replace(&out, snapshot.to_string().as_bytes())?;
            return Ok(snapshot);
        }
        "load" | "auto" | "import" => {}
        _ => return Err("未知同步操作".into()),
    }
    let (raw, source, time) = if action == "import" {
        (
            input.ok_or("请选择文件")?,
            "手动导入",
            now_millis(),
        )
    } else {
        let path = match action {
            "load" => out.clone(),

            _ => auto
                .into_iter()
                .filter(|p| p.is_file())
                .max_by_key(|p| mtime(p))
                .ok_or("等待自动导出的 inventory.json")?,
        };
        let stamp = mtime(&path);
        if stamp == 0 {
            return Err("未找到可读取的库存文件".into());
        }
        if action != "load" && input.as_deref() == Some(stamp.to_string().as_str()) {
            return Ok(Value::Null);
        }
        let raw = read(&path)?;
        if stamp != mtime(&path) {
            return Err("文件正在更新，请稍候".into());
        }
        (raw, "自动导入", stamp)
    };
    let items = normalize(&raw)?;
    let mut snapshot = json!({"format":"aa-items-v1","items":items,"source":source,"updated":time});
    if action == "load" {
        let saved: Value = serde_json::from_str(&raw).map_err(|_| "快照无法读取")?;
        snapshot["source"] = saved["source"].clone();
        snapshot["updated"] = saved["updated"].clone();
    } else {
        replace(&out, snapshot.to_string().as_bytes())?;
    }
    Ok(snapshot)
}
#[tauri::command]
pub async fn inventory(
    window: tauri::WebviewWindow,
    action: String,
    input: Option<String>,
) -> Result<Value> {
    if window.label() != "main" {
        return Err("仅主窗口可管理库存".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        static LOCK: Mutex<()> = Mutex::new(());
        let _guard = LOCK.lock().map_err(|_| "库存服务异常")?;
        let dir = base()?;
        let mut auto = vec![dir.join("Inbox/inventory.json")];
        fs::create_dir_all(dir.join("Inbox")).map_err(|_| "无法创建导入目录")?;
        if let Some(roaming) = env::var_os("APPDATA") {
            auto.push(PathBuf::from(roaming).join("wfhelper/api-helper/inventory.json"))
        }
        if let Some(folder) = env::var_os("AA_INVENTORY_DIR") {
            auto.push(PathBuf::from(folder).join("inventory.json"))
        }
        sync(&dir, &action, input, auto)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snapshots() {
        let folder = env::temp_dir().join(format!("aa-inventory-{}", std::process::id()));
        let p = folder.join("input.json");
        fs::create_dir_all(&folder).unwrap();
        fs::write(&p,r#"{"MiscItems":[{"ItemType":"Forma","ItemCount":2},{"ItemType":"Forma","ItemCount":4}],"AccountId":"dontcopy"}"#).unwrap();
        let run =
            |action: &str, input: Option<String>| sync(&folder, action, input, vec![p.clone()]);
        let doc = run("auto", None).unwrap();
        assert_eq!(doc["items"][0]["count"], 6);
        assert!(!doc.to_string().contains("dontcopy"));
        assert!(run("auto", Some(doc["updated"].to_string()))
            .unwrap()
            .is_null());
        assert!(run("import", Some("{}".into())).is_err());
        assert_eq!(run("load", None).unwrap(), doc);
        for action in ["aleca", "continuous", "enable", "disable"] {
            assert!(run(action, None).is_err());
        }
        assert_eq!(run("load", None).unwrap(), doc);
    }

    #[test]
    fn parses_curl_inventory_status_and_payload() {
        let ok = b"{\"MiscItems\":[]}\n200";
        assert_eq!(parse_curl_inventory(ok).unwrap(), "{\"MiscItems\":[]}");
        assert!(matches!(
            parse_curl_inventory(b"denied\n403"),
            Err(FetchFailure::InvalidSession)
        ));
        assert!(matches!(
            parse_curl_inventory(b"oops\n502"),
            Err(FetchFailure::Other(_))
        ));
        assert!(matches!(
            parse_curl_inventory(b"[]\n200"),
            Err(FetchFailure::Other(_))
        ));
    }

    #[test]
    fn only_accepts_generated_auth_query_shape() {
        assert!(valid_authz(
            "?accountId=0123456789abcdef01234567&nonce=1712345678901"
        ));
        for bad in [
            "https://evil.test/?accountId=0123456789abcdef01234567&nonce=1",
            "?accountId=0123456789abcdef01234567&nonce=1\n",
            "?accountId=0123456789abcdef01234567",
            "?accountId=0123456789abcdef01234567&nonce=\"x",
        ] {
            assert!(!valid_authz(bad));
        }
    }

    #[test]
    fn memory_payload_becomes_snapshot_without_account_fields() {
        let raw = r#"{
            "AccountId":"0123456789abcdef01234567",
            "MiscItems":[{"ItemType":"/Lotus/Types/Items/MiscItems/Forma","ItemCount":3}],
            "Recipes":[{"Recipe":"/Lotus/Types/Recipes/Weapons/TestBlueprint","ItemCount":1}]
        }"#;
        let items = normalize(raw).unwrap();
        assert_eq!(items.as_array().unwrap().len(), 2);
        assert_eq!(items[0]["category"], "misc");
        assert_eq!(items[0]["count"], 3);
        assert_eq!(items[1]["category"], "recipes");
        assert!(!items.to_string().contains("0123456789abcdef01234567"));
    }
}
