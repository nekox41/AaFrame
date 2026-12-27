use serde_json::{json, Value};
use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const CACHE_VERSION: u64 = 1;
const MAX_ESTIMATES_BYTES: usize = 20 * 1024 * 1024;
const MAX_METADATA_BYTES: usize = 1024 * 1024;
const MAX_RELICS_BYTES: usize = 20 * 1024 * 1024;
const MAX_DUCATS_BYTES: usize = 5 * 1024 * 1024;

static FILE_LOCK: Mutex<()> = Mutex::new(());

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn cache_dir() -> Result<PathBuf, String> {
    let base = env::var_os("LOCALAPPDATA").ok_or("缺少 LOCALAPPDATA 目录")?;
    Ok(PathBuf::from(base).join("AaWarframe").join("market"))
}

fn valid_iso_date(date: &str) -> bool {
    let bytes = date.as_bytes();
    bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes
            .iter()
            .enumerate()
            .all(|(i, b)| i == 4 || i == 7 || b.is_ascii_digit())
}

fn allowlisted_url(source: &str, date: Option<&str>) -> Result<(String, usize, Duration), String> {
    match source {
        "relics_run" => {
            let d = date.ok_or("缺少日期参数")?;
            if !valid_iso_date(d) {
                return Err("日期格式无效".into());
            }
            Ok((
                format!("https://relics.run/history/price_history_{d}.json"),
                MAX_RELICS_BYTES,
                Duration::from_secs(60),
            ))
        }
        "ducats" => Ok((
            "https://api.warframe.market/v1/tools/ducats".into(),
            MAX_DUCATS_BYTES,
            Duration::from_secs(15),
        )),
        _ => Err("不支持的行情来源".into()),
    }
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = path.parent().ok_or("缓存路径无效")?;
    fs::create_dir_all(dir).map_err(|e| format!("无法创建缓存目录: {e}"))?;
    let tmp = dir.join(format!(
        ".{}.tmp.{}",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("market"),
        now_ms()
    ));
    {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("无法创建临时文件: {e}"))?;
        f.write_all(bytes)
            .map_err(|e| format!("写入临时文件失败: {e}"))?;
        f.sync_all().map_err(|e| format!("刷盘失败: {e}"))?;
    }
    if let Err(_) = fs::rename(&tmp, path) {
        // On Windows, rename over an existing file can fail if briefly locked.
        let bak = dir.join(format!(
            ".{}.bak.{}",
            path.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("market"),
            now_ms()
        ));
        let had_old = path.exists();
        if had_old {
            fs::rename(path, &bak).map_err(|e| {
                let _ = fs::remove_file(&tmp);
                format!("无法替换缓存文件: {e}")
            })?;
        }
        match fs::rename(&tmp, path) {
            Ok(()) => {
                if had_old {
                    let _ = fs::remove_file(&bak);
                }
            }
            Err(e) => {
                if had_old {
                    let _ = fs::rename(&bak, path);
                }
                let _ = fs::remove_file(&tmp);
                return Err(format!("替换缓存文件失败: {e}"));
            }
        }
    }
    Ok(())
}

fn read_json_file(path: &Path, limit: usize) -> Result<Option<Value>, String> {
    if !path.is_file() {
        return Ok(None);
    }
    let meta = fs::metadata(path).map_err(|_| "无法读取缓存信息".to_string())?;
    if meta.len() as usize > limit {
        return Err("缓存文件超出大小限制".into());
    }
    let raw = fs::read(path).map_err(|_| "无法读取缓存文件".to_string())?;
    let val: Value = serde_json::from_slice(&raw).map_err(|_| "缓存文件已损坏".to_string())?;
    Ok(Some(val))
}

fn load_from_dir(dir: &Path) -> Value {
    let meta_path = dir.join("metadata-v1.json");
    let est_path = dir.join("estimates-v1.json");
    let metadata = match read_json_file(&meta_path, MAX_METADATA_BYTES) {
        Ok(Some(v)) if v.is_object() => v,
        Ok(None) => json!({"version": CACHE_VERSION}),
        Err(e) => {
            return json!({
                "ok": false,
                "corrupted": true,
                "error": e,
                "metadata": {"version": CACHE_VERSION},
                "estimates": {}
            });
        }
        Ok(Some(_)) => {
            return json!({
                "ok": false,
                "corrupted": true,
                "error": "元数据格式无效",
                "metadata": {"version": CACHE_VERSION},
                "estimates": {}
            });
        }
    };
    let estimates = match read_json_file(&est_path, MAX_ESTIMATES_BYTES) {
        Ok(Some(v))
            if v.get("version").and_then(Value::as_u64) == Some(CACHE_VERSION)
                && v.get("items").is_some_and(Value::is_object) =>
        {
            v
        }
        Ok(None) => json!({"version": CACHE_VERSION, "items": {}}),
        Err(e) => {
            return json!({
                "ok": false,
                "corrupted": true,
                "error": e,
                "metadata": metadata,
                "estimates": {"version": CACHE_VERSION, "items": {}}
            });
        }
        Ok(Some(_)) => {
            return json!({
                "ok": false,
                "corrupted": true,
                "error": "估值缓存版本或格式无效",
                "metadata": metadata,
                "estimates": {"version": CACHE_VERSION, "items": {}}
            });
        }
    };
    json!({
        "ok": true,
        "corrupted": false,
        "metadata": metadata,
        "estimates": estimates
    })
}

