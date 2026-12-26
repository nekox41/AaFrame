"""Compare standalone Rust ORT against the same synthetic tensors and shipped model hashes."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

import numpy as np

from probe import CASES, compare, image_input, prepare, validated_keys


def run(args):
    keys = validated_keys(args.models)
    report = {
        "models": "AaFrame v0.2.21 (same hashes as probe.py)",
        "rust_ort": "2.0.0-rc.15 api-31",
        "runtime_sha256": hashlib.sha256(args.library.read_bytes()).hexdigest(),
        "executable_bytes": args.exe.stat().st_size,
        "repeats": args.repeats,
        "cases": {},
    }
    ok = True
    for kind, cases in CASES.items():
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            (work / "cases.txt").write_text("".join(f"{n} {h} {w}\n" for n, h, w in cases))
            inputs = []
            for index, shape in enumerate(cases):
                x = image_input(kind, shape, args.font)
                x.astype("<f4").tofile(work / f"input-{index}.f32")
                inputs.append(x)
            output = subprocess.run([str(args.exe), str(args.library),
                                     str(args.models / f"{kind}.onnx"), str(work), str(args.repeats)],
                                    capture_output=True, check=True, text=True, timeout=300)
            first, *rows = output.stdout.splitlines()
            if len(rows) != len(cases):
                raise ValueError("incomplete Rust output")
            result = report["cases"][kind] = {"prepare_ms": float(first.split("\t")[1]), "rows": []}
            reference = prepare("ort", args.models / f"{kind}.onnx")
            for expected, line in enumerate(rows):
                index, dims, median = line.split("\t")
                if int(index) != expected:
                    raise ValueError("case order mismatch")
                dims = tuple(map(int, dims.split(",")))
                y = np.fromfile(work / f"output-{index}.f32", dtype="<f4").reshape(dims)
                facts = compare(y, reference(inputs[expected]), kind, cases[expected], keys)
                result["rows"].append(dict(facts, input_NHW=cases[expected], output_shape=dims, median_ms=float(median)))
                ok &= (facts["abs_max"] <= 1e-3 and facts.get("matches_reference", True)
                       and facts.get("different_mask_pixels_at_0.2", 0) == 0)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if ok else 1


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("models", "library", "exe"):
        p.add_argument(name, type=lambda value: Path(value).resolve(strict=True))
    p.add_argument("--font", type=Path)
    p.add_argument("--repeats", type=int, default=5)
    args = p.parse_args()
    if args.repeats < 1:
        p.error("--repeats must be positive")
    raise SystemExit(run(args))
