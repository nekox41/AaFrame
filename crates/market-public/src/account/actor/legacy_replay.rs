//! Exact oracle replay of legacy private command ordering. All HTTP/WS addresses
//! are random local listeners, vault is replaced by a synthetic in-memory Store.
//! No production Tauri, real DPAPI file, credentials, network or game involved.
use super::*;
use crate::{
    account::{vault::Store, wire, Secret},
    PublicMarket, Request,
};
use std::{
    collections::VecDeque,
    io::{BufRead, BufReader, Read, Write},
    net::{Shutdown, TcpListener, TcpStream},
    sync::atomic::{AtomicBool, AtomicUsize, Ordering},
};
use tungstenite::{
    accept_hdr,
    handshake::server::{Request as WsRequest, Response},
    http::HeaderValue,
    Message,
};

const TOKEN: &str = "TEST_ONLY_SYNTHETIC_TOKEN";
const PASSWORD: &str = "SYNTHETIC_PASSWORD";
const ORACLE: &str =
    include_str!("../../../../../tests/fixtures/market-private-oracle/private-legacy.json");

#[derive(Clone, Default)]
struct Memory(Arc<Mutex<Option<(String, String, String)>>>);
impl Store for Memory {
    fn load(&self) -> Result<Option<Secret>, Error> {
        self.0
            .lock()
            .unwrap()
            .clone()
            .map(|(t, u, p)| Secret::new(t, u, p))
            .transpose()
    }
    fn save(&self, s: &Secret) -> Result<(), Error> {
        *self.0.lock().unwrap() = Some((s.token.to_string(), s.user.clone(), s.platform.clone()));
        Ok(())
    }
    fn clear(&self) -> Result<(), Error> {
        *self.0.lock().unwrap() = None;
        Ok(())
    }
}

struct Recorder(Mutex<Vec<String>>);
static LOG: Recorder = Recorder(Mutex::new(Vec::new()));
impl log::Log for Recorder {
    fn enabled(&self, _: &log::Metadata<'_>) -> bool {
        true
    }
    fn log(&self, r: &log::Record<'_>) {
        // In-memory only; never print dependency logs. Limit retained test data.
        if let Ok(mut logs) = self.0.lock() {
            if logs.len() < 1024 {
                logs.push(r.args().to_string())
            }
        }
    }
    fn flush(&self) {}
}

fn bounded_mock_io(socket: &TcpStream, timeout: Duration) {
    // Windows accepted sockets can inherit the nonblocking listener mode.
    // Timeout configuration alone does not clear that mode; the test server
    // must explicitly enter blocking I/O before reading the client's first byte.
    socket
        .set_nonblocking(false)
        .expect("mock stream blocking mode");
    socket
        .set_read_timeout(Some(timeout))
        .expect("mock stream read deadline");
    socket
        .set_write_timeout(Some(timeout))
        .expect("mock stream write deadline");
}

fn verify_http(mut socket: TcpStream, want: Value) {
    bounded_mock_io(&socket, Duration::from_secs(3));
    let mut reader = BufReader::new(&socket);
    let mut line = String::new();
    reader.read_line(&mut line).unwrap();
    let method = want["method"].as_str().unwrap_or("GET");
    let path = want["path"].as_str().unwrap();
    assert!(
        line.starts_with(&format!("{method} {path} HTTP/")),
        "unexpected synthetic HTTP method/path"
    );
    let mut headers = std::collections::HashMap::new();
    loop {
        line.clear();
        if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
            break;
        }
        let (k, v) = line.split_once(':').unwrap();
        headers.insert(k.to_ascii_lowercase(), v.trim().to_owned());
    }
    assert_eq!(
        headers.get("authorization").map(String::as_str),
        want["auth"].as_str(),
        "wrong synthetic authorization scheme"
    );
    assert_eq!(headers.get("platform").map(String::as_str), Some("pc"));
    assert_eq!(headers.get("language").map(String::as_str), Some("en"));
    assert_eq!(headers.get("auth_type").map(String::as_str), Some("header"));
    let len = headers
        .get("content-length")
        .map(|x| x.parse().unwrap())
        .unwrap_or(0);
    let mut bytes = vec![0; len];
    reader.read_exact(&mut bytes).unwrap();
    if let Some(body) = want.get("body") {
        assert_eq!(
            serde_json::from_slice::<Value>(&bytes).unwrap(),
            *body,
            "synthetic HTTP payload mismatch"
        );
    } else {
        assert!(bytes.is_empty(), "unexpected synthetic HTTP request body")
    }
    let status = want["status"].as_u64().unwrap();
    let response = want["response"].to_string();
    let extra = want["fresh"]
        .as_str()
        .map(|v| format!("Authorization: {v}\r\n"))
        .unwrap_or_default()
        + &want["retry"]
            .as_str()
            .map(|v| format!("Retry-After: {v}\r\n"))
            .unwrap_or_default();
    write!(socket,"HTTP/1.1 {status} Mock\r\nContent-Length: {}\r\nConnection: close\r\n{extra}\r\n{response}",response.len()).unwrap();
}

