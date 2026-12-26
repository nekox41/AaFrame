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

mod capture;
mod realtime;
mod selection;
fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn trace(event: &str) {
    use std::io::Write;
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let Ok(_guard) = LOCK.lock() else { return };
    let Some(base) = env::var_os("LOCALAPPDATA") else {
        return;
    };
    let dir = PathBuf::from(base).join("AaWarframe");
    let _ = fs::create_dir_all(&dir);
    let path = dir.join("app.log");
    if path.metadata().is_ok_and(|m| m.len() > 2097152) {
        let _ = fs::rename(&path, dir.join("app.previous.log"));
    }
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let ms = now_ms();
        let s = ms / 1000;
        let _ = writeln!(
            file,
            "{} {:02}:{:02}:{:02}.{:03}Z pid={} {}",
            ms,
            s / 3600 % 24,
            s / 60 % 60,
            s % 60,
            ms % 1000,
            std::process::id(),
            event
        );
    }
}
#[tauri::command]
fn reward_status(state: String) {
    if state == "enabled" || state == "disabled" {
        if state == "disabled" {
            selection::close();
        }
        AUTO.store(state == "enabled", std::sync::atomic::Ordering::Relaxed);
    }
    if matches!(
        state.as_str(),
        "enabled"
            | "disabled"
            | "skipped_disabled"
            | "received"
            | "duplicate"
            | "rendered"
            | "history_failed"
            | "overlay_failed"
    ) {
        trace(&format!("ui {state}"))
    }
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
            let port = ocr_port(false).map_err(|_| "model_unavailable")?;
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
            let doc: Value = ureq::post(&format!("http://127.0.0.1:{port}/process-{kind}"))
                .timeout(if retry {
                    remaining.min(Duration::from_secs(3))
                } else {
                    remaining
                })
                .send_json(json!({"path":shot.0}))
                .map_err(|e| match e {
                    ureq::Error::Status(code, _) => format!("ocr_http_{code}"),
                    _ => "ocr_transport_error".into(),
                })?
                .into_json()
                .map_err(|_| "ocr_invalid_json")?;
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
        "ocr/aa_worker.py",
        ".tools/python313-portable/python.exe",
        "aa-ocr-server.js",
    ] {
        if !dir.join(file).is_file() {
            return Err(format!("缺少 {file}，请重新打包 OCR 运行环境"));
        }
    }
    let node = dir.join("node.exe");
    let mut child = Command::new(if node.is_file() { node } else { "node".into() })
        .creation_flags(0x08000000)
        .current_dir(&dir)
        .arg("aa-ocr-server.js")
        .arg(dir.join("alecaframe-zh-cn-items.js"))
        .arg(dir.join("Invoke-AlecaFrame-RelicChineseOcr.ps1"))
        .arg(env::temp_dir().join("aa-warframe").join(&pid))
        .arg(dir.join("Capture-AlecaFrame-WarframeScreen.ps1"))
        .arg(dir.join(".tools/python313-portable/python.exe"))
        .arg(dir.join("ocr/aa_worker.py"))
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
async fn recognize(path: String, kind: String, trigger: Option<u64>) -> Result<Value, String> {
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
            let body = json!({"path":path});
            let port = ocr_port(false)?;
            ureq::post(&format!("http://127.0.0.1:{port}/process-{kind}"))
                .timeout(Duration::from_secs(20))
                .send_json(body)
                .map_err(|e| e.to_string())?
                .into_json()
                .map_err(|e| e.to_string())?
        };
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
fn reward_line(bytes: &[u8]) -> bool {
    bytes.split(|b| *b == b'\n').any(|line| {
        let line = String::from_utf8_lossy(line);
        line.contains("ProjectionRewardChoice") && line.contains("Got rewards")
    })
}
#[test]
fn detect_reward_event() {
    assert!(reward_line(
        b"Script [Info]: ProjectionRewardChoice.lua: Got rewards\r\n"
    ));
    assert!(!reward_line(
        b"ProjectionRewardChoice.lua: open\nOther: Got rewards"
    ));
}
#[derive(Debug, PartialEq)]
enum RewardEvent {
    Open,
    Close,
}

