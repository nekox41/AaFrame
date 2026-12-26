use aaframe_ocr_riven_refinement::{refinement, riven, Line, Weapon};
use serde_json::{json, Value};
const W: Weapon = Weapon {
    chinese: "沙皇",
    english: "Zarr",
};
const SIZE: (usize, usize) = (1920, 1080);
fn l(t: &str, x: f32, y: f32, c: f64) -> Line<'_> {
    Line {
        text: t,
        confidence: c,
        quad: [
            [x - 50., y - 10.],
            [x + 50., y - 10.],
            [x + 50., y + 10.],
            [x - 50., y + 10.],
        ],
    }
}
#[test]
fn refinement_requires_title_and_unique_era_in_roi() {
    for (era, label) in [
        ("Lith", "古纪"),
        ("Meso", "前纪"),
        ("Neo", "中纪"),
        ("Axi", "后纪"),
    ] {
        let a = [
            l("虚空遗物 / 精炼", 155., 85., 0.65),
            l(label, 140., 190., 0.8),
            l("前纪", 1550., 600., 1.),
        ];
        assert_eq!(refinement(&a, SIZE).unwrap()["era"], era);
    }
    let mut a = [
        l("虚空遗物 / 精炼", 150., 80., 1.),
        l("古纪", 150., 175., 1.),
        l("前纪", 150., 205., 1.),
    ];
    assert!(refinement(&a, SIZE).is_none());
    a[2].confidence = 0.64;
    assert_eq!(refinement(&a, SIZE).unwrap()["era"], "Lith");
    a[0].confidence = f64::NAN;
    assert!(refinement(&a, SIZE).is_none());
    a[0] = l("任务奖励", 150., 80., 1.);
    assert!(refinement(&a, SIZE).is_none());
}
#[test]
fn two_card_multiline_order_and_conservative_evidence() {
    let a = [
        l("-56.7% 伤害", 1100., 720., 0.93),
        l("沙皇 Visitis", 820., 500., 1.),
        l("段位 12", 1100., 800., 1.),
        l("少皇 Critatis", 1100., 500., 1.),
        l("＋123.4％ 暴击几率", 1100., 620., 0.9),
        l("11.2% 火焰", 820., 610., 0.8),
        l("+300% 多重射击", 1100., 670., 0.29),
    ];
    let out = riven(&a, SIZE, &[W]);
    let p = &out["parsed"];
    assert_eq!(p["phase"], "reroll-comparison");
    assert_eq!(p["rank"], 12);
    assert_eq!(p["weaponNameEnglishCandidate"], "Zarr");
    assert_eq!(p["traits"][0]["value"], 123.4);
    assert_eq!(p["traits"][0]["sign"], "+");
    assert_eq!(p["traits"][1]["sign"], "-");
    assert_eq!(p["cards"][0]["traits"][0]["signRecognized"], false);
    assert_eq!(p["cards"][1]["weaponMatchQuality"], "one-glyph-recovery");
    assert_eq!(p["cards"][1]["chatLinkEvidence"], false);
    assert_eq!(p["comparison"]["selectedCardIndex"], 1);
    assert_eq!(p["comparison"]["cardOrder"][0]["side"], "left-of-selected");
    assert_eq!(p["traits"].as_array().unwrap().len(), 2);
}
#[test]
fn wrong_screens_and_ambiguous_titles_abstain() {
    for title in ["沙皇 Prime", "随机界面", "少皇 Visitis", "沙皇 蓝图"] {
        let a = [
            l(title, 960., 560., 1.),
            l("+120% 暴击几率", 960., 650., 1.),
        ];
        assert_eq!(
            riven(
                &a,
                SIZE,
                &[
                    W,
                    Weapon {
                        chinese: "大皇",
                        english: "Another"
                    }
                ]
            )["parsed"]["success"],
            false
        );
    }
    let mut a = [
        l("沙皇 Visitis", 960., 555., 1.),
        l("+120% 暴击几率", 960., 650., 0.49),
        l("-20% 伤害", 115., 190., 1.),
    ];
    assert_eq!(riven(&a, SIZE, &[W])["parsed"]["success"], false);
    a[1].confidence = 1.;
    a[1].quad[0][0] = f32::NAN;
    assert_eq!(riven(&a, SIZE, &[W])["parsed"]["success"], false);
}
#[test]
fn exact_match_beats_fuzzy_and_multiplier_remains_structured() {
    let a = [
        l("沙皇 Visitis", 960., 560., 1.),
        l("x1.55 对 Grineer 的伤害", 960., 650., 1.),
        l("−23% 暴击伤害", 960., 705., 0.9),
    ];
    let p = &riven(
        &a,
        SIZE,
        &[
            Weapon {
                chinese: "大皇",
                english: "Other",
            },
            W,
        ],
    )["parsed"];
    assert_eq!(p["cards"][0]["weaponMatchQuality"], "exact");
    assert_eq!(p["traits"][0]["unit"], "x");
    assert_eq!(p["traits"][0]["text"], "对Grineer伤害");
    assert_eq!(p["traits"][0]["isMultiplier"], true);
    assert_eq!(p["cards"][0]["chatLinkEvidence"], true);
    assert_eq!(p["traits"][1]["sign"], "-");
}
#[test]
fn legacy_model_lines_from_synthetic_files_match_labels() {
    let cases: Value = serde_json::from_str(include_str!("legacy-lines.json")).unwrap();
    for (key, frame) in cases.as_object().unwrap() {
        let size = (
            frame["imageWidth"].as_u64().unwrap() as usize,
            frame["imageHeight"].as_u64().unwrap() as usize,
        );
        let mut rows = Vec::new();
        for row in frame["lines"].as_array().unwrap() {
            let b = |k: &str| row[k].as_f64().unwrap() as f32;
            let (x, y, r, d) = (b("left"), b("top"), b("right"), b("bottom"));
            rows.push(Line {
                text: row["text"].as_str().unwrap(),
                confidence: row["confidence"].as_f64().unwrap(),
                quad: [[x, y], [r, y], [r, d], [x, d]],
            });
        }
        if key.contains("riven") {
            let p = &riven(&rows, size, &[W])["parsed"];
            if key.starts_with("blank") {
                assert_eq!(p["success"], false);
                continue;
            }
            assert_eq!(p["weaponNameEnglishCandidate"], "Zarr");
            assert_eq!(p["rank"], 12);
            let v: Vec<_> = p["traits"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| json!([r["value"], r["sign"], r["unit"], r["text"]]))
                .collect();
            assert_eq!(
                json!(v),
                json!([[123.4, "+", "%", "暴击几率"], [56.7, "-", "%", "伤害"]])
            );
        } else if key.starts_with("blank") {
            assert!(refinement(&rows, size).is_none())
        } else {
            assert_eq!(refinement(&rows, size).unwrap()["era"], "Lith")
        }
    }
    assert_eq!(cases.as_object().unwrap().len(), 4);
}
#[test]
fn grade_only_when_explicitly_marked() {
    let h = l("虚空遗物 / 精炼", 150., 75., 1.);
    let era = l("古纪 A1", 150., 155., 1.);
    let options = l("完整 优良 无瑕 辉耀", 180., 220., 1.);
    assert!(refinement(&[h, era, options], SIZE)
        .unwrap()
        .get("refinementGrade")
        .is_none());
    for (zh, en) in [
        ("完整", "Intact"),
        ("优良", "Exceptional"),
        ("无瑕", "Flawless"),
        ("辉耀", "Radiant"),
    ] {
        let s = format!("当前精炼等级：{zh}");
        let marked = l(&s, 160., 240., 1.);
        assert_eq!(
            refinement(&[h, era, options, marked], SIZE).unwrap()["refinementGrade"],
            en
        );
        if en != "Radiant" {
            assert!(refinement(
                &[h, era, marked, l("当前精炼等级：辉耀", 180., 255., 1.)],
                SIZE
            )
            .unwrap()
            .get("refinementGrade")
            .is_none());
        }
    }
}
#[test]
fn exact_mixed_name_uses_longest_catalogue_prefix() {
    let rows = [
        l("沙皇 Prime Visitis", 960., 560., 1.),
        l("+1.3% 伤害", 960., 660., 1.),
    ];
    let prime = Weapon {
        chinese: "沙皇 Prime",
        english: "Synthetic Zarr Prime",
    };
    assert_eq!(
        riven(&rows, SIZE, &[W, prime])["parsed"]["weaponNameEnglishCandidate"],
        prime.english
    );
    assert_eq!(
        riven(&rows, SIZE, &[prime, W])["parsed"]["rivenSurname"],
        "visitis"
    );
}
