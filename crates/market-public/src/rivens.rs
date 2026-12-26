//! Staged public-only riven directory and search. The existing worker remains
//! responsible for authenticated auction changes until account migration.
use super::{Error, PublicMarket};
use serde_json::{json, Map, Value};
use std::{collections::HashSet, time::Duration};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RivenAction {
    Items,
    Attributes,
    Search,
}

pub(super) fn weapon(s: &str) -> bool {
    (1..=100).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_()-".contains(&b))
}
pub(super) fn attribute(s: &str) -> bool {
    matches!(s, "base_damage_/_melee_damage" | "fire_rate_/_attack_speed")
        || ((1..=80).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_'))
}
fn encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.*".contains(&b) {
            out.push(b as char)
        } else {
            out.push_str(&format!("%{b:02X}"))
        }
    }
    out
}
fn query(change: &Value) -> Result<String, Error> {
    let err = Error::InvalidRivenQuery;
    let c = change.as_object().ok_or(err.clone())?;
    if c.keys().any(|k| {
        ![
            "weapon_url_name",
            "positive_stats",
            "negative_stats",
            "polarity",
            "sort_by",
            "roll",
            "min",
            "max",
        ]
        .contains(&k.as_str())
    }) {
        return Err(err);
    }
    let strval = |key: &str, default: &str| -> Result<String, Error> {
        match c.get(key) {
            None => Ok(default.into()),
            Some(v) => v
                .as_str()
                .map(str::to_owned)
                .ok_or(Error::InvalidRivenQuery),
        }
    };
    let w = strval("weapon_url_name", "")?;
    let n = strval("negative_stats", "")?;
    let polarity = strval("polarity", "")?;
    let sort = strval("sort_by", "price_asc")?;
    let roll = match c.get("roll") {
        None | Some(Value::Null) => String::new(),
        _ => strval("roll", "")?,
    };
    let mut p = Vec::new();
    if let Some(v) = c.get("positive_stats") {
        for a in v.as_array().ok_or(err.clone())? {
            p.push(a.as_str().filter(|s| attribute(s)).ok_or(err.clone())?)
        }
    }
    if !weapon(&w)
        || p.len() > 3
        || p.iter().copied().collect::<HashSet<_>>().len() != p.len()
        || (!n.is_empty() && (!attribute(&n) || p.contains(&n.as_str())))
        || !matches!(
            polarity.as_str(),
            "" | "madurai" | "vazarin" | "naramon" | "zenurik" | "unairu" | "penjaga"
        )
        || !matches!(sort.as_str(), "price_asc" | "price_desc")
        || !matches!(roll.as_str(), "" | "zero" | "rolled")
    {
        return Err(err);
    }
    let mut q = format!("type=riven&weapon_url_name={}&sort_by={}", encode(&w), sort);
    let price = |key: &str| -> Result<Option<u64>, Error> {
        c.get(key)
            .map(|v| {
                v.as_u64()
                    .filter(|n| *n <= 900000)
                    .ok_or(Error::InvalidRivenQuery)
            })
            .transpose()
    };
    let (min, max) = (price("min")?, price("max")?);
    if matches!((min,max),(Some(a),Some(b)) if a>b) {
        return Err(err);
    }
    for (k, v) in [("min", min), ("max", max)] {
        if let Some(v) = v {
            q.push_str(&format!("&price_{k}={v}"))
        }
    }
    match roll.as_str() {
        "zero" => q.push_str("&re_rolls_max=0"),
        "rolled" => q.push_str("&re_rolls_min=1"),
        _ => {}
    }
    p.sort_unstable(); // canonical cache key; order of required stats has no search meaning
    if !p.is_empty() {
        q.push_str(&format!("&positive_stats={}", encode(&p.join(","))))
    }
    if !n.is_empty() {
        q.push_str(&format!("&negative_stats={}", encode(&n)))
    }
    if !polarity.is_empty() {
        q.push_str(&format!("&polarity={polarity}"))
    }
    Ok(q)
}
fn copy_fields(v: &Value, keys: &[&str]) -> Map<String, Value> {
    keys.iter()
        .filter_map(|k| v.get(k).map(|x| (k.to_string(), x.clone())))
        .collect()
}
fn string_or<'a>(values: &[&'a Value]) -> Option<&'a str> {
    values
        .iter()
        .find_map(|v| v.as_str().filter(|s| !s.is_empty()))
}
fn decode(action: RivenAction, doc: Value) -> Result<Value, Error> {
    let mut rows = Vec::new();
    if action == RivenAction::Search {
        let mut malformed = false;
        for r in doc["payload"]["auctions"]
            .as_array()
            .ok_or(Error::InvalidResponse)?
        {
            let i = &r["item"];
            if i["type"] != "riven" || r["closed"] == true || r["visible"] == false {
                continue;
            }
            // Missing optional fields keep the old shape; malformed attributes cannot
            // be rendered by the existing frontend's Array.map().
            if !i["attributes"].as_array().is_some_and(|attrs| {
                attrs.iter().all(|a| {
                    a.is_object()
                        && a["url_name"].as_str().is_some_and(|v| !v.is_empty())
                        && a["positive"].is_boolean()
                        && a["value"].as_f64().is_some_and(f64::is_finite)
                })
            }) {
                malformed = true;
                continue;
            }
            let mut row = copy_fields(
                r,
                &["id", "item", "visible", "starting_price", "buyout_price"],
            );
            row.insert(
                "owner".into(),
                Value::Object(copy_fields(&r["owner"], &["ingame_name", "status"])),
            );
            rows.push(Value::Object(row));
        }
        if rows.is_empty() && malformed {
            return Err(Error::InvalidResponse);
        }
    } else {
        let items = action == RivenAction::Items;
        let key = if items { "items" } else { "attributes" };
        let data = doc
            .get("data")
            .filter(|v| !v.is_null())
            .unwrap_or(&doc["payload"][key]);
        for x in data.as_array().ok_or(Error::InvalidResponse)? {
            let Some(slug) = string_or(&[&x["slug"], &x["url_name"]]) else {
                continue;
            };
            if !(if items { weapon(slug) } else { attribute(slug) }) {
                continue;
            }
            let mut row = json!({"slug":slug});
            if let Some(zh) =
                string_or(&[&x["i18n"]["zh-hans"]["name"], &x["item_name"], &x["effect"]])
            {
                row["zh"] = json!(zh)
            }
            if let Some(en) = string_or(&[&x["i18n"]["en"]["name"], &x["url_name"]]) {
                row["en"] = json!(en)
            }
            if items {
                let group = x["group"].as_str().unwrap_or("");
                let typ = string_or(&[&x["rivenType"], &x["riven_type"]]).unwrap_or("");
                let kind = if matches!(group, "archgun" | "kitgun" | "zaw") {
                    group
                } else if matches!(
                    typ,
                    "rifle" | "shotgun" | "pistol" | "melee" | "archgun" | "kitgun" | "zaw"
                ) {
                    typ
                } else {
                    match group {
                        "primary" => "rifle",
                        "secondary" => "pistol",
                        "melee" => "melee",
                        _ => "",
                    }
                };
                if !kind.is_empty() {
                    row["riven_type"] = json!(kind)
                }
            }
            rows.push(row);
        }
    }
    Ok(json!({"rows":rows}))
}
impl PublicMarket {
    /// Public-only worker-compatible query. No caller-selected host or credentials.
    pub fn riven(&self, action: RivenAction, change: &Value, force: bool) -> Value {
        match self.riven_result(action, change, force) {
            Ok(v) => v,
            Err(Error::InvalidRivenQuery) => json!({"error":"紫卡参数无效"}),
            Err(Error::Http(status)) => {
                json!({"status":status,"error":format!("WM 紫卡请求失败（{status}）"),"login":status==401})
            }
            Err(Error::RateLimited {
                status,
                retry_after,
            }) => {
                json!({"status":status,"retryAfter":retry_after.as_secs().max(1),"error":format!("WM 紫卡请求失败（{status}）"),"login":false})
            }
            Err(_) => json!({"error":"紫卡数据暂不可用"}),
        }
    }
    fn riven_result(
        &self,
        action: RivenAction,
        change: &Value,
        force: bool,
    ) -> Result<Value, Error> {
        let search = action == RivenAction::Search;
        if !search && !change.is_null() {
            return Err(Error::InvalidRivenQuery);
        }
        let (path, fallback) = match action {
            RivenAction::Items => ("/v2/riven/weapons".into(), Some("/v1/riven/items")),
            RivenAction::Attributes => {
                ("/v2/riven/attributes".into(), Some("/v1/riven/attributes"))
            }
            RivenAction::Search => (format!("/v1/auctions/search?{}", query(change)?), None),
        };
        let (v, hit) = self.cached_policy(
            &path,
            Duration::from_secs(if search { 20 } else { 604800 }),
            force,
            || {
                let language = if search { "en" } else { "zh-hans" };
                let (doc, size) = match self.document(&path, language, None) {
                    Err(Error::Http(404)) if fallback.is_some() => {
                        self.permit()?;
                        self.document(fallback.unwrap(), language, None)?
                    }
                    other => other?,
                };
                Ok((decode(action, doc)?, size))
            },
        )?;
        let mut reply = (*v).clone();
        if search && hit {
            reply["cached"] = json!(true)
        }
        Ok(reply)
    }
}
