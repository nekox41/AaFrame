use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    process::{Child, Command, Stdio},
    sync::Mutex,
};
static WORKER: Mutex<Option<Child>> = Mutex::new(None);

fn start() -> Result<Child, String> {
    let dir = std::env::current_exe()
        .map_err(|_| "无法定位运行时")?
        .parent()
        .ok_or("运行目录无效")?
        .join("runtime");
    Command::new(dir.join("node.exe"))
        .arg(dir.join("wm-worker.cjs"))
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .env_remove("NODE_TLS_REJECT_UNAUTHORIZED")
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动 WM 服务".into())
}
fn exchange(child: &mut Child, input: &Value) -> std::io::Result<Value> {
    let stdin = child.stdin.as_mut().unwrap();
    writeln!(stdin, "{}", input)?;
    let mut line = String::new();
    BufReader::new(child.stdout.as_mut().unwrap()).read_line(&mut line)?;
    Ok(serde_json::from_str(&line)?)
}
#[tauri::command]
pub async fn wm_account(
    window: tauri::Window,
    action: String,
    email: Option<String>,
    password: Option<String>,
    slug: Option<String>,
    change: Option<Value>,
    force: Option<bool>,
    pause: Option<bool>,
) -> Result<Value, String> {
    if window.label() != "main"
        || !matches!(
            action.as_str(),
            "login"
                | "logout"
                | "orders"
                | "state"
                | "online"
                | "ingame"
                | "invisible"
                | "restore"
                | "feed"
                | "recent"
                | "book"
                | "history"
                | "pin" | "edit"
                | "delete" | "rivenItems" | "rivenAttrs" | "rivenSearch" | "rivenMine"
                | "rivenCreate" | "rivenUpdate" | "rivenClose"
        )
    {
        return Err("请求无效".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut worker = WORKER.lock().map_err(|_| "WM 服务忙")?;
        if worker.is_none() {
            *worker = Some(start()?);
        }
        if matches!(
            action.as_str(),
            "login" | "orders" | "recent" | "book" | "history" | "pin" | "edit" | "delete" | "rivenItems" | "rivenAttrs" | "rivenSearch" | "rivenMine"
                | "rivenCreate" | "rivenUpdate" | "rivenClose"
        ) {
            crate::prices::wait_wm()?;
        }
        let input =
            json!({"action":action,"email":email,"password":password,"slug":slug,"change":change,"force":force,"pause":pause});
        let result = exchange(worker.as_mut().unwrap(), &input);
        if result.is_err() {
            if let Some(mut child) = worker.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
            return Ok(json!({"connected":false,"error":"WM 服务已断开，请重新登录"}));
        }
        result.map_err(|_| "WM 服务异常".to_string())
    })
    .await
    .map_err(|_| "WM 服务异常".to_string())?
}
