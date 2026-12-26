//! Staged native account implementation, never installed as a production command.
#![cfg_attr(not(any(windows, test)), allow(dead_code))]
pub mod actor;
mod riven_private;
mod vault;
mod wire;
use crate::PublicMarket;
use serde_json::{json, Value};
use std::{collections::HashMap, io::Read, sync::Arc, time::Duration};
use vault::Store;
use zeroize::Zeroizing;
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    InvalidInput,
    NotLoggedIn,
    AlreadyLoggedIn,
    Expired,
    Network,
    RateLimited,
    Http(u16),
    InvalidResponse,
    Vault,
    StatusUnavailable,
    StatusRejected,
    OrderNotFetched,
    InvalidPatch,
    PinPaused,
    UnsafeLogging,
}
struct Secret {
    token: Zeroizing<String>,
    user: String,
    platform: String,
    // Auth-session scoped: never persisted, never shared across login/logout.
    riven_ids: std::collections::HashSet<String>,
}
impl Secret {
    fn new(token: String, user: String, platform: String) -> Result<Self, Error> {
        let token = Zeroizing::new(token);
        if token.is_empty()
            || token.len() > 16384
            || !token.bytes().all(|b| b.is_ascii_graphic())
            || user.is_empty()
            || user.len() > 256
            || user.contains(token.as_str())
            || !matches!(platform.as_str(), "pc" | "ps4" | "xbox" | "switch")
        {
            return Err(Error::InvalidResponse);
        }
        Ok(Self {
            token,
            user,
            platform,
            riven_ids: Default::default(),
        })
    }
}
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Presence {
    Ingame,
    Online,
    Invisible,
}
impl Presence {
    fn text(self) -> &'static str {
        match self {
            Self::Ingame => "ingame",
            Self::Online => "online",
            Self::Invisible => "invisible",
        }
    }
    fn parse(v: &Value) -> Option<Self> {
        match v.as_str()? {
            "ingame" => Some(Self::Ingame),
            "online" => Some(Self::Online),
            "invisible" => Some(Self::Invisible),
            _ => None,
        }
    }
}
#[derive(Clone, Debug, Default)]
pub struct Patch {
    pub platinum: Option<u64>,
    pub quantity: Option<u64>,
    pub visible: Option<bool>,
}
pub struct Account {
    public: Arc<PublicMarket>,
    vault: Box<dyn Store>,
    secret: Option<Secret>,
    mine: HashMap<String, Value>,
    wire: wire::Status,
    warning: &'static str,
    restore_blocked: bool,
}
impl Account {
    /// Expose only the compile-time log safety condition for host smoke tests.
    /// No vault, secret or network access.
    pub fn credentials_logging_protected() -> bool {
        log::STATIC_MAX_LEVEL <= log::LevelFilter::Info
    }

