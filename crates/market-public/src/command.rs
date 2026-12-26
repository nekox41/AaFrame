//! Unwired read-only adapter for the existing wm_account action contract.
//! The Tauri host must retain its main-window check and run HTTP/joins on
//! spawn_blocking. Supply a lazy app-owned feed callback; HTTP must not start a socket.
use crate::{Error, PublicMarket, Request, RivenAction};
use serde_json::{json, Value};

pub struct PublicCommand<'a>(Kind<'a>);
enum Kind<'a> {
    Read(Request<'a>, bool),
    Riven(RivenAction, &'a Value, bool),
    Feed(bool),
}

impl<'a> PublicCommand<'a> {
    /// Only these seven public actions are owned here. There is deliberately no
    /// email, password, session or URL parameter; private/unknown actions fall through.
    pub fn parse(
        action: &str,
        slug: Option<&'a str>,
        change: &'a Value,
        force: bool,
        pause: bool,
    ) -> Option<Self> {
        Some(Self(match action {
            "recent" => Kind::Read(Request::Recent, force),
            "book" => Kind::Read(Request::Book(slug.unwrap_or_default()), force),
            "history" => Kind::Read(Request::History(slug.unwrap_or_default()), force),
            "rivenItems" => Kind::Riven(RivenAction::Items, change, force),
            "rivenAttrs" => Kind::Riven(RivenAction::Attributes, change, force),
            "rivenSearch" => Kind::Riven(RivenAction::Search, change, force),
            "feed" => Kind::Feed(pause),
            _ => return None,
        }))
    }

    /// `feed` receives true for pause and false for poll. Do not put network IO
    /// under the worker/account mutex. Results are ready for the existing UI to consume.
    pub fn run(self, market: &PublicMarket, feed: impl FnOnce(bool) -> Value) -> Value {
        match self.0 {
            Kind::Riven(cmd, change, force) => market.riven(cmd, change, force),
            Kind::Feed(pause) => feed(pause),
            Kind::Read(req, force) => {
                let result = req.path().and_then(|path| {
                    market.cached_policy(&path, req.ttl(), force, || market.fetch(req, &path))
                });
                match result {
                    Ok((v, _)) => (*v).clone(),
                    Err(Error::InvalidSlug) => json!({"error":"无效物品"}),
                    Err(Error::InvalidResponse) if matches!(req, Request::History(_)) => {
                        json!({"error":"统计数据格式异常"})
                    }
                    Err(Error::InvalidResponse) => json!({"error":"订单格式异常"}),
                    Err(Error::RateLimited {
                        status,
                        retry_after,
                    }) => json!({"status":status,"retryAfter":retry_after.as_secs().max(1),
                               "error":if status == 509 {"WM 带宽受限，请稍后重试"} else {"WM 请求限速，请稍后重试"}}),
                    Err(Error::Http(status)) => {
                        json!({"status":status,"error":format!("WM 查询失败（{status}）")})
                    }
                    Err(_) => json!({"error":"WM 网络异常，请稍后重试"}),
                }
            }
        }
    }
}
