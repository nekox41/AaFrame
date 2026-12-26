"""Run shipped PP-OCRv6 models on identical NCHW tensors. No app or network access."""
import argparse
import hashlib
import json
from pathlib import Path
import statistics
import subprocess
import sys
import tempfile
import time

HASHES = {
    "rec.onnx": "34d768d89c62b8c8a09b007594c05bdf90692d549126ba77f21d4774ee9b5d8a",
    "det.onnx": "7104c7f5ba36f51d73e3a2bb1e19d22bb8b8fe8756e7f9db17618e64d85a0494",
    "keys.txt": "4a397ac2c0e82fb33cbae6932d0d7b295c6e41a43049c0280b32e553dddb40fd",
}
# First two detections share H/W but change batch within a single prepared plan.
CASES = {"rec": [(1, 48, 96), (2, 48, 161), (8, 48, 480)],
         "det": [(1, 64, 128), (2, 64, 128), (1, 96, 160), (1, 320, 640)]}


def validated_keys(models):
    for name, want in HASHES.items():
        if hashlib.sha256((models / name).read_bytes()).hexdigest() != want:
            raise ValueError(f"{name} is not the v0.2.21 asset")
    keys = [""] + (models / "keys.txt").read_text(encoding="utf8").splitlines() + [" "]
    if len(keys) != 3499:
        raise ValueError("CTC dictionary length mismatch")
    return keys


def image_input(kind, shape, font_path):
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont
    batch, height, width = shape
    font = (ImageFont.truetype(str(font_path), size=28) if font_path
            else ImageFont.load_default(size=28))
    labels = ["蓝图", "机体", "系统", "机架"] if font_path else ["PRIME", "FORMA", "12", "AXI"]
    values = []
    for ix in range(batch):
        im = Image.new("RGB", (width, height), (24 + ix, 32, 38))
        pen = ImageDraw.Draw(im)
        for row, y in enumerate(range(3, height - 15, 48)):
            pen.text((4 + row % 3, y), labels[(row + ix) % len(labels)], font=font, fill="white")
        pixels = np.asarray(im, dtype=np.float32) / 255
        if kind == "rec":
            pixels = (pixels - 0.5) / 0.5
        else:
            pixels = (pixels - np.float32([.485, .456, .406])) / np.float32([.229, .224, .225])
        values.append(pixels.transpose(2, 0, 1))
    return np.ascontiguousarray(values, dtype=np.float32)


def ctc(ids, keys):
    return ["".join(keys[j] for i, j in enumerate(row) if j and (i == 0 or row[i-1] != j))
            for row in ids]


def peak_mib():
    if sys.platform.startswith("linux"):
        import resource
        return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 2)
    return None


def prepare(engine, path, hw=None):
    if engine == "ort":
        import onnxruntime as ort
        cfg = ort.SessionOptions()
        cfg.intra_op_num_threads, cfg.inter_op_num_threads = 2, 1  # bundled worker
        m = ort.InferenceSession(str(path), cfg, providers=["CPUExecutionProvider"])
        name = m.get_inputs()[0].name
        return lambda x: m.run(None, {name: x})[0]
    import tract
    m = tract.onnx().load(path)
    if hw:
        h, w = hw
        m.set_input_fact(0, f"N,3,{h},{w},f32")
    m = m.into_model().into_runnable()
    return lambda x: m.run([x])[0].to_numpy()


def worker(args):
    import numpy as np
    folder, kind, engine = args.work, args.kind, args.engine
    path = args.models / (kind + ".onnx")
    rows, plans = [], {}
    for ix, shape in enumerate(CASES[kind]):
        x = np.load(folder / f"{kind}-{ix}.npy", allow_pickle=False)
        key = shape[1:] if engine == "tract-hw" else None
        started = time.perf_counter()
        if key not in plans:
            try:
                plans[key] = prepare(engine, path, key)
            except Exception as exc:
                return {"rows": rows, "error": str(exc), "stage": "prepare", "peak_MiB": peak_mib()}
            load_ms = (time.perf_counter() - started) * 1000
        else:
            load_ms = None
        f = plans[key]
        try:
            y = f(x)  # warm once; measures preparation separately, not cold inference
            times = []
            for _ in range(args.repeats):
                started = time.perf_counter()
                y = f(x)
                times.append((time.perf_counter() - started) * 1000)
        except Exception as exc:
            return {"rows": rows, "error": str(exc), "case": ix, "stage": "run", "peak_MiB": peak_mib()}
        np.save(folder / f"{engine}-{kind}-{ix}.npy", y, allow_pickle=False)
        rows.append({"shape": list(y.shape), "median_ms": round(statistics.median(times), 3),
                     "prepare_ms": None if load_ms is None else round(load_ms, 3)})
    return {"rows": rows, "peak_MiB": peak_mib()}


