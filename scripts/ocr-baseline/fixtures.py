"""Render independent, manually labelled OCR inputs. No game assets or account data."""
import argparse
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def fixtures(out, font_path):
    out.mkdir(parents=True, exist_ok=True)
    manifest = {"version": 1, "cases": []}
    names = [
        ("Forma 蓝图", "Forma Blueprint"),
        ("Rhino Prime 蓝图", "Rhino Prime Blueprint"),
        ("布莱顿 Prime 枪管", "Braton Prime Barrel"),
        ("狼牙 Prime 刀刃", "Fang Prime Blade"),
    ]

    def add(case_id, kind, size, draw_input, expected, title_scale=1.0):
        w, h = size
        path = out / (case_id + ".png")
        image = Image.new("RGB", size, (24, 25, 39))
        draw_input(ImageDraw.Draw(image), w, h)
        image.save(path)
        image.close()
        manifest["cases"].append({
            "id": case_id, "kind": kind, "input": path.name,
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "width": w, "height": h, "source": "synthetic",
            "titleScale": title_scale,
            "expected": expected,
        })

    layouts = [(1, (1920, 1080), 1.0), (2, (2560, 1440), 1.0), (3, (3840, 2160), 1.0),
               (4, (2560, 1440), 1.0), (4, (2560, 1440), 1.15)]
    for count, size, title_scale in layouts:
        def reward(draw, w, h):
            scale = min(w / 2560, h / 1440)
            pitch = 324 * scale
            bar_y = h / 2 - 82 * scale
            font = ImageFont.truetype(font_path, round(31 * scale * title_scale))
            first = w / 2 - pitch * (count - 1) / 2
            for slot, (label, _) in enumerate(names[:count]):
                x = first + slot * pitch
                # Bright title-band margins and dark horizontal divider exercise
                # the real 1–4-slot geometry; this is not a game screenshot.
                draw.rectangle((x - .46 * pitch, bar_y - 11 * scale,
                                x + .46 * pitch, bar_y + 11 * scale), fill=(167, 154, 128))
                draw.rectangle((x - .46 * pitch, bar_y - 1 * scale,
                                x + .46 * pitch, bar_y + 1 * scale), fill=(24, 25, 39))
                draw.text((x, bar_y - 52 * scale), label, font=font,
                          anchor="mm", fill=(247, 243, 233))
        suffix = "-large-title" if title_scale != 1 else ""
        add(f"reward-{count}-{size[1]}p{suffix}", "reward", size, reward, {
            "detected": True,
            "fields": {"replacements": [canonical for _, canonical in names[:count]]},
        }, title_scale=title_scale)

    def refinement(draw, w, _h):
        p = w / 1920
        font = ImageFont.truetype(font_path, round(42 * p))
        draw.text((85 * p, 72 * p), "虚空遗物 / 精炼", font=font, fill="white")
        draw.text((85 * p, 180 * p), "古纪 A1    古纪 B2", font=font, fill="white")

    add("refinement-lith-1080p", "refinement", (1920, 1080), refinement, {
        "detected": True, "fields": {"era": "Lith"},
    })

    def riven(draw, w, h):
        font = ImageFont.truetype(font_path, round(40 * w / 1920))
        for y, label in [(0.50, "沙皇 Visitis"), (0.57, "+123.4% 暴击几率"),
                         (0.64, "-56.7% 伤害"), (0.72, "段位 12")]:
            draw.text((w / 2, h * y), label, font=font, anchor="mm", fill="white")

    add("riven-zarr-1440p", "riven", (2560, 1440), riven, {
        "detected": True,
        "fields": {"parsed": {"weaponNameEnglishCandidate": "Zarr", "rank": 12, "traits": [
            {"sign": "+", "value": 123.4, "unit": "%", "text": "暴击几率"},
            {"sign": "-", "value": 56.7, "unit": "%", "text": "伤害"},
        ]}},
    })
    for kind in ("reward", "refinement", "riven"):
        add(f"blank-{kind}-4k", kind, (3840, 2160), lambda *_: None, {"detected": False})
    # Use only public weapon names; the index never reads the logged-in
    # user's AlecaFrame cache. This minimum catalogue is test-only.
    manifest["rivenWeapons"] = ["Zarr"]
    (out / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--font", required=True, help="Noto Sans CJK SC or comparable Chinese font")
    args = parser.parse_args()
    fixtures(args.output, args.font)
