use super::*;
use std::net::TcpListener;
use tungstenite::{
    accept_hdr,
    handshake::server::{Request, Response},
    http::HeaderValue,
    Message,
};

fn test_policy() -> Policy {
    Policy {
        idle: Duration::from_millis(650),
        ack: Duration::from_millis(300),
        backoff: [40, 80, 160, 320, 640].map(Duration::from_millis),
    }
}
fn connect_server(listener: &TcpListener) -> tungstenite::WebSocket<TcpStream> {
    accept_subscription(listener, true)
}
fn accept_subscription(listener: &TcpListener, ack: bool) -> tungstenite::WebSocket<TcpStream> {
    let deadline = Instant::now() + Duration::from_secs(5);
    let stream = loop {
        match listener.accept() {
            Ok((stream, _)) => break stream,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock && Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(5))
            }
            Err(e) => panic!("mock listener: {e}"),
        }
    };
    stream.set_nonblocking(false).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(2)))
        .unwrap();
    stream
        .set_write_timeout(Some(Duration::from_secs(2)))
        .unwrap();
    let mut socket = accept_hdr(stream, |request: &Request, mut response: Response| {
        assert_eq!(request.uri().path(), "/socket");
        assert_eq!(request.headers()["sec-websocket-protocol"], "wfm");
        assert_eq!(request.headers()["origin"], "https://warframe.market");
        assert!(!request.headers().contains_key("authorization"));
        response
            .headers_mut()
            .insert("sec-websocket-protocol", HeaderValue::from_static("wfm"));
        Ok(response)
    })
    .unwrap();
    let subscribe: Value = serde_json::from_str(socket.read().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(subscribe["route"], "@wfm|cmd/subscribe/newOrders");
    assert_eq!(
        subscribe["payload"],
        json!({"platform":"pc","crossplay":true})
    );
    if ack {
        socket
            .send(Message::Text(
                json!({"id":subscribe["id"],"route":"@wfm|cmd/subscribe/newOrders:ok"})
                    .to_string()
                    .into(),
            ))
            .unwrap();
    }
    socket
}
fn event(socket: &mut tungstenite::WebSocket<TcpStream>, id: &str, price: u64) {
    socket
        .send(Message::Text(
            json!({"route":"@wfm|event/subscriptions/newOrder",
        "payload":{"id":id,"itemId":"demo","type":"sell","platinum":price}})
            .to_string()
            .into(),
        ))
        .unwrap();
}
fn server() -> (TcpListener, String) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    l.set_nonblocking(true).unwrap();
    let url = format!("ws://{}/socket", l.local_addr().unwrap());
    (l, url)
}
fn wait_for(mut f: impl FnMut() -> bool) {
    let until = Instant::now() + Duration::from_secs(4);
    while !f() {
        assert!(Instant::now() < until);
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn reconnect_resubscribes_once_and_drops_replayed_ids() {
    let (listener, url) = server();
    let s = thread::spawn(move || {
        let mut a = connect_server(&listener);
        event(&mut a, "first", 8);
        event(&mut a, "first", 999);
        a.get_mut().shutdown(Shutdown::Both).unwrap();
        let mut b = connect_server(&listener);
        event(&mut b, "first", 999);
        event(&mut b, "second", 15);
        // Pause/drop must close the socket without any further subscription frames.
        assert!(b.read().is_err());
    });
    let feed = Feed::start(url, test_policy()).unwrap();
    let mut ids = Vec::new();
    let mut summary = Value::Null;
    wait_for(|| {
        let poll = feed.poll();
        for row in poll["rows"].as_array().unwrap() {
            ids.push(row["id"].as_str().unwrap().to_owned());
        }
        if poll["activity"]["demo"].is_object() {
            summary = poll["activity"]["demo"].clone();
        }
        ids.len() >= 2
    });
    ids.sort();
    assert_eq!(ids, ["first", "second"]);
    assert_eq!(summary["newSellCount5m"], 2);
    assert_eq!(summary["recentMinSell"], 8);
    assert_eq!(feed.pause()["paused"], true);
    feed.shutdown().unwrap();
    s.join().unwrap();
}

fn assert_peer_closed(socket: &mut tungstenite::WebSocket<TcpStream>) {
    // A socket timeout only proves silence, not that the feed closed.
    match socket.read() {
        Ok(Message::Close(_))
        | Err(tungstenite::Error::ConnectionClosed)
        | Err(tungstenite::Error::AlreadyClosed)
        | Err(tungstenite::Error::Protocol(
            tungstenite::error::ProtocolError::ResetWithoutClosingHandshake,
        )) => {}
        Err(tungstenite::Error::Io(e))
            if matches!(
                e.kind(),
                io::ErrorKind::ConnectionReset
                    | io::ErrorKind::ConnectionAborted
                    | io::ErrorKind::UnexpectedEof
                    | io::ErrorKind::BrokenPipe
            ) => {}
        other => panic!("expected peer closure, not silence: {other:?}"),
    }
}

#[test]
fn paused_and_idle_connections_cancel_and_stop_without_late_delivery() {
    let (listener, url) = server();
    let (tx, rx) = std::sync::mpsc::channel();
    let s = thread::spawn(move || {
        for item in ["paused-1", "idle-2"] {
            let mut a = connect_server(&listener);
            event(&mut a, item, 5);
            tx.send("ready").unwrap();
            assert_peer_closed(&mut a);
            tx.send("closed").unwrap();
        }
    });
    let feed = Feed::start(url, test_policy()).unwrap();
    let before = Instant::now();
    feed.poll();
    assert!(before.elapsed() < Duration::from_millis(250));
    assert_eq!(rx.recv_timeout(Duration::from_secs(3)).unwrap(), "ready");
    feed.pause();
    assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), "closed");
    assert!(lock(&feed.shared).rows.is_empty());
    feed.poll();
    assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), "ready");
    // No further poll renews the subscription; idle deadline expires.
    assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), "closed");
    assert!(lock(&feed.shared).rows.is_empty());
    feed.shutdown().unwrap();
    s.join().unwrap();
}

