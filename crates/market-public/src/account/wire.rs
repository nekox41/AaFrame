use super::{Error, Presence};
use serde_json::{json, Value};
use std::{
    io,
    net::{Shutdown, TcpStream, ToSocketAddrs},
    time::{Duration, Instant},
};
use tungstenite::{
    client::IntoClientRequest, http::HeaderValue, protocol::WebSocketConfig,
    stream::MaybeTlsStream, Error as WsError, Message, WebSocket,
};
type Socket = WebSocket<MaybeTlsStream<TcpStream>>;
fn transport(socket: &Socket) -> Result<&TcpStream, Error> {
    match socket.get_ref() {
        MaybeTlsStream::Plain(stream) => Ok(stream),
        MaybeTlsStream::NativeTls(tls) => Ok(tls.get_ref()),
        _ => Err(Error::StatusUnavailable),
    }
}
pub(super) struct Status {
    socket: Option<Socket>,
    pub(super) state: Option<Presence>,
    retry: Option<Instant>,
    url: String,
    timeout: Duration,
}
impl Status {
    pub(super) fn new(url: String) -> Self {
        Self {
            socket: None,
            state: None,
            retry: None,
            url,
            timeout: Duration::from_secs(8),
        }
    }
    pub(super) fn close(&mut self) {
        if let Some(ws) = self.socket.take() {
            if let Ok(stream) = transport(&ws) {
                let _ = stream.shutdown(Shutdown::Both);
            }
        }
        self.state = None;
        self.retry = None;
    }
    fn disconnected(&mut self) {
        self.close();
        self.retry = Some(Instant::now() + Duration::from_secs(30));
    }
    fn connect(&mut self, token: &str) -> Result<(), Error> {
        if self.retry.is_some_and(|t| t > Instant::now()) {
            return Err(Error::StatusUnavailable);
        }
        self.retry = Some(Instant::now() + Duration::from_secs(30));
        let result = (|| {
            let mut req = self
                .url
                .as_str()
                .into_client_request()
                .map_err(|_| Error::StatusUnavailable)?;
            let headers = req.headers_mut();
            headers.insert("Sec-WebSocket-Protocol", HeaderValue::from_static("wfm"));
            headers.insert(
                "Origin",
                HeaderValue::from_static("https://warframe.market"),
            );
            headers.insert(
                "User-Agent",
                HeaderValue::from_static("AaWarframeTools/0.2.21"),
            );
            let host = req.uri().host().ok_or(Error::StatusUnavailable)?;
            let port = req.uri().port_u16().unwrap_or(443);
            let deadline = Instant::now() + Duration::from_secs(4);
            let mut stream = None;
            for addr in (host, port)
                .to_socket_addrs()
                .map_err(|_| Error::StatusUnavailable)?
            {
                let remain = deadline.saturating_duration_since(Instant::now());
                if remain.is_zero() {
                    break;
                }
                if let Ok(s) = TcpStream::connect_timeout(&addr, remain.min(Duration::from_secs(2)))
                {
                    stream = Some(s);
                    break;
                }
            }
            let s = stream.ok_or(Error::StatusUnavailable)?;
            s.set_read_timeout(Some(Duration::from_secs(3)))
                .map_err(|_| Error::StatusUnavailable)?;
            s.set_write_timeout(Some(Duration::from_secs(3)))
                .map_err(|_| Error::StatusUnavailable)?;
            let config = WebSocketConfig::default()
                .max_frame_size(Some(1048576))
                .max_message_size(Some(1048576))
                .write_buffer_size(0)
                .max_write_buffer_size(131072);
            let (mut socket, r) = tungstenite::client_tls_with_config(req, s, Some(config), None)
                .map_err(|_| Error::StatusUnavailable)?;
            if r.headers()
                .get("Sec-WebSocket-Protocol")
                .and_then(|s| s.to_str().ok())
                != Some("wfm")
            {
                return Err(Error::StatusUnavailable);
            }
            // The status polling budget applies to the actual reader, not
            // to another Windows socket descriptor sharing its endpoint.
            transport(&socket)?
                .set_read_timeout(Some(Duration::from_millis(100)))
                .map_err(|_| Error::StatusUnavailable)?;
            socket.send(Message::Text(json!({"route":"@wfm|cmd/auth/signIn","id":uuid::Uuid::new_v4().to_string(),"payload":{"token":token}}).to_string().into())).map_err(|_|Error::StatusUnavailable)?;
            self.socket = Some(socket);
            let until = Instant::now() + self.timeout;
            while Instant::now() < until {
                self.message()?;
                if self.state.is_some() {
                    return Ok(());
                }
            }
            Err(Error::StatusUnavailable)
        })();
        if result.is_err() {
            self.disconnected();
        }
        result
    }
    pub(super) fn refresh(&mut self, token: &str) -> Result<(), Error> {
        if self.socket.is_none() {
            return self.connect(token);
        }
        let until = Instant::now() + Duration::from_millis(300);
        while Instant::now() < until {
            match self.message() {
                Ok(None) => return Ok(()),
                Ok(Some(_)) => {}
                Err(e) => {
                    self.disconnected();
                    return Err(e);
                }
            }
        }
        Ok(())
    }
    pub(super) fn set(&mut self, p: Presence) -> Result<(), Error> {
        if self.state.is_none() {
            return Err(Error::StatusUnavailable);
        }
        let id = uuid::Uuid::new_v4().to_string();
        let send=self.socket.as_mut().ok_or(Error::StatusUnavailable)?.send(Message::Text(json!({"route":"@wfm|cmd/status/set","id":id,"payload":{"status":p.text(),"duration":null}}).to_string().into()));
        if send.is_err() {
            self.disconnected();
            return Err(Error::StatusUnavailable);
        }
        let until = Instant::now() + self.timeout;
        while Instant::now() < until {
            let m = match self.message() {
                Ok(Some(m)) => m,
                Ok(None) => continue,
                Err(e) => {
                    self.disconnected();
                    return Err(e);
                }
            };
            if m["id"] != id {
                continue;
            }
            match m["route"].as_str() {
                Some("@wfm|cmd/status/set:ok") => {
                    if Presence::parse(&m["payload"]["status"]) == Some(p) {
                        self.state = Some(p);
                        return Ok(());
                    }
                    return Err(Error::StatusRejected);
                }
                Some("@wfm|cmd/status/set:error") => return Err(Error::StatusRejected),
                _ => {}
            }
        }
        self.disconnected();
        Err(Error::StatusUnavailable)
    }
    fn message(&mut self) -> Result<Option<Value>, Error> {
        let socket = self.socket.as_mut().ok_or(Error::StatusUnavailable)?;
        match socket.read() {
            Ok(Message::Text(raw)) => {
                let Ok(m) = serde_json::from_str::<Value>(&raw) else {
                    return Ok(Some(Value::Null));
                };
                match m["route"].as_str() {
                    Some("@wfm|event/status/set") => {
                        if let Some(p) = Presence::parse(&m["payload"]["status"]) {
                            self.state = Some(p)
                        }
                    }
                    Some("@wfm|cmd/auth/signIn:error") => {
                        let p = m["payload"].to_string().to_lowercase();
                        return Err(
                            if p.contains("expired")
                                || (p.contains("invalid") && p.contains("token"))
                            {
                                Error::Expired
                            } else {
                                Error::StatusRejected
                            },
                        );
                    }
                    _ => {}
                }
                Ok(Some(m))
            }
            Ok(Message::Ping(_)) => {
                socket.flush().map_err(|_| Error::StatusUnavailable)?;
                Ok(Some(Value::Null))
            }
            Ok(Message::Close(_)) => Err(Error::StatusUnavailable),
            Ok(_) => Ok(Some(Value::Null)),
            Err(WsError::Io(e))
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock
                        | io::ErrorKind::TimedOut
                        | io::ErrorKind::Interrupted
                ) =>
            {
                Ok(None)
            }
            Err(_) => Err(Error::StatusUnavailable),
        }
    }
}
impl Drop for Status {
    fn drop(&mut self) {
        self.close();
    }
}
