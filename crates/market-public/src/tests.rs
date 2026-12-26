use super::*;
use std::{
    collections::VecDeque,
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    sync::{
        atomic::{AtomicBool, Ordering},
        Barrier,
    },
    thread,
};

struct Answer<'a>(u16, &'a str, &'a str, Duration);
fn ok(body: &'static str) -> Answer<'static> {
    Answer(200, "", body, Duration::ZERO)
}

struct Fixture {
    client: PublicMarket,
    requests: Arc<Mutex<Vec<String>>>,
    stop: Arc<AtomicBool>,
    server: Option<thread::JoinHandle<()>>,
}

impl Fixture {
    fn new(script: Vec<Answer>, timeout: Duration) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let requests = Arc::new(Mutex::new(Vec::new()));
        let (s, r) = (stop.clone(), requests.clone());
        listener.set_nonblocking(true).unwrap();
        let mut script: VecDeque<_> = script
            .into_iter()
            .map(|Answer(sc, headers, body, delay)| {
                (sc, headers.to_owned(), body.to_owned(), delay)
            })
            .collect();
        let server = thread::spawn(move || {
            while !s.load(Ordering::Relaxed) {
                let (mut socket, _) = match listener.accept() {
                    Ok(v) => v,
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(1));
                        continue;
                    }
                    Err(e) => panic!("loopback fixture: {e}"),
                };
                socket
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut reader = BufReader::new(&socket);
                let mut headers = String::new();
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                        break;
                    }
                    headers.push_str(&line);
                }
                r.lock().unwrap().push(headers);
                let (code, extra, body, delay) = script.pop_front().unwrap_or((
                    500,
                    String::new(),
                    "unexpected duplicate".into(),
                    Duration::ZERO,
                ));
                thread::sleep(delay);
                // A timed-out caller may already have closed its socket.
                let _=write!(socket,"HTTP/1.1 {code} Test\r\nContent-Length: {}\r\nConnection: close\r\n{extra}\r\n{body}",body.len());
            }
        });
        let client = PublicMarket::with_agent(
            format!("http://{addr}"),
            agent(timeout).build(),
            Duration::ZERO,
        );
        Self {
            client,
            requests,
            stop,
            server: Some(server),
        }
    }
    fn fast(script: Vec<Answer>) -> Self {
        Self::new(script, Duration::from_secs(2))
    }
    fn count(&self) -> usize {
        self.requests.lock().unwrap().len()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        self.server.take().unwrap().join().unwrap();
    }
}

