//! Development-only offline exercise of the same public frame entry point.
#[path = "../../../src/ocr_name_match.rs"]
mod names;
use aaframe_ocr_det::Detector;
use aaframe_ocr_rec::{RecCrop, RecognitionSession};
use aaframe_ocr_reward::{Error as FrameError, Line, Match, ReadText, Rgb, recognize};
use serde_json::{Value, json};
use std::{error::Error, fs, path::PathBuf, time::Instant};
type E = Box<dyn Error + Send + Sync>;
struct Models {
    det: Detector,
    rec: RecognitionSession,
}
impl ReadText for Models {
    fn read(&mut self, image: Rgb<'_>) -> Result<Vec<Line>, FrameError> {
        let boxes = self
            .det
            .detect(image.bytes(), image.width(), image.height(), None)
            .map_err(|_| FrameError::Inference)?;
        let crops = boxes
            .iter()
            .map(|b| RecCrop::new(&b.crop.rgb, b.crop.width, b.crop.height))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| FrameError::Inference)?;
        let rows = self
            .rec
            .recognize(&crops)
            .map_err(|_| FrameError::Inference)?;
        if boxes.len() != rows.len() {
            return Err(FrameError::Inference);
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
fn mem() -> Value {
    let content = fs::read_to_string("/proc/self/status").unwrap_or_default();
    let read = |key: &str| {
        content
            .lines()
            .find_map(|line| line.strip_prefix(key))
            .and_then(|x| x.split_whitespace().next())
            .and_then(|x| x.parse::<u64>().ok())
    };
    json!({"rssKb":read("VmRSS:"),"peakKb":read("VmHWM:")})
}
fn run() -> Result<(), E> {
    let start = Instant::now();
    let repetitions = std::env::var("AA_REWARD_BENCH_RUNS")
        .ok()
        .map(|x| x.parse::<usize>())
        .transpose()?;
    if repetitions.is_some_and(|x| x == 0 || x > 100) {
        return Err("bad repetitions".into());
    }
    let args = std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .collect::<Vec<_>>();
    let [library, models, table, fixtures] = args.as_slice() else {
        return Err(
            "usage: reward-replay ABS_ORT_LIBRARY MODELS TRANSLATIONS_JSON PREPARED_FIXTURES"
                .into(),
        );
    };
    if !library.is_absolute() {
        return Err("explicit absolute local ORT library path required".into());
    }
    let env = ort::init_from(library)?.with_telemetry(false).build()?;
    let mut model = Models {
        det: Detector::open(&env, models.join("det.onnx"))?,
        rec: RecognitionSession::open(&env, models)?,
    };
    let pairs: Vec<[String; 2]> = serde_json::from_slice(&fs::read(table)?)?;
    let idx = names::NameIndex::from_pairs(pairs.iter().map(|[a, b]| (a.as_str(), b.as_str())));
    let cases: Vec<Value> = serde_json::from_slice(&fs::read(fixtures.join("cases.json"))?)?;
    if repetitions.is_some() {
        println!(
            "{}",
            json!({"stage":"ready","ms":start.elapsed().as_secs_f64()*1000.,"parent":mem()})
        );
    }
    let range = if let Some(n) = repetitions {
        -2..n as i32
    } else {
        0..1
    };
    let mut pass = 0;
    let mut counts = std::collections::BTreeSet::new();
    let mut negative = false;
    for iteration in range {
        for (i, c) in cases.iter().enumerate() {
            if iteration == -2 && i != 0 {
                continue;
            }
            let num = |k: &str| {
                c[k].as_u64()
                    .and_then(|v| usize::try_from(v).ok())
                    .ok_or("invalid fixture dimension")
            };
            let (w, h) = (num("width")?, num("height")?);
            let len = w
                .checked_mul(h)
                .filter(|&n| n <= 40_000_000 && n > 0)
                .ok_or("invalid frame size")?
                * 3;
            let path = fixtures.join(format!("{i}.rgb"));
            if fs::metadata(&path)?.len() != len as u64 {
                return Err("raw RGB length mismatch".into());
            }
            let bytes = fs::read(path)?;
            let now = Instant::now();
            let r = recognize(
                Rgb::new(&bytes, w, h).map_err(|_| "invalid input")?,
                &mut model,
                |s| match idx.resolve(s) {
                    names::NameMatch::Exact(x) => Match::Exact(x.into()),
                    names::NameMatch::Corrected(x) => Match::Corrected(x.into()),
                    names::NameMatch::Ambiguous(_) => Match::Ambiguous,
                    names::NameMatch::Unknown => Match::Unknown,
                },
            );
            let result = r.map_or_else(|e| e.protocol(), |f| f.protocol());
            let elapsed = now.elapsed().as_millis();
            let expected = &c["expected"];
            let ok = match expected["detected"].as_bool() {
                Some(true) => {
                    let names = expected["fields"]["replacements"]
                        .as_array()
                        .ok_or("missing labels")?;
                    counts.insert(names.len());
                    result["rewardReady"] == true
                        && result["replacements"] == expected["fields"]["replacements"]
                        && result["quantities"]
                            == expected["fields"]
                                .get("quantities")
                                .cloned()
                                .unwrap_or_else(|| json!(vec![1; names.len()]))
                }
                Some(false) => {
                    if let Some(slots) = expected.get("incomplete") {
                        result["incompleteGrid"] == true
                            && result["missingSlots"] == *slots
                            && result["replacements"].is_null()
                    } else {
                        negative = true;
                        result["reason"] == "no card grid"
                    }
                }
                None => return Err("unlabelled fixture".into()),
            };
            if ok && iteration >= 0 {
                pass += 1;
            }
            if repetitions.is_some() {
                println!(
                    "{}",
                    json!({"stage":if iteration==-2{"first"}else if iteration==-1{"warmup"}else{"warm"},"iteration":iteration,"id":c["id"],"ms":now.elapsed().as_secs_f64()*1000.,"result":result,"parent":mem(),"passed":ok})
                );
                continue;
            }
            println!(
                "{}",
                json!({"id":c["id"],"sha256":c["sha256"],"passed":ok,"result":result,"elapsedMs":elapsed})
            );
        }
    }
    if pass != cases.len() * repetitions.unwrap_or(1)
        || counts != std::collections::BTreeSet::from([1, 2, 3, 4])
        || !negative
    {
        return Err("incomplete or failed reward replay".into());
    }
    Ok(())
}
fn main() -> Result<(), E> {
    std::thread::Builder::new()
        .name("offline-reward-replay".into())
        .spawn(run)?
        .join()
        .map_err(|_| "worker panicked")?
}
