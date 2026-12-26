//! Native CPU text detector. Takes already-decoded RGB8, never captures the screen,
//! opens the network, launches a worker, or initializes a process-wide runtime.
mod db;
mod geometry;
mod raster;
use ort::{
    environment::Environment,
    session::{Session, builder::SessionBuilder},
    value::{TensorElementType, TensorRef, ValueType},
};
use std::{borrow::Cow, error::Error, path::Path};

pub type Result<T> = std::result::Result<T, Box<dyn Error + Send + Sync>>;
pub type Quad = [[f32; 2]; 4];
pub const MAX_PIXELS: usize = 40_000_000;

#[derive(Clone, Copy, Debug)]
pub struct Region {
    /// left, top, right, bottom; end bounds are exclusive
    pub bounds: [f64; 4],
    pub relative: bool,
}
#[derive(Debug)]
pub struct RgbCrop {
    pub width: usize,
    pub height: usize,
    pub rgb: Vec<u8>,
}
#[derive(Debug)]
pub struct Line {
    /// Clockwise, starting at top left, in the full original screenshot.
    pub quad: Quad,
    /// Detector score, NOT recognition confidence.
    pub det_score: f32,
    /// OCR-ready context at the detection working resolution (not upsampled from the original).
    pub crop: RgbCrop,
}

#[derive(Clone)]
struct Frame<'a> {
    px: Cow<'a, [u8]>,
    width: usize,
    height: usize,
    stride: usize,
}
impl<'a> Frame<'a> {
    fn packed(px: Cow<'a, [u8]>, w: usize, h: usize) -> Self {
        Self {
            px,
            width: w,
            height: h,
            stride: w * 3,
        }
    }
    fn pixel(&self, x: usize, y: usize, c: usize) -> u8 {
        self.px[y * self.stride + x * 3 + c]
    }
}
fn check(w: usize, h: usize) -> Result<usize> {
    w.checked_mul(h)
        .filter(|&n| w > 0 && h > 0 && n <= MAX_PIXELS)
        .ok_or_else(|| "OCR image exceeds the decoded-image memory budget or is empty".into())
}
pub struct Detector {
    session: Session,
}
impl Detector {
    /// Caller initializes one ORT environment from the trusted application resource and
    /// verifies model integrity. Reuse the detector instead of rebuilding for each image.
    pub fn open(env: &Environment, model: impl AsRef<Path>) -> Result<Self> {
        Self::from_session(Self::builder(env)?.commit_from_file(model)?)
    }
    /// Load the precise in-memory model bytes verified by the caller. This
    /// avoids verifying a path and then reopening a potentially replaced file.
    pub fn open_bytes(env: &Environment, model: &[u8]) -> Result<Self> {
        Self::from_session(Self::builder(env)?.commit_from_memory(model)?)
    }
    fn builder(env: &Environment) -> Result<SessionBuilder> {
        Ok(Session::builder(env)?
            .with_intra_threads(2)
            .map_err(|e| e.to_string())?
            .with_inter_threads(1)
            .map_err(|e| e.to_string())?)
    }
    fn from_session(session: Session) -> Result<Self> {
        fn valid(outlets: &[ort::value::Outlet], channels: i64) -> bool {
            outlets.len() == 1
                && matches!(outlets[0].dtype(),
                ValueType::Tensor { ty: TensorElementType::Float32, shape, .. }
                if shape.as_ref() == [-1, channels, -1, -1])
        }
        if !valid(session.inputs(), 3) || !valid(session.outputs(), 1) {
            return Err("incompatible dynamic FP32 OCR detector model".into());
        }
        Ok(Self { session })
    }
    pub fn detect(
        &mut self,
        rgb: &[u8],
        w: usize,
        h: usize,
        region: Option<Region>,
    ) -> Result<Vec<Line>> {
        let work = raster::prepare(rgb, w, h, region)?;
        let (mw, mh, tensor) = raster::tensor(&work.frame)?;
        let out = self.session.run(ort::inputs![TensorRef::from_array_view((
            [1, 3, mh, mw],
            tensor.as_slice()
        ))?])?;
        let (shape, probs) = out[0].try_extract_tensor::<f32>()?;
        if shape.as_ref() != [1, 1, mh as i64, mw as i64] {
            return Err("unexpected det map shape".into());
        }
        let boxes = db::boxes(probs, mw, mh, work.frame.width, work.frame.height)?;
        drop(out);
        let mut total = 0usize;
        boxes
            .into_iter()
            .map(|(q, det_score)| {
                let crop = geometry::crop(&work.frame, q, &mut total)?;
                Ok(Line {
                    quad: work.to_original(q),
                    det_score,
                    crop,
                })
            })
            .collect()
    }
}

#[cfg(test)]
mod tests;
