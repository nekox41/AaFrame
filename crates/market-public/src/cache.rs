use crate::{Error, PublicMarket};
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Arc, Condvar, Mutex},
    thread,
    time::{Duration, Instant},
};

type Reply = Result<Arc<Value>, Error>;
type Flight = (Mutex<Option<Reply>>, Condvar);
const MAX_KEYS: usize = 128;
const MAX_FLIGHTS: usize = 32;
// Only retain compact responses. With the key cap this bounds cached input
// to 8 MiB before JSON decoding; large results still reach all same-key waiters.
const MAX_CACHE_BODY: usize = 64 * 1024;

#[derive(Default)]
pub(super) struct State {
    entries: HashMap<String, (Instant, Arc<Value>)>,
    flights: HashMap<String, Arc<Flight>>,
    next: Option<Instant>,
    backoff: Option<(Instant, u16)>,
}

impl PublicMarket {
    pub(super) fn cached(
        &self,
        key: &str,
        ttl: Duration,
        fetch: impl FnOnce() -> Result<(Value, usize), Error>,
    ) -> Reply {
        self.cached_policy(key, ttl, false, fetch)
            .map(|(value, _)| value)
    }
    pub(super) fn cached_policy(
        &self,
        key: &str,
        ttl: Duration,
        force: bool,
        fetch: impl FnOnce() -> Result<(Value, usize), Error>,
    ) -> Result<(Arc<Value>, bool), Error> {
        let (flight, leader) = {
            let mut state = self.state.lock().map_err(|_| Error::Busy)?;
            let now = Instant::now();
            state.entries.retain(|_, (until, _)| *until > now);
            if !force {
                if let Some((_, v)) = state.entries.get(key) {
                    return Ok((v.clone(), true));
                }
            }
            if let Some(flight) = state.flights.get(key) {
                (flight.clone(), false)
            } else {
                if state.flights.len() >= MAX_FLIGHTS {
                    return Err(Error::Busy);
                }
                let f = Arc::new(Flight::default());
                state.flights.insert(key.into(), f.clone());
                (f, true)
            }
        };
        if !leader {
            let slot = flight.0.lock().map_err(|_| Error::Busy)?;
            let ready = flight
                .1
                .wait_while(slot, |slot| slot.is_none())
                .map_err(|_| Error::Busy)?;
            return ready
                .as_ref()
                .ok_or(Error::Busy)?
                .clone()
                .map(|v| (v, false));
        }
        let result = self
            .permit()
            .and_then(|()| fetch())
            .map(|(v, bytes)| (Arc::new(v), bytes));
        let reply = result
            .as_ref()
            .map(|(v, _)| v.clone())
            .map_err(Clone::clone);
        let mut state = self.state.lock().map_err(|_| Error::Busy)?;
        if let Ok((v, size)) = result {
            if size <= MAX_CACHE_BODY {
                if state.entries.len() >= MAX_KEYS {
                    if let Some(old) = state
                        .entries
                        .iter()
                        .min_by_key(|(_, (exp, _))| *exp)
                        .map(|(k, _)| k.clone())
                    {
                        state.entries.remove(&old);
                    }
                }
                state.entries.insert(key.into(), (Instant::now() + ttl, v));
            }
        }
        *flight.0.lock().map_err(|_| Error::Busy)? = Some(reply.clone());
        state.flights.remove(key);
        flight.1.notify_all();
        reply.map(|v| (v, false))
    }

    pub(super) fn permit(&self) -> Result<(), Error> {
        loop {
            let wait = {
                let mut state = self.state.lock().map_err(|_| Error::Busy)?;
                let now = Instant::now();
                if let Some((until, status)) = state.backoff {
                    if until > now {
                        return Err(Error::RateLimited {
                            status,
                            retry_after: until - now,
                        });
                    }
                }
                let wait = state.next.unwrap_or(now).saturating_duration_since(now);
                if wait.is_zero() {
                    state.next = Some(now + self.interval);
                    return Ok(());
                }
                wait
            };
            thread::sleep(wait);
        }
    }

    pub(super) fn throttle(&self, status: u16, retry_after: Duration) {
        if let Ok(mut state) = self.state.lock() {
            let until = Instant::now() + retry_after;
            if state
                .backoff
                .map_or(true, |(existing, _)| existing <= until)
            {
                state.backoff = Some((until, status));
            }
        }
    }
}
