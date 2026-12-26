use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, VecDeque},
    time::{Instant, SystemTime, UNIX_EPOCH},
};

const MAX_ITEMS: usize = 4500;
const MAX_EVENTS: usize = 120;

struct Event {
    at: Instant,
    sell: bool,
    price: u64,
}
#[derive(Default)]
struct Entry {
    events: VecDeque<Event>,
    last_ms: u64,
}
#[derive(Default)]
pub(super) struct Activity {
    items: HashMap<String, Entry>,
}
impl Activity {
    pub(super) fn record(&mut self, item: &str, order: &Value) {
        let now = Instant::now();
        if !self.items.contains_key(item) && self.items.len() >= MAX_ITEMS {
            if let Some(k) = self
                .items
                .iter()
                .min_by_key(|(_, v)| v.last_ms)
                .map(|(k, _)| k.clone())
            {
                self.items.remove(&k);
            }
        }
        let entry = self.items.entry(item.into()).or_default();
        entry.last_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        entry.events.push_back(Event {
            at: now,
            sell: order["type"] == "sell",
            price: order["platinum"].as_u64().unwrap_or(0),
        });
        if entry.events.len() > MAX_EVENTS {
            entry.events.pop_front();
        }
        entry.prune(now);
    }
    pub(super) fn summarize(&mut self, rows: &[Value]) -> Value {
        let mut result = Map::new();
        let now = Instant::now();
        for item in rows.iter().filter_map(|r| r["itemId"].as_str()) {
            if result.contains_key(item) {
                continue;
            }
            if let Some(e) = self.items.get_mut(item) {
                e.prune(now);
                let (mut buy, mut sell) = ([0; 3], [0; 3]);
                let (mut min, mut max) = (None, None);
                for event in &e.events {
                    let age = now.saturating_duration_since(event.at).as_secs();
                    let counts = if event.sell { &mut sell } else { &mut buy };
                    for (i, window) in [300, 1800, 3600].into_iter().enumerate() {
                        if age <= window {
                            counts[i] += 1;
                        }
                    }
                    if event.price > 0 {
                        if event.sell {
                            min = Some(min.map_or(event.price, |p: u64| p.min(event.price)));
                        } else {
                            max = Some(max.map_or(event.price, |p: u64| p.max(event.price)));
                        }
                    }
                }
                result.insert(
                    item.into(),
                    json!({"lastNewOrderAt":e.last_ms,
                    "newBuyCount5m":buy[0],"newSellCount5m":sell[0],
                    "newBuyCount30m":buy[1],"newSellCount30m":sell[1],
                    "newBuyCount1h":buy[2],"newSellCount1h":sell[2],
                    "recentMinSell":min,"recentMaxBuy":max}),
                );
            }
        }
        Value::Object(result)
    }
}
impl Entry {
    fn prune(&mut self, now: Instant) {
        while self
            .events
            .front()
            .is_some_and(|e| now.saturating_duration_since(e.at).as_secs() > 3600)
        {
            self.events.pop_front();
        }
    }
}
