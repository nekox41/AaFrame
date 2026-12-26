//! Isolated test driver. Each tab-separated case is created by validation/compare.py.
use aaframe_ocr_det::{Detector, Region, Result};
use std::{env, fs, path::PathBuf};
fn main() -> Result<()> {
    let args: Vec<_> = env::args_os().collect();
    if args.len() != 5 {
        return Err("usage: compare ORT_LIBRARY DET_MODEL CASES_TSV NEW_OUTPUT_DIR".into());
    }
    let runtime = ort::init_from(&args[1])?.with_telemetry(false).build()?;
    let mut det = Detector::open_bytes(&runtime, &fs::read(&args[2])?)?;
    let out = PathBuf::from(&args[4]);
    fs::create_dir(&out)?;
    for row in fs::read_to_string(&args[3])?.lines() {
        let v: Vec<_> = row.split('\t').collect();
        if !(v.len() == 4 || v.len() == 8) {
            return Err("bad fixture row".into());
        }
        let id: usize = v[0].parse()?;
        let width = v[1].parse()?;
        let height = v[2].parse()?;
        let region = if v.len() == 8 {
            Some(Region {
                bounds: [v[4].parse()?, v[5].parse()?, v[6].parse()?, v[7].parse()?],
                relative: false,
            })
        } else {
            None
        };
        let input = fs::read(v[3])?;
        let lines = det.detect(&input, width, height, region)?;
        let mut data = String::new();
        for (j, line) in lines.into_iter().enumerate() {
            for p in line.quad {
                data.push_str(&format!("{} {} ", p[0], p[1]));
            }
            data.push_str(&format!(
                "{} {} {}\n",
                line.crop.width, line.crop.height, line.det_score
            ));
            fs::write(out.join(format!("{id}-{j}.rgb")), line.crop.rgb)?;
        }
        fs::write(out.join(format!("{id}.txt")), data)?;
    }
    Ok(())
}