fn reward_events(bytes: &[u8]) -> impl Iterator<Item = RewardEvent> + '_ {
    bytes.split(|b| *b == b'\n').filter_map(|line| {
        if selection::ended(line) {
            Some(RewardEvent::Close)
        } else if reward_line(line) {
            Some(RewardEvent::Open)
        } else {
            None
        }
    })
}

#[test]
fn reward_events_follow_log_order() {
    use RewardEvent::*;
    let open = "ProjectionRewardChoice.lua: Got rewards";
    let close = "Relic timer closed";
    for (batch, expected) in [
        (format!("{close}\r\nother\n{open}"), [Close, Open]),
        (format!("{open}\n{close}"), [Open, Close]),
    ] {
        assert_eq!(reward_events(batch.as_bytes()).collect::<Vec<_>>(), expected);
    }
}

static AUTO: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static LAST_HIT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
fn monitor_cards(app: tauri::AppHandle) {
    use std::sync::atomic::Ordering::Relaxed;
    loop {
        std::thread::sleep(Duration::from_millis(1800));
        if !AUTO.load(Relaxed) || now_ms().saturating_sub(LAST_HIT.load(Relaxed)) < 18000 {
            continue;
        }
        if capture::probe() && AUTO.load(Relaxed) {
            trace("visual_card_bars");
            let t = now_ms();
            selection::begin(t);
            let _ = app.emit("reward", t);
            std::thread::sleep(Duration::from_secs(9));
        }
    }
}
mod prices;
mod market;
mod market_cache;
fn watch(app: tauri::AppHandle) {
    let path =
        PathBuf::from(env::var_os("LOCALAPPDATA").unwrap_or_default()).join("Warframe/EE.log");
    trace(concat!("watch_start v", env!("CARGO_PKG_VERSION")));
    let mut pos = None;
    let mut missing = false;
    let mut tail = Vec::new();
    loop {
        std::thread::sleep(Duration::from_millis(250));
        let Ok(mut file) = fs::File::open(&path) else {
            if !missing {
                trace("ee_unavailable");
                missing = true;
            }
            pos = None;
            tail.clear();
            continue;
        };
        let Ok(end) = file.seek(SeekFrom::End(0)) else {
            continue;
        };
        if pos.is_none() {
            trace("ee_open");
            missing = false;
        }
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
            for event in reward_events(&tail[..i]) {
                match event {
                    RewardEvent::Close => selection::close(),
                    RewardEvent::Open => {
                        trace("ee_got_rewards");
                        let t = now_ms();
                        if t.saturating_sub(LAST_HIT.load(std::sync::atomic::Ordering::Relaxed)) >= 18000 {
                            selection::begin(t);
                            if app.emit("reward", t).is_err() {
                                trace("emit_failed");
                            }
                        }
                    }
                }
            }
            tail.drain(..=i);
        }
        if tail.len() > 65536 {
            tail.clear()
        }
    }
}
static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
#[tauri::command]
fn refresh_overlay(app: tauri::AppHandle, id: u64, labels: Vec<Value>) -> Result<(), String> {
    if id != GENERATION.load(std::sync::atomic::Ordering::SeqCst) {
        return Ok(());
    }
    let win = app.get_webview_window("rewards").ok_or("奖励窗口不可用")?;
    if win.is_visible().unwrap_or(false) {
        win.emit("cards", json!({"id":id,"labels":labels,"refresh":true}))
            .map_err(|e| e.to_string())?
    }
    Ok(())
}
#[tauri::command]
fn overlay(app: tauri::AppHandle, labels: Vec<Value>) -> Result<u64, String> {
    use std::sync::atomic::Ordering;
    let win = app.get_webview_window("rewards").ok_or("奖励窗口不可用")?;
    let id = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    capture::place_overlay(&win, labels.len());
    win.set_ignore_cursor_events(true)
        .map_err(|e| e.to_string())?;
    win.emit("cards", json!({"id":id,"labels":labels}))
        .map_err(|e| e.to_string())?;
    win.show().map_err(|e| e.to_string())?;
    trace("overlay_shown");
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(12));
        if GENERATION.load(Ordering::SeqCst) == id {
            let _ = win.hide();
        }
    });
    Ok(id)
}
use std::sync::atomic::{AtomicBool, Ordering};
static QUITTING: AtomicBool = AtomicBool::new(false);

