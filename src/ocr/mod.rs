//! Desktop file/live OCR commands; default is the verified native worker.
//! The old loopback path is available only by explicit developer choice.
mod legacy;
use crate::{capture, now_ms, trace, LAST_HIT};
use aaframe_ocr_runtime::Worker;
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::OnceLock,
    time::{Duration, Instant},
};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Backend {
    Native,
    Legacy,
}
fn selected() -> Result<Backend, String> {
    match env::var("AA_OCR_BACKEND") {
        Err(env::VarError::NotPresent) => Ok(Backend::Native),
        Ok(s) if s == "native" => Ok(Backend::Native),
        Ok(s) if s == "legacy" => Ok(Backend::Legacy),
        _ => Err("未知 OCR 后端；请使用 native 或显式 legacy 开发对照".into()),
    }
}
fn native() -> Result<&'static Worker, String> {
    static WORKER: OnceLock<Result<Worker, String>> = OnceLock::new();
    WORKER
        .get_or_init(|| {
            let root = env::var_os("AA_OCR_NATIVE_ROOT")
                .map(PathBuf::from)
                .or_else(|| {
                    env::current_exe()
                        .ok()?
                        .parent()
                        .map(|p| p.join("runtime/ocr-native"))
                })
                .ok_or("无法确定 OCR 资源目录")?;
            Worker::start(root).map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}
fn process(path: &Path, kind: &str, deadline: Instant) -> Result<Value, String> {
    match selected()? {
        Backend::Native => native()?
            .process(path, kind, deadline)
            .map_err(|e| e.to_string()),
        Backend::Legacy => legacy::process(path, kind, deadline),
    }
}
#[tauri::command]
pub(crate) async fn model_status(restart: bool) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || match selected()? {
        Backend::Native => {
            let value = native()?.health(restart).map_err(|e| e.to_string())?;
            if value["worker"]["state"] == "error" {
                return Err(value["worker"]["reason"]
                    .as_str()
                    .unwrap_or("OCR 加载失败")
                    .into());
            }
            Ok(value)
        }
        Backend::Legacy => legacy::model_health(restart),
    })
    .await
    .map_err(|e| e.to_string())?
}
fn valid_reward(doc: &Value) -> bool {
    doc["success"] == true
        && doc["rewardReady"] == true
        && doc["screenKind"] == "reward"
        && doc["replacements"].as_array().is_some_and(|a| {
            (1..=4).contains(&a.len())
                && a.iter()
                    .all(|n| n.as_str().is_some_and(|s| !s.trim().is_empty()))
                && (doc["rewardCardCount"].is_null() || doc["rewardCardCount"] == a.len())
        })
}
#[test]
fn validate_reward_cards() {
    let mut r = json!({"success":true,"screenKind":"reward","rewardReady":true,"rewardCardCount":2,"replacements":["A","A"]});
    assert!(valid_reward(&r));
    r["rewardCardCount"] = json!(3);
    assert!(!valid_reward(&r));
    r["rewardCardCount"] = json!(2);
    r["rewardReady"] = json!(false);
    assert!(!valid_reward(&r));
}
fn live_frame(kind: &str, trigger: Option<u64>) -> Result<Value, String> {
    let retry = kind == "reward";
    let budget = if retry {
        10000u64.saturating_sub(now_ms().saturating_sub(trigger.unwrap_or_else(now_ms)))
    } else {
        20000
    };
    let deadline = std::time::Instant::now() + Duration::from_millis(budget);
    let mut attempt = 0;
    while std::time::Instant::now() < deadline {
        attempt += 1;
        trace(&format!("{} attempt={} capture_begin", kind, attempt));
        let result = (|| -> Result<Value, String> {
            if std::time::Instant::now() >= deadline {
                return Err("deadline".into());
            }
            let shot = capture::capture(deadline)
                .map_err(|e| format!("capture_error 0x{:08x}", e.code().0))?;
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            if remaining.is_zero() {
                return Err("deadline".into());
            }
            trace(&format!(
                "capture_ok ocr_begin remaining_ms={}",
                remaining.as_millis()
            ));
            // Native processing is bounded by the original frame/reward deadline.
            let doc = process(
                &shot.0,
                kind,
                if retry {
                    deadline.min(std::time::Instant::now() + Duration::from_secs(3))
                } else {
                    deadline
                },
            )?;
            if doc["resourceLimited"] == true {
                return Err("ocr_resource_limited".into());
            }
            if retry && !valid_reward(&doc) {
                return Err("ocr_no_complete_reward".into());
            }
            Ok(doc)
        })();
        match result {
            Ok(doc) if std::time::Instant::now() <= deadline => {
                trace(&format!(
                    "ocr_ok cards={}",
                    doc["replacements"].as_array().map_or(0, Vec::len)
                ));
                if retry {
                    LAST_HIT.store(now_ms(), std::sync::atomic::Ordering::Relaxed);
                }
                return Ok(doc);
            }
            Ok(_) => break,
            Err(reason) => {
                trace(&reason);
                if !retry {
                    return Err(format!("游戏窗口识别失败 · {reason}"));
                }
            }
        }
        std::thread::sleep(
            Duration::from_millis(180)
                .min(deadline.saturating_duration_since(std::time::Instant::now())),
        );
    }
    trace("reward_timeout");
    Err("10 秒内未识别到完整奖励，请检查游戏是否最小化及应用日志".into())
}
#[tauri::command]
pub(crate) async fn recognize(
    path: String,
    kind: String,
    trigger: Option<u64>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !matches!(kind.as_str(), "reward" | "refinement" | "riven") {
            return Err("未知模式".into());
        }
        let mut result: Value = if path.is_empty() {
            live_frame(&kind, trigger)?
        } else {
            let p = PathBuf::from(&path);
            if !p.is_file()
                || !matches!(
                    p.extension()
                        .and_then(|x| x.to_str())
                        .unwrap_or("")
                        .to_lowercase()
                        .as_str(),
                    "png" | "jpg" | "jpeg"
                )
            {
                return Err("请选择 PNG 或 JPEG 截图".into());
            }
            process(
                &p,
                &kind,
                std::time::Instant::now() + Duration::from_secs(20),
            )?
        };
        if result["success"] == false {
            return Err(result["reason"]
                .as_str()
                .unwrap_or("未识别，请确认游戏位于前台")
                .into());
        }
        if selected()? == Backend::Legacy {
            if let Some(names) = result["replacements"].as_array() {
                let dict =
                    fs::read(legacy::root().join("item-translations.normalized.runtime.json"))
                        .ok()
                        .and_then(|bytes| {
                            serde_json::from_slice::<Vec<(String, String)>>(&bytes).ok()
                        })
                        .unwrap_or_default();
                let labels: Vec<_> = names
                    .iter()
                    .map(|value| {
                        let name = value.as_str().unwrap_or_default();
                        dict.iter()
                            .find(|(key, _)| key.eq_ignore_ascii_case(name))
                            .map(|(_, zh)| zh.as_str())
                            .unwrap_or(name)
                            .to_owned()
                    })
                    .collect();
                result["labels"] = json!(labels);
            }
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}
