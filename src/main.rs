#![windows_subsystem = "windows"]
mod game_memory;
mod inventory;
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{Read, Seek, SeekFrom},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::Command,
    time::Duration,
};
use tauri::{Emitter, Manager};

fn root() -> PathBuf {
    env::var_os("AA_OCR_ROOT")
        .map(PathBuf::from)
        .or_else(|| {
            env::current_exe()
                .ok()?
                .parent()
                .map(|d| d.join("runtime"))
                .filter(|d| d.is_dir())
        })
        .unwrap_or_else(|| "D:/Codes/AlecaFrame_ZH".into())
}
fn worker() -> Result<(u16, std::process::Child), String> {
    let dir = root();
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .and_then(|s| s.local_addr())
        .map_err(|e| e.to_string())?
        .port();
    let pid = std::process::id().to_string();
    for file in [
        "ocr/models/manifest.json",
        "ocr/models/det.onnx",
        "ocr/models/rec.onnx",
        "ocr/models/keys.txt",
        "ocr/worker.py",
        ".tools/python313-portable/python.exe",
        "alecaframe-relic-ocr-server.js",
    ] {
        if !dir.join(file).is_file() {
            return Err(format!("缺少 {file}，请重新打包 OCR 运行环境"));
        }
    }
    let node = dir.join("node.exe");
    let mut child = Command::new(if node.is_file() { node } else { "node".into() })
        .creation_flags(0x08000000)
        .current_dir(&dir)
        .arg("alecaframe-relic-ocr-server.js")
        .arg(dir.join("alecaframe-zh-cn-items.js"))
        .arg(dir.join("Invoke-AlecaFrame-RelicChineseOcr.ps1"))
        .arg(env::temp_dir().join("aa-warframe").join(&pid))
        .arg(dir.join("Capture-AlecaFrame-WarframeScreen.ps1"))
        .arg(dir.join(".tools/python313-portable/python.exe"))
        .arg(dir.join("ocr/worker.py"))
        .arg(port.to_string())
        .arg(pid)
        .spawn()
        .map_err(|e| format!("OCR 启动失败 {e}"))?;
    for _ in 0..100 {
        if child.try_wait().map_err(|e| e.to_string())?.is_some() {
            return Err("OCR 已退出，请检查依赖".into());
        }
        if std::net::TcpStream::connect(std::net::SocketAddr::from(([127, 0, 0, 1], port))).is_ok()
        {
            return Ok((port, child));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
    Err("OCR 启动超时".into())
}
fn ocr_port(restart: bool) -> Result<u16, String> {
    static SERVICE: std::sync::Mutex<Option<(u16, std::process::Child)>> =
        std::sync::Mutex::new(None);
    let mut service = SERVICE.lock().map_err(|_| "模型服务锁异常")?;
    if let Some((port, child)) = service.as_mut() {
        if child.try_wait().map_err(|e| e.to_string())?.is_none() {
            if !restart {
                return Ok(*port);
            }
            child.kill().map_err(|e| e.to_string())?;
            let _ = child.wait();
        }
    }
    *service = None;
    let pair = worker()?;
    let port = pair.0;
    *service = Some(pair);
    Ok(port)
}
fn model_health(restart: bool) -> Result<Value, String> {
    let port = ocr_port(restart)?;
    let health: Value = ureq::get(&format!("http://127.0.0.1:{port}/health"))
        .timeout(Duration::from_secs(3))
        .call()
        .map_err(|e| e.to_string())?
        .into_json()
        .map_err(|e| e.to_string())?;
    let manifest: Value = serde_json::from_slice(
        &fs::read(root().join("ocr/models/manifest.json")).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(json!({"model":manifest["architecture"],"worker":health["worker"]}))
}
#[tauri::command]
async fn model_status(restart: bool) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || model_health(restart))
        .await
        .map_err(|e| e.to_string())?
}
#[test]
#[ignore]
fn local_model() {
    for _ in 0..60 {
        let health = model_health(false).unwrap();
        if health["worker"]["state"] == "ready" {
            println!("{}", health);
            let port = ocr_port(false).unwrap();
            let response: Value = ureq::post(&format!("http://127.0.0.1:{port}/process-reward"))
                .timeout(Duration::from_secs(30))
                .send_json(json!({"path":env::var("AA_TEST_SCREEN").unwrap()}))
                .unwrap()
                .into_json()
                .unwrap();
            println!("{} {}", response["replacements"], response["reason"]);
            assert_eq!(response["rewardReady"], true);
            let new_port = ocr_port(true).unwrap();
            for _ in 0..60 {
                let next = model_health(false).unwrap();
                if next["worker"]["state"] == "ready" {
                    assert_eq!(ocr_port(false).unwrap(), new_port);
                    assert_ne!(next["worker"]["pid"], health["worker"]["pid"]);
                    return;
                }
                std::thread::sleep(Duration::from_millis(250))
            }
            panic!("Model reload failed");
        }
        std::thread::sleep(Duration::from_millis(250))
    }
    panic!("Model did not become ready")
}
#[tauri::command]
async fn recognize(path: String, kind: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !matches!(kind.as_str(), "reward" | "refinement" | "riven") {
            return Err("未知模式".into());
        }
        let body = if path.is_empty() {
            json!({"foreground":true})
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
            json!({"path":path})
        };
        let port = ocr_port(false)?;
        let mut result: Value = ureq::post(&format!("http://127.0.0.1:{port}/process-{kind}"))
            .timeout(Duration::from_secs(20))
            .send_json(body)
            .map_err(|e| e.to_string())?
            .into_json()
            .map_err(|e| e.to_string())?;
        if result["success"] == false {
            return Err(result["reason"]
                .as_str()
                .unwrap_or("未识别，请确认游戏位于前台")
                .into());
        }
        if let Some(names) = result["replacements"].as_array() {
            let dict = fs::read(root().join("item-translations.normalized.runtime.json"))
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Vec<(String, String)>>(&bytes).ok())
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
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}
fn watch(app: tauri::AppHandle) {
    let path =
        PathBuf::from(env::var_os("LOCALAPPDATA").unwrap_or_default()).join("Warframe/EE.log");
    let mut pos = None;
    let mut tail = Vec::new();
    loop {
        std::thread::sleep(Duration::from_millis(250));
        let Ok(mut file) = fs::File::open(&path) else {
            pos = None;
            tail.clear();
            continue;
        };
        let Ok(end) = file.seek(SeekFrom::End(0)) else {
            continue;
        };
        let start = pos.unwrap_or(end);
        if end < start {
            tail.clear()
        }
        if file
            .seek(SeekFrom::Start(if end < start { 0 } else { start }))
            .is_err()
        {
            continue;
        }
        let Ok(n) = file.take(1048576).read_to_end(&mut tail) else {
            tail.clear();
            continue;
        };
        pos = Some(if end < start {
            n as u64
        } else {
            start + n as u64
        });
        if let Some(i) = tail.iter().rposition(|b| *b == 10) {
            if String::from_utf8_lossy(&tail[..i]).contains("Got rewards") {
                let _ = app.emit("reward", ());
            }
            tail.drain(..=i);
        }
        if tail.len() > 65536 {
            tail.clear()
        }
    }
}
#[tauri::command]
fn overlay(app: tauri::AppHandle, labels: Vec<String>) -> Result<(), String> {
    static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    use std::sync::atomic::Ordering;
    let win = app.get_webview_window("rewards").ok_or("奖励窗口不可用")?;
    let id = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    win.set_ignore_cursor_events(true)
        .map_err(|e| e.to_string())?;
    win.emit("cards", labels).map_err(|e| e.to_string())?;
    win.show().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(12));
        if GENERATION.load(Ordering::SeqCst) == id {
            let _ = win.hide();
        }
    });
    Ok(())
}
fn main() {
    tauri::Builder::default()
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0)
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || watch(handle));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            recognize,
            model_status,
            overlay,
            world_state,
            arbitration_schedule,
            inventory::inventory
        ])
        .run(tauri::generate_context!())
        .expect("Tauri");
}
/// Fetch only the public PC feed. Do not use a user supplied URL or curl config.
#[tauri::command]
async fn world_state() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let curl = PathBuf::from(env::var_os("SystemRoot").ok_or("缺少系统目录")?)
            .join("System32/curl.exe");
        let response = Command::new(curl)
            .creation_flags(0x08000000)
            .args(["-q","--fail","--silent","--max-time","15","--max-filesize","5000000",
                "https://api.warframe.com/cdn/worldState.php"])
            .output().map_err(|_| "无法启动 Windows curl")?;
        if !response.status.success() {return Err("世界状态服务暂时无法连接".to_string());}
        let w: Value = serde_json::from_slice(&response.stdout).map_err(|_|"世界状态解析失败")?;
        let missions=w["SyndicateMissions"].as_array().ok_or("未获取到赏金列表")?;
        let selected:Vec<_>=missions.iter().filter(|m|matches!(m["Tag"].as_str(), Some("CetusSyndicate"|"SolarisSyndicate"|"EntratiSyndicate"|"HexSyndicate"|"ZarimanSyndicate"|"TauFornaxSyndicate"|"EntratiLabSyndicate"))).collect();
        Ok(json!({"Conquests":w["Conquests"],"Time":w["Time"],"SyndicateMissions":selected,"EndlessXpSchedule":w["EndlessXpSchedule"]}))
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
async fn arbitration_schedule(page: Option<u8>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let curl = PathBuf::from(env::var_os("SystemRoot").ok_or("缺少系统目录")?)
            .join("System32/curl.exe");
        let response = Command::new(curl)
            .creation_flags(0x08000000)
            .args([
                "-q",
                "--fail",
                "--silent",
                "--compressed",
                "--max-time",
                "45",
                "--max-filesize",
                "5000000",
                match page {
                    None => "https://browse.wf/arbys.txt",
                    Some(1) => "https://arbi.wf.wiki/api/leaderboard?board=overall&page=1",
                    Some(2) => "https://arbi.wf.wiki/api/leaderboard?board=overall&page=2",
                    _ => return Err("无效页码".into()),
                },
            ])
            .output()
            .map_err(|_| "无法启动网络请求")?;
        if !response.status.success() || response.stdout.len() > 5_000_000 {
            return Err("获取仲裁排期失败".into());
        }
        String::from_utf8(response.stdout).map_err(|_| "排期格式异常".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
