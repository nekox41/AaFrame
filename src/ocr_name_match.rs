//! Reusable OCR item-title index. Contains no prices, process access or I/O.
//! Callers supply known canonical English names and aliases from translation data.

use std::collections::{BTreeMap, BTreeSet, HashMap};

const MAX_TITLE_BYTES: usize = 512;
const MIN_RECOVERY_CHARS: usize = 6;

#[derive(Debug, PartialEq, Eq)]
pub enum NameMatch<'a> {
    Exact(&'a str),
    Corrected(&'a str),
    /// Distinct known items share the same evidence; caller must not guess.
    Ambiguous(Vec<&'a str>),
    Unknown,
}

impl<'a> NameMatch<'a> {
    /// Only an unambiguous dictionary result can be used for lookup or valuation.
    pub fn canonical(&self) -> Option<&'a str> {
        match self {
            Self::Exact(name) | Self::Corrected(name) => Some(name),
            Self::Ambiguous(_) | Self::Unknown => None,
        }
    }
}

#[derive(Debug)]
struct Alias {
    chars: Vec<char>,
    name_ids: Vec<usize>,
    component: Option<Component>,
    prime: bool,
}

/// Construct once per catalogue/scope, then use the same index for all OCR slots.
/// Different scopes (e.g. reward items versus weapons) can use the same matcher
/// with only the known names appropriate to that scope.
#[derive(Debug)]
pub struct NameIndex {
    names: Vec<String>,
    exact: HashMap<String, Vec<usize>>,
    lengths: HashMap<usize, Vec<Alias>>,
}

impl NameIndex {
    /// Each pair is (canonical English name, localized name or alias).
    /// Multiple explicit aliases for one name are supported. Keep every item
    /// associated with a normalized alias; a collision stays ambiguous.
    pub fn from_pairs<'a>(pairs: impl IntoIterator<Item = (&'a str, &'a str)>) -> Self {
        let mut grouped: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for (name, alias) in pairs {
            let canonical = name; // Keep the caller's exact lookup identifier.
            let key = normalize(canonical);
            if key.chars().count() < 2 || generic(&key) {
                continue;
            }
            let keys = grouped.entry(canonical.to_owned()).or_default();
            keys.insert(key);
            let key = normalize(alias);
            if key.chars().count() >= 2 && !generic(&key) {
                keys.insert(key);
            }
        }
        let mut names = Vec::with_capacity(grouped.len());
        let mut exact: HashMap<String, Vec<usize>> = HashMap::new();
        for (name, keys) in grouped {
            let id = names.len();
            names.push(name);
            for key in keys {
                exact.entry(key).or_default().push(id);
            }
        }
        let mut lengths: HashMap<usize, Vec<Alias>> = HashMap::new();
        for (key, ids) in &exact {
            let chars: Vec<char> = key.chars().collect();
            lengths.entry(chars.len()).or_default().push(Alias {
                chars,
                name_ids: ids.clone(),
                component: component(key),
                prime: key.contains("prime"),
            });
        }
        Self {
            names,
            exact,
            lengths,
        }
    }

    pub fn resolve(&self, text: &str) -> NameMatch<'_> {
        let key = normalize(text);
        if key.is_empty() || generic(&key) {
            return NameMatch::Unknown;
        }

        // Exact known names beat guesses based on OCR correction or quantities.
        if let Some(ids) = self.exact.get(&key) {
            return self.result(ids.iter().copied(), false);
        }
        // Never strip a quantity from an unrecognized title and then guess
        // its identity from a similar name. Real item names can begin in 2X.
        if let Some(title) = strip_quantity(text) {
            let Some(title) = title else {
                return NameMatch::Unknown;
            };
            let key = normalize(title);
            return self.exact.get(&key).map_or(NameMatch::Unknown, |ids| {
                self.result(ids.iter().copied(), false)
            });
        }

        let observed: Vec<_> = key.chars().collect();
        let n = observed.len();
        let observed_component = component(&key);
        let observed_prime = key.contains("prime");
        // A fuzzy guess must have a structural marker, not merely a short
        // common or unrelated word. Require an intact Prime or part marker.
        if n < MIN_RECOVERY_CHARS || (!observed_prime && observed_component.is_none()) {
            return NameMatch::Unknown;
        }
        let mut candidates = BTreeSet::new();
        for size in (n - 1)..=(n + 1) {
            for alias in self.lengths.get(&size).into_iter().flatten() {
                let anchored = (observed_prime && alias.prime)
                    || (observed_component.is_some() && observed_component == alias.component);
                // Same-length part names must not silently turn one part into
                // another, even if an identified Prime family is the same.
                let incompatible = observed_component
                    .zip(alias.component)
                    .is_some_and(|(left, right)| left != right);
                if anchored && !incompatible && one_edit(&observed, &alias.chars) {
                    candidates.extend(alias.name_ids.iter().copied());
                }
            }
        }
        self.result(candidates, true)
    }

    fn result(&self, ids: impl IntoIterator<Item = usize>, corrected: bool) -> NameMatch<'_> {
        // Names are sorted at construction, so ambiguity is deterministic.
        let ids: BTreeSet<_> = ids.into_iter().collect();
        if ids.is_empty() {
            NameMatch::Unknown
        } else if ids.len() == 1 {
            let name = self.names[*ids.first().unwrap()].as_str();
            if corrected {
                NameMatch::Corrected(name)
            } else {
                NameMatch::Exact(name)
            }
        } else {
            NameMatch::Ambiguous(ids.into_iter().map(|id| self.names[id].as_str()).collect())
        }
    }
}

