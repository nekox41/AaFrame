use super::{lock, Shared};
use serde_json::{json, Value};
use std::{
    io,
    net::{TcpStream, ToSocketAddrs},
    time::{Duration, Instant},
};
use tungstenite::{
    client::IntoClientRequest, http::HeaderValue, protocol::WebSocketConfig,
    stream::MaybeTlsStream, Error, Message,
};

fn connect(
    shared: &Shared,
    generation: u64,
    url: &str,
) -> Option<tungstenite::WebSocket<MaybeTlsStream<TcpStream>>> {
    let mut req = url.into_client_request().ok()?;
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
    let host = req.uri().host()?;
    let port = req.uri().port_u16().unwrap_or(443);
    let deadline = Instant::now() + Duration::from_secs(4);
    let mut stream = None;
    for addr in (host, port).to_socket_addrs().ok()? {
        if !lock(shared).active(generation) {
            return None;
        }
        let remain = deadline.saturating_duration_since(Instant::now());
        if remain.is_zero() {
            return None;
        }
        if let Ok(s) = TcpStream::connect_timeout(&addr, remain.min(Duration::from_secs(2))) {
            stream = Some(s);
            break;
        }
    }
    let s = stream?;
    s.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    s.set_write_timeout(Some(Duration::from_secs(3))).ok()?;
    {
        let mut state = lock(shared);
        if !state.active(generation) {
            return None;
        }
        state.stream = Some(s.try_clone().ok()?);
    }
    let config = WebSocketConfig::default()
        .max_message_size(Some(1024 * 1024))
        .max_frame_size(Some(1024 * 1024))
        .write_buffer_size(0)
        .max_write_buffer_size(128 * 1024);
    let (ws, response) = tungstenite::client_tls_with_config(req, s, Some(config), None).ok()?;
    if response
        .headers()
        .get("Sec-WebSocket-Protocol")
        .and_then(|v| v.to_str().ok())
        != Some("wfm")
    {
        return None;
    }
    Some(ws)
}

pub(super) fn session(shared: &Shared, generation: u64, url: &str, ack: Duration) -> bool {
    let Some(mut ws) = connect(shared, generation, url) else {
        return false;
    };
    if !lock(shared).active(generation) {
        return false;
    }
    let id = uuid::Uuid::new_v4().to_string();
    if ws.send(Message::Text(json!({"id":id,"route":"@wfm|cmd/subscribe/newOrders","payload":{"platform":"pc","crossplay":true}}).to_string().into())).is_err() {return false;}
    // Keep connect, TLS handshake and the initial write blocking and bounded.
    // Drive reads on the *actual* websocket nonblocking: an idle deadline
    // must not depend on when the OS times out a read on a duplicated handle.
    let socket = match ws.get_ref() {
        MaybeTlsStream::Plain(s) => s,
        MaybeTlsStream::NativeTls(tls) => tls.get_ref(),
        _ => return false,
    };
    if socket.set_nonblocking(true).is_err() {
        return false;
    }
    let deadline = Instant::now() + ack;
    let mut ready = false;
    loop {
        if !lock(shared).active(generation) || (!ready && Instant::now() >= deadline) {
            break;
        }
        match ws.read() {
            Ok(Message::Text(raw)) => {
                let Ok(m) = serde_json::from_str::<Value>(&raw) else {
                    continue;
                };
                let mut state = lock(shared);
                if !state.active(generation) {
                    break;
                }
                match m["route"].as_str() {
                    Some("@wfm|cmd/subscribe/newOrders:ok")
                        if m.get("id").is_none() || m["id"] == id =>
                    {
                        ready = true;
                        state.live = true;
                    }
                    Some("@wfm|event/subscriptions/newOrder") if ready => {
                        state.push(m["payload"].clone())
                    }
                    _ => {}
                }
            }
            Ok(Message::Ping(_)) => match ws.flush() {
                Ok(()) => {}
                Err(Error::Io(e)) if e.kind() == io::ErrorKind::WouldBlock => {}
                Err(_) => break,
            },
            Ok(Message::Close(_)) => break,
            Ok(_) => {}
            Err(Error::Io(e)) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(Error::Io(e)) if e.kind() == io::ErrorKind::WouldBlock => {
                let mut state = lock(shared);
                if !state.active(generation) {
                    break;
                }
                let mut next = state
                    .until
                    .expect("active subscription has an idle deadline");
                if !ready {
                    next = next.min(deadline);
                }
                let wait = next
                    .saturating_duration_since(Instant::now())
                    .min(Duration::from_millis(50));
                // Avoid spinning on a quiet socket. A pause or shutdown wakes
                // this condition immediately; deadline checks require no I/O.
                let _wait = shared
                    .1
                    .wait_timeout(state, wait)
                    .unwrap_or_else(|poison| poison.into_inner());
            }
            Err(_) => break,
        }
    }
    ready
}
