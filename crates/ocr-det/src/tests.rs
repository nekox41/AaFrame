use super::*;

#[test]
fn rejects_bad_lengths_and_out_of_bounds_crops() {
    assert!(raster::prepare(&[], 0, 16, None).is_err());
    assert!(raster::prepare(&[0; 3], usize::MAX, 4, None).is_err());
    assert!(raster::prepare(&[0; 3], 2, 2, None).is_err());
    let rgb = vec![0; 64 * 64 * 3];
    for bounds in [[70., 0., 80., 60.], [0., 0., f64::NAN, 5.]] {
        assert!(
            raster::prepare(
                &rgb,
                64,
                64,
                Some(Region {
                    bounds,
                    relative: false
                })
            )
            .is_err()
        );
    }
}
#[test]
fn relative_roi_recovers_original_coordinates_and_strides() {
    let rgb = vec![0; 256 * 128 * 3];
    let input = raster::prepare(
        &rgb,
        256,
        128,
        Some(Region {
            bounds: [0.25, 0.125, 0.75, 0.875],
            relative: true,
        }),
    )
    .unwrap();
    assert_eq!((input.frame.width, input.frame.height), (256, 192));
    let mapped = input.to_original([[0., 0.], [255., 0.], [255., 191.], [0., 191.]]);
    assert_eq!(mapped[0], [64., 16.]);
    assert_eq!(mapped[2], [191.5, 111.5]);
}
#[test]
fn full_frame_borrows_data_and_normalizes_as_planar_bgr() {
    let rgb = [255, 127, 0].repeat(64 * 32);
    let f = raster::prepare(&rgb, 64, 32, None).unwrap();
    assert!(matches!(f.frame.px, Cow::Borrowed(_)));
    let (w, h, t) = raster::tensor(&f.frame).unwrap();
    assert_eq!((w, h), (64, 32));
    assert!((t[0] + 0.485 / 0.229).abs() < 1e-5);
    assert!((t[w * h] - (127. / 255. - 0.456) / 0.224).abs() < 1e-5);
    assert!((t[2 * w * h] - (1. - 0.406) / 0.225).abs() < 1e-5);
}
#[test]
fn span_limits_and_legacy_rounding() {
    let rgb = vec![0; 3000 * 120 * 3];
    let f = raster::prepare(&rgb, 3000, 120, None).unwrap();
    assert_eq!(f.frame.width, 2560);
    assert_eq!(f.frame.height, 640);
    let q = f.to_original([[10., 0.], [20., 0.], [20., 640.], [10., 640.]]);
    assert_eq!(q[0][1], 0.);
    assert_eq!(q[2][1], 120.);
    let rgb = vec![0; 80 * 80 * 3];
    let f = raster::prepare(&rgb, 80, 80, None).unwrap();
    let (w, h, _) = raster::tensor(&f.frame).unwrap();
    assert_eq!((w, h), (64, 64));
}
#[test]
fn thresholds_empty_speckle_and_line_order() {
    let mut p = vec![0.2; 128 * 64];
    assert!(db::boxes(&p, 128, 64, 128, 64).unwrap().is_empty());
    p[127] = 0.9;
    for (x, y, val) in [(64, 29, 0.7), (10, 23, 0.95), (86, 50, 0.39)] {
        for j in y..y + 6 {
            for i in x..x + 20 {
                p[j * 128 + i] = val
            }
        }
    }
    let q = db::boxes(&p, 128, 64, 128, 64).unwrap();
    assert_eq!(q.len(), 2);
    assert!(q[0].0[0][0] < q[1].0[0][0]);
    assert!((q[0].1 - 0.95).abs() < 1e-5 && (q[1].1 - 0.7).abs() < 1e-5);
}
#[test]
fn diagonal_is_one_component_and_inner_hole_is_not_silently_discarded() {
    let mut p = vec![0.; 64 * 64];
    for y in 4..31 {
        for x in 4..31 {
            p[y * 64 + x] = 1.;
        }
    }
    for y in 14..21 {
        for x in 14..21 {
            p[y * 64 + x] = 0.;
        }
    }
    for y in 31..38 {
        for x in 31..38 {
            p[y * 64 + x] = 1.;
        }
    }
    let q = db::boxes(&p, 64, 64, 64, 64).unwrap();
    assert_eq!(q.len(), 1);
    assert_eq!(q[0].0[0], [0., 0.]);
}
#[test]
fn perspective_crop_keeps_rgb_and_rotates_tall_lines_counterclockwise() {
    let rgb: Vec<_> = (0..20)
        .flat_map(|y| (0..20).flat_map(move |x| [x, y, 8]))
        .collect();
    let f = Frame::packed(Cow::Borrowed(&rgb), 20, 20);
    let q = [[2., 1.], [6., 1.], [6., 13.], [2., 13.]];
    let c = geometry::crop(&f, q, &mut 0).unwrap();
    assert_eq!((c.width, c.height), (12, 4));
    assert_eq!(&c.rgb[..3], &[5, 1, 8]);
    assert_eq!(&c.rgb[11 * 3..12 * 3], &[5, 12, 8]);
    let clip = geometry::crop(&f, [[-4., 1.], [10., 2.], [7., 10.], [-4., 8.]], &mut 0).unwrap();
    assert_eq!(clip.rgb[0], 0);
    assert_eq!(clip.rgb[2], 8);
    assert!(geometry::crop(&f, [[0., 0.]; 4], &mut 0).is_err());
}