struct HttpFixture {
    base: String,
    count: Arc<AtomicUsize>,
    stop: Arc<AtomicBool>,
    worker: Option<thread::JoinHandle<()>>,
}
impl HttpFixture {
    fn new(expected: Vec<Value>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        listener.set_nonblocking(true).unwrap();
        let count = Arc::new(AtomicUsize::new(0));
        let stop = Arc::new(AtomicBool::new(false));
        let (c, s) = (count.clone(), stop.clone());
        let worker = thread::spawn(move || {
            let mut expected = VecDeque::from(expected);
            while !s.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((socket, _)) => {
                        let want = expected.pop_front().expect("unexpected mock HTTP request");
                        c.fetch_add(1, Ordering::SeqCst);
                        verify_http(socket, want);
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(1))
                    }
                    Err(e) => panic!("mock HTTP accept: {e}"),
                }
            }
            assert!(
                expected.is_empty(),
                "unexercised HTTP oracle cases: {}",
                expected.len()
            );
        });
        Self {
            base,
            count,
            stop,
            worker: Some(worker),
        }
    }
    fn requests(&self) -> usize {
        self.count.load(Ordering::SeqCst)
    }
    fn finish(mut self) {
        self.stop.store(true, Ordering::SeqCst);
        self.worker.take().unwrap().join().unwrap();
    }
}
impl Drop for HttpFixture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(w) = self.worker.take() {
            let _ = w.join();
        }
    }
}

fn accept(listener: &TcpListener) -> tungstenite::WebSocket<TcpStream> {
    let (s, _) = listener.accept().unwrap();
    bounded_mock_io(&s, Duration::from_secs(8));
    let mut ws = accept_hdr(s, |req: &WsRequest, mut r: Response| {
        assert_eq!(req.uri().path(), "/socket");
        assert_eq!(req.headers()["sec-websocket-protocol"], "wfm");
        assert!(!req.headers().contains_key("authorization"));
        r.headers_mut()
            .insert("sec-websocket-protocol", HeaderValue::from_static("wfm"));
        Ok(r)
    })
    .unwrap();
    let auth: Value = serde_json::from_str(ws.read().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(auth["route"], "@wfm|cmd/auth/signIn");
    assert_eq!(auth["payload"]["token"], TOKEN);
    assert!(auth["id"].as_str().is_some_and(|id| !id.is_empty()));
    send(
        &mut ws,
        json!({"route":"@wfm|event/status/set","payload":{"status":"online"}}),
    );
    ws
}
fn send(ws: &mut tungstenite::WebSocket<TcpStream>, msg: Value) {
    ws.send(Message::Text(msg.to_string().into())).unwrap();
}
fn must_close(ws: &mut tungstenite::WebSocket<TcpStream>) {
    match ws.read() {
        Ok(Message::Close(_))
        | Err(tungstenite::Error::ConnectionClosed)
        | Err(tungstenite::Error::AlreadyClosed)
        | Err(tungstenite::Error::Protocol(
            tungstenite::error::ProtocolError::ResetWithoutClosingHandshake,
        )) => {}
        Err(tungstenite::Error::Io(e))
            if matches!(
                e.kind(),
                std::io::ErrorKind::ConnectionReset
                    | std::io::ErrorKind::ConnectionAborted
                    | std::io::ErrorKind::UnexpectedEof
                    | std::io::ErrorKind::BrokenPipe
            ) => {}
        other => panic!("expected peer closure, not silence: {other:?}"),
    }
}
fn wait_status(actor: &Actor, status: &str) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while actor.state()["status"] != status {
        assert!(
            Instant::now() < deadline,
            "background presence never reached {status}"
        );
        thread::sleep(Duration::from_millis(20))
    }
}
fn invoke(actor: &Actor, input: &Value) -> Value {
    actor.invoke(
        input["action"].as_str().unwrap().into(),
        input["email"].as_str().map(str::to_owned),
        input["password"].as_str().map(str::to_owned),
        input["change"].clone(),
    )
}
fn safe(value: &Value) {
    let txt = value.to_string();
    assert!(
        !txt.contains(TOKEN),
        "synthetic token escaped actor response"
    );
    assert!(
        !txt.contains(PASSWORD),
        "synthetic password escaped actor response"
    );
}

