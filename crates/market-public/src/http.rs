use super::{decode, Error, PublicMarket, Request, MAX_BODY};
use serde_json::{json, Value};
use std::{io::Read, time::Duration};

impl PublicMarket {
    /// The historical ducats batch uses the *same* HTTP client, backoff, and permit
    /// as interactive quotes and private account. No caller-supplied path or headers.
    pub fn ducats(&self) -> Result<std::sync::Arc<Value>, Error> {
        const PATH: &str = "/v1/tools/ducats";
        self.cached_policy(PATH, Duration::ZERO, true, || {
            self.document_with_limit(PATH, "en", None, 5 * 1024 * 1024)
        })
        .map(|(v, _)| v)
    }

    pub(super) fn fetch(&self, req: Request<'_>, path: &str) -> Result<(Value, usize), Error> {
        let (doc, size) = self.document(path, "en", Some(req))?;
        if matches!(req, Request::Book(_)) && size == 0 {
            return Ok((json!({"status":404,"rows":[]}), 0));
        }
        Ok((decode(req, doc)?, size))
    }

    pub(super) fn document(
        &self,
        path: &str,
        language: &str,
        request: Option<Request<'_>>,
    ) -> Result<(Value, usize), Error> {
        self.document_with_limit(path, language, request, MAX_BODY)
    }

    fn document_with_limit(
        &self,
        path: &str,
        language: &str,
        request: Option<Request<'_>>,
        limit: usize,
    ) -> Result<(Value, usize), Error> {
        let res = match self
            .agent
            .get(&format!("{}{path}", self.base))
            .set("Platform", "pc")
            .set("Language", language)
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
                return match request {
                    Some(Request::LowestSell(_)) => Ok((json!({"data":{"sell":[]}}), 0)),
                    Some(Request::Book(_)) => Ok((json!({"data":[], "status":404}), 0)),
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
            .take((limit + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| Error::Network)?;
        if bytes.len() > limit {
            return Err(Error::InvalidResponse);
        }
        let doc = serde_json::from_slice(&bytes).map_err(|_| Error::InvalidResponse)?;
        Ok((doc, bytes.len()))
    }
}
