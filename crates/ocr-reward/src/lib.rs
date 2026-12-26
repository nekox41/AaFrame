//! Staged file/frame reward parser. No capture, process access, network or I/O.
mod image;
pub use image::Rgb;
use image::{Box2, Crop, Grid};
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    InvalidImage,
    ResourceLimited,
    ModelUnavailable,
    Inference,
}
impl Error {
    pub fn protocol(self) -> Value {
        match self {
            Self::ResourceLimited => json!({"success":false,"resourceLimited":true}),
            other => {
                json!({"success":false,"reason":match other{Self::InvalidImage=>"invalid_image",Self::ModelUnavailable=>"model_unavailable",_=>"ocr_inference_error"}})
            }
        }
    }
}

/// The detector and recognizer own their sessions outside this parser.
/// Return quads in this crop's pixel space, ordered TL/TR/BR/BL.
#[derive(Debug, Clone)]
pub struct Line {
    pub quad: [[f32; 2]; 4],
    pub text: String,
    pub confidence: f64,
}
pub trait ReadText {
    fn read(&mut self, image: Rgb<'_>) -> Result<Vec<Line>, Error>;
}

/// Maps directly to the #20 NameIndex variants. Never select a candidate from
/// a collision. Canonical strings are lookup identifiers, not display labels.
#[derive(Debug, PartialEq, Eq)]
pub enum Match {
    Exact(String),
    Corrected(String),
    Ambiguous,
    Unknown,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Card {
    pub name: String,
    pub quantity: u16,
}
#[derive(Debug, PartialEq, Eq)]
pub enum Frame {
    NoGrid,
    Incomplete { count: usize, missing: Vec<usize> },
    Ready(Vec<Card>),
}
impl Frame {
    /// Keep incomplete data out of 'replacements' so the existing UI cannot
    /// display a partial hit. Missing slot numbers in diagnostics are one-based.
    pub fn protocol(&self) -> Value {
        match self {
            Self::NoGrid => json!({"success":false,"reason":"no card grid"}),
            Self::Incomplete { count, missing } => {
                json!({"success":false,"incompleteGrid":true,"rewardReady":false,"rewardCardCount":count,"missingSlots":missing})
            }
            Self::Ready(cards) => {
                json!({"success":true,"screenKind":"reward","rewardReady":true,"rewardCardCount":cards.len(),"replacements":cards.iter().map(|x|&x.name).collect::<Vec<_>>(),"quantities":cards.iter().map(|x|x.quantity).collect::<Vec<_>>(),"ocrSource":"rustGrid"})
            }
        }
    }
}

#[derive(Clone)]
struct Fragment {
    x: f64,
    y: f64,
    right: f64,
    text: String,
}
fn read(
    im: Rgb<'_>,
    bounds: Box2,
    contrast: bool,
    min_conf: f64,
    ocr: &mut impl ReadText,
) -> Result<Vec<Fragment>, Error> {
    let crop = Crop::from(im, bounds, contrast);
    let lines = ocr.read(Rgb::new(&crop.rgb, crop.w, crop.h)?)?;
    if lines.len() > 2048 {
        return Err(Error::ResourceLimited);
    }
    let (sx, sy) = (
        (bounds.r - bounds.x) as f64 / crop.w as f64,
        (bounds.b - bounds.y) as f64 / crop.h as f64,
    );
    let mut out = Vec::new();
    for l in lines {
        let text = l.text.trim();
        if text.is_empty() || text.len() > 512 || !(min_conf..=1.).contains(&l.confidence) {
            continue;
        }
        if !l.quad.iter().all(|p| {
            p[0].is_finite()
                && p[1].is_finite()
                && p[0] >= 0.
                && p[1] >= 0.
                && p[0] <= crop.w as f32
                && p[1] <= crop.h as f32
        }) {
            continue;
        }
        let extrema = |axis: usize| {
            l.quad
                .iter()
                .map(|p| p[axis] as f64)
                .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), v| {
                    (lo.min(v), hi.max(v))
                })
        };
        let (l, r) = extrema(0);
        let (t, b) = extrema(1);
        if r <= l || b <= t {
            continue;
        }
        out.push(Fragment {
            x: bounds.x as f64 + l * sx,
            y: bounds.y as f64 + t * sy,
            right: bounds.x as f64 + r * sx,
            text: text.into(),
        });
    }
    Ok(out)
}

fn qty_prefix(text: &str) -> Option<(u16, &str)> {
    let text = text.trim();
    let end = text.bytes().take_while(|b| b.is_ascii_digit()).count();
    if end == 0 || end > 4 || text.starts_with('0') {
        return None;
    }
    let title = text[end..]
        .trim_start()
        .strip_prefix(['x', 'X', '×', 'Ｘ', 'ｘ'])?
        .trim_start();
    (!title.is_empty()).then(|| (text[..end].parse().unwrap(), title))
}