#[test]
fn legacy_private_oracle_all_27_actor_commands() {
    // A runtime filter of TRACE is deliberately chosen to verify that lower-level
    // credential frame logging is eliminated by the actual static log features.
    assert!(Account::credentials_logging_protected());
    log::set_logger(&LOG).expect("test logger not installed elsewhere");
    log::set_max_level(log::LevelFilter::Trace);
    let oracle: Value = serde_json::from_str(ORACLE).unwrap();
    assert_eq!(oracle["schema"], "synthetic-private-legacy-v1");
    let traces = oracle["traces"].as_array().unwrap();
    assert_eq!(traces.len(), 27);
    let http = HttpFixture::new(
        traces
            .iter()
            .filter_map(|c| c.get("http").cloned())
            .collect(),
    );
    let market = Arc::new(PublicMarket::with_agent(
        http.base.clone(),
        crate::agent(Duration::from_secs(2)).build(),
        Duration::ZERO,
    ));
    let ws_listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let ws_url = format!("ws://{}/socket", ws_listener.local_addr().unwrap());
    let (disconnect, rx) = mpsc::sync_channel(1);
    let ws_worker = thread::spawn(move || {
        let mut ws = accept(&ws_listener);
        let request: Value = serde_json::from_str(ws.read().unwrap().to_text().unwrap()).unwrap();
        assert_eq!(request["route"], "@wfm|cmd/status/set");
        assert_eq!(
            request["payload"],
            json!({"status":"ingame","duration":null})
        );
        assert!(request["id"].as_str().is_some_and(|v| !v.is_empty()));
        send(
            &mut ws,
            json!({"route":"@wfm|cmd/status/set:ok","payload":{"status":"ingame"},"id":request["id"]}),
        );
        // emulate the server disconnect in the oracle, no hidden network calls.
        rx.recv_timeout(Duration::from_secs(8)).unwrap();
        ws.get_mut().shutdown(Shutdown::Both).unwrap();
        let mut restored = accept(&ws_listener);
        must_close(&mut restored);
    });
    let memory = Memory::default();
    let make_actor = || {
        Actor::spawn(Account::make(
            market.clone(),
            Box::new(memory.clone()),
            wire::Status::new(ws_url.clone()),
        ))
        .unwrap()
    };
    let mut actor = make_actor();
    for case in traces {
        let name = case["name"].as_str().unwrap();
        match name {
            "state_online" => wait_status(&actor, "online"),
            "state_socket_disconnected" => {
                disconnect.send(()).unwrap();
                wait_status(&actor, "");
            }
            "orders_401" => {
                // The legacy worker made this next request immediately. The
                // native shared limiter intentionally suppresses all outbound
                // WFM requests during the observed 3s Retry-After.
                let before = http.requests();
                let suppressed = invoke(&actor, &case["input"]);
                safe(&suppressed);
                assert_eq!(suppressed["error"], "请求过于频繁，请稍后再试");
                assert!(matches!(
                    market.get(Request::Book("synthetic-item")),
                    Err(crate::Error::RateLimited { status: 429, .. })
                ));
                let suppressed_riven = invoke(&actor, &json!({"action":"rivenMine"}));
                safe(&suppressed_riven);
                assert_eq!(suppressed_riven["status"], 429);
                assert_eq!(http.requests(), before);
                thread::sleep(Duration::from_millis(3100));
            }
            "restore_valid" => {
                // 401 revoked the session and blocked restoration in this actor.
                // The oracle manually seeds a new vault. Simulate a new app
                // account lifecycle with the same in-memory test store, rather
                // than permitting this terminated actor to revive a stale token.
                assert!(memory.0.lock().unwrap().is_none());
                *memory.0.lock().unwrap() = Some((TOKEN.into(), "Restore".into(), "pc".into()));
                actor = make_actor();
            }
            _ => {}
        }
        let before = http.requests();
        let got = invoke(&actor, &case["input"]);
        safe(&got);
        if name == "ordinary_order_create_unsupported" {
            // Root Tauri allowlist rejects this entirely; even a direct actor
            // invocation rejects it without sending any HTTP. Do not add a
            // nonexistent v2 endpoint or preserve legacy misleading login error.
            assert!(got["error"].is_string());
            assert_eq!(got["connected"], true);
        } else {
            assert_eq!(got, case["output"], "legacy wire mismatch: {name}");
        }
        assert_eq!(
            http.requests() - before,
            usize::from(case.get("http").is_some()),
            "unexpected request count: {name}"
        );
        if name == "login" {
            assert_eq!(
                memory
                    .0
                    .lock()
                    .unwrap()
                    .as_ref()
                    .map(|(_, u, p)| (u.as_str(), p.as_str())),
                Some(("Demo", "pc"))
            )
        }
        if matches!(name, "orders_401" | "logout" | "restore_after_logout") {
            assert!(memory.0.lock().unwrap().is_none())
        }
        eprintln!("PASS synthetic actor oracle: {name}");
    }
    ws_worker.join().unwrap();
    http.finish();
    assert!(
        LOG.0
            .lock()
            .unwrap()
            .iter()
            .all(|s| !s.contains(TOKEN) && !s.contains(PASSWORD)),
        "secret in captured diagnostic logs"
    );
}

