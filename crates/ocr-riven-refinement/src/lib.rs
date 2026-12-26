//! Offline, side-effect-free domain parsing; no model initialization or filesystem access.
mod riven;
pub use riven::{riven, Weapon};
use serde_json::{json, Value};

/// Bounds are fractions of the full frame, with exclusive right and bottom.
pub const REFINEMENT_ROI: [f64; 4] = [0., 0., 0.38, 0.40];
pub const RIVEN_ROI: [f64; 4] = [0.3425, 0.416, 0.6575, 0.85];
pub const MIN_CONFIDENCE: f64 = 0.65;

#[derive(Debug, Clone, Copy)]
pub struct Line<'a> {
    pub text: &'a str,
    pub confidence: f64,
    /// TL/TR/BR/BL in full source-frame pixels, not crop-local coordinates.
    pub quad: [[f32; 2]; 4],
}
impl Line<'_> {
    fn bounds(&self) -> [f32; 4] {
        self.quad.iter().fold(
            [
                f32::INFINITY,
                f32::INFINITY,
                f32::NEG_INFINITY,
                f32::NEG_INFINITY,
            ],
            |b, p| {
                [
                    b[0].min(p[0]),
                    b[1].min(p[1]),
                    b[2].max(p[0]),
                    b[3].max(p[1]),
                ]
            },
        )
    }
    fn center_x(&self) -> f32 {
        let b = self.bounds();
        b[0] / 2. + b[2] / 2.
    }
}

fn evidence<'a>(lines: &'a [Line<'a>], size: (usize, usize), roi: [f64; 4]) -> Vec<&'a Line<'a>> {
    let (w, h) = (size.0 as f64, size.1 as f64);
    let mut chosen: Vec<_> = lines
        .iter()
        .filter(|l| {
            let b = l.bounds();
            if l.text.trim().is_empty()
                || !(MIN_CONFIDENCE..=1.).contains(&l.confidence)
                || !l.quad.iter().flatten().all(|v| v.is_finite())
                || !(0. <= b[0]
                    && b[0] < b[2]
                    && b[2] as f64 <= w
                    && 0. <= b[1]
                    && b[1] < b[3]
                    && b[3] as f64 <= h)
            {
                return false;
            }
            let (x, y) = (l.center_x() as f64, (b[1] as f64 + b[3] as f64) / 2.);
            x >= roi[0] * w && x < roi[2] * w && y >= roi[1] * h && y < roi[3] * h
        })
        .collect();
    chosen.sort_by(|a, b| {
        a.bounds()[1]
            .total_cmp(&b.bounds()[1])
            .then(a.bounds()[0].total_cmp(&b.bounds()[0]))
    });
    chosen
}

fn normalize(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Positive results keep the legacy era/landmark labels. No single grade is
/// inferred from a list of options, and ambiguous eras are not a match.
pub fn refinement(lines: &[Line<'_>], size: (usize, usize)) -> Option<Value> {
    let lines = evidence(lines, size, REFINEMENT_ROI);
    let norm: Vec<_> = lines.iter().map(|l| normalize(l.text)).collect();
    if !norm
        .iter()
        .any(|s| s.contains("虚空遗物") && s.contains("精炼") || s.contains("voidrelicsrefinement"))
    {
        return None;
    }
    let mut eras = [
        ("古纪", "Lith", 0),
        ("前纪", "Meso", 0),
        ("中纪", "Neo", 0),
        ("后纪", "Axi", 0),
    ];
    for (label, era, count) in &mut eras {
        *count = lines
            .iter()
            .zip(&norm)
            .filter(|(l, n)| {
                n.contains(*label)
                    || l.text
                        .split(|c: char| !c.is_ascii_alphabetic())
                        .any(|w| w.eq_ignore_ascii_case(era))
            })
            .count();
    }
    eras.sort_by_key(|e| std::cmp::Reverse(e.2));
    if eras[0].2 == eras[1].2 {
        return None;
    }
    let mut out = json!({"success":true,"screenKind":"refinement","era":eras[0].1,"replacements":["VOID RELICS / REFINEMENT","EQUIP FOR MISSION"],
      "candidates":lines.iter().map(|l|l.text.trim()).collect::<Vec<_>>(),"recognitionEngine":"rust-ocr-refinement"});
    // A refinable relic can display four options at once. Refuse to infer
    // a grade unless one explicit current/selected label identifies it.
    let mut found = None;
    for row in &norm {
        let Some(label) = [
            "当前精炼等级",
            "已选精炼等级",
            "currentrefinement",
            "selectedrefinement",
        ]
        .iter()
        .find_map(|p| row.strip_prefix(p)) else {
            continue;
        };
        let Some(grade) = [
            ("完整", "Intact"),
            ("优良", "Exceptional"),
            ("无瑕", "Flawless"),
            ("辉耀", "Radiant"),
        ]
        .iter()
        .find_map(|(zh, en)| (label == *zh || label.eq_ignore_ascii_case(en)).then_some(*en)) else {
            continue;
        };
        if found.is_some_and(|prev| prev != grade) {
            return Some(out);
        }
        found = Some(grade);
    }
    if let Some(grade) = found {
        out["refinementGrade"] = grade.into();
    }
    Some(out)
}
