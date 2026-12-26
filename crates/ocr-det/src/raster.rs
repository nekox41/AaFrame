use super::*;
pub(super) struct Working<'a> {
    pub frame: Frame<'a>,
    offset: [usize; 2],
    scale: [f64; 2],
    pad: usize,
    roi: [usize; 2],
}
impl Working<'_> {
    pub fn to_original(&self, mut q: Quad) -> Quad {
        for p in &mut q {
            p[0] = (self.offset[0] as f64
                + (p[0] as f64 * self.scale[0]).clamp(0., self.roi[0] as f64))
                as f32;
            p[1] = (self.offset[1] as f64
                + ((p[1] as f64 - self.pad as f64) * self.scale[1]).clamp(0., self.roi[1] as f64))
                as f32;
        }
        q
    }
}
fn network_dim(v: usize, r: f64) -> usize {
    ((v as f64 * r).trunc() / 32.).round_ties_even() as usize * 32
}
pub(super) fn prepare<'a>(
    rgb: &'a [u8],
    w: usize,
    h: usize,
    reg: Option<Region>,
) -> Result<Working<'a>> {
    if check(w, h)? * 3 != rgb.len() {
        return Err("RGB8 buffer length mismatch".into());
    }
    let [l, t, r, b] = if let Some(region) = reg {
        let mut a = region.bounds;
        for (v, n) in a.iter_mut().zip([w, h, w, h]) {
            if !v.is_finite() {
                return Err("crop contains a non-finite coordinate".into());
            }
            if region.relative {
                *v *= n as f64
            }
            *v = v.clamp(0., n as f64).trunc();
        }
        a.map(|x| x as usize)
    } else {
        [0, 0, w, h]
    };
    if r <= l || b <= t {
        return Err("Reward title crop is invalid.".into());
    }
    let (sw, sh) = (r - l, b - t);
    let rate = if reg.is_some() {
        (1920. / sw.max(sh) as f64).min(2.)
    } else {
        (2560. / sw.max(sh) as f64).min(1.)
    };
    let (tw, th) = (
        (sw as f64 * rate).round_ties_even().max(1.) as usize,
        (sh as f64 * rate).round_ties_even().max(1.) as usize,
    );
    let mut f = Frame {
        px: Cow::Borrowed(&rgb[t * w * 3 + l * 3..]),
        width: sw,
        height: sh,
        stride: w * 3,
    };
    if (sw, sh) != (tw, th) {
        f = lanczos(&f, tw, th)?
    }
    // Global.min_side_len=16. Match old round-to-32 behaviour (some
    // extreme panoramas produce a zero side; reject, never allocate giant tensors).
    if tw.min(th) < 16 {
        let ratio = 16. / tw.min(th) as f64;
        let (gw, gh) = (network_dim(tw, ratio), network_dim(th, ratio));
        check(gw, gh)?;
        f = linear(&f, gw, gh)?;
    }
    let scale = [sw as f64 / f.width as f64, sh as f64 / f.height as f64];
    let pad = if f.height <= 30 || f.width > f.height * 8 {
        ((f.width / 8).max(30) * 2).abs_diff(f.height) / 2
    } else {
        0
    };
    if pad != 0 {
        let ph = f.height + 2 * pad;
        let mut v = vec![0; check(f.width, ph)? * 3];
        for y in 0..f.height {
            let dst = (y + pad) * f.width * 3;
            v[dst..dst + f.width * 3]
                .copy_from_slice(&f.px[y * f.stride..y * f.stride + f.width * 3]);
        }
        f = Frame::packed(Cow::Owned(v), f.width, ph);
    }
    Ok(Working {
        frame: f,
        scale,
        pad,
        offset: [l, t],
        roi: [sw, sh],
    })
}
pub(super) fn tensor(f: &Frame<'_>) -> Result<(usize, usize, Vec<f32>)> {
    let ratio = (2560. / f.width.max(f.height) as f64).min(1.);
    let (w, h) = (network_dim(f.width, ratio), network_dim(f.height, ratio));
    let n = check(w, h)?;
    let resized;
    let src = if (w, h) == (f.width, f.height) {
        f
    } else {
        resized = linear(f, w, h)?;
        &resized
    };
    let mut data = vec![0.; n * 3];
    let norm: [[f32; 256]; 3] = std::array::from_fn(|c| {
        std::array::from_fn(|i| {
            (((i as f32 * (1. / 255f32)) as f64 - [0.485, 0.456, 0.406][c])
                / [0.229, 0.224, 0.225][c]) as f32
        })
    });
    for y in 0..h {
        for x in 0..w {
            for c in 0..3 {
                data[c * n + y * w + x] = norm[c][src.pixel(x, y, 2 - c) as usize]
            }
        }
    }
    Ok((w, h, data))
}
// Pillow-compatible separable radius-3 Lanczos, clipped at the image border;
// each pass uses signed 22-bit weights with rounding into an RGB8 intermediate.
fn lanczos_axis(src: usize, dst: usize) -> Vec<(usize, Vec<i64>)> {
    let scale = src as f64 / dst as f64;
    let support = scale.max(1.) * 3.;
    (0..dst)
        .map(|d| {
            let center = (d as f64 + 0.5) * scale;
            let first = ((center - support + 0.5) as isize).max(0) as usize;
            let end = ((center + support + 0.5) as usize).min(src);
            let weights: Vec<_> = (first..end)
                .map(|i| {
                    let x = (i as f64 + 0.5 - center) / scale.max(1.);
                    if x == 0. {
                        1.
                    } else if x.abs() >= 3. {
                        0.
                    } else {
                        let a = x * std::f64::consts::PI;
                        (a.sin() / a) * ((a / 3.).sin() / (a / 3.))
                    }
                })
                .collect();
            let sum: f64 = weights.iter().sum();
            (
                first,
                weights
                    .into_iter()
                    .map(|v| (v / sum * (1u64 << 22) as f64).round() as i64)
                    .collect(),
            )
        })
        .collect()
}
fn u8fixed(v: i64) -> u8 {
    ((v + (1 << 21)) >> 22).clamp(0, 255) as u8
}
fn lanczos(f: &Frame<'_>, w: usize, h: usize) -> Result<Frame<'static>> {
    let (ax, ay) = (lanczos_axis(f.width, w), lanczos_axis(f.height, h));
    let mut tmp = vec![0; check(w, f.height)? * 3];
    for y in 0..f.height {
        for (x, (left, k)) in ax.iter().enumerate() {
            for c in 0..3 {
                tmp[(y * w + x) * 3 + c] = u8fixed(
                    k.iter()
                        .enumerate()
                        .map(|(j, v)| *v * f.pixel(left + j, y, c) as i64)
                        .sum(),
                );
            }
        }
    }
    let mut dst = vec![0; check(w, h)? * 3];
    for (y, (top, k)) in ay.iter().enumerate() {
        for col in 0..w * 3 {
            dst[y * w * 3 + col] = u8fixed(
                k.iter()
                    .enumerate()
                    .map(|(j, v)| *v * tmp[(top + j) * w * 3 + col] as i64)
                    .sum(),
            );
        }
    }
    Ok(Frame::packed(Cow::Owned(dst), w, h))
}
fn linear_axis(s: usize, d: usize) -> Vec<(usize, usize, i32, i32)> {
    (0..d)
        .map(|i| {
            let v =
                (((i as f64 + 0.5) * s as f64 / d as f64 - 0.5) as f32).clamp(0., (s - 1) as f32);
            let a = v.floor() as usize;
            let b = (a + 1).min(s - 1);
            let k = v - a as f32;
            (
                a,
                b,
                ((1. - k) * 2048.).round_ties_even() as i32,
                (k * 2048.).round_ties_even() as i32,
            )
        })
        .collect()
}
fn linear(f: &Frame<'_>, w: usize, h: usize) -> Result<Frame<'static>> {
    let (ax, ay) = (linear_axis(f.width, w), linear_axis(f.height, h));
    let mut dst = vec![0; check(w, h)? * 3];
    for (y, &(a, b, ka, kb)) in ay.iter().enumerate() {
        for (x, &(i, j, ki, kj)) in ax.iter().enumerate() {
            for c in 0..3 {
                let p = (ki * f.pixel(i, a, c) as i32 + kj * f.pixel(j, a, c) as i32) >> 4;
                let q = (ki * f.pixel(i, b, c) as i32 + kj * f.pixel(j, b, c) as i32) >> 4;
                dst[(y * w + x) * 3 + c] = ((((ka * p) >> 16) + ((kb * q) >> 16) + 2) >> 2) as u8;
            }
        }
    }
    Ok(Frame::packed(Cow::Owned(dst), w, h))
}
