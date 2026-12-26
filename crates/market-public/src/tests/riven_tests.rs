use super::*;
use crate::RivenAction::*;
fn search() -> Value {
    json!({"weapon_url_name":"demo_(weapon)","positive_stats":["critical_chance","base_damage_/_melee_damage"],"negative_stats":"zoom","polarity":"madurai","sort_by":"price_desc","roll":"rolled","min":10,"max":300})
}
#[test]
fn riven_path_filters_shapes_cache_force_and_missing_fields() {
    let data = r#"{"payload":{"auctions":[{"id":"test","owner":{"ingame_name":"Demo","status":"online","private":"discard"},"item":{"type":"riven","weapon_url_name":"demo_(weapon)","name":"Example","re_rolls":1,"attributes":[{"url_name":"critical_chance","positive":true,"value":100}]},"visible":true,"starting_price":30,"buyout_price":100},{"item":{"type":"riven","attributes":[]},"closed":true},{"item":{"type":"riven","attributes":[]},"visible":false},{"item":{"type":"lich"}},{"item":{"type":"riven"}},{"item":{"type":"riven","attributes":[]},"starting_price":50}]}}"#;
    let f = Fixture::fast(vec![ok(data), ok(r#"{"payload":{"auctions":[]}}"#)]);
    let query = search();
    let rows = f.client.riven(Search, &query, false);
    assert_eq!(rows["rows"].as_array().unwrap().len(), 2);
    assert_eq!(
        rows["rows"][0]["owner"],
        json!({"ingame_name":"Demo","status":"online"})
    );
    assert_eq!(rows["rows"][1]["owner"], json!({}));
    let mut reordered = query.clone();
    reordered["positive_stats"]
        .as_array_mut()
        .unwrap()
        .reverse();
    assert_eq!(f.client.riven(Search, &reordered, false)["cached"], true);
    assert_eq!(f.count(), 1);
    let requests = f.requests.lock().unwrap();
    let req = &requests[0];
    assert!(req.contains("GET /v1/auctions/search?type=riven&weapon_url_name=demo_%28weapon%29&sort_by=price_desc&price_min=10&price_max=300&re_rolls_min=1&positive_stats=base_damage_%2F_melee_damage%2Ccritical_chance&negative_stats=zoom&polarity=madurai"));
    assert!(!req.to_ascii_lowercase().contains("authorization:"));
    drop(requests);
    assert_eq!(f.client.riven(Search, &query, true), json!({"rows":[]}));
    assert_eq!(
        f.client.riven(Search, &query, false),
        json!({"rows":[],"cached":true})
    );
    assert_eq!(f.count(), 2);
}
#[test]
fn catalogs_v2_v1_fallback_and_cache() {
    let f = Fixture::fast(vec![
        Answer(404, "", "", Duration::ZERO),
        ok(
            r#"{"payload":{"items":[{"url_name":"demo","group":"primary","item_name":"测试"},{"slug":"demo_zaw","group":"zaw","i18n":{"en":{"name":"Demo"},"zh-hans":{"name":"演示"}}},{"url_name":"bad/slug"}]}}"#,
        ),
        ok(
            r#"{"data":[{"slug":"base_damage_/_melee_damage","effect":"伤害"},{"slug":"bad/slug"}]}"#,
        ),
    ]);
    let items = f.client.riven(Items, &Value::Null, false);
    assert_eq!(
        items,
        json!({"rows":[{"slug":"demo","zh":"测试","en":"demo","riven_type":"rifle"},{"slug":"demo_zaw","zh":"演示","en":"Demo","riven_type":"zaw"}]})
    );
    assert_eq!(f.client.riven(Items, &Value::Null, false), items);
    assert_eq!(
        f.client.riven(Attributes, &Value::Null, false),
        json!({"rows":[{"slug":"base_damage_/_melee_damage","zh":"伤害"}]})
    );
    let req = f.requests.lock().unwrap();
    assert_eq!(req.len(), 3);
    assert!(req[0].contains("/v2/riven/weapons"));
    assert!(req[1].contains("/v1/riven/items"));
    assert!(req[2].contains("/v2/riven/attributes"));
    assert!(req
        .iter()
        .all(|s| s.to_ascii_lowercase().contains("language: zh-hans")));
}
#[test]
fn malformed_invalid_and_http_errors_are_not_empty_or_cached() {
    let f = Fixture::fast(vec![
        ok(r#"{"payload":{}}"#),
        Answer(503, "", "", Duration::ZERO),
        ok(r#"{"payload":{"auctions":[]}}"#),
    ]);
    let q = search();
    for key in [
        "min",
        "max",
        "weapon_url_name",
        "positive_stats",
        "negative_stats",
        "sort_by",
        "roll",
        "polarity",
    ] {
        let mut bad = q.clone();
        bad[key] = json!({"bad":true});
        assert_eq!(
            f.client.riven(Search, &bad, false),
            json!({"error":"紫卡参数无效"})
        );
    }
    assert_eq!(f.count(), 0);
    assert_eq!(
        f.client.riven(Search, &q, false),
        json!({"error":"紫卡数据暂不可用"})
    );
    assert_eq!(f.client.riven(Search, &q, false)["status"], 503);
    assert_eq!(f.client.riven(Search, &q, false), json!({"rows":[]}));
    assert_eq!(f.count(), 3);
}
#[test]
fn riven_timeout_is_not_empty_book() {
    let f = Fixture::new(
        vec![Answer(
            200,
            "",
            r#"{"payload":{"auctions":[]}}"#,
            Duration::from_millis(150),
        )],
        Duration::from_millis(20),
    );
    assert_eq!(
        f.client.riven(Search, &search(), false),
        json!({"error":"紫卡数据暂不可用"})
    );
}

#[test]
fn malformed_attributes_do_not_hide_renderable_auctions() {
    let doc: Value = serde_json::from_str(include_str!(
        "../../../../tests/fixtures/riven-malformed-public.json"
    ))
    .unwrap();
    let body = doc["doc"].to_string();
    let f = Fixture::fast(vec![Answer(200, "", &body, Duration::ZERO)]);
    assert_eq!(f.client.riven(Search, &search(), false), doc["expected"]);
}

#[test]
fn entirely_malformed_provider_rows_are_not_an_empty_market() {
    let f = Fixture::fast(vec![ok(
        r#"{"payload":{"auctions":[{"item":{"type":"riven","attributes":[null]}}]}}"#,
    )]);
    assert_eq!(
        f.client.riven(Search, &search(), false),
        json!({"error":"紫卡数据暂不可用"})
    );
}
