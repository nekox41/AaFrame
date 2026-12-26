use super::{evidence, normalize, Line, RIVEN_ROI};
use serde_json::{json, Value};

#[derive(Clone, Copy)]
pub struct Weapon<'a> {
    pub chinese: &'a str,
    pub english: &'a str,
}
fn surname(s: &str) -> bool {
    (3..=16).contains(&s.len())
        && s.bytes().all(|c| c.is_ascii_lowercase())
        && ![
            "prime",
            "blueprint",
            "set",
            "rank",
            "mod",
            "riven",
            "owned",
            "crafted",
        ]
        .contains(&s)
}
// A one-glyph recovery must be unique, and can never beat an exact candidate.
// Canonical names come from the caller's public weapon catalogue, not the UI text.
fn title<'a>(s: &str, weapons: &[Weapon<'a>]) -> Option<(Weapon<'a>, String, &'static str)> {
    let n = normalize(s);
    let mut exact: Option<(usize, Weapon, &str)> = None;
    let mut recovered: Option<(Weapon, &str)> = None;
    let (mut ambiguous_exact, mut ambiguous_recovery) = (false, false);
    for w in weapons {
        let k = normalize(w.chinese);
        if k.is_empty() || w.english.is_empty() {
            continue;
        }
        if let Some(tail) = n.strip_prefix(&k).filter(|t| surname(t)) {
            // Mixed Chinese/Latin names may share a prefix. Prefer the
            // longest unambiguous catalogue title, never its iteration order.
            let previous = exact.map_or(0, |e| e.0);
            if k.len() > previous {
                exact = Some((k.len(), *w, tail));
                ambiguous_exact = false
            } else if k.len() == previous && exact.is_some_and(|e| e.1.english != w.english) {
                ambiguous_exact = true
            }
            continue;
        }
        let count = k.chars().count();
        if count < 2 {
            continue;
        }
        let Some((at, _)) = n.char_indices().nth(count) else {
            continue;
        };
        let (prefix, tail) = n.split_at(at);
        if !surname(tail) {
            continue;
        }
        let mut different = k.chars().zip(prefix.chars()).filter(|(a, b)| a != b);
        if let Some((a, b)) = different.next() {
            let chinese = |c: char| matches!(c,'\u{3400}'..='\u{4dbf}'|'\u{4e00}'..='\u{9fff}');
            if different.next().is_none() && chinese(a) && chinese(b) {
                if recovered.is_some_and(|e| e.0.english != w.english) {
                    ambiguous_recovery = true
                }
                recovered = Some((*w, tail));
            }
        }
    }
    if let Some((_, w, tail)) = exact {
        return (!ambiguous_exact).then(|| (w, tail.to_owned(), "exact"));
    }
    recovered
        .filter(|_| !ambiguous_recovery)
        .map(|(w, tail)| (w, tail.to_owned(), "one-glyph-recovery"))
}
fn numeric(s: &str) -> Option<(f64, &str)> {
    let s = s.trim_start();
    let end = s
        .find(|c: char| !c.is_ascii_digit() && c != '.')
        .unwrap_or(s.len());
    let n = s[..end].parse::<f64>().ok()?;
    (n.is_finite() && s[..end].bytes().next()?.is_ascii_digit() && !s[..end].ends_with('.'))
        .then(|| (n, s[end..].trim_start()))
}
fn trait_row(line: &Line<'_>) -> Option<Value> {
    let raw = line.text.trim();
    let text = raw
        .replace(['−', '－'], "-")
        .replace('＋', "+")
        .replace('％', "%");
    let mut s = text.as_str();
    let multiplier = s.starts_with(['x', 'X', '×']);
    if multiplier {
        s = &s[s.chars().next()?.len_utf8()..]
    }
    let sign = if multiplier {
        Some("+")
    } else if let Some(rest) = s.strip_prefix('+') {
        s = rest;
        Some("+")
    } else if let Some(rest) = s.strip_prefix('-') {
        s = rest;
        Some("-")
    } else {
        None
    };
    let (value, rest) = numeric(s)?;
    let (unit, label) = if multiplier {
        ("x", rest)
    } else if let Some(label) = rest.strip_prefix('%') {
        ("%", label.trim())
    } else {
        ("", rest.trim())
    };
    if !label.chars().any(char::is_alphabetic) {
        return None;
    }
    let label = if multiplier {
        let label = label
            .split_whitespace()
            .collect::<String>()
            .replace("的伤害", "伤害");
        let faction = label.strip_prefix('对')?.strip_suffix("伤害")?;
        if ![
            "Grineer",
            "Corpus",
            "Infested",
            "Orokin",
            "Techrot",
            "Scaldra",
            "奥罗金",
            "科腐者",
            "科技细胞",
            "科技腐化体",
            "斯卡尔德拉",
            "斯卡尔德",
            "斯卡尔达",
        ]
        .iter()
        .any(|x| x.eq_ignore_ascii_case(faction))
        {
            return None;
        }
        label
    } else {
        label.to_string()
    };
    let mut row = json!({"sign":sign,"value":value,"unit":unit,"text":label,"raw":raw,"confidence":line.confidence,"signRecognized":sign.is_some()});
    if multiplier {
        row["isMultiplier"] = true.into()
    }
    Some(row)
}
fn card(
    lines: Vec<&Line<'_>>,
    title_line: Option<&Line<'_>>,
    idx: usize,
    weapons: &[Weapon<'_>],
) -> Value {
    let mut traits = Vec::new();
    let mut ignored = Vec::new();
    let mut rank = None;
    for l in lines {
        if title_line.is_some_and(|t| std::ptr::eq(t, l)) {
            continue;
        }
        let s = l.text.trim();
        if let Some(t) = trait_row(l) {
            traits.push(t);
            continue;
        }
        if let Some(n) = s
            .strip_prefix("段位")
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 2 && s.bytes().all(|c| c.is_ascii_digit()))
        {
            rank = n.parse::<u8>().ok();
            continue;
        }
        ignored.push(s);
    }
    let weapon = title_line.and_then(|t| title(t.text, weapons));
    let exact = weapon.as_ref().is_some_and(|w| w.2 == "exact");
    let signed = traits
        .iter()
        .filter(|x| x["signRecognized"] == true)
        .count();
    json!({"cardIndex":idx,"detected":weapon.is_some()&&!traits.is_empty(),"rivenName":title_line.map(|t|t.text.trim()),
        "weaponNameChinese":weapon.as_ref().map(|w|w.0.chinese),"weaponNameEnglishCandidate":weapon.as_ref().map(|w|w.0.english),
        "rivenSurname":weapon.as_ref().map(|w|&w.1),"weaponMatchQuality":weapon.as_ref().map(|w|w.2),"rank":rank,
        "traits":traits,"signedTraitCount":signed,"titleCenter":title_line.map(Line::center_x),"ignoredLines":ignored,
        "chatLinkEvidence":exact&&signed>=2})
}
/// Diagnostic result only: a completed OCR pass is not evidence that a card was
/// recognized. Consumers must check parsed.success. This does not call the market.
pub fn riven(lines: &[Line<'_>], size: (usize, usize), weapons: &[Weapon<'_>]) -> Value {
    let lines = evidence(lines, size, RIVEN_ROI);
    let mut titles: Vec<_> = lines
        .iter()
        .copied()
        .filter(|l| title(l.text, weapons).is_some())
        .collect();
    titles.sort_by(|a, b| a.bounds()[0].total_cmp(&b.bounds()[0]));
    let multi =
        titles.len() >= 2 && titles.last().unwrap().center_x() - titles[0].center_x() >= 160.;
    let mut cards = vec![];
    if multi {
        let mut groups = vec![Vec::new(); titles.len()];
        for line in &lines {
            let nearest = (0..titles.len())
                .min_by(|&a, &b| {
                    (line.center_x() - titles[a].center_x())
                        .abs()
                        .total_cmp(&(line.center_x() - titles[b].center_x()).abs())
                })
                .unwrap();
            groups[nearest].push(*line);
        }
        for (i, ls) in groups.into_iter().enumerate() {
            cards.push(card(ls, Some(titles[i]), i, weapons))
        }
    } else {
        cards.push(card(lines.clone(), titles.first().copied(), 0, weapons))
    }
    cards.retain(|c| c["detected"] == true);
    let selected = cards
        .iter()
        .reduce(|a, b| {
            if b["signedTraitCount"].as_u64() > a["signedTraitCount"].as_u64() {
                b
            } else {
                a
            }
        })
        .cloned()
        .unwrap_or_else(|| card(lines.clone(), titles.first().copied(), 0, weapons));
    let ok = selected["detected"] == true;
    let comparison = if cards.len() >= 2 {
        let selected_x = selected["titleCenter"].as_f64().unwrap();
        let order:Vec<_>=cards.iter().map(|c|{
            let x=c["titleCenter"].as_f64().unwrap();
            json!({"cardIndex":c["cardIndex"],"side":if x<selected_x{"left-of-selected"}else if x>selected_x{"right-of-selected"}else{"selected"},
                "rivenName":c["rivenName"],"signedTraitCount":c["signedTraitCount"]})
        }).collect();
        json!({"selectedCardIndex":selected["cardIndex"],"cardOrder":order})
    } else {
        Value::Null
    };
    let mut parsed = json!({"success":ok,"phase":if cards.len()>=2{"reroll-comparison"}else if ok{"selected-for-reroll"}else{"unrecognized"},
        "cards":cards,"comparison":comparison,"reason":if ok{None}else{Some("The captured crop did not contain a complete Chinese riven title and at least one trait.")}});
    for k in [
        "rivenName",
        "weaponNameChinese",
        "weaponNameEnglishCandidate",
        "rivenSurname",
        "rank",
        "traits",
        "ignoredLines",
    ] {
        parsed[k] = selected[k].clone()
    }
    let rows:Vec<_>=lines.iter().map(|l|{let b=l.bounds();json!({"text":l.text.trim(),"confidence":l.confidence,"left":b[0],"top":b[1],"right":b[2],"bottom":b[3]})}).collect();
    json!({"success":true,"screenKind":"riven-diagnostic","imageWidth":size.0,"imageHeight":size.1,
        "crop":{"relative":true,"left":RIVEN_ROI[0],"top":RIVEN_ROI[1],"right":RIVEN_ROI[2],"bottom":RIVEN_ROI[3]},
        "lines":rows,"rawText":lines.iter().map(|l|l.text.trim()).collect::<Vec<_>>().join("\n"),
        "recognitionEngine":"rust-ocr-riven-diagnostic","parsed":parsed})
}
