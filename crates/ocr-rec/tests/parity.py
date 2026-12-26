"""Offline end-to-end check, using the released recognizer as an independent oracle.

Setup and command line: see README.md. No screenshot, game, IPC service or account.
"""
import argparse
from importlib.metadata import version
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import numpy as np
import onnxruntime
from PIL import Image, ImageDraw, ImageFont


def run(args):
    # Prevent a remote fallback in the reference harness, including model downloads.
    def offline(event, unused):
        if event in {"socket.connect", "socket.getaddrinfo", "socket.gethostbyname"}:
            raise RuntimeError(f"offline fixture: {event} denied")
    sys.addaudithook(offline)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    onnxruntime.disable_telemetry_events()
    sys.path.insert(0, str(args.legacy_ocr))
    from warframe_ocr import load_engine
    from rapidocr.ch_ppocr_rec.typings import TextRecInput
    for pkg, expected in [("onnxruntime", "1.32.0"), ("rapidocr", "3.10.0"),
                          ("opencv-python-headless", "4.14.0.94")]:
        if version(pkg) != expected:
            raise ValueError(f"expected {pkg} {expected}")
    models = args.legacy_ocr / "models"
    recognizer = load_engine(models, threads=2).text_rec
    # Width order deliberately scrambled, including an aspect ratio above 480/48.
    cases = [("蓝图", 101, 41), ("Forma Blueprint", 552, 43),
             ("", 93, 29), ("机体机体", 187, 47), ("Prime 部件", 244, 52),
             ("AA BB", 237, 65), ("机机", 119, 51), ("古纪 A1", 211, 61),
             ("暴击几率", 198, 40), ("空格 A B", 295, 54), ("", 98, 56),
             ("-56.7% 伤害", 299, 49)]
    groups = [cases, list(reversed(cases[:3])), [cases[3]]]
    with tempfile.TemporaryDirectory() as directory:
        tmp = Path(directory)
        want, manifest = [], []
        for group in groups:
            imgs, lines = [], []
            for label, w, h in group:
                index = len(want) + len(imgs)
                font = ImageFont.truetype(str(args.font), round(h * .62))
                im = Image.new("RGB", (w, h), (21 + index, 34, 58))
                ImageDraw.Draw(im).text((3, h // 2), label, font=font, anchor="lm",
                                        fill=(243, 219, 181))
                rgb = np.asarray(im)
                rgb.tofile(tmp / f"{index}.rgb")
                imgs.append(rgb[:, :, ::-1].copy())
                lines.append(f"{w} {h}")
            reference = recognizer(TextRecInput(img=imgs, return_word_box=False))
            want.extend(zip(reference.txts, reference.scores, strict=True))
            manifest.append("\n".join(lines))
        manifest_file = tmp / "cases.txt"
        # Explicit CRLF exercises Win32 newline behavior on every platform.
        manifest_file.write_bytes("\r\n\r\n".join(s.replace("\n", "\r\n") for s in manifest).encode("ascii"))

        def invoke(model_dir):
            return subprocess.run([str(args.exe), str(args.library), str(model_dir), str(tmp)],
                                  capture_output=True, text=True, timeout=120)
        proc = invoke(models)
        if proc.returncode:
            raise RuntimeError(proc.stderr)
        got = []
        for line in proc.stdout.splitlines():
            score, text = line.split("\t")
            got.append((bytes.fromhex(text).decode("utf-8"), float(score)))
        if len(want) != len(got):
            raise AssertionError("wrong number of outputs")
        worst = 0.0
        for index, ((txt, score), (actual, conf)) in enumerate(zip(want, got, strict=True)):
            worst = max(worst, abs(conf - score))
            if actual != txt or abs(conf - score) > 0.000011:
                raise AssertionError(f"crop {index}: expected {(txt, score)}, got {(actual, conf)}")
            print(f"{index}: {actual!r} {conf:.5f}")
        print(f"{len(want)} crops; maximum absolute confidence delta = {worst:.6f}")
        # Same length but a modified byte should fail before ORT runs with a bad asset.
        for bad in ["keys.txt", "rec.onnx"]:
            d = tmp / bad.replace(".", "_")
            d.mkdir()
            for name in ("keys.txt", "rec.onnx"):
                shutil.copyfile(models / name, d / name)
            with (d / bad).open("r+b") as fp:
                first = fp.read(1)[0]
                fp.seek(0)
                fp.write(bytes([first ^ 1]))
            p = invoke(d)
            if p.returncode == 0 or f"{bad}: size or SHA-256 mismatch" not in p.stderr:
                raise AssertionError(f"corruption of {bad} did not fail clearly: {p.stderr}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("legacy_ocr", "library", "exe", "font"):
        parser.add_argument(name, type=lambda s: Path(s).resolve(strict=True))
    run(parser.parse_args())
