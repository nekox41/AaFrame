//! Offline smoke of the same file-recognition worker used by Tauri.
use aaframe_ocr_runtime::Worker;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    error::Error,
    fs,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};
type E = Box<dyn Error>;
fn wait_ready(w: &Worker, restart: bool) -> Result<Value, E> {
    let until = Instant::now() + Duration::from_secs(30);
    let _ = w.health(restart)?;
    loop {
        let doc = w.health(false)?;
        match doc["worker"]["state"].as_str() {
            Some("ready") => return Ok(doc),
            Some("error") => {
                return Err(format!("native model failed: {}", doc["worker"]["reason"]).into());
            }
            Some("starting") if Instant::now() < until => thread::sleep(Duration::from_millis(25)),
            _ => return Err("native model did not become ready".into()),
        }
    }
}
fn run_case(w: &Worker, kind: &str, path: &Path, expected: &Value) -> Result<Value, E> {
    let start = Instant::now();
    let doc = w.process(path, kind, start + Duration::from_secs(20))?;
    let detected = match kind {
        "reward" => doc["success"] == true && doc["rewardReady"] == true,
        "refinement" => doc["success"] == true && doc["screenKind"] == "refinement",
        "riven" => doc["success"] == true && doc["parsed"]["success"] == true,
        _ => return Err("invalid fixture kind".into()),
    };
    let positive = expected["detected"]
        .as_bool()
        .ok_or("fixture not labelled")?;
    let mut ok = detected == positive;
    // A blank cannot be passed by unavailable/corrupt model or decode failure.
    if !positive {
        ok &= match kind {
            "reward" => doc["reason"] == "no card grid",
            "refinement" => doc["reason"] == "未识别遗物精炼界面或时代",
            "riven" => doc["success"] == true && doc["parsed"]["success"] == false,
            _ => false,
        };
    } else {
        let fields = &expected["fields"];
        match kind {
            "reward" => {
                ok &= doc["replacements"] == fields["replacements"]
                    && doc["labels"].as_array().is_some_and(|x| {
                        x.len() == doc["replacements"].as_array().map_or(0, Vec::len)
                    });
            }
            "refinement" => ok &= doc["era"] == fields["era"],
            "riven" => {
                let (got, want) = (&doc["parsed"], &fields["parsed"]);
                ok &= got["weaponNameEnglishCandidate"] == want["weaponNameEnglishCandidate"]
                    && got["rank"] == want["rank"];
                let traits = |x: &Value| {
                    x["traits"].as_array().map(|rows|rows.iter().map(|r|json!({"sign":r["sign"],"value":r["value"],"unit":r["unit"],"text":r["text"]})).collect::<Vec<_>>())
                };
                ok &= traits(got) == traits(want);
            }
            _ => unreachable!(),
        }
    }
    Ok(json!({"passed":ok,"result":doc,"elapsedMs":start.elapsed().as_millis()}))
}
fn main() -> Result<(), E> {
    let args: Vec<_> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    let (root, manifest, runs) = match args.as_slice() {
        [root, manifest] => (root, manifest, 1),
        [root, manifest, n] => (
            root,
            manifest,
            n.to_str().ok_or("invalid runs")?.parse::<usize>()?,
        ),
        _ => return Err("usage: replay ABS_NATIVE_ROOT FIXTURE_MANIFEST [RUNS]".into()),
    };
    if !(1..=1000).contains(&runs) {
        return Err("RUNS must be 1..=1000".into());
    }
    let cases: Value = serde_json::from_slice(&fs::read(manifest)?)?;
    let base = manifest.parent().ok_or("no fixture directory")?;
    let w = Worker::start(root.clone())?;
    let start = Instant::now();
    let first = wait_ready(&w, false)?;
    println!(
        "{}",
        json!({"coldLoadMs":start.elapsed().as_millis(),"health":first})
    );
    let mut pass = true;
    let entries = cases["cases"]
        .as_array()
        .filter(|c| !c.is_empty())
        .ok_or("no cases")?;
    for c in entries {
        let kind = c["kind"].as_str().ok_or("no mode")?;
        let name = c["input"].as_str().ok_or("no fixture")?;
        let name = Path::new(name);
        if !matches!(
            name.components().collect::<Vec<_>>().as_slice(),
            [std::path::Component::Normal(_)]
        ) {
            return Err("fixture must be a file in its directory".into());
        }
        let fixture = base.join(name);
        let bytes = fs::read(&fixture)?;
        let digest = Sha256::digest(&bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        if c["sha256"].as_str() != Some(digest.as_str()) {
            return Err("fixture digest mismatch".into());
        }
        // One warm-up only when multiple measured runs requested, kept separate.
        if runs > 1 {
            let warm = run_case(&w, kind, &base.join(name), &c["expected"])?;
            pass &= warm["passed"] == true;
            println!("{}", json!({"id":c["id"],"warmup":warm}));
        }
        let mut file_result = None;
        for run in 1..=runs {
            let result = run_case(&w, kind, &base.join(name), &c["expected"])?;
            pass &= result["passed"] == true;
            file_result = Some(result["result"].clone());
            println!("{}", json!({"id":c["id"],"run":run,"check":result}));
        }
        if let Some(raw) = c["rawRGB"].as_str() {
            let raw = Path::new(raw);
            if !matches!(
                raw.components().collect::<Vec<_>>().as_slice(),
                [std::path::Component::Normal(_)]
            ) {
                return Err("RGB fixture must be in its own directory".into());
            }
            let dimension = |key: &str| {
                c[key]
                    .as_u64()
                    .and_then(|n| usize::try_from(n).ok())
                    .ok_or("invalid RGB dimension")
            };
            let (width, height) = (dimension("width")?, dimension("height")?);
            let len = width
                .checked_mul(height)
                .filter(|&n| n > 0 && n <= 40_000_000)
                .and_then(|n| n.checked_mul(3))
                .ok_or("invalid RGB dimensions")?;
            let raw = base.join(raw);
            if fs::metadata(&raw)?.len() != len as u64 {
                return Err("invalid raw RGB length".into());
            }
            let data = fs::read(raw)?;
            let hash = Sha256::digest(&data)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>();
            if c["rawSHA256"].as_str() != Some(hash.as_str()) {
                return Err("RGB fixture digest mismatch".into());
            }
            let started = Instant::now();
            let result =
                w.process_rgb(data, width, height, kind, started + Duration::from_secs(20))?;
            let same = Some(result) == file_result;
            pass &= same;
            println!(
                "{}",
                json!({"id":c["id"],"rawParity":{"passed":same,"elapsedMs":started.elapsed().as_millis()}})
            );
        }
    }
    println!("{}", json!({"beforeReloadHealth":w.health(false)?}));
    let again = wait_ready(&w, true)?;
    if again["worker"]["generation"] != json!(2) || again["worker"]["completed"] != json!(0) {
        return Err("explicit reload did not reset the session generation".into());
    }
    // Re-run a real fixture after reload, and confirm busy/status semantics.
    let c = &cases["cases"][0];
    let after = run_case(
        &w,
        c["kind"].as_str().ok_or("no mode")?,
        &base.join(c["input"].as_str().ok_or("no fixture")?),
        &c["expected"],
    )?;
    pass &= after["passed"] == true;
    println!("{}", json!({"afterReload":after}));
    if !pass {
        return Err("native fixture regression".into());
    }
    Ok(())
}
