use super::{Result, err};
const H: usize = 48;
const BASE_W: usize = 480;
// Bound Ort's output as well as the input: 8 * (8192/8) * 3499 f32 ≈ 109 MiB.
const MAX_W: usize = 8192;
#[derive(Clone, Copy, Debug)]
pub struct RecCrop<'a> {
    rgb: &'a [u8],
    w: usize,
    h: usize,
}
impl<'a> RecCrop<'a> {
    pub fn new(rgb: &'a [u8], width: usize, height: usize) -> Result<Self> {
        if width == 0
            || height == 0
            || width
                .checked_mul(height)
                .filter(|&n| n <= 40_000_000)
                .and_then(|n| n.checked_mul(3))
                != Some(rgb.len())
        {
            return Err(err("invalid packed RGB8 crop dimensions or byte length"));
        }
        let crop = Self {
            rgb,
            w: width,
            h: height,
        };
        if (H as f64 * crop.ratio()).floor() > MAX_W as f64 {
            return Err(err(
                "recognition crop exceeds normalized width budget (8192)",
            ));
        }
        Ok(crop)
    }
    pub(crate) fn ratio(&self) -> f64 {
        self.w as f64 / self.h as f64
    }
}
// Coordinates and 11-bit separable coefficients for CV_8U INTER_LINEAR.
#[derive(Copy, Clone)]
struct Tap {
    a: usize,
    b: usize,
    wa: i32,
    wb: i32,
}
fn tap(dst: usize, input: usize, output: usize, horizontal: bool) -> Tap {
    let coord = (((dst as f64 + 0.5) * (input as f64 / output as f64)) - 0.5) as f32;
    let pos = coord.floor() as isize;
    let mut frac = coord - pos as f32;
    if horizontal && (pos < 0 || pos >= input as isize - 1) {
        frac = 0.;
    }
    let clip = |s: isize| s.clamp(0, input as isize - 1) as usize;
    Tap {
        a: clip(pos),
        b: clip(pos + 1),
        wa: ((1. - frac) * 2048.).round_ties_even() as i32,
        wb: (frac * 2048.).round_ties_even() as i32,
    }
}
fn resize_into(c: RecCrop<'_>, width: usize, tensor: &mut [f32]) {
    let w = ((H as f64 * c.ratio()).ceil() as usize).min(width);
    let xs: Vec<_> = (0..w).map(|x| tap(x, c.w, w, true)).collect();
    for y in 0..H {
        let v = tap(y, c.h, H, false);
        for (x, u) in xs.iter().enumerate() {
            for bgr in 0..3 {
                let rgb = 2 - bgr;
                let row = |r| {
                    let p = |col| i32::from(c.rgb[(r * c.w + col) * 3 + rgb]);
                    (p(u.a) * u.wa + p(u.b) * u.wb) >> 4
                };
                let pixel = (((row(v.a) * v.wa) >> 16) + ((row(v.b) * v.wb) >> 16) + 2) >> 2;
                tensor[(bgr * H + y) * width + x] = (pixel as f32 / 255. - 0.5) / 0.5;
            }
        }
    }
}
pub(crate) fn prepare(crops: &[RecCrop<'_>], group: &[usize]) -> Result<(usize, Vec<f32>)> {
    if group.is_empty() || group.len() > super::BATCH {
        return Err(err("empty or oversized recognition batch"));
    }
    let ratio = group
        .iter()
        .map(|&i| crops[i].ratio())
        .fold(BASE_W as f64 / H as f64, f64::max);
    let width = (H as f64 * ratio) as usize; // Python int(), not ceil for batch width
    let stride = 3 * H * width;
    let mut batch = vec![0.; group.len() * stride]; // right padding is 0.0 *after* normalization
    for (&i, tensor) in group.iter().zip(batch.chunks_exact_mut(stride)) {
        resize_into(crops[i], width, tensor);
    }
    Ok((width, batch))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    #[test]
    fn reference_cv2_linear_and_bgr_padding() {
        // OpenCV 4.14.0.94, cv2.resize(..., INTER_LINEAR), then the shipped
        // RapidOCR float32 BGR normalization. Whole tensor hashes include padding.
        for (w, h, hash) in [
            (
                17,
                19,
                "6d4f1a3be5aea59482e47c3c53b8c2b46e8ebed0d04b05bf808e52d3cbeafd46",
            ),
            (
                37,
                48,
                "d406aeaabf9526a9e20083197f41a2594d3e26542a68084a2a39aa7482956761",
            ),
            (
                971,
                67,
                "e25b5198b8373ad2b9f77f1a90ab12b5cc046a76ce96f9d60e4cb77dcb00acc3",
            ),
            (
                94,
                96,
                "4d95eaa853d3924d6971fa1844ffc4b9f7f7cdcec1f2a3edc4d7aa04380ff585",
            ),
            (
                43,
                215,
                "e4d21d8967396e67eca70b8eddebc7217f955ef73bb90c6d6b15ab5c7b5fd76a",
            ),
        ] {
            let rgb: Vec<_> = (0..w * h * 3).map(|i| (i * 37 % 256) as u8).collect();
            let (_, out) = prepare(&[RecCrop::new(&rgb, w, h).unwrap()], &[0]).unwrap();
            let digest =
                Sha256::digest(out.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<_>>());
            let hex = digest
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>();
            assert_eq!(hex, hash, "{w}x{h}");
        }
    }
    #[test]
    fn width_budget_and_shape_errors() {
        for (w, h) in [(0, 0), (1, 1), (usize::MAX, usize::MAX)] {
            assert!(RecCrop::new(&[], w, h).is_err());
        }
        assert!(RecCrop::new(&vec![0; 200 * 3], 200, 1).is_err());
    }
}
