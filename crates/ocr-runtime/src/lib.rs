//! Native complete OCR path shared by Tauri commands and offline replay.
mod assets;
mod catalog;
mod image;
mod worker;
use aaframe_ocr_det::{Detector, Region};
use aaframe_ocr_rec::{RecCrop, RecognitionSession};
use aaframe_ocr_reward::{Error as GridError, Line, ReadText, Rgb};
use aaframe_ocr_riven_refinement as domain;
use catalog::Catalog;
use serde_json::{Value, json};
use std::{fmt, path::Path, time::Instant};
pub use worker::Worker;
#[derive(Debug, Clone)]
pub struct Error(String, bool);
impl Error {
    fn asset(name: &str) -> Self {
        Self::unavailable(&format!("OCR 资源缺失或校验失败：{name}"))
    }
    fn unavailable(why: &str) -> Self {
        Self(why.into(), false)
    }
    fn invalid(why: &str) -> Self {
        Self(why.into(), false)
    }
    fn limited() -> Self {
        Self("ocr_resource_limited".into(), true)
    }
    fn inference() -> Self {
        Self("ocr_inference_error".into(), false)
    }
    fn deadline() -> Self {
        Self("deadline".into(), false)
    }
    pub fn protocol(&self) -> Value {
        json!({"success":false,"reason":self.0,"resourceLimited":self.1})
    }
}
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Error {}
pub type Result<T> = std::result::Result<T, Error>;

// Owned input moved into the same worker; RGB8 never passes through disk/image codecs.
pub(crate) enum Input {
    File(std::path::PathBuf),
    Rgb(image::Image),
}
pub struct Model {
    det: Detector,
    rec: RecognitionSession,
    catalog: Catalog,
    deadline: Option<Instant>,
}
impl Model {
    pub fn open(dir: &Path) -> Result<Self> {
        if !dir.is_absolute() {
            return Err(Error::unavailable("OCR 资源需要绝对路径"));
        }
        let models = dir.join("models");
        let det_bytes = assets::verify_models(&models)?;
        let env = assets::environment(dir)?;
        let rec = RecognitionSession::open(&env, &models)
            .map_err(|_| Error::unavailable("文字识别模型或字典加载失败"))?;
        let det = Detector::open_bytes(&env, &det_bytes)
            .map_err(|_| Error::unavailable("文字检测模型加载失败"))?;
        Ok(Self {
            det,
            rec,
            catalog: Catalog::open()?,
            deadline: None,
        })
    }
    fn read_roi(
        &mut self,
        rgb: &[u8],
        w: usize,
        h: usize,
        roi: Option<[f64; 4]>,
    ) -> Result<Vec<Line>> {
        self.check_deadline()?;
        let boxes = self
            .det
            .detect(
                rgb,
                w,
                h,
                roi.map(|bounds| Region {
                    bounds,
                    relative: true,
                }),
            )
            .map_err(|_| Error::inference())?;
        self.check_deadline()?;
        let crops = boxes
            .iter()
            .map(|b| RecCrop::new(&b.crop.rgb, b.crop.width, b.crop.height))
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|_| Error::inference())?;
        let rows = self.rec.recognize(&crops).map_err(|_| Error::inference())?;
        self.check_deadline()?;
        if boxes.len() != rows.len() {
            return Err(Error::inference());
        }
        Ok(boxes
            .into_iter()
            .zip(rows)
            .map(|(b, r)| Line {
                quad: b.quad,
                text: r.text,
                confidence: r.confidence,
            })
            .collect())
    }
    fn check_deadline(&self) -> Result<()> {
        if self.deadline.is_some_and(|d| Instant::now() >= d) {
            Err(Error::deadline())
        } else {
            Ok(())
        }
    }
    pub(crate) fn process(&mut self, input: Input, kind: &str, deadline: Instant) -> Result<Value> {
        if !matches!(kind, "reward" | "refinement" | "riven") {
            return Err(Error::invalid("未知模式"));
        }
        self.deadline = Some(deadline);
        self.check_deadline()?;
        let im = match input {
            Input::File(path) => image::read(&path)?,
            Input::Rgb(image) => image,
        };
        let (w, h) = (im.w, im.h);
        self.check_deadline()?;
        let result = if kind == "reward" {
            // Split the borrows: recognition sessions need mutable access, names only immutable.
            struct Reader<'a> {
                det: &'a mut Detector,
                rec: &'a mut RecognitionSession,
                deadline: Instant,
            }
            impl ReadText for Reader<'_> {
                fn read(&mut self, img: Rgb<'_>) -> std::result::Result<Vec<Line>, GridError> {
                    if Instant::now() >= self.deadline {
                        return Err(GridError::Inference);
                    }
                    let boxes = self
                        .det
                        .detect(img.bytes(), img.width(), img.height(), None)
                        .map_err(|_| GridError::Inference)?;
                    if Instant::now() >= self.deadline {
                        return Err(GridError::Inference);
                    }
                    let crops = boxes
                        .iter()
                        .map(|b| RecCrop::new(&b.crop.rgb, b.crop.width, b.crop.height))
                        .collect::<std::result::Result<Vec<_>, _>>()
                        .map_err(|_| GridError::Inference)?;
                    let rows = self
                        .rec
                        .recognize(&crops)
                        .map_err(|_| GridError::Inference)?;
                    if boxes.len() != rows.len() {
                        return Err(GridError::Inference);
                    }
                    Ok(boxes
                        .into_iter()
                        .zip(rows)
                        .map(|(b, r)| Line {
                            quad: b.quad,
                            text: r.text,
                            confidence: r.confidence,
                        })
                        .collect())
                }
            }
            let mut reader = Reader {
                det: &mut self.det,
                rec: &mut self.rec,
                deadline,
            };
            let frame = aaframe_ocr_reward::recognize(
                Rgb::new(&im.rgb, w, h).map_err(|_| Error::limited())?,
                &mut reader,
                |s| self.catalog.lookup(s),
            );
            let mut doc = frame.map_or_else(|e| e.protocol(), |f| f.protocol());
            if let Some(names) = doc["replacements"].as_array() {
                doc["labels"] = json!(
                    names
                        .iter()
                        .map(|v| self.catalog.label(v.as_str().unwrap_or_default()))
                        .collect::<Vec<_>>()
                );
            }
            if doc["incompleteGrid"] == true {
                doc["reason"] = json!("未识别到完整奖励");
            }
            doc
        } else if matches!(kind, "refinement" | "riven") {
            let roi = if kind == "refinement" {
                domain::REFINEMENT_ROI
            } else {
                domain::RIVEN_ROI
            };
            let lines = self.read_roi(&im.rgb, w, h, Some(roi))?;
            let lines = lines
                .iter()
                .map(|l| domain::Line {
                    text: &l.text,
                    confidence: l.confidence,
                    quad: l.quad,
                })
                .collect::<Vec<_>>();
            if kind == "refinement" {
                domain::refinement(&lines, (w, h))
                    .unwrap_or_else(|| json!({"success":false,"reason":"未识别遗物精炼界面或时代"}))
            } else {
                domain::riven(&lines, (w, h), &self.catalog.weapons())
            }
        } else {
            return Err(Error::invalid("未知模式"));
        };
        self.check_deadline()?;
        Ok(result)
    }
}