    // Dependency audit: tungstenite TRACE can print complete token-carrying frames.
    // Refuse real initialization unless DEBUG/TRACE are statically eliminated.
    #[cfg(windows)]
    pub fn new(public: Arc<PublicMarket>) -> Result<Self, Error> {
        if !Self::credentials_logging_protected() {
            return Err(Error::UnsafeLogging);
        }
        let dir = std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or(Error::Vault)?)
            .join("AaWarframe");
        Ok(Self::make(
            public,
            Box::new(vault::Vault::new(&dir, vault::Dpapi)),
            wire::Status::new("wss://ws.warframe.market/socket".into()),
        ))
    }
    fn make(public: Arc<PublicMarket>, vault: Box<dyn Store>, wire: wire::Status) -> Self {
        Self {
            public,
            vault,
            secret: None,
            mine: HashMap::new(),
            wire,
            warning: "",
            restore_blocked: false,
        }
    }
    pub fn snapshot(&self) -> Value {
        json!({"connected":self.secret.is_some(),"user":self.secret.as_ref().map(|s|s.user.as_str()).unwrap_or(""),"status":self.wire.state.map(Presence::text).unwrap_or(""),"warning":self.warning})
    }
    pub fn restore(&mut self) -> Result<Value, Error> {
        if self.secret.is_none() && !self.restore_blocked {
            self.secret = self.vault.load()?;
        }
        Ok(self.snapshot())
    }
    pub fn logout(&mut self) -> Value {
        self.wire.close();
        self.mine.clear();
        self.secret = None;
        self.restore_blocked = true;
        self.warning = if self.vault.clear().is_err() {
            "无法清除本地会话"
        } else {
            ""
        };
        self.snapshot()
    }
    fn persist(&mut self) {
        self.warning = if self
            .secret
            .as_ref()
            .is_some_and(|s| self.vault.save(s).is_err())
        {
            "无法保存登录状态，本次会话仍可使用"
        } else {
            ""
        };
    }
    pub fn login(&mut self, email: &str, password: &str) -> Result<Value, Error> {
        if self.secret.is_some() {
            return Err(Error::AlreadyLoggedIn);
        }
        if email.is_empty() || password.is_empty() || email.len() > 1024 || password.len() > 4096 {
            return Err(Error::InvalidInput);
        }
        let email = serde_json::to_string(email).map_err(|_| Error::InvalidInput)?;
        let pwd = Zeroizing::new(serde_json::to_string(password).map_err(|_| Error::InvalidInput)?);
        let body=Zeroizing::new(format!("{{\"email\":{email},\"password\":{},\"device_id\":\"aa-warframe-tools\",\"auth_type\":\"header\"}}",pwd.as_str()));
        let (doc, fresh) = self.http(
            "POST",
            "/v1/auth/signin",
            Some(body.as_bytes()),
            false,
            true,
        )?;
        let token = fresh.ok_or(Error::InvalidResponse)?;
        let player = doc
            .pointer("/payload/user")
            .or_else(|| doc.pointer("/data/user"))
            .filter(|v| v.is_object())
            .ok_or(Error::InvalidResponse)?;
        let user = ["ingame_name", "ingameName", "name"]
            .iter()
            .find_map(|k| player[*k].as_str())
            .unwrap_or("WM");
        let platform = player["platform"]
            .as_str()
            .filter(|p| matches!(*p, "pc" | "ps4" | "xbox" | "switch"))
            .unwrap_or("pc");
        self.secret = Some(Secret::new(
            token.to_string(),
            user.into(),
            platform.into(),
        )?);
        self.restore_blocked = false;
        self.persist();
        Ok(self.snapshot())
    }
    pub fn refresh_presence(&mut self) -> Result<Value, Error> {
        let token = self
            .secret
            .as_ref()
            .ok_or(Error::NotLoggedIn)?
            .token
            .as_str();
        let res = self.wire.refresh(token);
        if res == Err(Error::Expired) {
            self.logout();
        }
        res?;
        Ok(self.snapshot())
    }
    pub fn set_presence(&mut self, p: Presence) -> Result<Value, Error> {
        self.refresh_presence()?;
        let result = self.wire.set(p);
        if result == Err(Error::Expired) {
            self.logout();
        }
        result?;
        Ok(self.snapshot())
    }
    pub fn orders(&mut self) -> Result<Value, Error> {
        // Rotation can happen before the body is decoded. Protect against both
        // the current and previous auth token being echoed in a normally public
        // row string, in addition to dropping unknown response fields.
        let previous = Zeroizing::new(
            self.secret
                .as_ref()
                .ok_or(Error::NotLoggedIn)?
                .token
                .to_string(),
        );
        let (doc, _) = self.http("GET", "/v2/orders/my", None, true, true)?;
        let current = self
            .secret
            .as_ref()
            .ok_or(Error::NotLoggedIn)?
            .token
            .as_str();
        let mut mine = HashMap::new();
        let mut orders = Vec::new();
        for row in doc["data"].as_array().ok_or(Error::InvalidResponse)? {
            let id = row["id"]
                .as_str()
                .filter(|v| valid_id(v))
                .ok_or(Error::InvalidResponse)?;
            let mut safe = serde_json::Map::new();
            for key in [
                "id",
                "perTrade",
                "itemId",
                "type",
                "platinum",
                "quantity",
                "visible",
                "rank",
                "subtype",
                "updatedAt",
            ] {
                if let Some(v) = row
                    .get(key)
                    .filter(|v| v.is_string() || v.is_boolean() || v.is_number() || v.is_null())
                {
                    safe.insert(key.into(), v.clone());
                }
            }
            if safe
                .values()
                .filter_map(Value::as_str)
                .any(|s| s.contains(previous.as_str()) || s.contains(current))
            {
                return Err(Error::InvalidResponse);
            }
            let safe = Value::Object(safe);
            mine.insert(id.into(), safe.clone());
            orders.push(safe);
        }
        self.mine = mine;
        let mut s = self.snapshot();
        s["orders"] = json!(orders);
        Ok(s)
    }
    pub fn edit(&mut self, id: &str, patch: Patch) -> Result<Value, Error> {
        let order = self
            .mine
            .get(id)
            .filter(|_| valid_id(id))
            .ok_or(Error::OrderNotFetched)?;
        let mut p = serde_json::Map::new();
        if let Some(v) = patch.platinum {
            if !(1..=900000).contains(&v) {
                return Err(Error::InvalidPatch);
            }
            p.insert("platinum".into(), json!(v));
        }
        if let Some(v) = patch.quantity {
            let unit = order["perTrade"].as_u64().filter(|v| *v > 0).unwrap_or(1);
            if !(1..=9999).contains(&v) || v % unit != 0 {
                return Err(Error::InvalidPatch);
            }
            p.insert("quantity".into(), json!(v));
        }
        if let Some(v) = patch.visible {
            p.insert("visible".into(), json!(v));
        }
        if p.is_empty() {
            return Err(Error::InvalidPatch);
        }
        let b = serde_json::to_vec(&p).map_err(|_| Error::InvalidPatch)?;
        self.http("PATCH", &format!("/v2/order/{id}"), Some(&b), true, false)?;
        if let Some(Value::Object(order)) = self.mine.get_mut(id) {
            order.extend(p);
        }
        let mut s = self.snapshot();
        s["ok"] = json!(true);
        Ok(s)
    }
    pub fn pin(&mut self, id: &str, price: u64) -> Result<Value, Error> {
        self.refresh_presence()?;
        if self.wire.state != Some(Presence::Ingame)
            || self.mine.get(id).and_then(|o| o["visible"].as_bool()) != Some(true)
        {
            return Err(Error::PinPaused);
        }
        self.edit(
            id,
            Patch {
                platinum: Some(price),
                ..Default::default()
            },
        )
    }
    pub fn delete(&mut self, id: &str) -> Result<Value, Error> {
        if !valid_id(id) || !self.mine.contains_key(id) {
            return Err(Error::OrderNotFetched);
        }
        self.http("DELETE", &format!("/v2/order/{id}"), None, true, false)?;
        self.mine.remove(id);
        let mut s = self.snapshot();
        s["ok"] = json!(true);
        Ok(s)
    }
    fn http(
        &mut self,
        method: &str,
        path: &str,
        body: Option<&[u8]>,
        auth: bool,
        parse: bool,
    ) -> Result<(Value, Option<Zeroizing<String>>), Error> {
        let (authorization, platform) = if auth {
            let s = self.secret.as_ref().ok_or(Error::NotLoggedIn)?;
            (
                Zeroizing::new(format!("Bearer {}", s.token.as_str())),
                s.platform.clone(),
            )
        } else {
            (Zeroizing::new("JWT".into()), "pc".into())
        };
        self.public.permit().map_err(|e| {
            if matches!(e, crate::Error::RateLimited { .. }) {
                Error::RateLimited
            } else {
                Error::Network
            }
        })?;
        let req = self
            .public
            .agent
            .request(method, &format!("{}{path}", self.public.base))
            .set("Authorization", authorization.as_str())
            .set("Platform", &platform)
            .set("Language", "en")
            .set("auth_type", "header")
            .set("Content-Type", "application/json")
            .set("Accept", "application/json");
        let response = match if let Some(b) = body {
            req.send_bytes(b)
        } else {
            req.call()
        } {
            Ok(r) => r,
            Err(ureq::Error::Status(_, r)) => r,
            Err(_) => return Err(Error::Network),
        };
        let status = response.status();
        if status == 401 && auth {
            self.logout();
            return Err(Error::Expired);
        }
        if matches!(status, 429 | 509) {
            let n = response
                .header("Retry-After")
                .and_then(|h| h.parse::<u64>().ok())
                .unwrap_or(10)
                .clamp(1, 86400);
            self.public.throttle(status, Duration::from_secs(n));
            return Err(Error::RateLimited);
        }
        if !(200..300).contains(&status) {
            return Err(Error::Http(status));
        }
        let fresh = response
            .header("authorization")
            .and_then(|h| h.split_once(' '))
            .filter(|(s, t)| {
                (s.eq_ignore_ascii_case("JWT") || s.eq_ignore_ascii_case("Bearer"))
                    && !t.is_empty()
                    && t.len() <= 16384
                    && t.bytes().all(|b| b.is_ascii_graphic())
            })
            .map(|(_, t)| Zeroizing::new(t.to_owned()));
        if auth {
            if let (Some(s), Some(new)) = (&mut self.secret, &fresh) {
                if s.token.as_str() != new.as_str() {
                    s.token = Zeroizing::new(new.to_string());
                    self.wire.close();
                    self.persist();
                }
            }
        }
        if !parse {
            return Ok((Value::Null, fresh));
        }
        let mut bytes = Zeroizing::new(Vec::new());
        response
            .into_reader()
            .take(4194305)
            .read_to_end(&mut bytes)
            .map_err(|_| Error::Network)?;
        if bytes.len() > 4194304 {
            return Err(Error::InvalidResponse);
        }
        let doc = serde_json::from_slice(&bytes).map_err(|_| Error::InvalidResponse)?;
        Ok((doc, fresh))
    }
}
fn valid_id(id: &str) -> bool {
    id.len() == 24 && id.bytes().all(|x| x.is_ascii_hexdigit())
}
#[cfg(test)]
mod tests;