#[test]
fn worker_paths_headers_and_result_shapes() {
    let f = Fixture::fast(vec![
        ok(r#"{"data":[{"id":"test"}]}"#),
        ok(r#"{"data":[]}"#),
        ok(r#"{"payload":{"statistics_closed":{"48hours":[]}}}"#),
        ok(r#"{"data":{"sell":[{"platinum":50},{"platinum":1,"visible":false},{"platinum":8}]}}"#),
    ]);
    let actions = [
        Request::Recent,
        Request::Book("demo"),
        Request::History("demo"),
        Request::LowestSell("demo"),
    ];
    let output = [
        json!({"rows":[{"id":"test"}]}),
        json!({"rows":[]}),
        json!({"history":{"48hours":[]}}),
        json!(8),
    ];
    for (action, want) in actions.into_iter().zip(output) {
        assert_eq!(*f.client.get(action).unwrap(), want);
        assert_eq!(*f.client.get(action).unwrap(), want);
    }
    let reqs = f.requests.lock().unwrap();
    assert_eq!(reqs.len(), 4);
    for (req, path) in reqs.iter().zip([
        "/v2/orders/recent",
        "/v2/orders/item/demo",
        "/v1/items/demo/statistics",
        "/v2/orders/item/demo/top",
    ]) {
        assert!(req.starts_with(&format!("GET {path} HTTP/")));
        let headers = req.to_ascii_lowercase();
        assert!(
            headers.contains("\r\nplatform: pc\r\n") && headers.contains("\r\nlanguage: en\r\n")
        );
        assert!(!headers.contains("authorization:"));
    }
}

#[test]
fn expired_quote_is_not_returned_for_a_no_quote_or_failure() {
    let q = Request::LowestSell("a");
    let path = q.path().unwrap();
    let f = Fixture::fast(vec![
        ok(r#"{"data":{"sell":[{"platinum":50}]}}"#),
        Answer(503, "", "", Duration::ZERO),
        ok(r#"{"data":{"sell":[]}}"#),
    ]);
    assert_eq!(
        *f.client
            .cached(&path, Duration::ZERO, || f.client.fetch(q, &path))
            .unwrap(),
        json!(50)
    );
    assert_eq!(f.client.get(q), Err(Error::Http(503)));
    assert_eq!(*f.client.get(q).unwrap(), Value::Null);
    assert_eq!(*f.client.get(q).unwrap(), Value::Null);
    assert_eq!(f.count(), 3);
}

#[test]
fn status_and_malformed_payload_are_not_interchangeable() {
    let not_found = || Answer(404, "", "", Duration::ZERO);
    let f = Fixture::fast(vec![
        not_found(),
        not_found(),
        not_found(),
        ok("{}"),
        ok("broken"),
        ok(r#"{"data":{"sell":[{"platinum":"?"}]}}"#),
        Answer(302, "Location: /unexpected\r\n", "", Duration::ZERO),
    ]);
    assert_eq!(
        *f.client.get(Request::Book("a")).unwrap(),
        json!({"status":404,"rows":[]})
    );
    assert_eq!(
        *f.client.get(Request::LowestSell("a")).unwrap(),
        Value::Null
    );
    assert_eq!(f.client.get(Request::History("a")), Err(Error::Http(404)));
    for _ in 0..3 {
        assert_eq!(
            f.client.get(Request::LowestSell("b")),
            Err(Error::InvalidResponse)
        );
    }
    assert_eq!(f.client.get(Request::Recent), Err(Error::Http(302)));
    assert_eq!(f.count(), 7);
}

#[test]
fn throttle_applies_across_keys_without_issuing_more_requests() {
    for status in [429, 509] {
        let f = Fixture::fast(vec![Answer(
            status,
            "Retry-After: 17\r\n",
            "",
            Duration::ZERO,
        )]);
        assert_eq!(
            f.client.get(Request::Book("a")),
            Err(Error::RateLimited {
                status,
                retry_after: Duration::from_secs(17)
            })
        );
        assert!(
            matches!(f.client.get(Request::Recent),Err(Error::RateLimited{status:s,retry_after:d}) if s==status && !d.is_zero())
        );
        assert_eq!(f.count(), 1);
    }
}

#[test]
fn timeout_is_not_an_empty_book() {
    let f = Fixture::new(
        vec![Answer(
            200,
            "",
            r#"{"data":[]}"#,
            Duration::from_millis(500),
        )],
        Duration::from_millis(100),
    );
    assert_eq!(f.client.get(Request::Book("a")), Err(Error::Network));
}

#[test]
fn concurrent_lookups_share_a_single_request_and_result() {
    let mut response = ok(r#"{"data":[{"id":"demo"}]}"#);
    response.3 = Duration::from_millis(70);
    let f = Fixture::fast(vec![response]);
    let gate = Barrier::new(8);
    thread::scope(|scope| {
        let threads: Vec<_> = (0..8)
            .map(|_| {
                scope.spawn(|| {
                    gate.wait();
                    f.client.get(Request::Book("a")).unwrap()
                })
            })
            .collect();
        let values: Vec<_> = threads.into_iter().map(|t| t.join().unwrap()).collect();
        assert!(values.iter().all(|v| Arc::ptr_eq(v, &values[0])));
    });
    assert_eq!(f.count(), 1);
}

#[test]
fn interval_and_slug_guard_are_shared_across_routes() {
    let mut f = Fixture::fast(vec![ok(r#"{"data":[]}"#), ok(r#"{"data":[]}"#)]);
    f.client.interval = Duration::from_millis(35);
    for slug in ["", "../foo", "B", "a?a=b", "https://host"] {
        assert_eq!(f.client.get(Request::Book(slug)), Err(Error::InvalidSlug));
    }
    let start = std::time::Instant::now();
    f.client.get(Request::Book("a")).unwrap();
    f.client.get(Request::Recent).unwrap();
    assert!(start.elapsed() >= Duration::from_millis(35));
    assert_eq!(f.count(), 2);
}

#[test]
fn missing_history_is_not_a_quote_and_live_prices_never_replace_history() {
    let f = Fixture::fast(vec![
        ok(r#"{"payload":{"statistics_closed":{"48hours":[{"avg_price":34}]}}}"#),
        ok(r#"{"data":{"sell":[]}}"#),
        ok(r#"{"payload":{}}"#),
        ok(r#"{"data":{"sell":[{"platinum":8}]}}"#),
        ok(r#"{"payload":{"statistics_closed":{}}}"#),
    ]);
    // A valid closed-trade sample is information about history, not a sell order.
    let h = f.client.get(Request::History("a")).unwrap();
    assert_eq!(h["history"]["48hours"][0]["avg_price"], 34);
    assert_eq!(
        *f.client.get(Request::LowestSell("a")).unwrap(),
        Value::Null
    );
    // A missing field is not an authoritative empty history or a zero estimate.
    assert_eq!(
        f.client.get(Request::History("b")),
        Err(Error::InvalidResponse)
    );
    assert_eq!(*f.client.get(Request::LowestSell("b")).unwrap(), json!(8));
    assert_eq!(
        *f.client.get(Request::History("b")).unwrap(),
        json!({"history":{}})
    );
    assert_eq!(h, f.client.get(Request::History("a")).unwrap());
    assert_eq!(f.count(), 5);
}

mod riven_tests;

mod command_contract;
