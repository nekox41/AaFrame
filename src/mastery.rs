use serde_json::{json, Value};
use std::sync::OnceLock;

fn catalog() -> &'static Value {
    static DATA: OnceLock<Value> = OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(
            include_str!("../ui/mastery-data.js").trim_start_matches("const masteryData="),
        )
        .expect("mastery catalog")
    })
}
pub(super) fn name(id: &str) -> Option<&'static str> {
    catalog()["names"][id].as_str()
}

pub(super) fn append(data: &Value, items: &mut Vec<Value>) {
    let saved = data["items"]
        .as_array()
        .and_then(|a| a.iter().find(|x| x["category"] == "mastery"))
        .unwrap_or(&Value::Null);
    let history =
        data["XPInfo"].as_array().is_some_and(|a| !a.is_empty()) || saved["history"] == true;
    let mut levels = json!({});
    let mut index = std::collections::HashMap::new();
    for g in catalog()["gear"].as_array().unwrap() {
        let id = g["id"].as_str().unwrap();
        index.insert(id, g);
        if let Some(n) = saved["levels"][id].as_u64() {
            levels[id] = json!(n.min(g["cap"].as_u64().unwrap()));
        }
    }
    for field in [
        "Suits",
        "LongGuns",
        "Pistols",
        "Melee",
        "Sentinels",
        "SentinelWeapons",
        "SpaceSuits",
        "SpaceGuns",
        "SpaceMelee",
        "MechSuits",
        "Hoverboards",
        "Kubrows",
        "MoaPets",
        "XPInfo",
    ] {
        for x in data[field].as_array().into_iter().flatten() {
            let Some(id) = x["ItemType"].as_str() else {
                continue;
            };
            let Some(g) = index.get(id) else { continue };
            let cap = g["cap"].as_u64().unwrap();
            let limit = if field == "XPInfo" {
                cap
            } else {
                cap.min(30 + 2 * x["Polarized"].as_u64().unwrap_or(0).min(5))
            };
            let rank = if x["Mastered"] == true {
                limit
            } else if let Some(xp) = x["XP"].as_f64() {
                ((xp / (5. * g["rate"].as_f64().unwrap())).sqrt() as u64).min(limit)
            } else {
                continue;
            };
            levels[id] = json!(rank.max(levels[id].as_u64().unwrap_or(0)));
        }
    }
    let mut sources = [None; 6];
    for (i, v) in sources.iter_mut().enumerate() {
        *v = saved["sources"][i].as_u64().filter(|n| *n <= 100000);
    }
    if let Some(rows) = data["Missions"].as_array() {
        sources[..4].fill(Some(0));
        let mut seen = std::collections::HashSet::new();
        for r in rows {
            let Some(tag) = r["Tag"].as_str() else {
                continue;
            };
            let node = &catalog()["regions"][tag];
            if r["Completes"].as_u64().unwrap_or(0) == 0 || node.is_null() {
                continue;
            }
            for tier in 0..=usize::from(r["Tier"] == 1) {
                if seen.insert((tag, tier)) {
                    *sources[2 * node[1].as_u64().unwrap() as usize + tier]
                        .as_mut()
                        .unwrap() += node[0].as_u64().unwrap();
                }
            }
        }
    }
    if let Some(skills) = data["PlayerSkills"].as_object() {
        sources[4..].fill(Some(0));
        for (k, v) in skills {
            if k.starts_with("LPS_") {
                let n = sources[4 + usize::from(k.starts_with("LPS_DRIFT_"))]
                    .as_mut()
                    .unwrap();
                *n = (*n + v.as_u64().unwrap_or(0).min(10) * 1500).min(75000);
            }
        }
    }
    let rank = [
        &data["MasteryRank"],
        &data["PlayerLevel"],
        &data["LevelInfo"]["PlayerLevel"],
        &saved["rank"],
    ]
    .iter()
    .find_map(|v| v.as_u64().filter(|n| *n <= 60));
    let xp = [
        &data["MasteryXP"],
        &data["MasteryXp"],
        &data["LevelInfo"]["MasteryXP"],
        &saved["xp"],
    ]
    .iter()
    .find_map(|v| v.as_u64().filter(|n| *n <= 10000000));
    if history
        || rank.is_some()
        || xp.is_some()
        || !levels.as_object().unwrap().is_empty()
        || sources.iter().any(Option::is_some)
    {
        items.push(json!({"category":"mastery","name":"Mastery","count":1,"levels":levels,"sources":sources,"rank":rank,"xp":xp,"history":history}));
    }
}

#[test]
fn sold_and_duplicate_gear() {
    let id = "/Lotus/Powersuits/Ninja/AshPrime";
    let mut a = vec![];
    append(
        &json!({"XPInfo":[{"ItemType":id,"XP":900000},{"ItemType":id,"XP":1000},{"ItemType":"unknown","XP":4000}],"PlayerSkills":{"LPS_DRIFT_RIDING":3}}),
        &mut a,
    );
    assert_eq!(a[0]["levels"][id], 30);
    assert_eq!(a[0]["levels"].as_object().unwrap().len(), 1);
    assert_eq!(a[0]["sources"][5], 4500);
    let mut b = vec![];
    append(&json!({"items":a}), &mut b);
    assert_eq!(a, b);
}