fn restore_main(app: &tauri::AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

#[tauri::command]
fn send_notification(window: tauri::Window, title: String, body: String) -> Result<(), String> {
    use windows::{core::HSTRING, Data::Xml::Dom::XmlDocument, UI::Notifications::*};
    if window.label() != "main" || title.is_empty() || title.len()>300 || body.len()>2000 {
        return Err("通知内容无效".into());
    }
    // The portable build has no installer to register its notification sender.
    static REGISTERED: std::sync::OnceLock<()> = std::sync::OnceLock::new();
    if REGISTERED.get().is_none() {
        let system = env::var_os("SystemRoot").ok_or("缺少系统目录")?;
        let status = Command::new(PathBuf::from(system).join("System32/reg.exe"))
            .args(["add", r"HKCU\Software\Classes\AppUserModelId\com.nekox41.aa",
                "/v", "DisplayName", "/t", "REG_SZ", "/d", "Aa的WF助手", "/f"])
            .creation_flags(0x08000000)
            .output().map_err(|_| "无法注册通知来源")?;
        if !status.status.success() { return Err("无法注册通知来源".into()); }
        let _ = REGISTERED.set(());
    }
    let escape = |s: String| s.replace('&',"&amp;").replace('<',"&lt;").replace('>',"&gt;");
    let xml=format!("<toast><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual></toast>",escape(title),escape(body));
    let show=|| -> windows::core::Result<()> {
        let doc=XmlDocument::new()?;
        doc.LoadXml(&HSTRING::from(xml))?;
        let notifier=ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from("com.nekox41.aa"))?;
        notifier.Show(&ToastNotification::CreateToastNotification(&doc)?)
    };
    show().map_err(|_|"系统通知不可用，请检查 Windows 通知设置".into())
}

fn main() {
    use tauri::{menu::{Menu,MenuItem},tray::{TrayIconBuilder,TrayIconEvent,MouseButton,MouseButtonState}};
    tauri::Builder::default()
        .on_window_event(|window, event| {
            if window.label() == "main" && !QUITTING.load(Ordering::SeqCst) {
                if let tauri::WindowEvent::CloseRequested {api,..}=event {
                    api.prevent_close();
                    let _=window.hide();
                }
            }
        })
        .setup(|app| {
            let show=MenuItem::with_id(app,"show","显示主窗口",true,None::<&str>)?;
            let quit=MenuItem::with_id(app,"quit","退出",true,None::<&str>)?;
            let menu=Menu::with_items(app,&[&show,&quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().ok_or("缺少应用图标")?.clone())
                .tooltip("Aa的WF助手").menu(&menu).show_menu_on_left_click(false)
                .on_menu_event(|app,e| match e.id.as_ref() {
                    "show"=>restore_main(app),
                    "quit"=>{
                        QUITTING.store(true,Ordering::SeqCst);
                        if let Some(w)=app.get_webview_window("rewards"){let _=w.hide();}
                        app.exit(0);
                    },
                    _=>()
                })
                .on_tray_icon_event(|tray,e| {
                    if matches!(e,TrayIconEvent::Click{button:MouseButton::Left,button_state:MouseButtonState::Up,..}
                        |TrayIconEvent::DoubleClick{button:MouseButton::Left,..}) {
                        restore_main(tray.app_handle());
                    }
                }).build(app)?;
            let clock=app.handle().clone();
            std::thread::spawn(move || while !QUITTING.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_secs(5));
                let _=clock.emit("background-tick",());
            });
            let handle = app.handle().clone();
            let live = handle.clone();
            std::thread::spawn(move || realtime::run(live));
            let visual = handle.clone();
            std::thread::spawn(move || monitor_cards(visual));
            std::thread::spawn(move || watch(handle));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            send_notification,
            refresh_overlay,
            prices::wm_price,
            market::wm_account,
            market_cache::market_cache_load,
            market_cache::market_cache_save,
            market_cache::market_fetch_batch,
            selection::selection,
            reward_status,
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
        Ok(json!({"ActiveMissions":w["ActiveMissions"],"VoidStorms":w["VoidStorms"],"Conquests":w["Conquests"],"Time":w["Time"],"SyndicateMissions":selected,"EndlessXpSchedule":w["EndlessXpSchedule"]}))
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
