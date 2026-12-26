use super::*;
pub(super) type P = [f64; 2];
pub(super) fn distance(a: P, b: P) -> f64 {
    (b[0] - a[0]).hypot(b[1] - a[1])
}
pub(super) fn order(mut p: [P; 4]) -> [P; 4] {
    p.sort_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])));
    if p[0][1] > p[1][1] {
        p.swap(0, 1)
    }
    if p[2][1] > p[3][1] {
        p.swap(2, 3)
    }
    [p[0], p[2], p[3], p[1]]
}
fn cross(a: P, b: P, c: P) -> f64 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}
fn hull(mut v: Vec<P>) -> Vec<P> {
    v.sort_unstable_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])));
    v.dedup();
    if v.len() < 3 {
        return v;
    }
    let mut out: Vec<P> = Vec::new();
    for &p in &v {
        while out.len() >= 2 && cross(out[out.len() - 2], out[out.len() - 1], p) <= 0. {
            out.pop();
        }
        out.push(p)
    }
    let lim = out.len();
    for &p in v.iter().rev().skip(1) {
        while out.len() > lim && cross(out[out.len() - 2], out[out.len() - 1], p) <= 0. {
            out.pop();
        }
        out.push(p)
    }
    out.pop();
    out
}
// Rotating support points on the convex hull rather than projecting every point for every edge.
pub(super) fn rect(points: Vec<P>) -> Option<([P; 4], f64)> {
    let p = hull(points);
    let n = p.len();
    if n < 3 {
        return None;
    }
    let dot = |p: P, d: P| p[0] * d[0] + p[1] * d[1];
    let mut support = [0usize; 4];
    let mut best = f64::INFINITY;
    let mut result = None;
    for k in 0..n {
        let a = p[k];
        let b = p[(k + 1) % n];
        let len = distance(a, b);
        let u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
        let v = [-u[1], u[0]];
        let dirs = [u, v, [-u[0], -u[1]], [-v[0], -v[1]]];
        for (j, d) in dirs.into_iter().enumerate() {
            if k == 0 {
                support[j] = (0..n)
                    .max_by(|a, b| dot(p[*a], d).total_cmp(&dot(p[*b], d)))
                    .unwrap();
            } else {
                for _ in 0..n {
                    let next = (support[j] + 1) % n;
                    if dot(p[next], d) >= dot(p[support[j]], d) {
                        support[j] = next
                    } else {
                        break;
                    }
                }
            }
        }
        let (l, r, t, b) = (
            dot(p[support[2]], u),
            dot(p[support[0]], u),
            dot(p[support[3]], v),
            dot(p[support[1]], v),
        );
        let area = (r - l) * (b - t);
        if area <= best + 1e-9 && area > 0. {
            best = area;
            let pt = |x: f64, y: f64| [x * u[0] + y * v[0], x * u[1] + y * v[1]];
            result = Some((
                order([pt(l, t), pt(r, t), pt(r, b), pt(l, b)]),
                (r - l).min(b - t),
            ));
        }
    }
    result
}
// DB unclipping offsets the *minimum rectangle*, not the original contour.
// Generate the rounded join on integer coordinates (Clipper's default 0.25 arc tolerance).
pub(super) fn expand(q: [P; 4]) -> Vec<P> {
    let per: f64 = (0..4).map(|i| distance(q[i], q[(i + 1) % 4])).sum();
    let area = (0..4)
        .map(|i| {
            let j = (i + 1) % 4;
            q[i][0] * q[j][1] - q[i][1] * q[j][0]
        })
        .sum::<f64>()
        .abs()
        * 0.5;
    if area <= 0. || per <= 0. {
        return Vec::new();
    }
    let delta = area * 1.4 / per;
    let p = q.map(|a| a.map(|v| v.trunc()));
    let steps = std::f64::consts::PI / (1. - 0.25f64.min(delta * 0.25) / delta).acos();
    let angle = 2. * std::f64::consts::PI / steps;
    let (s, c) = angle.sin_cos();
    let normals: [P; 4] = std::array::from_fn(|i| {
        let b = p[(i + 1) % 4];
        let l = distance(p[i], b);
        if l == 0. {
            [0., 0.]
        } else {
            [(b[1] - p[i][1]) / l, (p[i][0] - b[0]) / l]
        }
    });
    let mut out = vec![];
    for i in 0..4 {
        let mut v = normals[(i + 3) % 4];
        let z = normals[i];
        let sweep = (v[0] * z[1] - v[1] * z[0]).atan2(v[0] * z[0] + v[1] * z[1]);
        let count = (sweep.abs() / angle).round().max(1.) as usize;
        let point = |v: P| {
            [
                (p[i][0] + delta * v[0]).round(),
                (p[i][1] + delta * v[1]).round(),
            ]
        };
        for _ in 0..count {
            out.push(point(v));
            v = [v[0] * c - v[1] * s, v[0] * s + v[1] * c];
        }
        out.push(point(z));
    }
    out
}
pub(super) fn crop(f: &Frame<'_>, quad: Quad, total: &mut usize) -> Result<RgbCrop> {
    let p = quad.map(|p| p.map(f64::from));
    let w = distance(p[0], p[1]).max(distance(p[2], p[3])) as usize;
    let h = distance(p[0], p[3]).max(distance(p[1], p[2])) as usize;
    *total = total
        .checked_add(check(w, h)?)
        .filter(|&n| n <= MAX_PIXELS)
        .ok_or("OCR crop budget exceeded")?;
    let mut px = vec![0; w * h * 3];
    // Unit-square to quadrilateral inverse map. OpenCV's destination vertices
    // use (w,h), not (w-1,h-1). Borders replicate; tall crops rotate CCW.
    let a = [p[1][0] - p[2][0], p[1][1] - p[2][1]];
    let b = [p[3][0] - p[2][0], p[3][1] - p[2][1]];
    let d = [
        p[0][0] - p[1][0] + p[2][0] - p[3][0],
        p[0][1] - p[1][1] + p[2][1] - p[3][1],
    ];
    let det = a[0] * b[1] - b[0] * a[1];
    if det.abs() < 1e-9 {
        return Err("degenerate OCR perspective crop".into());
    }
    let (g, k) = (
        (d[0] * b[1] - d[1] * b[0]) / det,
        (a[0] * d[1] - a[1] * d[0]) / det,
    );
    let rotate = h as f64 >= w as f64 * 1.5;
    let table = cubic_table();
    for y in 0..h {
        let v = y as f64 / h as f64;
        for x in 0..w {
            let u = x as f64 / w as f64;
            let denom = 1. + g * u + k * v;
            if denom.abs() < 1e-10 {
                return Err("singular OCR perspective crop".into());
            }
            let src = |i: usize| {
                ((p[1][i] * (g + 1.) - p[0][i]) * u + (p[3][i] * (k + 1.) - p[0][i]) * v + p[0][i])
                    / denom
            };
            let (sx, sy) = (
                (src(0) * 32.).round_ties_even() as i32,
                (src(1) * 32.).round_ties_even() as i32,
            );
            let weights = &table[(sy.rem_euclid(32) * 32 + sx.rem_euclid(32)) as usize];
            let dst = if rotate {
                ((w - 1 - x) * h + y) * 3
            } else {
                (y * w + x) * 3
            };
            if (sx | sy) & 31 == 0 {
                let (xx, yy) = (
                    (sx >> 5).clamp(0, f.width as i32 - 1) as usize,
                    (sy >> 5).clamp(0, f.height as i32 - 1) as usize,
                );
                for c in 0..3 {
                    px[dst + c] = f.pixel(xx, yy, c)
                }
                continue;
            }
            let mut sum = [16384; 3];
            for j in 0..4 {
                let yy = ((sy >> 5) + j - 1).clamp(0, f.height as i32 - 1) as usize;
                for i in 0..4 {
                    let xx = ((sx >> 5) + i - 1).clamp(0, f.width as i32 - 1) as usize;
                    let coeff = weights[(j * 4 + i) as usize];
                    for (c, value) in sum.iter_mut().enumerate() {
                        *value += coeff * f.pixel(xx, yy, c) as i32
                    }
                }
            }
            for c in 0..3 {
                px[dst + c] = (sum[c] >> 15).clamp(0, 255) as u8
            }
        }
    }
    let (width, height) = if rotate { (h, w) } else { (w, h) };
    Ok(RgbCrop {
        rgb: px,
        width,
        height,
    })
}
fn cubic_table() -> &'static Vec<[i32; 16]> {
    static T: std::sync::OnceLock<Vec<[i32; 16]>> = std::sync::OnceLock::new();
    T.get_or_init(|| {
        fn weights(i: usize) -> [f32; 4] {
            let x = i as f32 / 32.;
            let a = -0.75;
            let s = x + 1.;
            let t = 1. - x;
            let c0 = ((a * s - 5. * a) * s + 8. * a) * s - 4. * a;
            let c1 = ((a + 2.) * x - (a + 3.)) * x * x + 1.;
            let c2 = ((a + 2.) * t - (a + 3.)) * t * t + 1.;
            [c0, c1, c2, 1. - c0 - c1 - c2]
        }
        (0..1024)
            .map(|i| {
                let (a, b) = (weights(i % 32), weights(i / 32));
                let mut tab: [i32; 16] = std::array::from_fn(|j| {
                    (a[j % 4] * b[j / 4] * 32768.).round_ties_even() as i32
                });
                let diff = 32768 - tab.iter().sum::<i32>();
                if diff != 0 {
                    let idx = [5, 6, 9, 10]
                        .into_iter()
                        .max_by_key(|&i| if diff > 0 { tab[i] } else { -tab[i] })
                        .unwrap();
                    tab[idx] += diff;
                }
                tab
            })
            .collect()
    })
}
