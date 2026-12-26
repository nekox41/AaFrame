use aaframe_market_public::{Error, Request};
use serde_json::Value;
use std::{collections::HashMap, sync::OnceLock};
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
fn quote(value: &Value) -> Result<Option<u64>, String> {
    if value.is_null() {
        return Ok(None);
    }
    value.as_u64().map(Some).ok_or_else(|| "WM 格式错误".into())
}
#[tauri::command]
pub async fn wm_price(name: String) -> Result<Option<u64>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        static SLUGS: OnceLock<HashMap<String, String>> = OnceLock::new();
        let slug = SLUGS
            .get_or_init(|| items().into_iter().collect())
            .get(&name)
            .ok_or("未知奖励")?;
        let value = crate::market::public()?
            .get(Request::LowestSell(slug))
            .map_err(|e| match e {
                Error::RateLimited { .. } => "WM 限速",
                Error::InvalidResponse => "WM 格式错误",
                Error::Http(_) => "WM 服务不可用",
                _ => "WM 网络异常",
            })?;
        quote(&value)
    })
    .await
    .map_err(|_| "WM 获取失败".to_string())?
}
#[test]
fn wm_sell_orders() {
    // The HTTP/lowest-sell extraction and malformed-body cases are also tested
    // through the actual shared-client implementation in market-public.
    assert_eq!(quote(&serde_json::json!(2)).unwrap(), Some(2));
    assert_eq!(quote(&Value::Null).unwrap(), None);
    assert!(quote(&serde_json::json!({})).is_err());
}
