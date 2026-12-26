//! Public order subscription. One instance per app, independent of account sessions.
mod activity;
mod wire;
use activity::Activity;
use serde_json::{json, Value};
use std::{
    collections::{HashSet, VecDeque},
    io,
    net::{Shutdown, TcpStream},
    sync::{Arc, Condvar, Mutex, MutexGuard},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const URL: &str = "wss://ws.warframe.market/socket";
const MAX_QUEUE: usize = 300;
const MAX_SEEN: usize = 1000;

#[derive(Clone, Copy)]
struct Policy {
    idle: Duration,
    ack: Duration,
    backoff: [Duration; 5],
}
impl Default for Policy {
    fn default() -> Self {
        Self {
            idle: Duration::from_secs(60),
            ack: Duration::from_secs(14),
            backoff: [5, 15, 30, 60, 120].map(Duration::from_secs),
        }
    }
}

#[derive(Default)]
struct State {
    stop: bool,
    until: Option<Instant>,
    generation: u64,
    live: bool,
    stream: Option<TcpStream>,
    rows: VecDeque<Value>,
    seen: HashSet<String>,
    seen_order: VecDeque<String>,
    activity: Activity,
}
type Shared = (Mutex<State>, Condvar);

fn lock(shared: &Shared) -> MutexGuard<'_, State> {
    shared.0.lock().unwrap_or_else(|p| p.into_inner())
}
impl State {
    fn cancel(&mut self) {
        self.until = None;
        self.live = false;
        self.generation = self.generation.wrapping_add(1);
        self.rows.clear();
        if let Some(stream) = self.stream.take() {
            let _ = stream.shutdown(Shutdown::Both);
        }
    }
    fn active(&mut self, generation: u64) -> bool {
        if self.until.is_some_and(|t| t <= Instant::now()) {
            self.cancel();
        }
        !self.stop && self.until.is_some() && self.generation == generation
    }
    fn push(&mut self, order: Value) {
        let Some(id) = order["id"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 128)
        else {
            return;
        };
        let Some(item) = order["itemId"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 128)
        else {
            return;
        };
        if !matches!(order["type"].as_str(), Some("buy" | "sell"))
            || serde_json::to_vec(&order).map_or(true, |v| v.len() > 16 * 1024)
        {
            return;
        }
        if !self.seen.insert(id.to_owned()) {
            return;
        }
        self.seen_order.push_back(id.to_owned());
        if self.seen_order.len() > MAX_SEEN {
            if let Some(old) = self.seen_order.pop_front() {
                self.seen.remove(&old);
            }
        }
        self.activity.record(item, &order);
        self.rows.push_front(order);
        if self.rows.len() > MAX_QUEUE {
            self.rows.pop_back();
        }
    }
}

/// Read-only session channel. Poll/pause never perform network I/O. Dropping signals
/// cancellation; call shutdown on a background thread to wait for task completion.
pub struct Feed {
    shared: Arc<Shared>,
    worker: Option<JoinHandle<()>>,
    policy: Policy,
}
impl Feed {
    pub fn new() -> io::Result<Self> {
        Self::start(URL.to_owned(), Policy::default())
    }
    fn start(url: String, policy: Policy) -> io::Result<Self> {
        let shared = Arc::new((Mutex::new(State::default()), Condvar::new()));
        let state = shared.clone();
        let worker = thread::Builder::new()
            .name("wm-public-feed".into())
            .spawn(move || run(state, &url, policy))?;
        Ok(Self {
            shared,
            worker: Some(worker),
            policy,
        })
    }
    /// Compatible feed poll: renew the idle subscription, then drain new events once.
    pub fn poll(&self) -> Value {
        let mut state = lock(&self.shared);
        let generation = state.generation;
        state.active(generation); // expire an earlier subscription before renewing.
        if state.stop {
            return json!({"live":false,"paused":true,"rows":[],"activity":{}});
        }
        state.until = Some(Instant::now() + self.policy.idle);
        let rows: Vec<_> = state.rows.drain(..).collect();
        let activity = state.activity.summarize(&rows);
        let live = state.live;
        drop(state);
        self.shared.1.notify_all();
        json!({"live":live,"paused":false,"rows":rows,"activity":activity})
    }
    pub fn pause(&self) -> Value {
        lock(&self.shared).cancel();
        self.shared.1.notify_all();
        json!({"live":false,"paused":true,"rows":[],"activity":{}})
    }
    pub fn shutdown(mut self) -> thread::Result<()> {
        self.stop();
        self.worker.take().unwrap().join()
    }
    fn stop(&self) {
        let mut state = lock(&self.shared);
        state.stop = true;
        state.cancel();
        self.shared.1.notify_all();
    }
}
impl Drop for Feed {
    fn drop(&mut self) {
        self.stop();
    }
}

fn run(shared: Arc<Shared>, url: &str, policy: Policy) {
    let mut attempt = 0usize;
    let mut previous_generation = None;
    let mut retry_at = Instant::now();
    loop {
        let generation = {
            let mut s = lock(&shared);
            loop {
                if s.stop {
                    return;
                }
                let generation = s.generation;
                if previous_generation != Some(generation) {
                    previous_generation = Some(generation);
                    attempt = 0;
                    retry_at = Instant::now();
                }
                if s.active(generation) {
                    let now = Instant::now();
                    if now >= retry_at {
                        break generation;
                    }
                    let wait = retry_at
                        .min(s.until.unwrap())
                        .saturating_duration_since(now);
                    (s, _) = shared
                        .1
                        .wait_timeout(s, wait)
                        .unwrap_or_else(|p| p.into_inner());
                } else if s.until.is_some() || s.generation != generation {
                    continue;
                } else {
                    s = shared.1.wait(s).unwrap_or_else(|p| p.into_inner());
                }
            }
        };
        let acknowledged = wire::session(&shared, generation, url, policy.ack);
        let mut s = lock(&shared);
        if s.generation != generation {
            continue;
        }
        s.live = false;
        s.stream = None;
        if acknowledged {
            attempt = 0;
        }
        let delay = policy.backoff[attempt.min(policy.backoff.len() - 1)];
        attempt = (attempt + 1).min(policy.backoff.len() - 1);
        // Bounded random jitter to avoid synchronized reconnects.
        let jitter = Duration::from_millis(
            u64::from(uuid::Uuid::new_v4().as_bytes()[0]) * delay.as_millis().min(1500) as u64
                / 1275,
        );
        retry_at = Instant::now() + delay + jitter;
    }
}

#[cfg(test)]
mod tests;
