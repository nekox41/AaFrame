//! In-process PP-OCRv6 recognition of rectified RGB8 crops. The caller owns the
//! trusted, explicitly loaded ORT environment and runs/reuses this session off the UI thread.
#![forbid(unsafe_code)]
mod ctc;
mod pixels;
pub use ctc::RecLine;
use ort::{
    environment::Environment,
    session::Session,
    value::{Outlet, TensorElementType, TensorRef},
};
pub use pixels::RecCrop;
use sha2::{Digest, Sha256};
use std::{fmt, fs::File, io::Read, path::Path};

const MODEL_HASH: &str = "34d768d89c62b8c8a09b007594c05bdf90692d549126ba77f21d4774ee9b5d8a";
const KEYS_HASH: &str = "4a397ac2c0e82fb33cbae6932d0d7b295c6e41a43049c0280b32e553dddb40fd";
const BATCH: usize = 8;
#[derive(Debug)]
pub struct RecError(String);
impl fmt::Display for RecError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}
impl std::error::Error for RecError {}
pub type Result<T> = std::result::Result<T, RecError>;
fn err(msg: impl Into<String>) -> RecError {
    RecError(msg.into())
}
fn asset(root: &Path, name: &str, size: usize, expected: &str) -> Result<Vec<u8>> {
    let f = File::open(root.join(name)).map_err(|e| err(format!("open {name}: {e}")))?;
    let mut buf = Vec::with_capacity(size);
    f.take(size as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(|e| err(format!("read {name}: {e}")))?;
    if buf.len() != size
        || Sha256::digest(&buf)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
            != expected
    {
        return Err(err(format!(
            "{name}: size or SHA-256 mismatch (v0.2.21 recognition assets required)"
        )));
    }
    Ok(buf)
}
fn tensor_contract(io: &[Outlet], dims: &[i64], what: &str) -> Result<()> {
    if io.len() == 1 {
        let t = io[0].dtype();
        if t.tensor_type() == Some(TensorElementType::Float32)
            && t.tensor_shape().is_some_and(|s| &s[..] == dims)
        {
            return Ok(());
        }
    }
    Err(err(format!(
        "invalid {what}: expected a single float tensor with shape {dims:?} (check model and dictionary)"
    )))
}
pub struct RecognitionSession {
    session: Session,
    keys: Vec<String>,
}
impl RecognitionSession {
    /// Reads only the two pinned local assets; no implicit model download or Python.
    pub fn open(env: &Environment, model_dir: &Path) -> Result<Self> {
        let keys = asset(model_dir, "keys.txt", 17_324, KEYS_HASH)?;
        let keys = ctc::dictionary(
            std::str::from_utf8(&keys).map_err(|_| err("invalid UTF-8 in keys.txt"))?,
        )?;
        let model = asset(model_dir, "rec.onnx", 3_366_886, MODEL_HASH)?;
        let fail = |e: ort::Error| err(format!("prepare recognition model: {e}"));
        let mut builder = Session::builder(env).map_err(fail)?;
        builder = builder
            .with_intra_threads(2)
            .map_err(|e| err(format!("ORT intra-op threads: {e}")))?;
        builder = builder
            .with_inter_threads(1)
            .map_err(|e| err(format!("ORT inter-op threads: {e}")))?;
        let session = builder.commit_from_memory(&model).map_err(fail)?;
        tensor_contract(session.inputs(), &[-1, 3, 48, -1], "recognition input")?;
        tensor_contract(
            session.outputs(),
            &[-1, -1, keys.len() as i64],
            "CTC classes",
        )?;
        Ok(Self { session, keys })
    }
    /// On a background worker call this repeatedly on the same mutable session.
    /// Empty input is a successful no-op; the returned rows follow input, not width order.
    pub fn recognize(&mut self, crops: &[RecCrop<'_>]) -> Result<Vec<RecLine>> {
        if crops.len() > 4096 {
            return Err(err("too many recognition crops"));
        }
        let mut order: Vec<usize> = (0..crops.len()).collect();
        order.sort_by(|&a, &b| crops[a].ratio().total_cmp(&crops[b].ratio()));
        let mut result = vec![RecLine::default(); order.len()];
        for group in order.chunks(BATCH) {
            let (width, batch) = pixels::prepare(crops, group)?;
            let input = TensorRef::from_array_view(([group.len(), 3, 48, width], &batch[..]))
                .map_err(|e| err(format!("recognition input: {e}")))?;
            let out = self
                .session
                .run(ort::inputs![input])
                .map_err(|e| err(format!("recognition inference: {e}")))?;
            let (dims, probs) = out[0]
                .try_extract_tensor::<f32>()
                .map_err(|e| err(format!("CTC tensor: {e}")))?;
            for (&slot, row) in group
                .iter()
                .zip(ctc::decode(&self.keys, group.len(), dims, probs)?)
            {
                result[slot] = row;
            }
        }
        Ok(result)
    }
}
