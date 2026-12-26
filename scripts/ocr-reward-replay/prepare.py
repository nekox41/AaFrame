"""Dev-only. Convert the generated #15 reward fixtures to packed RGB, verifying inputs."""
import argparse
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def prepare(manifest, out, font=None):
    out.mkdir(parents=True, exist_ok=True)
    cases = []
    for c in json.loads(manifest.read_text(encoding="utf-8"))["cases"]:
        if c["kind"] != "reward" or c["source"] != "synthetic":
            continue
        path = (manifest.parent / c["input"]).resolve()
        if not path.is_relative_to(manifest.parent.resolve()):
            raise ValueError("input outside generated fixture directory")
        if hashlib.sha256(path.read_bytes()).hexdigest() != c["sha256"]:
            raise ValueError(f"fixture digest mismatch: {path.name}")
        with Image.open(path) as image:
            if image.size != (c["width"], c["height"]) or image.width * image.height > 40_000_000:
                raise ValueError("fixture size mismatch")
            data = image.convert("RGB").tobytes()
        file = f"{len(cases)}.rgb"
        (out / file).write_bytes(data)
        cases.append(dict(file=file, id=c["id"], width=c["width"], height=c["height"],
                          sha256=c["sha256"], expected=c["expected"]))
    if font:
        # Additional independent ground truth: real glyphs for a multiplier,
        # a wrapped name, duplicate items and an unreadable middle card.
        face = ImageFont.truetype(str(font), 26)
        for case_id, titles, expected in [
            ("quantity-wrapped-duplicate", [["2 × Forma", "蓝图"], ["Rhino Prime", "蓝图"], ["Forma 蓝图"]],
             {"detected": True, "fields": {"replacements": ["Forma Blueprint", "Rhino Prime Blueprint", "Forma Blueprint"],
                                           "quantities": [2, 1, 1]}}),
            ("missing-middle", [["Forma 蓝图"], [], ["Forma 蓝图"]],
             {"detected": False, "incomplete": [2]}),
        ]:
            im = Image.new("RGB", (2560, 1440), (24, 25, 39))
            draw = ImageDraw.Draw(im)
            for i, rows in enumerate(titles):
                x, y = 1280 + (i - 1) * 324, 638
                draw.rectangle((x-149, y-11, x+149, y+11), fill=(167, 154, 128))
                draw.rectangle((x-149, y-1, x+149, y+1), fill=(24, 25, 39))
                for j, title in enumerate(rows):
                    draw.text((x, y-67+j*30), title, font=face, anchor="mm", fill=(247, 243, 233))
            path = out / f"{case_id}.png"
            im.save(path)
            raw = f"{len(cases)}.rgb"
            (out / raw).write_bytes(im.tobytes())
            cases.append(dict(file=raw, id=case_id, width=2560, height=1440,
                              sha256=hashlib.sha256(path.read_bytes()).hexdigest(), expected=expected))
    if not cases:
        raise ValueError("no synthetic reward cases")
    (out / "cases.json").write_text(json.dumps(cases, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("manifest", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--font", type=Path, help="add wrapped quantity and incomplete cases with this CJK font")
    args = cli.parse_args()
    prepare(args.manifest, args.output, args.font)
