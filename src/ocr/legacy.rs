//! Explicit developer-only comparison with the v0.2.21 service. Never automatic fallback.
use serde_json::{json, Value};
use std::{
    env, fs,
    os::windows::process::CommandExt,
    path::PathBuf,
    process::Command,
    time::{Duration, Instant},
};
pub(super) fn root() -> PathBuf {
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
pub(super) fn ocr_port(restart: bool) -> Result<u16, String> {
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
pub(super) fn model_health(restart: bool) -> Result<Value, String> {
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

pub(super) fn process(
    path: &std::path::Path,
    kind: &str,
    deadline: Instant,
) -> Result<Value, String> {
    let port = ocr_port(false)?;
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        return Err("deadline".into());
    }
    ureq::post(&format!("http://127.0.0.1:{port}/process-{kind}"))
        .timeout(remaining)
        .send_json(json!({"path":path}))
        .map_err(|e| match e {
            ureq::Error::Status(code, _) => format!("ocr_http_{code}"),
            _ => "ocr_transport_error".into(),
        })?
        .into_json()
        .map_err(|_| "ocr_invalid_json".into())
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
