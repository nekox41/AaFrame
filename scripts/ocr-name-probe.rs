//! Offline developer probe: receive TSV exported from the known catalogue only.
//! Does not query the network, account data, or game.
#[path = "../src/ocr_name_match.rs"]
mod names;

use names::{NameIndex, NameMatch};
use std::{env, fs};

fn main() {
    let paths: Vec<_> = env::args_os().skip(1).collect();
    assert!(!paths.is_empty(), "provide one or more catalogue TSVs");
    for path in paths {
        let data = fs::read_to_string(&path).expect("read catalogue TSV");
        let pairs: Vec<_> = data
            .lines()
            .map(|s| s.split_once('\t').expect("one TSV pair per line"))
            .collect();
        let matcher = NameIndex::from_pairs(pairs.iter().copied());
        assert!(!pairs.is_empty(), "empty catalogue");
        for (label, use_alias) in [("canonical", false), ("alias", true)] {
            let mut counts = [0; 4]; // exact/ambiguous/unknown/wrong
            for (en, zh) in &pairs {
                let query = if use_alias { zh } else { en };
                let result = matcher.resolve(query);
                let i = match result {
                    NameMatch::Exact(n) if n == *en => 0,
                    NameMatch::Ambiguous(_) if result.canonical().is_none() => 1,
                    NameMatch::Unknown if result.canonical().is_none() => 2,
                    _ => 3,
                };
                if i == 3 {
                    eprintln!("unexpected {query:?}, expected {en:?}, got {result:?}");
                }
                counts[i] += 1;
            }
            println!("{path:?} {label} exact/ambiguous/unknown/wrong={counts:?}");
            assert_eq!(counts[3], 0, "name returned for a different item");
        }
        // Targeted v0.2.21 samples: known terms and a corrupted suffix
        // that leaves multiple distinct Prime components plausible.
        assert_eq!(
            matcher.resolve("Forma 蓝图").canonical(),
            Some("Forma Blueprint")
        );
        assert_eq!(
            matcher.resolve("布莱炖 Prime 枪管"),
            NameMatch::Corrected("Braton Prime Barrel")
        );
        let ambiguous = matcher.resolve("布莱顿 Prime 枪宮");
        assert!(matches!(ambiguous, NameMatch::Ambiguous(ref items)
            if items.contains(&"Braton Prime Barrel") && items.contains(&"Braton Prime Receiver")));
        assert_eq!(ambiguous.canonical(), None);
        assert_eq!(matcher.resolve("xxxx Prime 蓝图").canonical(), None);
    }
}