/// Comparable across English and Chinese OCR: fold width for full-width ASCII,
/// lowercase letters, ignore layout whitespace and punctuation. Keep CJK
/// characters and digits; don't reduce distinct names to a first match.
fn normalize(text: &str) -> String {
    if text.len() > MAX_TITLE_BYTES {
        return String::new();
    }
    text.chars()
        .flat_map(|ch| {
            let ch = if ('\u{ff01}'..='\u{ff5e}').contains(&ch) {
                char::from_u32(ch as u32 - 0xfee0).unwrap()
            } else {
                ch
            };
            ch.to_lowercase()
        })
        .filter(|ch| ch.is_alphanumeric())
        .collect()
}

fn generic(key: &str) -> bool {
    matches!(
        key,
        "blueprint"
            | "set"
            | "barrel"
            | "receiver"
            | "stock"
            | "handle"
            | "blade"
            | "grip"
            | "string"
            | "chassis"
            | "systems"
            | "neuroptics"
            | "prime"
            | "蓝图"
            | "套装"
            | "枪管"
            | "枪机"
            | "枪托"
            | "握柄"
            | "握把"
            | "刀刃"
            | "弓弦"
            | "机体"
            | "系统"
            | "头部神经光元"
    )
}

// Some(None) means a recognized quantity prefix was invalid/incomplete.
fn strip_quantity(text: &str) -> Option<Option<&str>> {
    let text = text.trim_start();
    let end = text
        .char_indices()
        .find(|(_, ch)| !ch.is_ascii_digit() && !('０'..='９').contains(ch))
        .map_or(text.len(), |(i, _)| i);
    if end == 0 {
        return None;
    }
    let digits = &text[..end];
    let title = text[end..]
        .trim_start()
        .strip_prefix(['x', 'X', '×', 'ｘ', 'Ｘ'])?
        .trim_start();
    if digits.starts_with(['0', '０']) || digits.chars().count() > 4 || title.is_empty() {
        return Some(None);
    }
    Some(Some(title))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Component {
    Neuroptics,
    Chassis,
    Systems,
    Barrel,
    Receiver,
    Stock,
    Blade,
    Grip,
    Handle,
    String,
    Link,
    Blueprint,
}

fn component(key: &str) -> Option<Component> {
    // More specific markers precede the generic blueprint suffix. Never
    // manufacture a canonical name by appending a suffix to a Prime base.
    use Component::*;
    let suffixes: &[(&[&str], Component)] = &[
        (
            &[
                "头部神经光元蓝图",
                "头部神经光元",
                "neuropticsblueprint",
                "neuroptics",
            ],
            Neuroptics,
        ),
        (
            &["机体蓝图", "机体", "chassisblueprint", "chassis"],
            Chassis,
        ),
        (
            &["系统蓝图", "系统", "systemsblueprint", "systems"],
            Systems,
        ),
        (&["枪管", "barrel"], Barrel),
        (&["枪机", "receiver"], Receiver),
        (&["枪托", "stock"], Stock),
        (&["刀刃", "blade"], Blade),
        (&["握把", "grip", "弓身"], Grip),
        (&["握柄", "handle"], Handle),
        (&["弓弦", "string"], String),
        (&["连接器", "link"], Link),
        (&["蓝图", "blueprint"], Blueprint),
    ];
    suffixes.iter().find_map(|(variants, kind)| {
        variants
            .iter()
            .any(|suffix| key.ends_with(suffix))
            .then_some(*kind)
    })
}

fn one_edit(a: &[char], b: &[char]) -> bool {
    if a.len().abs_diff(b.len()) > 1 || a == b {
        return false;
    }
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    if short.len() == long.len() {
        return short.iter().zip(long).filter(|(x, y)| x != y).count() == 1;
    }
    let common = short.iter().zip(long).take_while(|(x, y)| x == y).count();
    short[common..] == long[common + 1..]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn catalog() -> NameIndex {
        NameIndex::from_pairs([
            ("Forma Blueprint", "Forma 蓝图"),
            ("Rhino Prime Blueprint", "Rhino Prime 蓝图"),
            ("Rhino Prime Systems Blueprint", "Rhino Prime 系统 蓝图"),
            ("Braton Prime Barrel", "布莱顿 Prime 枪管"),
            ("Braton Prime Receiver", "布莱顿 Prime 枪机"),
            ("Fang Prime Blade", "狼牙 Prime 刀刃"),
            ("Dual Kamas Prime Handle", "双短柄战镰 Prime 握柄"),
            ("2X", "两倍测试物品"),
            ("Blueprint", "蓝图"),
        ])
    }

    #[test]
    fn exact_english_chinese_width_case_and_punctuation() {
        let names = catalog();
        assert_eq!(
            names.resolve("布莱顿 Ｐｒｉｍｅ：枪管"),
            NameMatch::Exact("Braton Prime Barrel")
        );
        assert_eq!(
            names.resolve("BRATON prime BARREL"),
            NameMatch::Exact("Braton Prime Barrel")
        );
        assert_eq!(
            names.resolve("  Rhino-Prime 系统 蓝图  "),
            NameMatch::Exact("Rhino Prime Systems Blueprint")
        );
        assert_eq!(names.resolve("Formation"), NameMatch::Unknown);
    }

    #[test]
    fn one_glyph_correction_keeps_cjk_boundaries() {
        let names = catalog();
        assert_eq!(
            names.resolve("布莱炖 Prime 枪管"),
            NameMatch::Corrected("Braton Prime Barrel")
        );
        assert_eq!(
            names.resolve("双短柄战镰 Prime 握"),
            NameMatch::Corrected("Dual Kamas Prime Handle")
        );
        assert_eq!(
            names.resolve("Foma Blueprint"),
            NameMatch::Corrected("Forma Blueprint")
        );
    }

    #[test]
    fn quantity_only_on_exact_known_item() {
        let names = catalog();
        assert_eq!(
            names.resolve("3 × 狼牙 Prime 刀刃"),
            NameMatch::Exact("Fang Prime Blade")
        );
        assert_eq!(
            names.resolve("２ｘForma 蓝图"),
            NameMatch::Exact("Forma Blueprint")
        );
        assert_eq!(names.resolve("2X"), NameMatch::Exact("2X"));
        assert_eq!(names.resolve("3×Foma Blueprint"), NameMatch::Unknown);
        assert_eq!(names.resolve("0×Forma 蓝图"), NameMatch::Unknown);
        assert_eq!(names.resolve("10000×Forma 蓝图"), NameMatch::Unknown);
        assert_eq!(names.resolve("3×"), NameMatch::Unknown);
    }

    #[test]
    fn identical_alias_or_equal_distance_never_yields_forced_valuation() {
        let names = NameIndex::from_pairs([
            ("A Prime Blueprint", "测试甲 Prime 蓝图"),
            ("B Prime Blueprint", "测试乙 Prime 蓝图"),
            ("D Prime Blueprint", "重名 Prime 蓝图"),
            ("C Prime Blueprint", "重名 Prime 蓝图"),
        ]);
        let exact = names.resolve("重名prime蓝图");
        assert_eq!(
            exact,
            NameMatch::Ambiguous(vec!["C Prime Blueprint", "D Prime Blueprint"])
        );
        assert_eq!(exact.canonical(), None);
        let parts = catalog();
        let corrupt = parts.resolve("布莱顿 Prime 枪宮");
        assert_eq!(
            corrupt,
            NameMatch::Ambiguous(vec!["Braton Prime Barrel", "Braton Prime Receiver"])
        );
        assert_eq!(corrupt.canonical(), None);
        let fuzzy = names.resolve("测试丙 Prime 蓝图");
        assert_eq!(
            fuzzy,
            NameMatch::Ambiguous(vec!["A Prime Blueprint", "B Prime Blueprint"])
        );
        assert_eq!(fuzzy.canonical(), None);
    }

    #[test]
    fn exact_marker_and_unique_aliases_win_over_other_fuzzy_names() {
        let names = NameIndex::from_pairs([
            ("Rare Prime Blueprint", "测试甲 Prime 蓝图"),
            ("Rare Prime Blueprint", "测试丙 Prime 蓝图"),
            ("Other Prime Blueprint", "测试乙 Prime 蓝图"),
        ]);
        assert_eq!(
            names.resolve("测试甲 Prime 蓝图").canonical(),
            Some("Rare Prime Blueprint")
        );
        let duplicate_hits = NameIndex::from_pairs([
            ("Rare Prime Blueprint", "测试甲 Prime 蓝图"),
            ("Rare Prime Blueprint", "测试乙 Prime 蓝图"),
        ]);
        assert_eq!(
            duplicate_hits.resolve("测试丙 Prime 蓝图"),
            NameMatch::Corrected("Rare Prime Blueprint")
        );
    }

    #[test]
    fn no_generic_or_invented_parts() {
        let names = catalog();
        for text in [
            "蓝图",
            "Blueprint",
            "Prime",
            "枪管",
            "Rhino Prime Barrel",
            "xx",
            "",
        ] {
            assert_eq!(names.resolve(text), NameMatch::Unknown, "{text}");
        }
    }

    #[test]
    fn canonical_id_is_never_trimmed_or_rewritten() {
        let names = NameIndex::from_pairs([(" Atlas Skin ", "图像"), ("Other Skin", "其他")]);
        assert_eq!(
            names.resolve("Atlas Skin"),
            NameMatch::Exact(" Atlas Skin ")
        );
        assert_eq!(names.resolve("图像").canonical(), Some(" Atlas Skin "));
        let names = NameIndex::from_pairs([(" Atlas Skin ", "图像"), ("Atlas Skin", "其他")]);
        assert_eq!(names.resolve("Atlas Skin").canonical(), None);
    }

    #[test]
    fn complete_prime_or_component_marker_required_for_fuzzy() {
        let names = NameIndex::from_pairs([
            ("Other Weapon", "非常长的武器"),
            ("Example Prime Stock", "示例 Prime 枪托"),
        ]);
        assert_eq!(names.resolve("非常长的武奇"), NameMatch::Unknown);
        assert_eq!(names.resolve("示例 Prime 枪机"), NameMatch::Unknown);
        assert_eq!(names.resolve(&"a".repeat(1000)), NameMatch::Unknown);
    }
}
