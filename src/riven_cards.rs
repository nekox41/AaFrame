//! Convert revealed upgrades to allowlisted per-card data. Never retain the
//! original fingerprint, object IDs or arbitrary fields from a saved record.
use serde_json::{json, Value};
use std::sync::OnceLock;

fn catalog() -> &'static Value {
    static DATA: OnceLock<Value> = OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(include_str!("riven_catalog.json")).expect("riven catalog")
    })
}

fn card(row: &Value, saved: bool) -> Option<Value> {
    let parsed: Value;
    let (kind, fp) = if saved {
        if row["category"] != "riven_card" {
            return None;
        }
        (row["riven_type"].as_str()?, row)
    } else {
        let class = row["ItemType"]
            .as_str()?
            .strip_prefix("/Lotus/Upgrades/Mods/Randomized/")?;
        let kind = catalog()["kinds"][class].as_str()?;
        let raw = &row["UpgradeFingerprint"];
        let fp = if let Some(text) = raw.as_str() {
            if text.len() > 16384 {
                return None;
            }
            parsed = serde_json::from_str(text).ok()?;
            &parsed
        } else {
            raw
        };
        (kind, fp)
    };
    let field = |original: &str, normalized: &str| &fp[if saved { normalized } else { original }];
    let weapon = field("compat", "weapon").as_str()?;
    let (disposition, unknown_weapon) = match catalog()["gear"][weapon].as_f64() {
        Some(d) => (d, false),
        None if saved => (
            fp["disposition"]
                .as_f64()
                .filter(|d| *d > 0.0 && *d <= 2.0)?,
            fp["unknown_weapon"].as_bool().unwrap_or(false),
        ),
        None => (1.0, true),
    };
    let rank = if !saved && fp["lvl"].is_null() {
        0
    } else {
        field("lvl", "mod_rank").as_u64().filter(|n| *n <= 8)?
    };
    let mr = field("lvlReq", "mastery_level")
        .as_u64()
        .filter(|n| (8..=16).contains(n))?;
    let rolls = if !saved && fp["rerolls"].is_null() {
        0
    } else {
        field("rerolls", "re_rolls")
            .as_u64()
            .filter(|n| *n <= 99999)?
    };
    let polarity = match field("pol", "polarity").as_str()? {
        "AP_ATTACK" | "madurai" => "madurai",
        "AP_DEFENSE" | "vazarin" => "vazarin",
        "AP_TACTIC" | "naramon" => "naramon",
        _ => return None,
    };
    let mut traits = Vec::new();
    if saved {
        let list = fp["attributes"].as_array()?;
        if list.len() > 4 {
            return None;
        }
        for a in list {
            let roll = a["roll"].as_f64().filter(|x| (0.0..=1.0).contains(x))?;
            traits.push((a["stat"].as_str()?, a["positive"].as_bool()?, roll));
        }
    } else {
        for (key, positive) in [("buffs", true), ("curses", false)] {
            if !positive && fp[key].is_null() {
                continue;
            }
            let list = fp[key].as_array()?;
            if list.len() > 3 {
                return None;
            }
            for a in list {
                let n = a["Value"].as_u64().filter(|v| *v <= 0x3fff_ffff)?;
                traits.push((a["Tag"].as_str()?, positive, n as f64 / 1073741823.0));
            }
        }
    }
    let buffs = traits.iter().filter(|t| t.1).count();
    let curses = traits.len() - buffs;
    if !(2..=3).contains(&buffs) || curses > 1 {
        return None;
    }
    let mut attributes = Vec::new();
    let mut parts = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for (tag, positive, roll) in traits {
        let stat = &catalog()["stats"][kind][tag];
        if !seen.insert(tag) || stat[if positive { 6 } else { 7 }] != true {
            return None;
        }
        let base = stat[3].as_f64()?;
        if positive {
            parts.push((roll, base, stat));
        }
        let weight = match (positive, buffs, curses) {
            (true, 2, 0) => 0.66,
            (true, 2, 1) => 0.825,
            (true, 3, 0) => 0.5,
            (true, 3, 1) => 0.625,
            (false, 2, _) => -0.33,
            _ => -0.5,
        };
        let unit = stat[2].as_str()?;
        let scale = if unit == "%" { 100.0 } else { 1.0 };
        let v = base * 15.0 * disposition * (rank + 1) as f64 * weight * (0.9 + 0.2 * roll) * scale;
        attributes.push(
            json!({"stat":tag,"roll":roll,"positive":positive,"url_name":stat[0],
            "label":stat[1],"value":(v*10.0).round()/10.0,"unit":unit}),
        );
    }
    parts.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.total_cmp(&b.1)));
    let mut name = parts[0].2[4].as_str()?.to_owned();
    name.get_mut(..1)?.make_ascii_uppercase();
    if buffs == 3 {
        name.push('-');
        name.push_str(parts[1].2[4].as_str()?);
    }
    name.push_str(parts[buffs - 1].2[5].as_str()?);
    let mut result = json!({"category":"riven_card","weapon":weapon,"name":name,"riven_type":kind,
        "disposition":disposition,"mod_rank":rank,"mastery_level":mr,"re_rolls":rolls,
        "polarity":polarity,"attributes":attributes});
    if unknown_weapon {
        result["unknown_weapon"] = json!(true);
    }
    Some(result)
}

