//! Tauri market entry points. One shared HTTP client/rate limiter; public feed
//! and private WS own separate background workers. No subprocesses.
use aaframe_market_public::{
    account::actor::Actor, command::PublicCommand, feed::Feed, PublicMarket,
};
use serde_json::{json, Value};
use std::sync::{Arc, OnceLock};

static PUBLIC: OnceLock<Result<Arc<PublicMarket>, String>> = OnceLock::new();
static FEED: OnceLock<Result<Feed, String>> = OnceLock::new();
static ACCOUNT: OnceLock<Result<Actor, String>> = OnceLock::new();

pub(crate) fn public() -> Result<&'static Arc<PublicMarket>, String> {
    PUBLIC
        .get_or_init(|| {
            PublicMarket::new()
                .map(Arc::new)
                .map_err(|_| "WM 服务不可用".into())
        })
        .as_ref()
        .map_err(Clone::clone)
}
fn feed(pause: bool) -> Value {
    if pause && FEED.get().is_none() {
        return json!({"live":false,"paused":true,"rows":[],"activity":{}});
    }
    match FEED.get_or_init(|| Feed::new().map_err(|_| "WM 实时行情服务不可用".into())) {
        Ok(feed) if pause => feed.pause(),
        Ok(feed) => feed.poll(),
        Err(e) => json!({"live":false,"paused":pause,"rows":[],"activity":{},"error":e}),
    }
}
fn private(
    market: &Arc<PublicMarket>,
    action: String,
    email: Option<String>,
    password: Option<String>,
    change: Value,
) -> Value {
    match ACCOUNT.get_or_init(|| {
        Actor::start(market.clone()).map_err(|e| {
            if matches!(e, aaframe_market_public::account::Error::UnsafeLogging) {
                "WM 认证日志保护未就绪".into()
            } else {
                "WM 账号服务不可用".into()
            }
        })
    }) {
        Ok(actor) => actor.invoke(action, email, password, change),
        Err(e) => json!({"connected":false,"user":"","status":"","warning":"","error":e}),
    }
}

fn allowed(window: &str, action: &str) -> bool {
    window == "main"
        && matches!(
            action,
            "login"
                | "logout"
                | "orders"
                | "state"
                | "online"
                | "ingame"
                | "invisible"
                | "restore"
                | "feed"
                | "recent"
                | "book"
                | "history"
                | "pin"
                | "edit"
                | "delete"
                | "rivenItems"
                | "rivenAttrs"
                | "rivenSearch"
                | "rivenMine"
                | "rivenCreate"
                | "rivenUpdate"
                | "rivenClose"
        )
}

#[tauri::command]
pub async fn wm_account(
    window: tauri::Window,
    action: String,
    email: Option<String>,
    password: Option<String>,
    slug: Option<String>,
    change: Option<Value>,
    force: Option<bool>,
    pause: Option<bool>,
) -> Result<Value, String> {
    use zeroize::Zeroizing;
    // Authorization boundary unchanged; reject non-main requests before touching the client
    // (including public requests), and keep credential strings out of logs.
    let password = Zeroizing::new(password);
    let email = Zeroizing::new(email);
    if !allowed(window.label(), &action) {
        return Err("请求无效".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let market = public()?;
        let change = change.unwrap_or(Value::Null);
        if let Some(command) = PublicCommand::parse(
            &action,
            slug.as_deref(),
            &change,
            force.unwrap_or_default(),
            pause.unwrap_or_default(),
        ) {
            return Ok(command.run(market, feed));
        }
        Ok(private(
            market,
            action,
            email.as_ref().cloned(),
            password.as_ref().cloned(),
            change,
        ))
    })
    .await
    .map_err(|_| "WM 服务异常".to_string())?
}

#[test]
fn market_window_allowlist_unchanged() {
    assert!(allowed("main", "feed"));
    assert!(allowed("main", "restore"));
    assert!(allowed("main", "rivenMine"));
    assert!(!allowed("main", "arbitrary"));
    assert!(!allowed("rewards", "feed"));
    assert!(!allowed("rewards", "restore"));
}

#[test]
fn actual_host_feature_tree_disables_credential_frame_debug() {
    assert!(aaframe_market_public::account::Account::credentials_logging_protected());
}
