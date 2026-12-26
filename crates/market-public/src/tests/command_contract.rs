use super::*;
use crate::command::PublicCommand;

fn dispatch(f: &Fixture, input: &Value) -> Value {
    PublicCommand::parse(
        input["action"].as_str().unwrap(),
        input["slug"].as_str(),
        &input["change"],
        input["force"] == true,
        input["pause"] == true,
    )
    .unwrap()
    .run(&f.client, |pause| {
        // Creating a dormant feed makes no connection. Only pause is permitted here.
        assert!(pause);
        let feed = crate::feed::Feed::new().unwrap();
        let v = feed.pause();
        feed.shutdown().unwrap();
        v
    })
}

#[test]
fn same_public_wire_contract_as_node() {
    let cases: Value = serde_json::from_str(include_str!(
        "../../../../tests/fixtures/market-command-contract.json"
    ))
    .unwrap();
    for case in cases.as_array().unwrap() {
        let h = &case["http"];
        let body = h["body"].to_string();
        let headers = h["retry"]
            .as_u64()
            .map(|s| format!("Retry-After: {s}\r\n"))
            .unwrap_or_default();
        let script = h["status"]
            .as_u64()
            .map(|s| Answer(s as u16, &headers, &body, Duration::ZERO))
            .into_iter()
            .collect();
        let f = Fixture::fast(script);
        assert_eq!(
            dispatch(&f, &case["input"]),
            case["output"],
            "{}",
            case["name"]
        );
        assert_eq!(f.count(), usize::from(!h.is_null()));
        if let Some(path) = h["path"].as_str() {
            let requests = f.requests.lock().unwrap();
            assert!(requests[0].starts_with(&format!("GET {path} HTTP/")));
            assert!(!requests[0].to_ascii_lowercase().contains("authorization:"));
        }
    }
}

#[test]
fn manual_refresh_bypasses_completed_book_cache_and_surfaces_outages() {
    let f = Fixture::fast(vec![
        ok(r#"{"data":[{"platinum":9}]}"#),
        ok(r#"{"data":[{"platinum":5}]}"#),
        Answer(503, "", "", Duration::ZERO),
    ]);
    let mut input = json!({"action":"book","slug":"sample"});
    assert_eq!(dispatch(&f, &input)["rows"][0]["platinum"], 9);
    assert_eq!(dispatch(&f, &input)["rows"][0]["platinum"], 9);
    assert_eq!(f.count(), 1);
    input["force"] = json!(true);
    assert_eq!(dispatch(&f, &input)["rows"][0]["platinum"], 5);
    let failed = dispatch(&f, &input);
    assert_eq!(failed["status"], 503);
    assert!(failed.get("rows").is_none());
    assert_eq!(f.count(), 3);
}

#[test]
fn private_and_unknown_commands_never_reach_public_dispatch() {
    for action in [
        "state",
        "login",
        "logout",
        "restore",
        "orders",
        "pin",
        "edit",
        "delete",
        "online",
        "ingame",
        "invisible",
        "rivenMine",
        "rivenCreate",
        "rivenUpdate",
        "rivenClose",
        "unknown",
    ] {
        assert!(
            PublicCommand::parse(action, None, &Value::Null, false, false).is_none(),
            "{action}"
        );
    }
}

#[test]
fn ducats_batch_cannot_bypass_interactive_quotes_throttle() {
    let f = Fixture::fast(vec![
        ok(r#"{"payload":{"previous_hour":[]}}"#),
        Answer(429, "Retry-After: 12\r\n", "{}", Duration::ZERO),
    ]);
    assert_eq!(
        f.client.ducats().unwrap()["payload"]["previous_hour"],
        json!([])
    );
    assert_eq!(f.count(), 1);
    assert_eq!(
        f.client.get(Request::LowestSell("sample")),
        Err(Error::RateLimited {
            status: 429,
            retry_after: Duration::from_secs(12)
        })
    );
    assert!(matches!(
        f.client.ducats(),
        Err(Error::RateLimited { status: 429, .. })
    ));
    assert!(matches!(
        f.client.get(Request::Book("sample")),
        Err(Error::RateLimited { status: 429, .. })
    ));
    assert_eq!(f.count(), 2);
    let reqs = f.requests.lock().unwrap();
    assert!(reqs[0].starts_with("GET /v1/tools/ducats HTTP/"));
    assert!(!reqs[0].to_ascii_lowercase().contains("authorization:"));
}
