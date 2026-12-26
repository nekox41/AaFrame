use super::{Result, err};

#[derive(Clone, Debug, Default, PartialEq)]
pub struct RecLine {
    pub text: String,
    pub confidence: f64,
}

pub(crate) fn dictionary(raw: &str) -> Result<Vec<String>> {
    let mut keys = vec![String::new()]; // CTC blank, never emitted
    for key in raw.lines() {
        if key.is_empty() {
            return Err(err("empty entry in recognition dictionary"));
        }
        keys.push(key.to_owned()); // never trim meaningful whitespace
    }
    if keys.len() < 2 {
        return Err(err("empty recognition dictionary"));
    }
    keys.push(" ".into()); // explicit final space (not the blank)
    Ok(keys)
}
fn round5(x: f64) -> f64 {
    (x * 100_000.).round_ties_even() / 100_000.
}
pub(crate) fn decode(
    keys: &[String],
    n: usize,
    shape: &[i64],
    probs: &[f32],
) -> Result<Vec<RecLine>> {
    let [rows, t, classes] = shape else {
        return Err(err("invalid CTC output rank; expected N×T×C"));
    };
    if n == 0 || *rows != n as i64 || *t <= 0 || *classes != keys.len() as i64 || keys.len() < 3 {
        return Err(err(format!(
            "CTC batch/time/classes mismatch: {shape:?}, batch {n}, dictionary {}",
            keys.len()
        )));
    }
    let row_len = usize::try_from(*t)
        .ok()
        .and_then(|s| s.checked_mul(keys.len()))
        .ok_or_else(|| err("CTC output dimensions overflow"))?;
    if row_len.checked_mul(n) != Some(probs.len()) {
        return Err(err("invalid CTC output length"));
    }
    probs
        .chunks_exact(row_len)
        .map(|row| {
            let mut line = RecLine::default();
            let mut count = 0;
            let mut previous = 0;
            for scores in row.chunks_exact(keys.len()) {
                let mut best = 0;
                for (i, &v) in scores.iter().enumerate() {
                    if !v.is_finite() {
                        return Err(err("non-finite CTC score"));
                    }
                    if v > scores[best] {
                        best = i;
                    } // NumPy argmax keeps the first tie.
                }
                if best != 0 && best != previous {
                    line.text.push_str(&keys[best]);
                    line.confidence += round5(scores[best] as f64);
                    count += 1;
                }
                previous = best;
            }
            if count > 0 {
                line.confidence = round5(line.confidence / f64::from(count));
            }
            Ok(line)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn blank_space_repeats_confidence_order_and_ties() {
        let keys = dictionary("中\r\nA\r\n").unwrap();
        let scores = [
            [1., 0., 0., 0.],
            [0., 0.765436, 0., 0.],
            [0., 0.99, 0., 0.],
            [1., 0., 0., 0.],
            [0., 0.85, 0., 0.],
            [0., 0., 0., 0.9],
            [0., 0., 0., 1.],
            [0., 0., 0.6, 0.6],
            [1., 0., 0., 0.],
            [1., 0., 0., 0.],
            [1., 0., 0., 0.],
            [1., 0., 0., 0.],
            [1., 0., 0., 0.],
            [1., 0., 0., 0.],
            [1., 0., 0., 0.],
            [1., 0., 0., 0.],
        ];
        let r = decode(&keys, 2, &[2, 8, 4], &scores.concat()).unwrap();
        assert_eq!(
            r[0],
            RecLine {
                text: "中中 A".into(),
                confidence: 0.77886
            }
        );
        assert_eq!(r[1], RecLine::default());
    }
    #[test]
    fn class_shape_and_nonfinite_errors() {
        let k = dictionary("A\n").unwrap();
        for shape in [
            &[1, 1][..],
            &[1, -1, 3],
            &[1, 1, 4],
            &[2, 1, 3],
            &[1, i64::MAX, 3],
            &[1, 2, 3],
        ] {
            assert!(decode(&k, 1, shape, &[0., 0., 0.]).is_err());
        }
        assert!(decode(&k, 1, &[1, 1, 3], &[1., f32::NAN, 0.]).is_err());
        assert!(dictionary("").is_err());
        assert!(dictionary("A\n\nB").is_err());
    }
}
