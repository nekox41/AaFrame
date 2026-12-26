//! Developer-only offline driver. Each manifest line is "width height", blank
//! lines separate requests, and packed files are named by global index: 0.rgb, ...
use aaframe_ocr_rec::{RecCrop, RecognitionSession};
use std::{
    error::Error,
    fs,
    path::{Path, PathBuf},
};
type E = Box<dyn Error + Send + Sync>;
fn worker(library: &Path, models: &Path, folder: &Path) -> Result<(), E> {
    if !library.is_absolute() {
        return Err("explicit absolute ORT library path required".into());
    }
    let env = ort::init_from(library)?.with_telemetry(false).build()?;
    let mut session = RecognitionSession::open(&env, models)?;
    assert!(session.recognize(&[])?.is_empty());
    let manifest = fs::read_to_string(folder.join("cases.txt"))?.replace("\r\n", "\n");
    let mut ix = 0;
    for chunk in manifest.trim().split("\n\n") {
        let mut inputs = Vec::new();
        for line in chunk.lines() {
            let (w, h) = line.split_once(' ').ok_or("bad dimensions")?;
            let (w, h) = (w.parse::<usize>()?, h.parse::<usize>()?);
            let file = folder.join(format!("{ix}.rgb"));
            let n = w
                .checked_mul(h)
                .filter(|n| *n <= 40_000_000)
                .and_then(|x| x.checked_mul(3))
                .ok_or("unreasonable test shape")?;
            if fs::metadata(&file)?.len() != n as u64 {
                return Err("test file size does not match dimensions".into());
            }
            inputs.push((fs::read(file)?, w, h));
            ix += 1;
        }
        let crops = inputs
            .iter()
            .map(|(data, w, h)| RecCrop::new(data, *w, *h))
            .collect::<Result<Vec<_>, _>>()?;
        for line in session.recognize(&crops)? {
            let hex_text: String = line
                .text
                .as_bytes()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            println!("{:.5}\t{hex_text}", line.confidence);
        }
    }
    Ok(())
}
fn main() -> Result<(), E> {
    let args: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    if args.len() != 3 {
        return Err("usage: parity ABS_ORT_LIBRARY MODELS FIXTURE_DIR".into());
    }
    std::thread::Builder::new()
        .name("offline-ocr".into())
        .spawn(move || worker(&args[0], &args[1], &args[2]))?
        .join()
        .map_err(|_| "OCR worker panicked")?
}
