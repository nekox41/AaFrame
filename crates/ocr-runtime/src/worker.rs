use crate::{Error, Input, Model, Result, image::Image};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        mpsc::{self, SyncSender},
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Idle,
    Starting,
    Ready,
    Busy,
    Error,
    Closed,
}
impl State {
    fn text(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Starting => "starting",
            Self::Ready => "ready",
            Self::Busy => "busy",
            Self::Error => "error",
            Self::Closed => "closed",
        }
    }
}
#[derive(Debug)]
struct Status {
    state: State,
    completed: u64,
    generation: u64,
    reason: Option<String>,
}
impl Default for Status {
    fn default() -> Self {
        Self {
            state: State::Idle,
            completed: 0,
            generation: 0,
            reason: None,
        }
    }
}
enum Request {
    Load,
    Process {
        input: Input,
        kind: String,
        deadline: Instant,
        reply: SyncSender<Result<Value>>,
    },
}
pub struct Worker {
    tx: SyncSender<Request>,
    status: Arc<Mutex<Status>>,
    admission: Mutex<()>,
}
impl Worker {
    /// One bounded background queue, one environment/model pair, no subprocess.
    pub fn start(root: PathBuf) -> Result<Self> {
        if !root.is_absolute() {
            return Err(Error::unavailable("OCR 资源需要绝对路径"));
        }
        let (tx, rx) = mpsc::sync_channel(1);
        let status = Arc::new(Mutex::new(Status::default()));
        let s = status.clone();
        thread::Builder::new()
            .name("native-ocr".into())
            .spawn(move || {
                let mut model = None;
                while let Ok(request) = rx.recv() {
                    match request {
                        Request::Load => {
                            model = None;
                            let loaded =
                                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                                    Model::open(&root)
                                }))
                                .unwrap_or_else(|_| Err(Error::unavailable("OCR 模型初始化异常")));
                            let Ok(mut guard) = s.lock() else { break };
                            match loaded {
                                Ok(m) => {
                                    model = Some(m);
                                    guard.state = State::Ready;
                                    guard.completed = 0;
                                    guard.generation = guard.generation.saturating_add(1);
                                    guard.reason = None;
                                }
                                Err(e) => {
                                    guard.state = State::Error;
                                    guard.reason = Some(e.to_string());
                                }
                            }
                        }
                        Request::Process {
                            input,
                            kind,
                            deadline,
                            reply,
                        } => {
                            let result = if Instant::now() >= deadline {
                                Err(Error::deadline())
                            } else if let Some(m) = model.as_mut() {
                                match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                                    m.process(input, &kind, deadline)
                                })) {
                                    Ok(r) => r,
                                    Err(_) => {
                                        model = None;
                                        Err(Error::unavailable("OCR 工作线程异常，请重新加载模型"))
                                    }
                                }
                            } else {
                                Err(Error::unavailable("OCR 模型未加载"))
                            };
                            let Ok(mut guard) = s.lock() else { break };
                            guard.completed = guard.completed.saturating_add(1);
                            guard.state = if model.is_some() {
                                State::Ready
                            } else {
                                guard.reason = Some("OCR 工作线程异常，请重新加载模型".into());
                                State::Error
                            };
                            // Original model remains warm on malformed input or timeouts.
                            let _ = reply.try_send(result);
                        }
                    }
                }
                if let Ok(mut s) = s.lock() {
                    s.state = State::Closed;
                }
            })
            .map_err(|_| Error::unavailable("无法启动 OCR 工作线程"))?;
        Ok(Self {
            tx,
            status,
            admission: Mutex::new(()),
        })
    }
    fn load(&self, guard: &mut Status) -> Result<()> {
        self.tx
            .try_send(Request::Load)
            .map_err(|_| Error::unavailable("OCR 工作线程不可用"))?;
        guard.state = State::Starting;
        guard.reason = None;
        Ok(())
    }
    /// Does not wait for native initialization or inference. A ready status means
    /// both models and catalog have been verified and loaded.
    pub fn health(&self, restart: bool) -> Result<Value> {
        let mut s = self
            .status
            .lock()
            .map_err(|_| Error::unavailable("OCR 状态锁异常"))?;
        if s.state == State::Idle || (restart && matches!(s.state, State::Ready | State::Error)) {
            self.load(&mut s)?;
        }
        Ok(
            json!({"model":"PP-OCRv6 tiny","worker":{"state":s.state.text(),"completed":s.completed,"generation":s.generation,"reason":s.reason,"backend":"rust-ort","pid":std::process::id(),"privateBytes":0}}),
        )
    }
    pub fn process(&self, path: &Path, kind: &str, deadline: Instant) -> Result<Value> {
        self.submit(Input::File(path.to_path_buf()), kind, deadline)
    }
    /// Moves the single captured RGB8 buffer into the background worker.
    /// No image encoding, file creation, file read or extra RGB buffer copy.
    pub fn process_rgb(
        &self,
        rgb: Vec<u8>,
        width: usize,
        height: usize,
        kind: &str,
        deadline: Instant,
    ) -> Result<Value> {
        self.submit(
            Input::Rgb(Image::from_rgb(rgb, width, height)?),
            kind,
            deadline,
        )
    }
    fn submit(&self, input: Input, kind: &str, deadline: Instant) -> Result<Value> {
        if !matches!(kind, "reward" | "refinement" | "riven") {
            return Err(Error::invalid("未知模式"));
        }
        // Reserve admission even during cold model initialization. A concurrent
        // request is rejected rather than keeping a second captured frame queued.
        let _admission = self
            .admission
            .try_lock()
            .map_err(|_| Error::unavailable("OCR 正在识别，请稍后重试"))?;
        loop {
            if Instant::now() >= deadline {
                return Err(Error::deadline());
            }
            {
                let mut s = self
                    .status
                    .lock()
                    .map_err(|_| Error::unavailable("OCR 状态锁异常"))?;
                match s.state {
                    State::Idle => self.load(&mut s)?,
                    State::Starting => {}
                    State::Busy => return Err(Error::unavailable("OCR 正在识别，请稍后重试")),
                    State::Error => {
                        return Err(Error::unavailable(
                            s.reason.as_deref().unwrap_or("OCR 模型加载失败"),
                        ));
                    }
                    State::Closed => return Err(Error::unavailable("OCR 工作线程已停止")),
                    State::Ready => {
                        let (tx, rx) = mpsc::sync_channel(1);
                        self.tx
                            .try_send(Request::Process {
                                input,
                                kind: kind.into(),
                                deadline,
                                reply: tx,
                            })
                            .map_err(|_| Error::unavailable("OCR 工作线程不可用"))?;
                        s.state = State::Busy;
                        drop(s);
                        return rx
                            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                            .map_err(|e| match e {
                                mpsc::RecvTimeoutError::Timeout => Error::deadline(),
                                _ => Error::unavailable("OCR 工作线程不可用"),
                            })?;
                    }
                }
            }
            thread::sleep(
                Duration::from_millis(25).min(deadline.saturating_duration_since(Instant::now())),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_root_deadline_and_failed_model_are_reported_without_loading() {
        assert!(Worker::start(PathBuf::from("relative-root")).is_err());
        let root = std::env::temp_dir().join(format!(
            "aaframe-missing-model-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let w = Worker::start(root).unwrap();
        assert!(
            w.process_rgb(
                vec![0; 2],
                1,
                1,
                "reward",
                Instant::now() + Duration::from_secs(1)
            )
            .is_err()
        );
        {
            let _claim = w.admission.lock().unwrap();
            let blocked = w
                .process_rgb(
                    vec![0, 0, 0],
                    1,
                    1,
                    "reward",
                    Instant::now() + Duration::from_secs(1),
                )
                .unwrap_err();
            assert!(blocked.to_string().contains("正在识别"));
        }
        let e = w
            .process(Path::new("no-file"), "reward", Instant::now())
            .unwrap_err();
        assert_eq!(e.to_string(), "deadline");
        assert_eq!(w.health(false).unwrap()["worker"]["state"], "starting");
        let end = Instant::now() + Duration::from_secs(3);
        loop {
            let h = w.health(false).unwrap();
            if h["worker"]["state"] == "error" {
                assert!(
                    h["worker"]["reason"]
                        .as_str()
                        .unwrap()
                        .contains("manifest.json")
                );
                assert_eq!(h["worker"]["generation"], 0);
                break;
            }
            assert!(
                Instant::now() < end,
                "worker did not report the load failure"
            );
            thread::sleep(Duration::from_millis(20));
        }
        // Explicit restart allowed after asset failure, not a legacy fallback.
        assert_eq!(w.health(true).unwrap()["worker"]["state"], "starting");
    }
}
