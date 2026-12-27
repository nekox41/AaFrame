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
mod ocr;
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
pub(crate) static QUITTING: AtomicBool = AtomicBool::new(false);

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
            ocr::recognize,
            ocr::model_status,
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