fn parse(
    mut lines: Vec<Fragment>,
    scale: f64,
    lookup: &impl Fn(&str) -> Match,
    exact_only: bool,
) -> Option<Card> {
    lines.sort_by(|a, b| a.y.total_cmp(&b.y));
    let mut rows: Vec<Vec<Fragment>> = Vec::new();
    for line in lines {
        if rows.last().is_none_or(|r| line.y - r[0].y > 12. * scale) {
            rows.push(Vec::new())
        }
        rows.last_mut().unwrap().push(line);
    }
    let mut words = Vec::new();
    for mut row in rows {
        row.sort_by(|a, b| a.x.total_cmp(&b.x));
        if row.len() == 2
            && row[0].text.eq_ignore_ascii_case("Forma")
            && row[1].text.trim_start_matches(['I', '|']) == "蓝图"
        {
            row[1].text = "蓝图".into();
        }
        words.extend(row.into_iter().map(|f| f.text));
    }
    let title = words.join(" ");
    if title.is_empty() || title.len() > 512 {
        return None;
    }
    let full = lookup(&title);
    if let Some((qty, suffix)) = qty_prefix(&title) {
        let trimmed = lookup(suffix);
        // If the WHOLE title is independently known (e.g. "2X Booster"),
        // it wins. Never recover the remainder by an edit after a quantity.
        return match (full, trimmed) {
            (Match::Exact(n), Match::Exact(s)) if n == s => Some(Card {
                name: n,
                quantity: qty,
            }),
            (Match::Exact(n), _) => Some(Card {
                name: n,
                quantity: 1,
            }),
            (Match::Unknown, Match::Exact(n)) => Some(Card {
                name: n,
                quantity: qty,
            }),
            _ => None,
        };
    }
    match full {
        Match::Exact(n) => Some(Card {
            name: n,
            quantity: 1,
        }),
        Match::Corrected(n) if !exact_only => Some(Card {
            name: n,
            quantity: 1,
        }),
        _ => None,
    }
}

/// Fixed-pitch recovery when bar contrast alone is insufficient. Require at
/// least two distinct title columns; never treat an isolated in-game item
/// name as a one-card result. Prefer the tightest centered layout consistent
/// with every fragment; provisional positions still need a per-card read.
fn fallback(im: Rgb<'_>, ocr: &mut impl ReadText) -> Result<Option<Grid>, Error> {
    let bounds = Box2::rect(im, 0., im.h as f64 * 0.35, im.w as f64, im.h as f64 * 0.44).unwrap();
    let evidence = read(im, bounds, false, 0.78, ocr)?;
    if evidence.len() < 2 {
        return Ok(None);
    }
    for n in 2..=4 {
        let g = Grid::new(im, n);
        let mut seen = [false; 4];
        let mut ok = true;
        for f in &evidence {
            let relative = ((f.x + f.right) / 2. - g.first) / g.pitch;
            let nearest = relative.round();
            if nearest < 0. || nearest >= n as f64 || (relative - nearest).abs() > 0.43 {
                ok = false;
                break;
            }
            seen[nearest as usize] = true;
        }
        if ok && seen.iter().filter(|x| **x).count() >= 2 {
            return Ok(Some(g));
        }
    }
    Ok(None)
}

/// Process one immutable snapshot. No returning a shorter layout after a
/// larger grid was found, no carrying cards across frames and no unbounded
/// retry. The desktop caller owns the deadline for subsequent live captures.
pub fn recognize(
    im: Rgb<'_>,
    ocr: &mut impl ReadText,
    lookup: impl Fn(&str) -> Match,
) -> Result<Frame, Error> {
    if im.w < 128 || im.h < 72 {
        return Ok(Frame::NoGrid);
    }
    let legacy_grid = (1..=4)
        .rev()
        .map(|n| Grid::new(im, n))
        .find(|g| (0..g.count).all(|i| g.has_bar(im, i)));
    // The legacy left-side sample can align with a bar of the opposite
    // parity while a reward fades. A narrow second probe in the card centre
    // distinguishes that geometry from the gap BETWEEN adjacent cards. Use
    // it only when multiple dividers corroborate it. Prefer the smaller grid
    // on equal evidence so the inner pair does not fabricate an outer pair.
    let mut supported = None;
    let mut best = 1;
    for n in 2..=4 {
        let grid = Grid::new(im, n);
        let score = (0..n).filter(|&i| grid.centered_bar(im, i)).count();
        if score > best {
            best = score;
            supported = Some(grid)
        }
    }
    let mut g = match supported.or(legacy_grid) {
        Some(g) => g,
        None => match fallback(im, ocr)? {
            Some(g) => g,
            None => return Ok(Frame::NoGrid),
        },
    };
    // The inner pair of a four-card screen has precisely the geometry of a
    // two-card one (similarly one vs three). A visible outer divider rules
    // out publishing the shorter layout while that reward screen is fading.
    if g.count <= 2 {
        let outer = Grid::new(im, g.count + 2);
        if outer.has_bar(im, 0) || outer.has_bar(im, outer.count - 1) {
            g = outer
        }
    }
    let mut missing = Vec::new();
    let mut cards = Vec::new();
    for slot in 0..g.count {
        let primary = g.rect(im, slot, false).ok_or(Error::InvalidImage)?;
        let mut parsed = parse(
            read(im, primary, true, 0.65, ocr)?,
            im.scale(),
            &lookup,
            false,
        );
        if parsed.is_none() {
            let wide = g.rect(im, slot, true).ok_or(Error::InvalidImage)?;
            parsed = parse(read(im, wide, false, 0.65, ocr)?, im.scale(), &lookup, true);
        }
        if let Some(card) = parsed {
            cards.push(card)
        } else {
            missing.push(slot + 1)
        }
    }
    Ok(if missing.is_empty() {
        Frame::Ready(cards)
    } else {
        Frame::Incomplete {
            count: g.count,
            missing,
        }
    })
}