def compare(a, b, kind, shape, keys):
    import numpy as np
    n, h, w = shape
    required = (n, 1, h, w) if kind == "det" else (n, {96: 12, 161: 20, 480: 60}[w], 3499)
    if (a.shape != required or b.shape != required or a.dtype != np.float32
            or b.dtype != np.float32 or not (np.isfinite(a).all() and np.isfinite(b).all())):
        raise ValueError(f"bad {kind} dtype/shape or nonfinite tensor: {a.shape}, {b.shape}; expected {required}")
    error = np.abs(a - b)
    result = {"abs_max": float(error.max()), "abs_mean": float(error.mean())}
    if kind == "rec":
        text, ref = ctc(a.argmax(2), keys), ctc(b.argmax(2), keys)
        result.update(decoded=text, matches_reference=text == ref)
    else:
        result["different_mask_pixels_at_0.2"] = int(np.count_nonzero((a > .2) != (b > .2)))
    return result


def run(args):
    import numpy as np
    from importlib.metadata import version
    keys = validated_keys(args.models)
    if ctc([[0, 1, 1, 0, 1, 3498, 3498, 0]], keys) != [keys[1] * 2 + " "]:
        raise ValueError("CTC boundary or repeated symbol handling failed")
    data = {"release": "v0.2.21", "versions": {s: version(s) for s in ("tract", "onnxruntime", "numpy", "pillow")},
            "hashes": HASHES, "repeats": args.repeats, "input_shapes_NHW": CASES, "engines": {}}
    if args.font:
        data["font_sha256"] = hashlib.sha256(args.font.read_bytes()).hexdigest()
    ok = True
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        for kind, cases in CASES.items():
            for ix, shape in enumerate(cases):
                np.save(work / f"{kind}-{ix}.npy", image_input(kind, shape, args.font), allow_pickle=False)
            results = data["engines"][kind] = {}
            for engine in (["ort", "tract"] if kind == "rec" else ["ort", "tract", "tract-hw"]):
                cmd = [sys.executable, __file__, str(args.models), "--work", tmp, "--engine", engine,
                       "--kind", kind, "--repeats", str(args.repeats)]
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
                if proc.returncode:
                    result = {"error": proc.stderr[-1500:], "stage": "subprocess", "rows": []}
                else:
                    result = json.loads(proc.stdout)
                results[engine] = result
                if result.get("error"):
                    # Only the documented dynamic detection shape-analysis limitation is expected.
                    known = (kind == "det" and engine == "tract" and result.get("stage") == "prepare"
                             and "Concat.2" in result["error"] and not args.require_dynamic_det)
                    ok &= known
                    continue
                if engine == "ort":
                    continue
                if results["ort"].get("error"):
                    ok = False
                    continue
                for ix, row in enumerate(result["rows"]):
                    arrays = [np.load(work / f"{e}-{kind}-{ix}.npy", allow_pickle=False) for e in (engine, "ort")]
                    facts = compare(*arrays, kind, cases[ix], keys)
                    row.update(facts)
                    ok &= (facts["abs_max"] <= 1e-3 and facts.get("matches_reference", True)
                           and facts.get("different_mask_pixels_at_0.2", 0) == 0)
    print(json.dumps(data, ensure_ascii=False, indent=2))
    return 0 if ok else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("models", type=Path, help="v0.2.21 runtime/ocr/models directory")
    parser.add_argument("--font", type=Path, help="CJK TrueType/OpenType font; otherwise uses bundled PIL Latin font")
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--require-dynamic-det", action="store_true")
    parser.add_argument("--work", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("--kind", choices=CASES, help=argparse.SUPPRESS)
    parser.add_argument("--engine", choices=["tract", "tract-hw", "ort"], help=argparse.SUPPRESS)
    opts = parser.parse_args()
    if opts.repeats < 1:
        parser.error("--repeats must be positive")
    if opts.work:
        print(json.dumps(worker(opts)))
    else:
        sys.exit(run(opts))
