use serde_json::{json, Value};
use std::collections::BTreeMap;

fn number(v: &Value) -> Option<u64> {
    v.as_u64().filter(|n| *n <= 9_007_199_254_740_991)
}
fn table(rows: &Value, usage: bool) -> Value {
    let mut out = BTreeMap::<&str, Value>::new();
    for row in rows.as_array().into_iter().flatten().take(10000) {
        let Some(id) = row["type"].as_str().filter(|s| {
            s.starts_with("/Lotus/")
                && s.len() < 300
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"/_-.".contains(&c))
        }) else {
            continue;
        };
        let entry = out.entry(id).or_insert_with(|| json!({"type":id}));
        for key in ["kills", "headshots", "assists"] {
            if let Some(n) = number(&row[key]) {
                entry[key] = json!(n.max(number(&entry[key]).unwrap_or(0)))
            }
        }
        if usage {
            if let Some(n) = row["equipTime"].as_f64().filter(|x| *x >= 0. && *x < 1e14) {
                entry["equipTime"] = json!(n.max(entry["equipTime"].as_f64().unwrap_or(0.)))
            }
        }
    }
    Value::Array(out.into_values().collect())
}
pub(super) fn append(root: &Value, data: &Value, items: &mut Vec<Value>) {
    let saved = data["items"]
        .as_array()
        .and_then(|a| a.iter().find(|r| r["category"] == "profile"))
        .unwrap_or(&Value::Null);
    let player = &root["Results"][0];
    let sources = [
        data,
        root,
        player,
        &root["Profile"],
        &data["Profile"],
        saved,
    ];
    let name = sources.iter().find_map(|x| {
        ["DisplayName", "displayName", "PlayerName"]
            .iter()
            .find_map(|k| {
                x[*k].as_str().map(str::trim).filter(|s| {
                    !s.is_empty()
                        && s.chars().count() <= 40
                        && s.chars()
                            .all(|c| c.is_alphanumeric() || " ._-#[]".contains(c))
                        && !(s.len() == 24 && s.bytes().all(|c| c.is_ascii_hexdigit()))
                })
            })
    });
    let value = |k: &str| sources.iter().find_map(|x| number(&x[k]));
    let plat = value("PremiumCredits");
    let credits = value("RegularCredits");
    let stats = |k: &str| {
        sources
            .iter()
            .find_map(|x| x["Stats"].get(k).filter(|v| v.is_array()))
            .unwrap_or(&Value::Null)
    };
    let enemies = table(stats("Enemies"), false);
    let weapons = table(stats("Weapons"), true);
    if name.is_none()
        && plat.is_none()
        && credits.is_none()
        && enemies == json!([])
        && weapons == json!([])
    {
        return;
    }
    items.push(json!({"category":"profile","name":"Profile","count":1,"displayName":name,"PremiumCredits":plat,"RegularCredits":credits,"PlayerLevel":value("PlayerLevel").filter(|n|*n<=60),"Stats":{"Enemies":enemies,"Weapons":weapons}}))
}

#[test]
fn profile_roundtrip() {
    let input = json!({"DisplayName":"Tenno_测试","PremiumCredits":0,"RegularCredits":123,"Stats":{"Enemies":[{"type":"/Lotus/A","kills":12},{"type":"/Lotus/A","kills":8},{"type":"unknown","kills":4}],"Weapons":[{"type":"/Lotus/B","equipTime":2.5,"private":"discard"}]}});
    let mut a = vec![];
    append(&input, &input, &mut a);
    assert_eq!(
        a[0]["Stats"]["Enemies"],
        json!([{"type":"/Lotus/A","kills":12}])
    );
    assert_eq!(a[0]["PremiumCredits"], 0);
    assert!(!a[0].to_string().contains("discard"));
    let saved = json!({"items":a});
    let mut b = vec![];
    append(&saved, &saved, &mut b);
    assert_eq!(a, b);
}
