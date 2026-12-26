use super::*;
use crate::{
    account::{self, vault::Store, wire},
    PublicMarket,
};
use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    sync::Arc,
    thread,
};

const TOKEN: &str = "synthetic-riven-token-only";
const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaa";
const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbb";
struct Memory;
impl Store for Memory {
    fn load(&self) -> Result<Option<Secret>, account::Error> {
        Ok(None)
    }
    fn save(&self, _: &Secret) -> Result<(), account::Error> {
        Ok(())
    }
    fn clear(&self) -> Result<(), account::Error> {
        Ok(())
    }
}
fn secret(user: &str) -> Secret {
    Secret::new(TOKEN.into(), user.into(), "switch".into()).unwrap()
}
fn listing() -> Value {
    json!({"item":{"name":"Visi-critacan","weapon_url_name":"braton","polarity":"madurai","mod_rank":0,"mastery_level":16,"re_rolls":99999,
    "attributes":[{"url_name":"base_damage_/_melee_damage","value":-123.4,"positive":true},{"url_name":"multishot","value":2.0,"positive":true}]},"starting_price":10,"buyout_price":null})
}
struct Case {
    method: &'static str,
    path: String,
    body: Option<Value>,
    code: u16,
    headers: String,
    reply: String,
}
fn case(method: &'static str, path: &str, body: Option<Value>, code: u16, reply: &str) -> Case {
    Case {
        method,
        path: path.into(),
        body,
        code,
        headers: String::new(),
        reply: reply.into(),
    }
}
fn setup(cases: Vec<Case>) -> (Account, thread::JoinHandle<()>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let market = PublicMarket::with_agent(
        format!("http://{}", l.local_addr().unwrap()),
        crate::agent(Duration::from_secs(2)).build(),
        Duration::ZERO,
    );
    let mut account = Account::make(
        Arc::new(market),
        Box::new(Memory),
        wire::Status::new("ws://127.0.0.1:9/socket".into()),
    );
    account.secret = Some(secret("De.Mo#1"));
    let h = thread::spawn(move || {
        for c in cases {
            let (mut s, _) = l.accept().unwrap();
            s.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            let mut r = BufReader::new(&s);
            let mut line = String::new();
            r.read_line(&mut line).unwrap();
            assert_eq!(line, format!("{} {} HTTP/1.1\r\n", c.method, c.path));
            let mut headers = std::collections::HashMap::new();
            loop {
                line.clear();
                r.read_line(&mut line).unwrap();
                if line == "\r\n" || line.is_empty() {
                    break;
                }
                let (k, v) = line.split_once(':').unwrap();
                headers.insert(k.to_ascii_lowercase(), v.trim().to_owned());
            }
            assert_eq!(headers["authorization"], format!("JWT {TOKEN}"));
            assert_eq!(headers["platform"], "switch");
            assert_eq!(headers["language"], "en");
            assert_eq!(headers["auth_type"], "header");
            assert_eq!(headers["accept"], "application/json");
            if let Some(body) = c.body {
                assert_eq!(headers["content-type"], "application/json");
                let mut raw = vec![0; headers["content-length"].parse().unwrap()];
                r.read_exact(&mut raw).unwrap();
                assert_eq!(serde_json::from_slice::<Value>(&raw).unwrap(), body);
            } else {
                assert_eq!(
                    headers
                        .get("content-length")
                        .map(String::as_str)
                        .unwrap_or("0"),
                    "0"
                )
            }
            write!(
                s,
                "HTTP/1.1 {} Test\r\nContent-Length: {}\r\nConnection: close\r\n{}\r\n{}",
                c.code,
                c.reply.len(),
                c.headers,
                c.reply
            )
            .unwrap();
        }
    });
    (account, h)
}
#[test]
fn four_routes_validate_own_session_and_wire_shape() {
    let inp = listing();
    let mut item = inp["item"].clone();
    item["type"] = json!("riven");
    let payload = json!({"item":item,"starting_price":10,"buyout_price":null,"minimal_reputation":0,"private":false,"note":""});
    let mut returned = item.clone();
    returned["internalToken"] = json!(TOKEN);
    returned["attributes"][0]["unsafe"] = json!(TOKEN);
    returned["attributes"]
        .as_array_mut()
        .unwrap()
        .push(Value::Null);
    let raw = json!({"payload":{"auctions":[
        {"id":A,"item":returned,"visible":false,"buyout_price":null,"starting_price":10,"owner":{"ingame_name":"de.mo#1","status":"offline","cookie":TOKEN}},
        {"id":B,"item":item,"owner":{"ingame_name":"Another"}},
        {"id":B,"item":item,"closed":true},{"id":B,"item":{"type":"lich"}},
        {"id":B,"owner":{"ingame_name":"De.Mo#1"},"item":{"type":"riven","name":format!("echoed {TOKEN}"),"attributes":[]}}
    ]}});
    let path = format!("/v1/auctions/entry/{A}");
    let close = format!("{path}/close");
    let (mut a, h) = setup(vec![
        case(
            "GET",
            "/v1/profile/de.mo%231/auctions",
            None,
            200,
            &raw.to_string(),
        ),
        case("POST", "/v1/auctions/create", Some(payload), 201, ""),
        case(
            "PUT",
            &path,
            Some(json!({"starting_price":12,"buyout_price":15,"visible":true})),
            204,
            "",
        ),
        case("PUT", &close, None, 503, TOKEN),
        case("PUT", &close, None, 200, TOKEN),
    ]);
    let c = json!({"id":A});
    assert_eq!(
        a.riven_private("rivenClose", &c),
        json!({"error":"紫卡参数无效"})
    );
    let got = a.riven_private("rivenMine", &Value::Null);
    assert_eq!(
        got,
        json!({"rows":[{"id":A,"item":item,"visible":false,"buyout_price":null,"starting_price":10,"owner":{"ingame_name":"de.mo#1","status":"offline"}}]})
    );
    assert!(!got.to_string().contains(TOKEN));
    assert_eq!(
        a.riven_private("rivenClose", &json!({"id":B})),
        json!({"error":"紫卡参数无效"})
    );
    assert_eq!(a.riven_private("rivenCreate", &inp), json!({"ok":true}));
    assert_eq!(
        a.riven_private(
            "rivenUpdate",
            &json!({"id":A,"starting_price":12,"buyout_price":15,"visible":true})
        ),
        json!({"ok":true})
    );
    assert_eq!(
        a.riven_private("rivenClose", &c),
        json!({"status":503,"login":false,"error":"WM 紫卡请求失败（503）"})
    );
    assert_eq!(a.riven_private("rivenClose", &c), json!({"ok":true}));
    assert_eq!(
        a.riven_private("rivenClose", &c),
        json!({"error":"紫卡参数无效"})
    );
    h.join().unwrap();
}
#[test]
fn schemas_are_closed_and_bounds_match_worker() {
    let mut s = secret("Player");
    s.riven_ids.insert(A.into());
    for (key, v) in [
        ("starting_price", json!(0)),
        ("starting_price", json!(900001)),
        ("starting_price", json!(1.5)),
        ("buyout_price", json!(9)),
        ("buyout_price", json!("15")),
        ("url", json!("other")),
    ] {
        let mut c = listing();
        c[key] = v;
        assert!(request(&s, "rivenCreate", &c).is_none());
    }
    let mut c = listing();
    c.as_object_mut().unwrap().remove("buyout_price");
    assert!(request(&s, "rivenCreate", &c).is_none());
    for (k, v) in [
        ("name", json!("x")),
        ("weapon_url_name", json!("../x")),
        ("polarity", json!("bad")),
        ("re_rolls", json!(100000)),
        ("mod_rank", json!(9)),
        ("mastery_level", json!(7)),
        ("type", json!("riven")),
    ] {
        let mut c = listing();
        c["item"][k] = v;
        assert!(request(&s, "rivenCreate", &c).is_none());
    }
    for (k, v) in [
        ("value", json!(0)),
        ("value", json!(5001)),
        ("positive", json!(false)),
        ("url_name", json!("multishot")),
        ("url_name", json!("foo/bar")),
        ("token", json!("x")),
    ] {
        let mut c = listing();
        c["item"]["attributes"][0][k] = v;
        assert!(request(&s, "rivenCreate", &c).is_none());
    }
    for v in [
        json!({"id":A,"visible":false}),
        json!({"id":A,"starting_price":1,"buyout_price":null,"visible":"true"}),
        json!({"id":A,"starting_price":1,"buyout_price":null,"visible":true,"item":{}}),
    ] {
        assert!(request(&s, "rivenUpdate", &v).is_none())
    }
    assert!(request(&s, "rivenMine", &json!({})).is_none());
    assert!(request(&s, "rivenClose", &json!({"id":A,"url":"x"})).is_none());
    for u in [".", "..", "a/b", "a?b", "汉字"] {
        assert!(request(&secret(u), "rivenMine", &Value::Null).is_none())
    }
    assert!(request(&s, "other", &json!({"id":A})).is_none());
}
#[test]
fn logout_and_401_drop_ownership_even_for_same_username() {
    let path = "/v1/profile/de.mo%231/auctions";
    let raw = json!({"payload":{"auctions":[{"id":A,"owner":{"ingame_name":"De.Mo#1"},"item":{"type":"riven","attributes":[]}}]}}).to_string();
    let (mut a, h) = setup(vec![
        case("GET", path, None, 200, &raw),
        case("GET", path, None, 401, TOKEN),
    ]);
    assert_eq!(
        a.riven_private("rivenMine", &Value::Null)["rows"][0]["id"],
        A
    );
    a.logout();
    assert_eq!(
        a.riven_private("rivenClose", &json!({"id":A})),
        json!({"login":true,"error":"请先登录 WM"})
    );
    a.secret = Some(secret("De.Mo#1"));
    assert_eq!(
        a.riven_private("rivenClose", &json!({"id":A})),
        json!({"error":"紫卡参数无效"})
    );
    assert_eq!(
        a.riven_private("rivenMine", &Value::Null),
        json!({"status":401,"error":"WM 紫卡请求失败（401）","login":true})
    );
    assert_eq!(a.snapshot()["connected"], false);
    h.join().unwrap();
}
#[test]
fn cooldown_covers_all_market_routes_and_private_errors_are_static() {
    for (code, expected) in [(429, 3), (509, 3)] {
        let mut c = case("GET", "/v1/profile/de.mo%231/auctions", None, code, TOKEN);
        c.headers = "Retry-After: 3\r\n".into();
        let (mut a, h) = setup(vec![c]);
        let first = a.riven_private("rivenMine", &Value::Null);
        assert_eq!(
            first,
            json!({"status":code,"error":format!("WM 紫卡请求失败（{code}）"),"login":false,"retryAfter":expected})
        );
        assert_eq!(a.riven_private("rivenCreate", &listing())["status"], code);
        assert_eq!(
            a.public
                .riven(crate::RivenAction::Items, &Value::Null, false)["status"],
            code
        );
        h.join().unwrap();
    }
    for (reply, want) in [("invalid", "紫卡数据暂不可用"), ("{}", "紫卡参数无效")] {
        let (mut a, h) = setup(vec![case(
            "GET",
            "/v1/profile/de.mo%231/auctions",
            None,
            200,
            reply,
        )]);
        assert_eq!(
            a.riven_private("rivenMine", &Value::Null),
            json!({"error":want})
        );
        h.join().unwrap();
    }
}

