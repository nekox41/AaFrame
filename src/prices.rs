use serde_json::Value;
use std::{os::windows::process::CommandExt, path::PathBuf, process::Command};
fn items() -> Vec<(String, String)> {
    let data = include_str!("../ui/reward-data.js")
        .split_once("const rewardCatalog=")
        .unwrap()
        .1;
    let catalog: Value = serde_json::from_str(data).unwrap();
    catalog
        .as_object()
        .unwrap()
        .iter()
        .filter_map(|(name, item)| Some((name.clone(), item["slug"].as_str()?.to_owned())))
        .collect()
}
fn lowest_sell(raw: &[u8]) -> Result<Option<u64>, String> {
    let doc: Value = serde_json::from_slice(raw).map_err(|_| "WM 格式错误")?;
    let orders = doc["data"]["sell"].as_array().ok_or("缺少卖单")?;
    Ok(orders
        .iter()
        .filter(|o| o["visible"] != false)
        .filter_map(|o| o["platinum"].as_u64())
        .filter(|p| *p > 0)
        .min())
}
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
static NEXT: Mutex<Option<Instant>> = Mutex::new(None);
pub fn wait_wm() -> Result<(), String> {
    let mut next = NEXT.lock().map_err(|_| "WM 服务忙")?;
    if let Some(t) = *next {
        std::thread::sleep(t.saturating_duration_since(Instant::now()))
    }
    *next = Some(Instant::now() + Duration::from_millis(400));
    Ok(())
}
#[tauri::command]
pub async fn wm_price(name: String) -> Result<Option<u64>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::{
            collections::HashMap,
            sync::OnceLock,
            time::{Duration, Instant},
        };
        static SLUGS: OnceLock<HashMap<String, String>> = OnceLock::new();

        let slug = SLUGS
            .get_or_init(|| items().into_iter().collect())
            .get(&name)
            .ok_or("未知奖励")?;
        let curl = PathBuf::from(std::env::var_os("SystemRoot").ok_or("系统目录不可用")?)
            .join("System32/curl.exe");
        wait_wm()?;
        let out = Command::new(curl)
            .creation_flags(0x08000000)
            .args([
                "-q",
                "-sS",
                "--max-time",
                "8",
                "--max-filesize",
                "1000000",
                "-H",
                "Platform: pc",
                "-A",
                "AaWarframeTools/0.2.21",
                "-H",
                "Language: en",
                "-w",
                "%{http_code}",
                &format!("https://api.warframe.market/v2/orders/item/{slug}/top"),
            ])
            .output()
            .map_err(|_| "WM 请求失败")?;
        if !out.status.success() || out.stdout.len() < 3 {
            return Err("WM 网络异常".into());
        }
        let (raw, status) = out.stdout.split_at(out.stdout.len() - 3);
        if status == b"429" {
            *NEXT.lock().map_err(|_| "WM 服务忙")? = Some(Instant::now() + Duration::from_secs(10));
            return Err("WM 限速".into());
        }
        if status == b"404" {
            return Ok(None);
        }
        if status != b"200" {
            return Err("WM 服务不可用".into());
        }
        lowest_sell(raw)
    })
    .await
    .map_err(|_| "WM 获取失败".to_string())?
}
#[test]
fn wm_sell_orders() {
    assert_eq!(
        lowest_sell(
            br#"{"data":{"sell":[{"platinum":4},{"platinum":1,"visible":false},{"platinum":2}]}}"#
        )
        .unwrap(),
        Some(2)
    );
    assert_eq!(lowest_sell(br#"{"data":{"sell":[]}}"#).unwrap(), None);
    assert!(lowest_sell(b"{}").is_err());
}