pub(super) fn append(data: &Value, items: &mut Vec<Value>) {
    let saved = data["format"] == "aa-items-v1";
    if let Some(rows) = data[if saved { "items" } else { "Upgrades" }].as_array() {
        items.extend(rows.iter().filter_map(|r| card(r, saved)).take(2000));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn revealed_card_roundtrip_and_missing_fields() {
        let fp = json!({"compat":"/Lotus/Weapons/Tenno/Rifle/Rifle","lvl":8,"lvlReq":10,"rerolls":0,
          "pol":"AP_TACTIC","buffs":[{"Tag":"WeaponCritChanceMod","Value":1073741823},
          {"Tag":"WeaponCritDamageMod","Value":0}],"curses":[],"ignored":"not-for-disk"});
        let row = json!({"ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare",
            "UpgradeFingerprint":fp.to_string()});
        let result = card(&row, false).unwrap();
        assert_eq!(result["name"], "Critatis");
        assert_eq!(result["polarity"], "naramon");
        assert_eq!(result["attributes"][0]["value"], 220.5);
        assert!(!result.to_string().contains("not-for-disk"));
        assert_eq!(card(&result, true).unwrap(), result);
        let mut invalid = result;
        invalid["attributes"][0]["stat"] = json!("unsupported");
        assert!(card(&invalid, true).is_none());
        assert!(card(&json!({"category":"rivens","count":3}), true).is_none());
    }

    #[test]
    fn omits_zero_rank_zero_rerolls_curses_and_unknown_weapon() {
        let fp = json!({
            "compat":"/Lotus/Weapons/Tenno/Rifle/FutureUnreleasedRifle",
            "lvlReq":12,
            "pol":"AP_ATTACK",
            "buffs":[
                {"Tag":"WeaponCritChanceMod","Value":1073741823},
                {"Tag":"WeaponCritDamageMod","Value":0}
            ]
        });
        let row = json!({
            "ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare",
            "UpgradeFingerprint":fp.to_string()
        });
        let parsed = card(&row, false).expect("card with omitted defaults and unknown weapon");
        assert_eq!(parsed["mod_rank"], 0);
        assert_eq!(parsed["re_rolls"], 0);
        assert_eq!(parsed["disposition"], 1.0);
        assert_eq!(parsed["unknown_weapon"], true);
        assert_eq!(parsed["polarity"], "madurai");
        assert_eq!(parsed["attributes"].as_array().unwrap().len(), 2);
        assert_eq!(card(&parsed, true).unwrap(), parsed);

        let mut bad_rank = fp.clone();
        bad_rank["lvl"] = json!(9);
        let bad_row = json!({
            "ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare",
            "UpgradeFingerprint":bad_rank.to_string()
        });
        assert!(card(&bad_row, false).is_none());

        let mut bad_rolls = fp;
        bad_rolls["rerolls"] = json!(100000);
        let bad_row = json!({
            "ItemType":"/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare",
            "UpgradeFingerprint":bad_rolls.to_string()
        });
        assert!(card(&bad_row, false).is_none());
    }
}
