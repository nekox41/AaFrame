//! Geometry is always expressed in pixels of the input screenshot, except for
//! OCR quads which are local to the particular crop passed to the callback.
use super::Error;

#[derive(Clone, Copy)]
pub struct Rgb<'a> {
    pub(crate) bytes: &'a [u8],
    pub(crate) w: usize,
    pub(crate) h: usize,
}

impl<'a> Rgb<'a> {
    pub fn new(bytes: &'a [u8], width: usize, height: usize) -> Result<Self, Error> {
        let size = width.checked_mul(height).ok_or(Error::InvalidImage)?;
        if size == 0 || size > 40_000_000 || size * 3 != bytes.len() {
            return Err(Error::InvalidImage);
        }
        Ok(Self {
            bytes,
            w: width,
            h: height,
        })
    }
    pub fn bytes(self) -> &'a [u8] {
        self.bytes
    }
    pub fn width(self) -> usize {
        self.w
    }
    pub fn height(self) -> usize {
        self.h
    }
    pub(crate) fn scale(self) -> f64 {
        (self.w as f64 / 2560.).min(self.h as f64 / 1440.)
    }
    fn px(self, x: usize, y: usize, c: usize) -> u8 {
        self.bytes[3 * (y * self.w + x) + c]
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Box2 {
    pub x: usize,
    pub y: usize,
    pub r: usize,
    pub b: usize,
}

impl Box2 {
    pub fn rect(im: Rgb<'_>, l: f64, t: f64, r: f64, b: f64) -> Option<Self> {
        let clip = |v: f64, m: usize| v.clamp(0., m as f64) as usize;
        let s = Self {
            x: clip(l.floor(), im.w),
            y: clip(t.floor(), im.h),
            r: clip(r.ceil(), im.w),
            b: clip(b.ceil(), im.h),
        };
        (s.x < s.r && s.y < s.b).then_some(s)
    }
}

pub(crate) struct Crop {
    pub rgb: Vec<u8>,
    pub w: usize,
    pub h: usize,
}
impl Crop {
    // Like the old title path, magnify small text before invoking the detector.
    // Both dimensions are rounded independently; never use this scale to
    // compare geometry from different crops without undoing both factors.
    pub fn from(im: Rgb<'_>, r: Box2, contrast: bool) -> Self {
        let (ow, oh) = (r.r - r.x, r.b - r.y);
        let k = 2.0f64.min(1920. / ow.max(oh) as f64);
        let w = ((ow as f64 * k).round() as usize).max(1);
        let h = ((oh as f64 * k).round() as usize).max(1);
        let mut rgb = vec![0; 3 * w * h];
        let taps = |n, src| {
            (0..n)
                .map(|i| {
                    let pos = ((i as f64 + 0.5) * src as f64 / n as f64 - 0.5)
                        .clamp(0., (src - 1) as f64);
                    let low = pos.floor() as usize;
                    (low, (low + 1).min(src - 1), pos - low as f64)
                })
                .collect::<Vec<_>>()
        };
        let (xs, ys) = (taps(w, ow), taps(h, oh));
        for (j, &(a, b, fy)) in ys.iter().enumerate() {
            for (i, &(l, rr, fx)) in xs.iter().enumerate() {
                let p = &mut rgb[(j * w + i) * 3..][..3];
                for (c, value) in p.iter_mut().enumerate() {
                    let mix = |y| {
                        (1. - fx) * im.px(r.x + l, r.y + y, c) as f64
                            + fx * im.px(r.x + rr, r.y + y, c) as f64
                    };
                    *value = ((1. - fy) * mix(a) + fy * mix(b)).round() as u8;
                }
                if contrast {
                    let v = ((*p.iter().min().unwrap() as f64 - 145.) * 2.6).clamp(0., 255.) as u8;
                    p.fill(v);
                }
            }
        }
        Self { rgb, w, h }
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Grid {
    pub first: f64,
    pub pitch: f64,
    pub count: usize,
    pub bar_y: f64,
}
impl Grid {
    pub fn new(im: Rgb<'_>, count: usize) -> Self {
        let pitch = 324. * im.scale();
        Self {
            first: im.w as f64 * 0.5 - pitch * (count - 1) as f64 * 0.5,
            pitch,
            count,
            bar_y: (im.h as f64 * 0.5 - 82. * im.scale()).round_ties_even(),
        }
    }
    pub fn center(self, slot: usize) -> f64 {
        self.first + self.pitch * slot as f64
    }
    pub fn has_bar(self, im: Rgb<'_>, slot: usize) -> bool {
        self.bar_band(im, slot, -0.43, -0.11)
    }
    pub fn centered_bar(self, im: Rgb<'_>, slot: usize) -> bool {
        self.has_bar(im, slot) && self.bar_band(im, slot, -0.02, 0.02)
    }
    fn bar_band(self, im: Rgb<'_>, slot: usize, left: f64, right: f64) -> bool {
        let x = self.center(slot);
        let margin = (10. * im.scale()).round_ties_even();
        let (x0, x1) = (
            (x + self.pitch * left).round_ties_even() as usize,
            (x + self.pitch * right).round_ties_even() as usize,
        );
        let (y0, y1) = (
            (self.bar_y - margin) as usize,
            (self.bar_y + margin) as usize,
        );
        if x0 >= x1 || y1 <= y0 + 1 || y1 > im.h || x1 > im.w {
            return false;
        }
        let mean = |y: usize| {
            let row = &im.bytes[3 * (y * im.w + x0)..3 * (y * im.w + x1)];
            row.iter().map(|v| *v as u64).sum::<u64>() as f64 / row.len() as f64
        };
        let edge = mean(y0).min(mean(y1 - 1));
        (y0 + 1..y1 - 1).any(|y| edge - mean(y) > 20.)
    }
    pub fn rect(self, im: Rgb<'_>, slot: usize, retry: bool) -> Option<Box2> {
        let x = self.center(slot);
        let (top, bottom, span) = if retry {
            (im.h as f64 * 0.34, im.h as f64 * 0.44, 0.50)
        } else {
            (
                self.bar_y - 92. * im.scale(),
                self.bar_y - 19. * im.scale(),
                0.49,
            )
        };
        Box2::rect(
            im,
            x - self.pitch * span,
            top,
            x + self.pitch * span,
            bottom,
        )
    }
}