#[test]
fn refreshed_ownership_and_redirects_are_closed() {
    let path = "/v1/profile/de.mo%231/auctions";
    let checked = TcpListener::bind("127.0.0.1:0").unwrap();
    checked.set_nonblocking(true).unwrap();
    let redirect = format!(
        "Location: http://{}/must-not-follow\r\n",
        checked.local_addr().unwrap()
    );
    let raw = json!({"payload":{"auctions":[{"id":A,"owner":{"ingame_name":"De.Mo#1"},"item":{"type":"riven","attributes":[]}}]}}).to_string();
    let mut c = case("GET", path, None, 307, "");
    c.headers = redirect;
    let mut unavailable = case("GET", path, None, 503, TOKEN);
    unavailable.headers = "Retry-After: 9\r\n".into();
    let (mut a, h) = setup(vec![
        case("GET", path, None, 200, &raw),
        case("GET", path, None, 200, r#"{"payload":{"auctions":[]}}"#),
        c,
        unavailable,
    ]);
    assert_eq!(
        a.riven_private("rivenMine", &Value::Null)["rows"][0]["id"],
        A
    );
    assert_eq!(
        a.riven_private("rivenMine", &Value::Null),
        json!({"rows":[]})
    );
    assert_eq!(
        a.riven_private("rivenClose", &json!({"id":A})),
        json!({"error":"紫卡参数无效"})
    );
    assert_eq!(
        a.riven_private("rivenMine", &Value::Null),
        json!({"error":"紫卡数据暂不可用"})
    );
    assert_eq!(
        checked.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    assert_eq!(
        a.riven_private("rivenMine", &Value::Null),
        json!({"error":"WM 紫卡请求失败（503）","status":503,"login":false,"retryAfter":9})
    );
    h.join().unwrap();
}

#[test]
fn no_owner_proof_no_mutation() {
    let path = "/v1/profile/de.mo%231/auctions";
    let raw=json!({"payload":{"auctions":[
        {"id":A,"item":{"type":"riven","attributes":[]},"owner":{"ingame_name":"DE.MO#1"}},
        {"id":B,"item":{"type":"riven","attributes":[]}},
        {"id":"cccccccccccccccccccccccc","item":{"type":"riven","attributes":[]},"owner":{"ingame_name":null}},
        {"id":"dddddddddddddddddddddddd","item":{"type":"riven","attributes":[]},"owner":{"ingame_name":""}},
        {"id":"eeeeeeeeeeeeeeeeeeeeeeee","item":{"type":"riven","attributes":[]},"owner":{"ingame_name":"SomebodyElse"}}
    ]}}).to_string();
    let (mut a, h) = setup(vec![case("GET", path, None, 200, &raw)]);
    let result = a.riven_private("rivenMine", &Value::Null);
    assert_eq!(result["rows"].as_array().unwrap().len(), 1);
    assert_eq!(result["rows"][0]["id"], A);
    for id in [
        B,
        "cccccccccccccccccccccccc",
        "dddddddddddddddddddddddd",
        "eeeeeeeeeeeeeeeeeeeeeeee",
    ] {
        assert_eq!(
            a.riven_private("rivenClose", &json!({"id":id})),
            json!({"error":"紫卡参数无效"})
        );
        assert_eq!(
            a.riven_private(
                "rivenUpdate",
                &json!({"id":id,"starting_price":10,"buyout_price":null,"visible":false})
            ),
            json!({"error":"紫卡参数无效"})
        );
    }
    h.join().unwrap();
}

#[test]
fn malformed_only_auction_response_is_not_an_empty_book() {
    let path = "/v1/profile/de.mo%231/auctions";
    let raw=json!({"payload":{"auctions":[{"id":A,"owner":{"ingame_name":"De.Mo#1"},"item":{"type":"riven","attributes":[null]}}]}}).to_string();
    let (mut a, h) = setup(vec![case("GET", path, None, 200, &raw)]);
    assert_eq!(
        a.riven_private("rivenMine", &Value::Null),
        json!({"error":"紫卡数据暂不可用"})
    );
    assert_eq!(
        a.riven_private("rivenClose", &json!({"id":A})),
        json!({"error":"紫卡参数无效"})
    );
    h.join().unwrap();
}
