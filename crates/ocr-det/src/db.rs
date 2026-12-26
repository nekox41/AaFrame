use super::*;
use crate::geometry::{P, distance, expand, order, rect};
use std::collections::VecDeque;
const MAX_CANDIDATES: usize = 1000;

type Span = (usize, usize, usize);
fn take_run(mask: &mut [u8], w: usize, x: usize, y: usize, color: u8) -> Span {
    let row = &mut mask[y * w..(y + 1) * w];
    let mut l = x;
    let mut r = x;
    while l > 0 && row[l - 1] == color {
        l -= 1
    }
    while r + 1 < w && row[r + 1] == color {
        r += 1
    }
    row[l..=r].fill(color + 2);
    (l, r, y)
}
// External contours are 8-connected foreground; holes are 4-connected
// background, with the adjacent foreground pixels defining the inner contour.
// Row extrema preserve the exact convex hull without storing every boundary pixel.
fn contours(mask: &mut [u8], w: usize, h: usize) -> VecDeque<Vec<P>> {
    let mut kept = VecDeque::new();
    let mut stack = Vec::new();
    let mut rows = vec![(usize::MAX, 0); h];
    for start in 0..mask.len() {
        let color = mask[start];
        if color > 1 {
            continue;
        }
        let mut lo = h;
        let mut hi = 0;
        let mut external = false;
        let mut mark = |y: usize, l: usize, r: usize| {
            lo = lo.min(y);
            hi = hi.max(y);
            rows[y].0 = rows[y].0.min(l);
            rows[y].1 = rows[y].1.max(r);
        };
        stack.push(take_run(mask, w, start % w, start / w, color));
        while let Some((l, r, y)) = stack.pop() {
            if color == 1 {
                mark(y, l, r)
            } else {
                external |= l == 0 || r + 1 == w || y == 0 || y + 1 == h;
                if !external {
                    mark(y, l - 1, r + 1)
                }
            }
            for yy in [y.checked_sub(1), (y + 1 < h).then_some(y + 1)]
                .into_iter()
                .flatten()
            {
                let left = l.saturating_sub(color as usize);
                let right = (r + color as usize).min(w - 1);
                let mut x = left;
                while x <= right {
                    let m = mask[yy * w + x];
                    if m == color {
                        let span = take_run(mask, w, x, yy, color);
                        x = span.1 + 1;
                        stack.push(span)
                    } else {
                        if color == 0 && !external && m & 1 == 1 {
                            mark(yy, x, x)
                        }
                        x += 1
                    }
                }
            }
        }
        if lo <= hi {
            if !external {
                let mut p = Vec::with_capacity(2 * (hi + 1 - lo));
                for (i, &(l, r)) in rows[lo..=hi].iter().enumerate() {
                    if l != usize::MAX {
                        p.push([l as f64, (lo + i) as f64]);
                        if l != r {
                            p.push([r as f64, (lo + i) as f64])
                        }
                    }
                }
                if kept.len() == MAX_CANDIDATES {
                    kept.pop_front();
                }
                kept.push_back(p);
            }
            rows[lo..=hi].fill((usize::MAX, 0));
        }
    }
    kept
}
fn score(map: &[f32], w: usize, h: usize, q: [P; 4]) -> f32 {
    let xmin = q
        .iter()
        .map(|p| p[0])
        .fold(f64::INFINITY, f64::min)
        .floor()
        .clamp(0., (w - 1) as f64);
    let ymin = q
        .iter()
        .map(|p| p[1])
        .fold(f64::INFINITY, f64::min)
        .floor()
        .clamp(0., (h - 1) as f64);
    let ymax = q
        .iter()
        .map(|p| p[1])
        .fold(0., f64::max)
        .ceil()
        .clamp(0., (h - 1) as f64) as usize;
    let pts = q.map(|p| {
        [
            ((p[0] - xmin) as i32) + xmin as i32,
            ((p[1] - ymin) as i32) + ymin as i32,
        ]
    });
    let mut spans = vec![(i32::MAX, i32::MIN); ymax + 1 - ymin as usize];
    // OpenCV's fillPoly includes the rasterized polygon outline.
    for i in 0..4 {
        let ([mut x, mut y], [mut ex, mut ey]) = (pts[i], pts[(i + 1) % 4]);
        if x > ex {
            std::mem::swap(&mut x, &mut ex);
            std::mem::swap(&mut y, &mut ey);
        }
        let (dx, dy) = ((ex - x).abs(), (ey - y).abs());
        let (sx, sy) = ((ex - x).signum(), (ey - y).signum());
        let mut err = dx - dy;
        loop {
            if y >= ymin as i32 && y <= ymax as i32 {
                let span = &mut spans[y as usize - ymin as usize];
                span.0 = span.0.min(x);
                span.1 = span.1.max(x)
            }
            if x == ex && y == ey {
                break;
            }
            let e2 = 2 * err;
            if e2 > -dy {
                err -= dy;
                x += sx
            }
            if e2 < dx {
                err += dx;
                y += sy
            }
        }
    }
    let mut sum = 0.;
    let mut n = 0;
    for (i, (l, r)) in spans.into_iter().enumerate() {
        let l = l.max(0);
        let r = r.min(w as i32 - 1);
        if r < l {
            continue;
        }
        let base = (ymin as usize + i) * w;
        for &p in &map[base + l as usize..=base + r as usize] {
            sum += p as f64;
            n += 1
        }
    }
    if n == 0 { 0. } else { (sum / n as f64) as f32 }
}
pub(super) fn boxes(
    map: &[f32],
    w: usize,
    h: usize,
    dw: usize,
    dh: usize,
) -> Result<Vec<(Quad, f32)>> {
    if check(w, h)? != map.len() {
        return Err("invalid probability map length".into());
    }
    let mut mask: Vec<u8> = map.iter().map(|&p| (p > 0.2) as u8).collect();
    if !mask.contains(&1) {
        return Ok(vec![]);
    }
    let mut result = vec![];
    for pts in contours(&mut mask, w, h).into_iter().rev() {
        let Some((q, short)) = rect(pts) else {
            continue;
        };
        if short < 3. {
            continue;
        }
        let s = score(map, w, h, q);
        if !s.is_finite() || s < 0.4 {
            continue;
        }
        let Some((e, short)) = rect(expand(q)) else {
            continue;
        };
        if short < 5. {
            continue;
        }
        let e = order(e.map(|p| {
            [
                (p[0] / w as f64 * dw as f64)
                    .round_ties_even()
                    .clamp(0., dw as f64),
                (p[1] / h as f64 * dh as f64)
                    .round_ties_even()
                    .clamp(0., dh as f64),
            ]
        }))
        .map(|p| [p[0].min((dw - 1) as f64), p[1].min((dh - 1) as f64)]);
        if (distance(e[0], e[1]) as usize) <= 3 || (distance(e[0], e[3]) as usize) <= 3 {
            continue;
        }
        result.push((e.map(|p| p.map(|x| x as f32)), s));
    }
    result.sort_by(|a, b| a.0[0][1].total_cmp(&b.0[0][1]));
    let mut offset = 0;
    while offset < result.len() {
        let mut end = offset + 1;
        while end < result.len() && result[end].0[0][1] - result[end - 1].0[0][1] < 10. {
            end += 1
        }
        result[offset..end].sort_by(|a, b| a.0[0][0].total_cmp(&b.0[0][0]));
        offset = end;
    }
    Ok(result)
}
