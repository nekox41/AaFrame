//! Read-only public market client. Keep a single instance at the future app boundary;
//! call its blocking methods off the UI thread. No URL, JWT or account input.
pub mod account;
mod cache;
pub mod command;
pub mod feed;
mod http;
mod rivens;
pub use rivens::RivenAction;

use cache::State;
use serde_json::{json, Value};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

const MAX_BODY: usize = 4 * 1024 * 1024;
const BASE: &str = "https://api.warframe.market";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    InvalidSlug,
    Network,
    InvalidResponse,
    RateLimited { status: u16, retry_after: Duration },
    Http(u16),
    Busy,
    InvalidRivenQuery,
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum Request<'a> {
    Recent,
    Book(&'a str),
    History(&'a str),
    LowestSell(&'a str),
}

impl Request<'_> {
    fn path(self) -> Result<String, Error> {
        let slug = match self {
            Self::Recent => return Ok("/v2/orders/recent".into()),
            Self::Book(s) | Self::History(s) | Self::LowestSell(s) => s,
        };
        if slug.is_empty()
            || slug.len() > 160
            || !slug
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-'))
        {
            return Err(Error::InvalidSlug);
        }
        Ok(match self {
            Self::Book(_) => format!("/v2/orders/item/{slug}"),
            Self::History(_) => format!("/v1/items/{slug}/statistics"),
            Self::LowestSell(_) => format!("/v2/orders/item/{slug}/top"),
            Self::Recent => unreachable!(),
        })
    }
    fn ttl(self) -> Duration {
        Duration::from_secs(match self {
            Self::Recent => 2,
            Self::Book(_) | Self::LowestSell(_) => 30,
            Self::History(_) => 300,
        })
    }
}

pub struct PublicMarket {
    agent: ureq::Agent,
    base: String,
    state: Mutex<State>,
    interval: Duration,
}

impl PublicMarket {
    /// Uses the platform trust store (Schannel on Windows) and rejects redirects.
    pub fn new() -> Result<Self, Error> {
        let tls = native_tls::TlsConnector::new().map_err(|_| Error::Network)?;
        let agent = agent(Duration::from_secs(12))
            .tls_connector(Arc::new(tls))
            .build();
        Ok(Self::with_agent(
            BASE.into(),
            agent,
            Duration::from_millis(400),
        ))
    }
    fn with_agent(base: String, agent: ureq::Agent, interval: Duration) -> Self {
        Self {
            agent,
            base,
            state: Mutex::new(State::default()),
            interval,
        }
    }

    /// Returns worker-compatible {rows}, {history}, or JSON number/null for
    /// LowestSell. Errors never become null or fall back to an expired quote.
    /// Immutable shared results avoid cloning large order books for followers.
    pub fn get(&self, request: Request<'_>) -> Result<Arc<Value>, Error> {
        let path = request.path()?;
        self.cached(&path, request.ttl(), || self.fetch(request, &path))
    }
}

fn agent(timeout: Duration) -> ureq::AgentBuilder {
    ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(timeout)
        .user_agent("AaWarframeTools/0.2.21")
}

fn decode(request: Request<'_>, doc: Value) -> Result<Value, Error> {
    match request {
        Request::LowestSell(_) => {
            let mut low = None;
            for order in doc["data"]["sell"]
                .as_array()
                .ok_or(Error::InvalidResponse)?
            {
                if order["visible"] == false {
                    continue;
                }
                let p = order["platinum"].as_u64().ok_or(Error::InvalidResponse)?;
                if p > 0 {
                    low = Some(low.map_or(p, |old: u64| old.min(p)));
                }
            }
            Ok(json!(low))
        }
        Request::History(_) => {
            let history = doc
                .pointer("/payload/statistics_closed")
                .filter(|v| v.is_object())
                .ok_or(Error::InvalidResponse)?;
            Ok(json!({"history":history}))
        }
        Request::Recent | Request::Book(_) => {
            let rows = doc["data"].as_array().ok_or(Error::InvalidResponse)?;
            Ok(json!({"rows": rows}))
        }
    }
}

#[cfg(test)]
mod tests;
