use aaframe_ocr_reward::{recognize, Card, Error, Frame, Line, Match, ReadText, Rgb};
use std::collections::VecDeque;
struct Script {
    reads: VecDeque<Result<Vec<Line>, Error>>,
    calls: usize,
}
impl ReadText for Script {
    fn read(&mut self, img: Rgb<'_>) -> Result<Vec<Line>, Error> {
        self.calls += 1;
        assert_eq!(img.width() * img.height() * 3, img.bytes().len());
        self.reads.pop_front().expect("unexpected extra OCR call")
    }
}
fn script(v: Vec<Vec<Line>>) -> Script {
    Script {
        reads: v.into_iter().map(Ok).collect(),
        calls: 0,
    }
}
fn line_at(text: &str, x: f32, y: f32) -> Line {
    Line {
        text: text.into(),
        confidence: 0.99,
        quad: [[x, y], [x + 8., y], [x + 8., y + 5.], [x, y + 5.]],
    }
}
fn line(text: &str) -> Line {
    line_at(text, 4., 4.)
}
fn frame(w: usize, h: usize, count: usize, draw_slots: &[usize]) -> Vec<u8> {
    // Draw independently from the parser as in #15: bright title-band
    // margins, separated by a dark full-width two-pixel divider, no game art.
    let mut img = vec![24; 3 * w * h];
    let scale = (w as f64 / 2560.).min(h as f64 / 1440.);
    let p = 324. * scale;
    let y = h as f64 / 2. - 82. * scale;
    for &i in draw_slots {
        let center = w as f64 / 2. + (i as f64 - (count - 1) as f64 / 2.) * p;
        for j in (y - 11. * scale).floor() as usize..=(y + 11. * scale).ceil() as usize {
            let v = if (j as f64 - y).abs() <= scale.max(1.) {
                24
            } else {
                162
            };
            for x in (center - p * 0.46) as usize..(center + p * 0.46) as usize {
                img[(j * w + x) * 3..][..3].fill(v)
            }
        }
    }
    img
}
fn lookup(s: &str) -> Match {
    let key = s.split_whitespace().collect::<String>();
    let name = match key.as_str() {
        "Forma蓝图" => "Forma Blueprint",
        "莱诺Prime蓝图" => "Rhino Prime Blueprint",
        "枪管" => "Barrel",
        "刀刃" => "Blade",
        "2XBooster" => "2X Booster",
        "Booster" => "Booster",
        "模糊" => return Match::Ambiguous,
        "枪馆" => return Match::Corrected("Barrel".into()),
        _ => return Match::Unknown,
    };
    Match::Exact(name.into())
}
fn card(name: &str, quantity: u16) -> Card {
    Card {
        name: name.into(),
        quantity,
    }
}
#[test]
fn layouts_and_order() {
    let titles = ["Forma 蓝图", "莱诺 Prime 蓝图", "枪管", "刀刃"];
    let names = [
        "Forma Blueprint",
        "Rhino Prime Blueprint",
        "Barrel",
        "Blade",
    ];
    for (n, w, h) in [
        (1, 1920, 1080),
        (2, 2560, 1440),
        (3, 3840, 2160),
        (4, 2560, 1440),
    ] {
        let img = frame(w, h, n, &(0..n).collect::<Vec<_>>());
        let mut o = script(titles[..n].iter().map(|s| vec![line(s)]).collect());
        let got = recognize(Rgb::new(&img, w, h).unwrap(), &mut o, lookup).unwrap();
        assert_eq!(
            got,
            Frame::Ready(names[..n].iter().map(|n| card(n, 1)).collect())
        );
        assert_eq!(got.protocol()["rewardCardCount"], n);
        assert_eq!(o.calls, n);
    }
}
#[test]
fn quantity_and_order_same_item_and_multiline() {
    let img = frame(1280, 720, 3, &[0, 1, 2]);
    let r = Rgb::new(&img, 1280, 720).unwrap();
    let mut o = script(vec![
        vec![line("2 × 枪管")],
        vec![
            line_at("蓝图", 1., 35.),
            line_at("Prime", 45., 6.),
            line_at("莱诺", 8., 7.),
        ],
        vec![line("枪管")],
    ]);
    let f = recognize(r, &mut o, lookup).unwrap();
    assert_eq!(
        f,
        Frame::Ready(vec![
            card("Barrel", 2),
            card("Rhino Prime Blueprint", 1),
            card("Barrel", 1)
        ])
    );
    assert_eq!(f.protocol()["quantities"], serde_json::json!([2, 1, 1]));
}
#[test]
fn exact_quantity_and_owned_leading_digits() {
    let img = frame(640, 360, 2, &[0, 1]);
    let r = Rgb::new(&img, 640, 360).unwrap();
    let mut o = script(vec![vec![line("2X Booster")], vec![line("99ｘ刀刃")]]);
    assert_eq!(
        recognize(r, &mut o, lookup).unwrap(),
        Frame::Ready(vec![card("2X Booster", 1), card("Blade", 99)])
    );
}
#[test]
fn raw_title_retry_and_forma_fragment() {
    let img = frame(1280, 720, 2, &[0, 1]);
    let r = Rgb::new(&img, 1280, 720).unwrap();
    let mut o = script(vec![
        vec![line("模糊")],
        vec![line_at("I|蓝图", 40., 5.), line_at("Forma", 1., 6.)],
        vec![line("刀刃")],
    ]);
    assert_eq!(
        recognize(r, &mut o, lookup).unwrap(),
        Frame::Ready(vec![card("Forma Blueprint", 1), card("Blade", 1)])
    );
    assert_eq!(o.calls, 3);
}
#[test]
fn incomplete_after_retry_no_shorter_result() {
    let img = frame(1280, 720, 4, &[0, 1, 2, 3]);
    let mut o = script(vec![
        vec![line("刀刃")],
        vec![],
        vec![line("枪馆")],
        vec![line("枪管")],
        vec![line("模糊")],
        vec![line("模糊")],
    ]);
    let f = recognize(Rgb::new(&img, 1280, 720).unwrap(), &mut o, lookup).unwrap();
    assert_eq!(
        f,
        Frame::Incomplete {
            count: 4,
            missing: vec![2, 4]
        }
    );
    assert!(f.protocol()["replacements"].is_null());
    assert_eq!(f.protocol()["incompleteGrid"], true);
    assert_eq!(o.calls, 6);
}
#[test]
fn partial_outer_bar_prevents_inner_pair_false_completion() {
    let img = frame(1280, 720, 4, &[0, 1, 2]);
    let mut o = script(vec![
        vec![line("刀刃")],
        vec![line("枪管")],
        vec![line("枪管")],
        vec![],
        vec![],
    ]);
    let f = recognize(Rgb::new(&img, 1280, 720).unwrap(), &mut o, lookup).unwrap();
    assert_eq!(
        f,
        Frame::Incomplete {
            count: 4,
            missing: vec![4]
        }
    );
}
#[test]
fn reject_blank_or_unanchored_single_title() {
    for found in [vec![], vec![line("枪管")]] {
        let img = frame(640, 360, 1, &[]);
        let mut o = script(vec![found]);
        assert_eq!(
            recognize(Rgb::new(&img, 640, 360).unwrap(), &mut o, lookup).unwrap(),
            Frame::NoGrid
        );
    }
}
#[test]
fn title_fallback_detects_missing_leftmost_of_four() {
    let img = frame(1280, 720, 4, &[]);
    let r = Rgb::new(&img, 1280, 720).unwrap();
    // The title strip is resized from 1280 to 1920. Positions are in that
    // LOCAL crop, not in the original frame. Missing first title is reconstructed.
    let hits = [559., 721., 883.]
        .iter()
        .map(|x| line_at("部件", x * 1.5 - 4., 2.))
        .collect();
    let mut o = script(vec![
        hits,
        vec![],
        vec![line("刀刃")],
        vec![line("枪管")],
        vec![line("枪管")],
        vec![line("刀刃")],
    ]);
    assert_eq!(
        recognize(r, &mut o, lookup).unwrap(),
        Frame::Ready(vec![
            card("Blade", 1),
            card("Barrel", 1),
            card("Barrel", 1),
            card("Blade", 1)
        ])
    );
}
#[test]
fn invalid_quads_and_low_confidence_do_not_publish() {
    let img = frame(640, 360, 1, &[0]);
    let mut bad = line("刀刃");
    bad.quad[0][0] = f32::NAN;
    let mut weak = line("刀刃");
    weak.confidence = 0.64;
    let mut o = script(vec![vec![bad], vec![weak]]);
    assert_eq!(
        recognize(Rgb::new(&img, 640, 360).unwrap(), &mut o, lookup).unwrap(),
        Frame::Incomplete {
            count: 1,
            missing: vec![1]
        }
    );
}
#[test]
fn input_and_resource_errors() {
    assert!(Rgb::new(&[], usize::MAX, usize::MAX).is_err());
    assert!(Rgb::new(&[0; 2], 1, 1).is_err());
    let img = frame(640, 360, 1, &[0]);
    let mut o = Script {
        reads: VecDeque::from([Err(Error::ResourceLimited)]),
        calls: 0,
    };
    assert_eq!(
        recognize(Rgb::new(&img, 640, 360).unwrap(), &mut o, lookup),
        Err(Error::ResourceLimited)
    );
    assert_eq!(Error::ResourceLimited.protocol()["resourceLimited"], true);
}