fn save_to_dir(
    dir: &Path,
    metadata: Option<&Value>,
    estimates: Option<&Value>,
) -> Result<(), String> {
    if let Some(est) = estimates {
        if !est.is_object() || !est.get("items").is_some_and(Value::is_object) {
            return Err("估值数据结构无效".into());
        }
        let mut doc = est.clone();
        doc["version"] = json!(CACHE_VERSION);
        let bytes = serde_json::to_vec(&doc).map_err(|_| "估值序列化失败".to_string())?;
        if bytes.len() > MAX_ESTIMATES_BYTES {
            return Err("估值缓存超出大小限制".into());
        }
        atomic_write(&dir.join("estimates-v1.json"), &bytes)?;
    }
    if let Some(meta) = metadata {
        if !meta.is_object() {
            return Err("元数据结构无效".into());
        }
        let mut doc = meta.clone();
        doc["version"] = json!(CACHE_VERSION);
        let bytes = serde_json::to_vec(&doc).map_err(|_| "元数据序列化失败".to_string())?;
        if bytes.len() > MAX_METADATA_BYTES {
            return Err("元数据超出大小限制".into());
        }
        atomic_write(&dir.join("metadata-v1.json"), &bytes)?;
    }
    Ok(())
}

fn transport_code(kind: ureq::ErrorKind, message: &str) -> &'static str {
    use ureq::ErrorKind::*;
    if message.contains("timed out") || message.contains("timeout") {
        return "timeout";
    }
    match kind {
        UnknownScheme => "tls_config",
        Dns => "dns_error",
        ConnectionFailed if message.contains("native_tls") => "tls_error",
        ConnectionFailed => "connect_error",
        BadStatus | BadHeader => "invalid_content",
        _ => "network_error",
    }
}

fn fetch_archive(url: &str, limit: usize, timeout: Duration) -> Value {
    let Ok(tls) = ureq::native_tls::TlsConnector::new() else {
        return json!({"kind":"tls_config","status":0});
    };
    let agent = ureq::AgentBuilder::new()
        .tls_connector(std::sync::Arc::new(tls))
        .timeout_connect(Duration::from_secs(10))
        .timeout(timeout)
        .redirects(0)
        .build();
    let response = agent
        .get(url)
        .set("Accept", "application/json")
        .set("User-Agent", concat!("AaWarframeTools/", env!("CARGO_PKG_VERSION")))
        .call();
    let resp = match response {
        Ok(resp) if resp.status() == 200 => resp,
        Ok(resp) | Err(ureq::Error::Status(_, resp)) => {
            let retry = resp.header("retry-after").and_then(|v| v.parse::<u64>().ok());
            return json!({"kind":"http_error","status":resp.status(),"retryAfterSec":retry});
        }
        Err(ureq::Error::Transport(t)) => {
            let kind = transport_code(t.kind(), &t.to_string().to_lowercase());
            return json!({"kind":kind,"status":0});
        }
    };
    let html = resp.header("content-type").unwrap_or("").to_lowercase().contains("text/html");
    let mut buf = Vec::new();
    let result = resp.into_reader().take((limit + 1) as u64).read_to_end(&mut buf);
    let bytes = buf.len();
    let kind = match result {
        Err(e) if e.kind() == std::io::ErrorKind::TimedOut => "timeout",
        Err(_) => "read_error",
        Ok(_) if bytes > limit => "response_limit",
        Ok(_) if html => "invalid_content",
        Ok(_) => match String::from_utf8(buf) {
            Ok(body) if !body.trim_start().starts_with('<') => {
                return json!({"kind":"ok","status":200,"bytes":bytes,"body":body});
            }
            _ => "invalid_content",
        },
    };
    json!({"kind":kind,"status":200,"bytes":bytes})
}

