#[path = "../../../src/ocr_name_match.rs"]
mod names;
use crate::{Error, Result};
use aaframe_ocr_reward::Match;
use aaframe_ocr_riven_refinement::Weapon;
use serde_json::Value;
use std::collections::BTreeMap;

pub(crate) struct Catalog {
    names: names::NameIndex,
    labels: BTreeMap<String, String>,
    weapons: Vec<(String, String)>,
}
fn js_data(source: &str, prefix: &str) -> Result<Value> {
    let (_, value) = source
        .split_once(prefix)
        .ok_or_else(|| Error::unavailable("公共 OCR 目录格式错误"))?;
    serde_json::from_str(value.trim().trim_end_matches(';'))
        .map_err(|_| Error::unavailable("公共 OCR 目录解析失败"))
}
impl Catalog {
    pub(crate) fn open() -> Result<Self> {
        let rewards = js_data(
            include_str!("../../../ui/reward-data.js"),
            "const rewardCatalog=",
        )?;
        let labels: BTreeMap<String, String> = rewards
            .as_object()
            .ok_or_else(|| Error::unavailable("奖励目录为空"))?
            .iter()
            .map(|(en, v)| {
                (
                    en.clone(),
                    v["zh"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .unwrap_or(en)
                        .to_owned(),
                )
            })
            .collect();
        let names =
            names::NameIndex::from_pairs(labels.iter().map(|(en, zh)| (en.as_str(), zh.as_str())));
        let mastery = js_data(
            include_str!("../../../ui/mastery-data.js"),
            "const masteryData=",
        )?;
        let mut weapons = Vec::new();
        for item in mastery["gear"]
            .as_array()
            .ok_or_else(|| Error::unavailable("武器目录为空"))?
        {
            if !matches!(
                item["group"].as_str(),
                Some("主要武器" | "次要武器" | "近战" | "重武器" | "Archwing 近战" | "守护武器")
            ) {
                continue;
            }
            if let (Some(en), Some(zh)) = (item["name"].as_str(), item["zh"].as_str())
                && !en.is_empty()
                && !zh.is_empty()
            {
                weapons.push((en.into(), zh.into()));
            }
        }
        weapons.sort();
        weapons.dedup();
        if labels.is_empty() || weapons.is_empty() {
            return Err(Error::unavailable("缺少公共 OCR 目录"));
        }
        Ok(Self {
            names,
            labels,
            weapons,
        })
    }
    pub(crate) fn lookup(&self, s: &str) -> Match {
        let found = self.names.resolve(s);
        let canonical = found.canonical();
        match found {
            names::NameMatch::Exact(_) => {
                canonical.map_or(Match::Unknown, |n| Match::Exact(n.into()))
            }
            names::NameMatch::Corrected(_) => {
                canonical.map_or(Match::Unknown, |n| Match::Corrected(n.into()))
            }
            names::NameMatch::Ambiguous(_) => Match::Ambiguous,
            names::NameMatch::Unknown => Match::Unknown,
        }
    }
    pub(crate) fn label(&self, en: &str) -> String {
        self.labels.get(en).cloned().unwrap_or_else(|| en.into())
    }
    pub(crate) fn weapons(&self) -> Vec<Weapon<'_>> {
        self.weapons
            .iter()
            .map(|(en, zh)| Weapon {
                english: en,
                chinese: zh,
            })
            .collect()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actual_names() {
        let c = Catalog::open().unwrap();
        assert!(
            matches!(c.lookup("布莱顿 Prime 枪管"),Match::Exact(ref n) if n=="Braton Prime Barrel")
        );
        assert!(
            c.weapons()
                .iter()
                .any(|w| w.english == "Zarr" && w.chinese == "沙皇")
        );
        assert!(c.weapons().iter().all(|w| w.english != "Ash Prime"));
    }
}