#[test]
fn memory_caps_and_activity_are_independent_of_drain() {
    let mut state = State::default();
    for n in 0..320 {
        state.push(json!({"id":format!("order-{n}"),"itemId":"demo","type":"sell","platinum":n+1}));
    }
    state.push(json!({"id":"order-319","itemId":"demo","type":"sell","platinum":999}));
    assert_eq!(state.rows.len(), 300);
    let rows: Vec<_> = state.rows.drain(..).collect();
    let activity = state.activity.summarize(&rows);
    assert_eq!(activity["demo"]["newSellCount5m"], 120);
    assert_eq!(activity["demo"]["recentMinSell"], 201);
    for n in 320..1320 {
        state.push(json!({"id":format!("order-{n}"),"itemId":"demo","type":"buy","platinum":1}));
    }
    assert_eq!(state.seen.len(), MAX_SEEN);
    assert_eq!(state.rows.len(), MAX_QUEUE);
}

#[test]
fn missing_ack_keeps_feed_offline_and_retries_after_backoff() {
    let (listener, url) = server();
    let s = thread::spawn(move || {
        let mut a = accept_subscription(&listener, false);
        event(&mut a, "before-ack", 5);
        let start = Instant::now();
        assert!(a.read().is_err());
        let mut b = connect_server(&listener);
        assert!(start.elapsed() >= Duration::from_millis(310));
        event(&mut b, "after-ack", 8);
        assert!(b.read().is_err());
    });
    let feed = Feed::start(url, test_policy()).unwrap();
    wait_for(|| {
        let output = feed.poll();
        let rows = output["rows"].as_array().unwrap();
        if rows.is_empty() {
            return false;
        }
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["id"], "after-ack");
        assert_eq!(output["live"], true);
        true
    });
    feed.shutdown().unwrap();
    s.join().unwrap();
}

#[test]
fn public_command_feed_poll_and_pause_through_loopback() {
    use crate::{command::PublicCommand, PublicMarket};
    let (listener, url) = server();
    let worker = thread::spawn(move || {
        let mut ws = connect_server(&listener);
        event(&mut ws, "synthetic", 17);
        assert_peer_closed(&mut ws);
    });
    let market = PublicMarket::with_agent(
        "http://127.0.0.1:0".into(),
        crate::agent(Duration::from_secs(1)).build(),
        Duration::ZERO,
    );
    let feed = Feed::start(url, test_policy()).unwrap();
    let invoke = |pause| {
        PublicCommand::parse("feed", None, &Value::Null, false, pause)
            .unwrap()
            .run(
                &market,
                |pause| if pause { feed.pause() } else { feed.poll() },
            )
    };
    wait_for(|| {
        let v = invoke(false);
        if v["rows"].as_array().unwrap().is_empty() {
            return false;
        }
        assert_eq!(v["live"], true);
        assert_eq!(v["paused"], false);
        assert_eq!(v["rows"][0]["id"], "synthetic");
        assert_eq!(v["activity"]["demo"]["recentMinSell"], 17);
        true
    });
    assert_eq!(
        invoke(true),
        json!({"live":false,"paused":true,"rows":[],"activity":{}})
    );
    feed.shutdown().unwrap();
    worker.join().unwrap();
}