#[tauri::command]
pub async fn market_cache_load() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let _guard = FILE_LOCK.lock().map_err(|_| "缓存锁异常")?;
        let dir = cache_dir()?;
        Ok(load_from_dir(&dir))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn market_cache_save(
    metadata: Option<Value>,
    estimates: Option<Value>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = FILE_LOCK.lock().map_err(|_| "缓存锁异常")?;
        let dir = cache_dir()?;
        save_to_dir(&dir, metadata.as_ref(), estimates.as_ref())?;
        Ok(json!({"ok": true, "savedAt": now_ms()}))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn market_fetch_batch(source: String, date: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (url, limit, timeout) = allowlisted_url(&source, date.as_deref())?;
        if source == "ducats" {
            use aaframe_market_public::Error;
            let fetched_at=now_ms();
            let result=crate::market::public()?.ducats();
            return Ok(match result {
                Ok(doc)=>json!({"ok":true,"status":200,"body":doc.to_string(),"source":source,"date":date,"fetchedAt":fetched_at}),
                Err(Error::RateLimited{status,retry_after})=>json!({"ok":false,"status":status,
                    "kind":if status==509 {"bandwidth_limited"}else{"rate_limited"},
                    "retryAfterSec":retry_after.as_secs().max(1),"error":format!("HTTP {status}"),"fetchedAt":fetched_at}),
                Err(Error::Http(status))=>json!({"ok":false,"status":status,
                    "kind":match status{404=>"not_found",500..=599=>"server_error",_=>"http_error"},
                    "error":format!("HTTP {status}"),"fetchedAt":fetched_at}),
                Err(Error::InvalidResponse)=>json!({"ok":false,"status":200,"kind":"invalid_content","error":"返回内容异常（非 JSON）","fetchedAt":fetched_at}),
                Err(_)=>json!({"ok":false,"status":0,"kind":"network_error","error":"网络连接失败或超时","fetchedAt":fetched_at}),
            });
        }
        let started = std::time::Instant::now();
        let mut result = fetch_archive(&url, limit, timeout);
        let elapsed = started.elapsed().as_millis() as u64;
        let code = result["kind"].as_str().unwrap_or("unknown");
        // Only the validated date, fixed codes and numeric diagnostics reach the log.
        crate::trace(&format!(
            "market relics_run date={} code={} http={} elapsed_ms={} bytes={}",
            date.as_deref().unwrap_or_default(), code, result["status"], elapsed,
            result["bytes"].as_u64().unwrap_or(0)
        ));
        result["ok"] = json!(code == "ok");
        result["source"] = json!(source);
        result["date"] = json!(date);
        result["elapsedMs"] = json!(elapsed);
        result["fetchedAt"] = json!(now_ms());
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_errors_distinguish_tls_dns_and_connectivity() {
        use ureq::ErrorKind::*;
        assert_eq!(transport_code(UnknownScheme, ""), "tls_config");
        assert_eq!(transport_code(Dns, ""), "dns_error");
        assert_eq!(transport_code(ConnectionFailed, "native_tls connect failed"), "tls_error");
        assert_eq!(transport_code(ConnectionFailed, "refused"), "connect_error");
        assert_eq!(transport_code(Io, "native_tls handshake timed out"), "timeout");
    }

    #[test]
    fn allowlist_rejects_arbitrary_sources_and_bad_dates() {
        assert!(allowlisted_url("relics_run", Some("2026-12-25")).is_ok());
        assert!(allowlisted_url("relics_run", Some("../etc/passwd")).is_err());
        assert!(allowlisted_url("relics_run", Some("2026-12-2")).is_err());
        assert!(allowlisted_url("relics_run", None).is_err());
        assert!(allowlisted_url("ducats", None).is_ok());
        assert!(allowlisted_url("wfinfo", None).is_err());
        assert!(allowlisted_url("https://evil.example/data.json", None).is_err());
    }

    #[test]
    fn atomic_save_and_load_roundtrip_and_corruption_detection() {
        let dir = env::temp_dir().join(format!("aa-market-cache-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&dir);
        let empty = load_from_dir(&dir);
        assert_eq!(empty["ok"], true);
        assert_eq!(empty["corrupted"], false);

        let meta = json!({"relicsRun": {"observedDate": "2026-12-25", "itemCount": 2}});
        let est = json!({"items": {"id1|0|": {"price": 8, "source": "relics_run"}}});
        save_to_dir(&dir, Some(&meta), Some(&est)).unwrap();

        let loaded = load_from_dir(&dir);
        assert_eq!(loaded["ok"], true);
        assert_eq!(
            loaded["metadata"]["relicsRun"]["observedDate"],
            "2026-12-25"
        );
        assert_eq!(loaded["estimates"]["items"]["id1|0|"]["price"], 8);

        fs::write(dir.join("estimates-v1.json"), b"{broken json").unwrap();
        let corrupt = load_from_dir(&dir);
        assert_eq!(corrupt["ok"], false);
        assert_eq!(corrupt["corrupted"], true);
        let _ = fs::remove_dir_all(&dir);
    }
}
