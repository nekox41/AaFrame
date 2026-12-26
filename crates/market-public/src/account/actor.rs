//! App-owned account actor. Public HTTP and public feed never take this lock.
//! One pending foreground private command; idle presence refresh/reconnect runs
//! on the dedicated thread. Password inputs are zeroized, never logged.
use super::{Account, Error, Patch, Presence};
#[cfg(windows)]
use crate::PublicMarket;
use serde_json::{json, Value};
use std::{
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use zeroize::Zeroizing;

const IDLE: Duration = Duration::from_millis(250);
const PRESENT: Duration = Duration::from_secs(1);
type Reply = mpsc::SyncSender<Value>;

struct Command {
    action: String,
    email: Zeroizing<String>,
    password: Zeroizing<String>,
    change: Value,
    reply: Reply,
}

pub struct Actor {
    commands: mpsc::SyncSender<Command>,
    snapshot: Arc<Mutex<Value>>,
    in_flight: Mutex<()>,
}

fn message(action: &str, error: Error) -> String {
    let msg = match error {
        Error::InvalidInput | Error::AlreadyLoggedIn => "请检查登录信息",
        Error::NotLoggedIn => "请先登录",
        Error::Expired => "登录已失效",
        Error::RateLimited => "请求过于频繁，请稍后再试",
        Error::Vault => "无法恢复登录，请重新登录",
        Error::StatusUnavailable => "等待 WM 状态连接",
        Error::StatusRejected => "WM 未接受该状态",
        Error::OrderNotFetched => "请刷新订单",
        Error::InvalidPatch => "请检查价格、数量和交易份数",
        Error::UnsafeLogging => "WM 认证日志保护未就绪",
        Error::PinPaused => "置顶已暂停",
        Error::Http(code) if action != "login" => return format!("订单请求失败（{code}）"),
        Error::Http(_) => "登录失败，请核对邮箱与密码或网站验证",
        Error::InvalidResponse if action == "login" => "WM 未返回可用会话，请检查账号验证",
        Error::InvalidResponse => "订单数据格式异常",
        Error::Network => "WM 网络异常，请稍后重试",
    };
    msg.into()
}

fn reply_error(snapshot: Value, action: &str, error: Error) -> Value {
    let mut v = snapshot;
    if error == Error::PinPaused
        || action == "pin" && matches!(error, Error::StatusUnavailable | Error::NotLoggedIn)
    {
        v["paused"] = json!(true);
    } else {
        v["error"] = json!(message(action, error));
    }
    v
}

fn invalid_patch() -> Error {
    Error::InvalidPatch
}

fn id(change: &Value) -> Result<&str, Error> {
    change["id"].as_str().ok_or(Error::OrderNotFetched)
}
fn patch(change: &Value) -> Result<Patch, Error> {
    let c = change.as_object().ok_or_else(invalid_patch)?;
    if c.keys()
        .any(|k| !matches!(k.as_str(), "id" | "platinum" | "quantity" | "visible"))
    {
        return Err(invalid_patch());
    }
    Ok(Patch {
        platinum: c
            .get("platinum")
            .map(|v| v.as_u64().ok_or_else(invalid_patch))
            .transpose()?,
        quantity: c
            .get("quantity")
            .map(|v| v.as_u64().ok_or_else(invalid_patch))
            .transpose()?,
        visible: c
            .get("visible")
            .map(|v| v.as_bool().ok_or_else(invalid_patch))
            .transpose()?,
    })
}
fn execute(account: &mut Account, cmd: &Command) -> Value {
    let result = (|| match cmd.action.as_str() {
        "restore" => account.restore(),
        "login" => account.login(&cmd.email, &cmd.password),
        "logout" => Ok(account.logout()),
        "orders" => account.orders(),
        "online" => account.set_presence(Presence::Online),
        "ingame" => account.set_presence(Presence::Ingame),
        "invisible" => account.set_presence(Presence::Invisible),
        "edit" => account.edit(id(&cmd.change)?, patch(&cmd.change)?),
        "delete" => {
            if cmd.change.as_object().is_none_or(|c| c.len() != 1) {
                return Err(Error::InvalidPatch);
            }
            account.delete(id(&cmd.change)?)
        }
        "pin" => {
            if cmd.change.as_object().is_none_or(|c| c.len() != 2) {
                return Err(Error::InvalidPatch);
            }
            let price = cmd.change["platinum"].as_u64().ok_or_else(invalid_patch)?;
            account.pin(id(&cmd.change)?, price)
        }
        "rivenMine" | "rivenCreate" | "rivenUpdate" | "rivenClose" => {
            Ok(account.riven_private(&cmd.action, &cmd.change))
        }
        _ => Err(Error::InvalidInput),
    })();
    result.unwrap_or_else(|e| reply_error(account.snapshot(), &cmd.action, e))
}

impl Actor {
    #[cfg(windows)]
    pub fn start(market: Arc<PublicMarket>) -> Result<Self, Error> {
        // Account::new statically rejects DEBUG/TRACE before opening the vault or wire.
        Self::spawn(Account::new(market)?)
    }

    fn spawn(mut account: Account) -> Result<Self, Error> {
        let snapshot = Arc::new(Mutex::new(account.snapshot()));
        let write = snapshot.clone();
        let (commands, receiver) = mpsc::sync_channel::<Command>(1);
        thread::Builder::new()
            .name("wm-private-account".into())
            .spawn(move || {
                let publish = |a: &Account| {
                    if let Ok(mut v) = write.lock() {
                        *v = a.snapshot();
                    }
                };
                let mut next = Instant::now();
                loop {
                    match receiver.recv_timeout(IDLE) {
                        Ok(cmd) => {
                            let result = execute(&mut account, &cmd);
                            publish(&account);
                            let _ = cmd.reply.send(result);
                            // A restored or newly authenticated session is connected
                            // on this thread, never in the UI's restore/login response.
                            if matches!(cmd.action.as_str(), "restore" | "login") {
                                next = Instant::now();
                            }
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => {}
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    }
                    // Background WS idle processing, even if the market tab isn't open.
                    // refresh_presence is bounded by the wire's retry budget; foreground
                    // calls return only after completion (never a false timeout result).
                    if Instant::now() >= next {
                        if account.secret.is_some() {
                            let _ = account.refresh_presence();
                            publish(&account);
                        }
                        next = Instant::now() + PRESENT;
                    }
                }
            })
            .map_err(|_| Error::Network)?;
        Ok(Self {
            commands,
            snapshot,
            in_flight: Mutex::new(()),
        })
    }

    fn state(&self) -> Value {
        self.snapshot
            .lock()
            .map(|s| s.clone())
            .unwrap_or_else(|_| json!({"connected":false,"error":"WM 服务异常"}))
    }

    pub fn invoke(
        &self,
        action: String,
        email: Option<String>,
        password: Option<String>,
        change: Value,
    ) -> Value {
        let email = Zeroizing::new(email.unwrap_or_default());
        let password = Zeroizing::new(password.unwrap_or_default());
        if action == "state" {
            return self.state();
        }
        // Never queue multiple mutations across a logout/login or retry a
        // sent write when the response is lost. Public state reads remain nonblocking.
        let Ok(_guard) = self.in_flight.try_lock() else {
            let mut v = self.state();
            v["error"] = json!("WM 正忙，请稍后重试");
            return v;
        };
        let (reply, receive) = mpsc::sync_channel(1);
        if self
            .commands
            .try_send(Command {
                action,
                email,
                password,
                change,
                reply,
            })
            .is_err()
        {
            return json!({"connected":false,"error":"WM 服务不可用"});
        }
        receive
            .recv()
            .unwrap_or_else(|_| json!({"connected":false,"error":"WM 服务不可用"}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account::{vault::Store, wire, Secret};
    use crate::PublicMarket;
    struct Empty;
    impl Store for Empty {
        fn load(&self) -> Result<Option<Secret>, Error> {
            Ok(None)
        }
        fn save(&self, _: &Secret) -> Result<(), Error> {
            Ok(())
        }
        fn clear(&self) -> Result<(), Error> {
            Ok(())
        }
    }
    #[test]
    fn actor_frontend_state_and_rejects_invalid_mutations() {
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        server.set_nonblocking(true).unwrap();
        let public = Arc::new(PublicMarket::with_agent(
            format!("http://{}", server.local_addr().unwrap()),
            crate::agent(Duration::from_millis(50)).build(),
            Duration::ZERO,
        ));
        let a = Account::make(
            public,
            Box::new(Empty),
            wire::Status::new("ws://127.0.0.1:0/socket".into()),
        );
        let actor = Actor::spawn(a).unwrap();
        assert_eq!(
            actor.invoke("restore".into(), None, None, Value::Null)["connected"],
            false
        );
        assert_eq!(
            actor.invoke("state".into(), None, None, Value::Null)["connected"],
            false
        );
        assert_eq!(
            actor.invoke(
                "edit".into(),
                None,
                None,
                json!({"id":"x","platinum":1,"extra":true})
            )["error"],
            "请检查价格、数量和交易份数"
        );
        assert_eq!(
            actor.invoke("orders".into(), None, None, Value::Null)["error"],
            "请先登录"
        );
        assert_eq!(
            actor.invoke("logout".into(), None, None, Value::Null)["connected"],
            false
        );
        for action in ["rivenMine", "rivenCreate", "rivenUpdate", "rivenClose"] {
            assert_eq!(
                actor.invoke(action.into(), None, None, Value::Null),
                json!({"error":"请先登录 WM","login":true})
            );
        }
        assert!(server
            .accept()
            .is_err_and(|e| e.kind() == std::io::ErrorKind::WouldBlock));
    }

    #[test]
    fn restore_receives_background_presence_without_polling_and_logout_closes() {
        use tungstenite::{
            accept_hdr,
            handshake::server::{Request, Response},
            http::HeaderValue,
            Message,
        };
        let token = "synthetic-actor-token";
        struct Saved;
        impl Store for Saved {
            fn load(&self) -> Result<Option<Secret>, Error> {
                Secret::new(
                    "synthetic-actor-token".into(),
                    "Synthetic".into(),
                    "pc".into(),
                )
                .map(Some)
            }
            fn save(&self, _: &Secret) -> Result<(), Error> {
                Ok(())
            }
            fn clear(&self) -> Result<(), Error> {
                Ok(())
            }
        }
        let endpoint = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}/socket", endpoint.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (s, _) = endpoint.accept().unwrap();
            s.set_read_timeout(Some(Duration::from_secs(6))).unwrap();
            let mut ws = accept_hdr(s, |_: &Request, mut r: Response| {
                r.headers_mut()
                    .insert("sec-websocket-protocol", HeaderValue::from_static("wfm"));
                Ok(r)
            })
            .unwrap();
            let auth: Value = serde_json::from_str(ws.read().unwrap().to_text().unwrap()).unwrap();
            assert_eq!(auth["payload"]["token"], token);
            ws.send(Message::Text(
                json!({"route":"@wfm|event/status/set","payload":{"status":"online"}})
                    .to_string()
                    .into(),
            ))
            .unwrap();
            // Send a subsequent push independently of caller polling; the actor picks it up.
            thread::sleep(Duration::from_millis(450));
            ws.send(Message::Text(
                json!({"route":"@wfm|event/status/set","payload":{"status":"ingame"}})
                    .to_string()
                    .into(),
            ))
            .unwrap();
            match ws.read() {
                Ok(Message::Close(_))
                | Err(tungstenite::Error::ConnectionClosed)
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
                other => panic!("expected actual peer closure: {other:?}"),
            }
        });
        let a = Account::make(
            Arc::new(PublicMarket::with_agent(
                "http://127.0.0.1:0".into(),
                crate::agent(Duration::from_millis(50)).build(),
                Duration::ZERO,
            )),
            Box::new(Saved),
            wire::Status::new(url),
        );
        let actor = Actor::spawn(a).unwrap();
        let restored = actor.invoke("restore".into(), None, None, Value::Null);
        assert_eq!(restored["connected"], true);
        assert!(!restored.to_string().contains(token));
        let until = Instant::now() + Duration::from_secs(5);
        while actor.state()["status"] != "ingame" {
            assert!(Instant::now() < until, "background status update missing");
            thread::sleep(Duration::from_millis(20));
        }
        let out = actor.invoke("logout".into(), None, None, Value::Null);
        assert_eq!(out["connected"], false);
        assert_eq!(out["status"], "");
        assert_eq!(
            actor.invoke("restore".into(), None, None, Value::Null)["connected"],
            false
        );
        server.join().unwrap();
    }

    #[test]
    fn compiled_logging_guard_disallows_token_frame_debug() {
        assert!(Account::credentials_logging_protected());
    }
}