#[test]
fn one_private_foreground_command_does_not_queue_across_session_changes() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let (request_seen, seen) = mpsc::sync_channel::<()>(1);
    let (release, ready) = mpsc::sync_channel::<()>(1);
    let server = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        bounded_mock_io(&socket, Duration::from_secs(3));
        let mut buf = BufReader::new(&socket);
        let mut line = String::new();
        buf.read_line(&mut line).unwrap();
        assert!(line.starts_with("POST /v1/auth/signin HTTP/"));
        let mut n = 0;
        loop {
            line.clear();
            if buf.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                break;
            }
            if let Some((k, v)) = line.split_once(':') {
                if k.eq_ignore_ascii_case("content-length") {
                    n = v.trim().parse().unwrap()
                }
            }
        }
        let mut bytes = vec![0; n];
        buf.read_exact(&mut bytes).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&bytes).unwrap()["password"],
            PASSWORD
        );
        request_seen.send(()).unwrap();
        ready.recv_timeout(Duration::from_secs(3)).unwrap();
        write!(
            socket,
            "HTTP/1.1 503 Mock\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
        )
        .unwrap();
        listener.set_nonblocking(true).unwrap();
        assert!(listener
            .accept()
            .is_err_and(|e| e.kind() == std::io::ErrorKind::WouldBlock));
    });
    let memory = Memory::default();
    let public = Arc::new(PublicMarket::with_agent(
        base,
        crate::agent(Duration::from_secs(3)).build(),
        Duration::ZERO,
    ));
    let actor = Actor::spawn(Account::make(
        public,
        Box::new(memory.clone()),
        wire::Status::new("ws://127.0.0.1:0/socket".into()),
    ))
    .unwrap();
    thread::scope(|scope| {
        let login = scope.spawn(|| {
            invoke(
                &actor,
                &json!({"action":"login","email":"fake@example.invalid","password":PASSWORD}),
            )
        });
        seen.recv_timeout(Duration::from_secs(3)).unwrap();
        let now = Instant::now();
        assert_eq!(
            invoke(&actor, &json!({"action":"state"}))["connected"],
            false
        );
        for action in ["logout", "rivenCreate", "delete"] {
            let busy = invoke(&actor, &json!({"action":action}));
            safe(&busy);
            assert_eq!(busy["error"], "WM 正忙，请稍后重试");
        }
        assert!(
            now.elapsed() < Duration::from_millis(250),
            "in-flight command blocked snapshot/busy replies"
        );
        release.send(()).unwrap();
        let rejected = login.join().unwrap();
        safe(&rejected);
        assert_eq!(rejected["connected"], false);
        assert_eq!(rejected["error"], "登录失败，请核对邮箱与密码或网站验证");
    });
    server.join().unwrap();
    assert!(memory.0.lock().unwrap().is_none());
}
