use super::{decode, Error, PublicMarket, Request, MAX_BODY};
use serde_json::{json, Value};
use std::{io::Read, time::Duration};

impl PublicMarket {
    pub(super) fn fetch(&self, req: Request<'_>, path: &str) -> Result<(Value, usize), Error> {
        let res = match self
            .agent
            .get(&format!("{}{path}", self.base))
            .set("Platform", "pc")
            .set("Language", "en")
            .set("Accept", "application/json")
            .call()
        {
            Ok(r) => r,
            Err(ureq::Error::Status(_, r)) => r,
            Err(ureq::Error::Transport(_)) => return Err(Error::Network),
        };
        match res.status() {
            200 => {}
            404 => {
                return match req {
                    Request::LowestSell(_) => Ok((Value::Null, 0)),
                    Request::Book(_) => Ok((json!({"status":404,"rows":[]}), 0)),
                    _ => Err(Error::Http(404)),
                }
            }
            status @ (429 | 509) => {
                let secs = res
                    .header("Retry-After")
                    .and_then(|s| s.trim().parse::<u64>().ok())
                    .unwrap_or(10)
                    .clamp(1, 86400);
                let d = Duration::from_secs(secs);
                self.throttle(status, d);
                return Err(Error::RateLimited {
                    status,
                    retry_after: d,
                });
            }
            status => return Err(Error::Http(status)),
        }
        let mut bytes = Vec::new();
        res.into_reader()
            .take((MAX_BODY + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| Error::Network)?;
        if bytes.len() > MAX_BODY {
            return Err(Error::InvalidResponse);
        }
        let doc = serde_json::from_slice(&bytes).map_err(|_| Error::InvalidResponse)?;
        Ok((decode(req, doc)?, bytes.len()))
    }
}