#[test]
fn legacy_axis_rect_integer_truncation_from_yahei_synthetic_line() {
    // Convex hull recovered from a generated 2560x1440 synthetic YaHei line
    // (not from a game capture).  Legacy FP32 calipers normalize the 41 px
    // horizontal edge to 0.99999994: x=1071.9998779..1294.9998779.
    // Applying integer-rounded DB unclip to exact f64 [1072,1295] moved the
    // whole crop one pixel right. Preserve the legacy expansion box.
    let p = vec![
        [1295., 815.],
        [1295., 831.],
        [1291., 832.],
        [1250., 832.],
        [1159., 831.],
        [1085., 830.],
        [1075., 829.],
        [1073., 828.],
        [1072., 827.],
        [1072., 820.],
        [1074., 818.],
        [1076., 817.],
        [1091., 816.],
        [1240., 815.],
    ];
    let (q, _) = geometry::rect(p).unwrap();
    assert_eq!(q[0][0].trunc(), 1071.);
    assert_eq!(q[1][0].trunc(), 1294.);
    let (q, _) = geometry::rect(geometry::expand(q)).unwrap();
    assert_eq!(
        q.map(|p| p.map(f64::round_ties_even)),
        [[1060., 804.], [1305., 804.], [1305., 843.], [1060., 843.]]
    );
}

#[test]
fn legacy_axis_sweep_uses_visited_edges_not_the_global_smallest_norm() {
    // Noto Sans CJK synthetic refinement line. The 121 px edge would
    // under-normalize if used, but is not chosen by the old caliper sweep.
    let p = vec![
        [395., 207.],
        [396., 208.],
        [396., 218.],
        [395., 220.],
        [355., 221.],
        [280., 221.],
        [277., 220.],
        [275., 218.],
        [274., 215.],
        [273., 211.],
        [273., 209.],
        [274., 207.],
    ];
    let (q, _) = geometry::rect(p).unwrap();
    assert_eq!(q, [[273., 207.], [396., 207.], [396., 221.], [273., 221.]]);
    let (e, _) = geometry::rect(geometry::expand(q)).unwrap();
    assert_eq!(
        e.map(|p| p.map(f64::round_ties_even)),
        [[264., 198.], [405., 198.], [405., 230.], [264., 230.]]
    );
}
