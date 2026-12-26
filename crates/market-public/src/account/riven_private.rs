//! Authenticated v1 auctions. This is *not* the Bearer-authenticated v2 order API.
use super::{Account, Secret};
use crate::{
    rivens::{attribute, weapon},
    Error, MAX_BODY,
};
use serde_json::{json, Map, Value};
use std::{collections::HashSet, io::Read, time::Duration};
use zeroize::Zeroizing;

fn keys(v: &Value, allowed: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|o| o.keys().all(|k| allowed.contains(&k.as_str())))
}
fn integer(v: &Value, min: u64, max: u64) -> bool {
    v.as_f64()
        .is_some_and(|n| n.fract() == 0.0 && n >= min as f64 && n <= max as f64)
}
fn id(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| {
        s.len() == 24
            && s.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}
fn valid_item(i: &Value) -> bool {
    if !keys(
        i,
        &[
            "name",
            "weapon_url_name",
            "polarity",
            "mod_rank",
            "mastery_level",
            "re_rolls",
            "attributes",
        ],
    ) || !i["weapon_url_name"].as_str().is_some_and(weapon)
        || !i["name"].as_str().is_some_and(|s| {
            (2..=49).contains(&s.len())
                && s.as_bytes()[0].is_ascii_alphabetic()
                && s.bytes().all(|b| b.is_ascii_alphabetic() || b == b'-')
        })
        || !matches!(
            i["polarity"].as_str(),
            Some("madurai" | "vazarin" | "naramon" | "zenurik" | "unairu" | "penjaga")
        )
        || !integer(&i["mod_rank"], 0, 8)
        || !integer(&i["mastery_level"], 8, 16)
        || !integer(&i["re_rolls"], 0, 99999)
    {
        return false;
    }
    let Some(a) = i["attributes"]
        .as_array()
        .filter(|v| (2..=4).contains(&v.len()))
    else {
        return false;
    };
    let mut pos = 0;
    let mut seen = HashSet::new();
    for x in a {
        let Some(slug) = x["url_name"].as_str().filter(|s| attribute(s)) else {
            return false;
        };
        if !keys(x, &["url_name", "value", "positive"])
            || !seen.insert(slug)
            || !x["value"]
                .as_f64()
                .is_some_and(|n| n.is_finite() && n != 0.0 && n.abs() <= 5000.0)
        {
            return false;
        }
        match x["positive"].as_bool() {
            Some(true) => pos += 1,
            Some(false) => {}
            None => return false,
        }
    }
    (2..=3).contains(&pos) && a.len() - pos <= 1
}

struct Request {
    method: &'static str,
    path: String,
    body: Option<Value>,
}
fn request(s: &Secret, action: &str, c: &Value) -> Option<Request> {
    if action == "rivenMine" {
        let user = &s.user;
        if !c.is_null()
            || !(1..=64).contains(&user.len())
            || matches!(user.as_str(), "." | "..")
            || !user
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.-#".contains(&b))
        {
            return None;
        }
        return Some(Request {
            method: "GET",
            path: format!(
                "/v1/profile/{}/auctions",
                user.to_ascii_lowercase().replace('#', "%23")
            ),
            body: None,
        });
    }
    let create = action == "rivenCreate";
    let path = if create {
        if !keys(c, &["item", "starting_price", "buyout_price"]) || !valid_item(&c["item"]) {
            return None;
        }
        "/v1/auctions/create".into()
    } else {
        let id = id(&c["id"]).filter(|id| s.riven_ids.contains(*id))?;
        let path = format!("/v1/auctions/entry/{id}");
        if action == "rivenClose" && keys(c, &["id"]) {
            return Some(Request {
                method: "PUT",
                path: format!("{path}/close"),
                body: None,
            });
        }
        if action != "rivenUpdate"
            || !keys(c, &["id", "starting_price", "buyout_price", "visible"])
            || !c["visible"].is_boolean()
        {
            return None;
        }
        path
    };
    let start = &c["starting_price"];
    let buy = c.get("buyout_price")?;
    if !integer(start, 1, 900000)
        || !(buy.is_null() || integer(buy, start.as_f64()? as u64, 900000))
    {
        return None;
    }
    let mut body = json!({"starting_price": start,"buyout_price": buy});
    if create {
        body["item"] = c["item"].clone();
        body["item"]["type"] = json!("riven");
        body["minimal_reputation"] = json!(0);
        body["private"] = json!(false);
        body["note"] = json!("");
    } else {
        body["visible"] = c["visible"].clone()
    }
    Some(Request {
        method: if create { "POST" } else { "PUT" },
        path,
        body: Some(body),
    })
}

fn fields(v: &Value, ks: &[&str]) -> Value {
    Value::Object(
        ks.iter()
            .filter_map(|&k| {
                v.get(k)
                    .filter(|x| !x.is_array() && !x.is_object())
                    .map(|x| (k.to_owned(), x.clone()))
            })
            .collect::<Map<_, _>>(),
    )
}
// Only copy UI fields: a server-added private field must not reach the WebView.
// Guard even an echoed credential inside a normally public string.
fn echoes(v: &Value, token: &str) -> bool {
    match v {
        Value::String(s) => s.contains(token),
        Value::Object(m) => m.values().any(|v| echoes(v, token)),
        Value::Array(a) => a.iter().any(|v| echoes(v, token)),
        _ => false,
    }
}
fn rows(doc: &Value, s: &Secret) -> Result<(Value, HashSet<String>), Error> {
    let mut rows = Vec::new();
    let mut owned = HashSet::new();
    let mut malformed = false;
    for r in doc["payload"]["auctions"]
        .as_array()
        .ok_or(Error::InvalidRivenQuery)?
    {
        if r["item"]["type"] != "riven" || r["closed"] == true {
            continue;
        }
        let owner = &r["owner"]["ingame_name"];
        if !owner
            .as_str()
            .is_some_and(|n| !n.is_empty() && n.eq_ignore_ascii_case(&s.user))
        {
            continue;
        }
        let mut row = fields(r, &["id", "visible", "starting_price", "buyout_price"]);
        row["owner"] = fields(&r["owner"], &["ingame_name", "status"]);
        let item = &r["item"];
        let mut safe = fields(
            item,
            &[
                "type",
                "riven_type",
                "name",
                "weapon_url_name",
                "polarity",
                "mod_rank",
                "mastery_level",
                "re_rolls",
            ],
        );
        let Some(original) = item["attributes"].as_array() else {
            malformed = true;
            continue;
        };
        let attrs: Vec<_> = original
            .iter()
            .filter(|v| {
                v["url_name"].as_str().is_some_and(attribute)
                    && v["positive"].is_boolean()
                    && v["value"].as_f64().is_some_and(f64::is_finite)
            })
            .map(|v| fields(v, &["url_name", "positive", "value"]))
            .collect();
        if !original.is_empty() && attrs.is_empty() {
            malformed = true;
            continue;
        }
        safe["attributes"] = Value::Array(attrs);
        row["item"] = safe;
        if echoes(&row, &s.token) {
            continue;
        }
        let Some(id) = id(&row["id"]) else { continue };
        owned.insert(id.to_owned());
        rows.push(row);
    }
    if rows.is_empty() && malformed {
        return Err(Error::InvalidResponse);
    }
    Ok((json!({"rows":rows}), owned))
}
enum Failure {
    Http(u16, Option<u64>),
    Other(Error),
}
impl From<Error> for Failure {
    fn from(error: Error) -> Self {
        Self::Other(error)
    }
}
impl Account {
    /// User-initiated private auction command. Only synthetic sessions are used in tests.
    pub fn riven_private(&mut self, action: &str, change: &Value) -> Value {
        let Some(s) = self.secret.as_ref() else {
            return json!({"login":true,"error":"请先登录 WM"});
        };
        let Some(call) = request(s, action, change) else {
            return json!({"error":"紫卡参数无效"});
        };
        match self.send_riven(&call) {
            Ok(doc) if action == "rivenMine" => {
                let s = self
                    .secret
                    .as_mut()
                    .expect("session retained after successful request");
                match rows(&doc, s) {
                    Ok((out, ids)) => {
                        s.riven_ids = ids;
                        out
                    }
                    Err(Error::InvalidRivenQuery) => json!({"error":"紫卡参数无效"}),
                    Err(_) => json!({"error":"紫卡数据暂不可用"}),
                }
            }
            Ok(_) => {
                if action == "rivenClose" {
                    if let (Some(s), Some(id)) = (&mut self.secret, id(&change["id"])) {
                        s.riven_ids.remove(id);
                    }
                }
                json!({"ok":true})
            }
            Err(Failure::Other(Error::RateLimited {
                status,
                retry_after,
            })) => {
                json!({"status":status,"retryAfter":retry_after.as_secs().max(1),"error":format!("WM 紫卡请求失败（{status}）"),"login":false})
            }
            Err(Failure::Http(status, retry_after)) => {
                if status == 401 {
                    self.logout();
                }
                let mut out = json!({"status":status,"error":format!("WM 紫卡请求失败（{status}）"),"login":status==401});
                if let Some(seconds) = retry_after {
                    out["retryAfter"] = json!(seconds);
                }
                out
            }
            Err(_) => json!({"error":"紫卡数据暂不可用"}),
        }
    }
    fn send_riven(&self, call: &Request) -> Result<Value, Failure> {
        let s = self.secret.as_ref().ok_or(Error::InvalidRivenQuery)?;
        self.public.permit()?;
        let auth = Zeroizing::new(format!("JWT {}", s.token.as_str()));
        let req = self
            .public
            .agent
            .request(call.method, &format!("{}{}", self.public.base, call.path))
            .timeout(Duration::from_secs(12))
            .set("Platform", &s.platform)
            .set("Language", "en")
            .set("Accept", "application/json")
            .set("auth_type", "header")
            .set("Authorization", auth.as_str());
        let res = match if let Some(body) = &call.body {
            req.set("Content-Type", "application/json")
                .send_bytes(&serde_json::to_vec(body).map_err(|_| Error::InvalidRivenQuery)?)
        } else {
            req.call()
        } {
            Ok(r) | Err(ureq::Error::Status(_, r)) => r,
            Err(_) => return Err(Error::Network.into()),
        };
        match res.status() {
            200..=299 => {}
            301 | 302 | 303 | 307 | 308 if res.header("Location").is_some() => {
                return Err(Error::Network.into())
            }
            status @ (429 | 509) => {
                let secs = res
                    .header("Retry-After")
                    .and_then(|s| s.trim().parse().ok())
                    .unwrap_or(10u64)
                    .clamp(1, 86400);
                let retry_after = Duration::from_secs(secs);
                self.public.throttle(status, retry_after);
                return Err(Error::RateLimited {
                    status,
                    retry_after,
                }
                .into());
            }
            status => {
                return Err(Failure::Http(
                    status,
                    res.header("Retry-After")
                        .and_then(|s| s.trim().parse::<u64>().ok())
                        .filter(|n| *n > 0),
                ))
            }
        }
        if call.method != "GET" {
            return Ok(Value::Null);
        }
        let mut bytes = Zeroizing::new(Vec::new());
        res.into_reader()
            .take(MAX_BODY as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| Error::Network)?;
        if bytes.len() > MAX_BODY {
            return Err(Error::InvalidResponse.into());
        }
        serde_json::from_slice(&bytes).map_err(|_| Error::InvalidResponse.into())
    }
}

#[cfg(test)]
mod tests;
