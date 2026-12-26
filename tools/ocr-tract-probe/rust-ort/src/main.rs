//! Isolated CPU probe. Model paths and runtime library must be supplied explicitly.
use ort::{session::Session, value::TensorRef};
use std::{error::Error, fs, path::PathBuf, time::Instant};

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = std::env::args_os().collect();
    if args.len() != 5 {
        return Err("usage: aaframe-ort-probe ORT_LIBRARY MODEL CASE_DIR REPEATS".into());
    }
    let models = PathBuf::from(&args[2]);
    let dir = PathBuf::from(&args[3]);
    let repeats: usize = args[4].to_str().ok_or("invalid repeat count")?.parse()?;
    if repeats == 0 {
        return Err("repeats must be positive".into());
    }
    let started = Instant::now();
    let env = ort::init_from(&args[1])?.build()?;
    let mut session = Session::builder(&env)?
        .with_intra_threads(2)?
        .with_inter_threads(1)?
        .commit_from_file(models)?;
    println!("prepare_ms\t{}", started.elapsed().as_secs_f64() * 1e3);

    for (index, line) in fs::read_to_string(dir.join("cases.txt"))?.lines().enumerate() {
        let dims: Vec<usize> = line.split_whitespace().map(str::parse).collect::<Result<_,_>>()?;
        if dims.len() != 3 || dims.contains(&0) {
            return Err("invalid shape".into());
        }
        let shape = [dims[0], 3, dims[1], dims[2]];
        let count = shape.iter().try_fold(1_usize, |n, d| n.checked_mul(*d)).ok_or("shape overflow")?;
        let raw = fs::read(dir.join(format!("input-{index}.f32")))?;
        if raw.len() != count.checked_mul(4).ok_or("byte length overflow")? {
            return Err("input length mismatch".into());
        }
        let data: Vec<_> = raw.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
        let mut times = Vec::with_capacity(repeats);
        for run in 0..=repeats {
            let start = Instant::now();
            let outputs = session.run(ort::inputs![TensorRef::from_array_view((shape, &*data))?])?;
            let (dims, data) = outputs[0].try_extract_tensor::<f32>()?;
            if run > 0 {
                times.push(start.elapsed().as_secs_f64() * 1e3);
            }
            if run == repeats {
                let raw: Vec<u8> = data.iter().flat_map(|v| v.to_le_bytes()).collect();
                fs::write(dir.join(format!("output-{index}.f32")), raw)?;
                let dims: Vec<_> = dims.iter().map(ToString::to_string).collect();
                times.sort_by(f64::total_cmp);
                let median = (times[(repeats - 1) / 2] + times[repeats / 2]) / 2.0;
                println!("{index}\t{}\t{median}", dims.join(","));
            }
        }
    }
    Ok(())
}
