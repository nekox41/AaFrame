use super::*;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    path::PathBuf,
    sync::Mutex,
    thread,
};
const TOKEN: &str = "synthetic-token-only";
const ID: &str = "aaaaaaaaaaaaaaaaaaaaaaaa";
#[derive(Clone, Default)]
struct Memory(Arc<Mutex<Option<(String, String, String)>>>);
impl Store for Memory {
    fn load(&self) -> Result<Option<Secret>, Error> {
        self.0
            .lock()
            .unwrap()
            .as_ref()
            .map(|(t, u, p)| Secret::new(t.clone(), u.clone(), p.clone()))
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
struct Dir(PathBuf);
impl Dir {
    fn new() -> Self {
        let p = std::env::temp_dir().join(format!("aaframe-synthetic-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&p).unwrap();
        Self(p)
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
struct Fake;
impl vault::Protect for Fake {
    fn protect(&self, p: &[u8]) -> Result<Vec<u8>, Error> {
        let mut b = b"TEST ONLY:".to_vec();
        b.extend_from_slice(p);
        Ok(b)
    }
    fn unprotect(&self, p: &[u8]) -> Result<Zeroizing<Vec<u8>>, Error> {
        p.strip_prefix(b"TEST ONLY:")
            .map(|b| Zeroizing::new(b.to_vec()))
            .ok_or(Error::Vault)
    }
}
#[test]
fn vault_format_at_synthetic_dpapi_boundary() {
    use vault::Protect;
    let d = Dir::new();
    let path = d.0.join("wm-session.bin");
    std::fs::write(
        &path,
        Fake.protect(br#"{"token":"synthetic-token-only","user":"Legacy","platform":"pc"}"#)
            .unwrap(),
    )
    .unwrap();
    let v = vault::Vault::new(&d.0, Fake);
    let s = v.load().unwrap().unwrap();
    assert_eq!(s.token.as_str(), TOKEN);
    assert_eq!(s.user, "Legacy");
    v.save(&Secret::new(TOKEN.into(), "New".into(), "switch".into()).unwrap())
        .unwrap();
    let data = Fake.unprotect(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&data).unwrap(),
        json!({"token":TOKEN,"user":"New","platform":"switch"})
    );
    v.clear().unwrap();
    assert!(v.load().unwrap().is_none());
}
#[cfg(windows)]
#[test]
fn synthetic_dpapi_current_user_roundtrip() {
    let d = Dir::new();
    let v = vault::Vault::new(&d.0, vault::Dpapi);
    v.save(&Secret::new(TOKEN.into(), "Synthetic".into(), "pc".into()).unwrap())
        .unwrap();
    let data = std::fs::read(d.0.join("wm-session.bin")).unwrap();
    assert!(!data.windows(TOKEN.len()).any(|b| b == TOKEN.as_bytes()));
    assert_eq!(v.load().unwrap().unwrap().token.as_str(), TOKEN);
    v.clear().unwrap();
}
#[test]
fn login_orders_failed_write_and_expiry_are_isolated() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    let thread = thread::spawn(move || {
        let cases = [
            (
                "POST /v1/auth/signin",
                200,
                json!({"payload":{"user":{"ingame_name":"Demo","platform":"pc"}}}).to_string(),
            ),
            (
                "GET /v2/orders/my",
                200,
                json!({"data":[{"id":ID,"perTrade":2,"quantity":6,"visible":true,"token":TOKEN}]})
                    .to_string(),
            ),
            (
                "PATCH /v2/order/aaaaaaaaaaaaaaaaaaaaaaaa",
                503,
                String::new(),
            ),
            (
                "PATCH /v2/order/aaaaaaaaaaaaaaaaaaaaaaaa",
                200,
                String::new(),
            ),
            ("GET /v2/orders/my", 401, String::new()),
        ];
        for (i, (expected, code, body)) in cases.into_iter().enumerate() {
            let (mut s, _) = l.accept().unwrap();
            s.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            let mut r = BufReader::new(&s);
            let mut line = String::new();
            r.read_line(&mut line).unwrap();
            assert!(line.starts_with(expected));
            let mut n = 0;
            loop {
                line.clear();
                r.read_line(&mut line).unwrap();
                if line == "\r\n" || line.is_empty() {
                    break;
                }
                if let Some((key, v)) = line.split_once(':') {
                    if key.eq_ignore_ascii_case("content-length") {
                        n = v.trim().parse().unwrap();
                    }
                    if key.eq_ignore_ascii_case("authorization") {
                        assert_eq!(
                            v.trim(),
                            if i == 0 {
                                "JWT".to_string()
                            } else {
                                format!("Bearer {TOKEN}")
                            }
                        );
                    }
                }
            }
            let mut bytes = vec![0; n];
            r.read_exact(&mut bytes).unwrap();
            if expected.starts_with("PATCH") {
                assert_eq!(
                    serde_json::from_slice::<Value>(&bytes).unwrap(),
                    json!({"quantity":4})
                );
            }
            let header = if i == 0 {
                format!("Authorization: JWT {TOKEN}\r\n")
            } else {
                String::new()
            };
            write!(s,"HTTP/1.1 {code} Test\r\nContent-Length: {}\r\nConnection: close\r\n{header}\r\n{body}",body.len()).unwrap();
        }
    });
    let public = Arc::new(PublicMarket::with_agent(
        url,
        crate::agent(Duration::from_secs(2)).build(),
        Duration::ZERO,
    ));
    let store = Memory::default();
    let mut a = Account::make(
        public,
        Box::new(store.clone()),
        wire::Status::new("ws://127.0.0.1:9/socket".into()),
    );
    assert!(!a
        .login("test@example.org", "fake-password")
        .unwrap()
        .to_string()
        .contains(TOKEN));
    assert!(!a.orders().unwrap().to_string().contains(TOKEN));
    assert_eq!(
        a.edit(
            ID,
            Patch {
                quantity: Some(3),
                ..Default::default()
            }
        ),
        Err(Error::InvalidPatch)
    );
    assert_eq!(
        a.delete("bbbbbbbbbbbbbbbbbbbbbbbb"),
        Err(Error::OrderNotFetched)
    );
    let p = Patch {
        quantity: Some(4),
        ..Default::default()
    };
    assert_eq!(a.edit(ID, p.clone()), Err(Error::Http(503)));
    assert_eq!(a.mine[ID]["quantity"], 6);
    assert_eq!(a.edit(ID, p).unwrap()["ok"], true);
    assert_eq!(a.mine[ID]["quantity"], 4);
    assert_eq!(a.orders(), Err(Error::Expired));
    assert!(!a.snapshot()["connected"].as_bool().unwrap());
    assert!(store.0.lock().unwrap().is_none());
    assert!(a.mine.is_empty());
    thread.join().unwrap();
}
#[test]
fn matching_status_ack_required() {
    use tungstenite::{
        accept_hdr,
        handshake::server::{Request, Response},
        http::HeaderValue,
        Message,
    };
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("ws://{}/socket", l.local_addr().unwrap());
    let t = thread::spawn(move || {
        let (s, _) = l.accept().unwrap();
        s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut ws = accept_hdr(s, |_: &Request, mut r: Response| {
            r.headers_mut()
                .insert("sec-websocket-protocol", HeaderValue::from_static("wfm"));
            Ok(r)
        })
        .unwrap();
        let auth: Value = serde_json::from_str(ws.read().unwrap().to_text().unwrap()).unwrap();
        assert_eq!(auth["payload"]["token"], TOKEN);
        let send = |w: &mut tungstenite::WebSocket<_>, v: Value| {
            w.send(Message::Text(v.to_string().into())).unwrap()
        };
        send(
            &mut ws,
            json!({"route":"@wfm|event/status/set","payload":{"status":"online"}}),
        );
        let req: Value = serde_json::from_str(ws.read().unwrap().to_text().unwrap()).unwrap();
        send(
            &mut ws,
            json!({"route":"@wfm|cmd/status/set:ok","id":"wrong-id","payload":{"status":"ingame"}}),
        );
        send(
            &mut ws,
            json!({"route":"@wfm|cmd/status/set:error","id":req["id"]}),
        );
        let req: Value = serde_json::from_str(ws.read().unwrap().to_text().unwrap()).unwrap();
        send(
            &mut ws,
            json!({"route":"@wfm|cmd/status/set:ok","id":req["id"],"payload":{"status":"ingame"}}),
        );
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
    });
    let mut wire = wire::Status::new(url);
    wire.refresh(TOKEN).unwrap();
    assert_eq!(wire.state, Some(Presence::Online));
    // The mock peer sends nothing until we issue the next command.
    // Refresh must not block for the three-second handshake read timeout.
    let quiet = std::time::Instant::now();
    wire.refresh(TOKEN).unwrap();
    assert!(
        quiet.elapsed() < Duration::from_secs(1),
        "quiet presence read overran poll budget"
    );
    assert_eq!(wire.set(Presence::Ingame), Err(Error::StatusRejected));
    assert_eq!(wire.state, Some(Presence::Online));
    wire.set(Presence::Ingame).unwrap();
    assert_eq!(wire.state, Some(Presence::Ingame));
    wire.close();
    t.join().unwrap();
}

#[test]
fn ordinary_order_replies_never_echo_auth_even_after_rotation() {
    const NEW: &str = "synthetic-rotated-token";
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    let t = thread::spawn(move || {
        for leaked in [TOKEN, NEW] {
            let (mut s, _) = l.accept().unwrap();
            s.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            let mut reader = BufReader::new(&s);
            loop {
                let mut header = String::new();
                if reader.read_line(&mut header).unwrap() == 0 || header == "\r\n" {
                    break;
                }
            }
            let doc = json!({"data":[{"id":ID,"visible":true,"subtype":format!("echo-{leaked}")}]})
                .to_string();
            write!(s,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nAuthorization: JWT {NEW}\r\nConnection: close\r\n\r\n{doc}",doc.len()).unwrap();
        }
    });
    let store = Memory::default();
    let mut a = Account::make(
        Arc::new(PublicMarket::with_agent(
            url,
            crate::agent(Duration::from_secs(2)).build(),
            Duration::ZERO,
        )),
        Box::new(store),
        wire::Status::new("ws://127.0.0.1:0/socket".into()),
    );
    a.secret = Some(Secret::new(TOKEN.into(), "Synthetic".into(), "pc".into()).unwrap());
    for _ in 0..2 {
        assert_eq!(a.orders(), Err(Error::InvalidResponse));
        assert!(a.mine.is_empty());
    }
    assert!(!a.snapshot().to_string().contains(NEW));
    assert!(Secret::new(TOKEN.into(), format!("echo-{TOKEN}"), "pc".into()).is_err());
    t.join().unwrap();
}
