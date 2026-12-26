"""Detector-only differential test. Requires an extracted, SHA-verified AaFrame
v0.2.21, old RapidOCR 3.10.0 / ORT 1.32.0, and the generated #15 fixtures.
Neither backend contacts a game/client or performs any inventory operations.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFont
from rapidocr.utils.process_img import apply_vertical_padding, map_boxes_to_original


def compare(args):
    ort.disable_telemetry_events()
    model = args.ocr_root / "models/det.onnx"
    if hashlib.sha256(model.read_bytes()).hexdigest() != "7104c7f5ba36f51d73e3a2bb1e19d22bb8b8fe8756e7f9db17618e64d85a0494":
        raise RuntimeError("unexpected v0.2.21 model")
    sys.path.insert(0, str(args.ocr_root))
    from warframe_ocr import load_engine
    old = load_engine(model.parent, threads=2)
    cases = [(x["id"], Image.open(args.fixtures/x["input"]).convert("RGB"), None)
             for x in json.loads((args.fixtures/"manifest.json").read_text())["cases"]]
    if args.yahei_fixture:
        if hashlib.sha256(args.yahei_fixture.read_bytes()).hexdigest() != "67abaab5aa347bb1b21e03ecf110323c628d714a82263ade5ce91081cc6ce63b":
            raise RuntimeError("unexpected synthetic Windows YaHei fixture")
        cases.append(("win-yahei-riven", Image.open(args.yahei_fixture).convert("RGB"), None))
    font = ImageFont.truetype(str(args.font), 28)
    patch = Image.new("RGB", (320, 80), (14, 39, 53))
    ImageDraw.Draw(patch).text((20, 15), "蓝图 Forma 75%", font=font, fill=(245, 207, 147))
    tilted = patch.rotate(14, Image.Resampling.BICUBIC, expand=True, fillcolor=(14, 39, 53))
    cases.extend([("tilted-14deg", tilted, None),
                  ("clipped-roi", patch, (-8, 3, 358, 68)),
                  ("title-padding", patch, (1, 19, 316, 49))])
    with tempfile.TemporaryDirectory() as tmpdir:
        temp = Path(tmpdir)
        rows, refs = [], []
        for n, (_, im, roi) in enumerate(cases):
            w, h = im.size
            raw = temp/f"{n}.rgb"
            raw.write_bytes(im.tobytes())
            row = [n, w, h, raw]
            if roi:
                row.extend(roi)
            rows.append("\t".join(map(str, row)))
            l, t, r, b = ((max(0, roi[0]), max(0, roi[1]), min(w, roi[2]), min(h, roi[3])) if roi else (0, 0, w, h))
            sw, sh = r-l, b-t
            rate = min(2, 1920/max(sw, sh)) if roi else min(1, 2560/max(w, h))
            tw, th = max(1, round(sw*rate)), max(1, round(sh*rate))
            rgb = im.crop((l,t,r,b)).resize((tw,th), Image.Resampling.LANCZOS)
            pix = np.ascontiguousarray(np.asarray(rgb)[:,:,::-1])
            frame, rec = old.preprocess_img(pix)
            frame, rec = apply_vertical_padding(frame, rec, old.width_height_ratio, old.min_height)
            res = old.text_det(frame)
            if res.boxes is None:
                refs.append(([], []))
                continue
            crops = [np.ascontiguousarray(x[:,:,::-1]) for x in old.crop_text_regions(frame, res.boxes)]
            boxes = map_boxes_to_original(res.boxes, rec, th, tw)
            boxes = boxes * np.array([sw/tw, sh/th]) + np.array([l,t])
            refs.append((boxes, crops))
        manifest = temp/"cases.tsv"
        manifest.write_text("\n".join(rows))
        out = temp/"rust"
        subprocess.run([args.exe, args.library, model, manifest, out], check=True, timeout=300)
        results = []
        for n, ((case, _, _), (boxes,crops)) in enumerate(zip(cases, refs)):
            lines = (out/f"{n}.txt").read_text().splitlines()
            paired = len(lines)==len(boxes)
            result = dict(case=case, old=len(boxes), rust=len(lines), same_count=paired)
            if paired and lines:
                errors, mae, same_shape = [], [], 0
                for j, line in enumerate(lines):
                    *coords, width, height, _score = map(float,line.split())
                    q = np.array(coords).reshape(4,2)
                    errors.append(float(np.max(np.abs(q-boxes[j]))))
                    crop = np.fromfile(out/f"{n}-{j}.rgb",np.uint8).reshape(int(height),int(width),3)
                    ref = crops[j]
                    same_shape += int(crop.shape==ref.shape)
                    # For non-identical dimensions, compare on the legacy grid; report that fact.
                    other = cv2.resize(crop,(ref.shape[1],ref.shape[0])) if crop.shape!=ref.shape else crop
                    mae.append(float(np.abs(other.astype(float)-ref.astype(float)).mean()))
                result.update(max_corner_axis_error_px=round(max(errors),4), equal_crop_sizes=same_shape, max_crop_rgb_mae_255=round(max(mae),4))
            results.append(result)
        print(json.dumps(results, indent=2))
        return 0 if all(
            r["same_count"] and r.get("max_corner_axis_error_px", 0) <= 2
            and r.get("equal_crop_sizes", 0) == r["old"]
            and r.get("max_crop_rgb_mae_255", 0) <= 1
            for r in results
        ) else 1


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for k in ("ocr-root","fixtures","font","library","exe"):
        p.add_argument("--"+k, required=True, type=lambda v: Path(v).resolve(strict=True))
    p.add_argument("--yahei-fixture", type=lambda v: Path(v).resolve(strict=True), help="Optional SHA-verified synthetic Windows CI image")
    sys.exit(compare(p.parse_args()))
