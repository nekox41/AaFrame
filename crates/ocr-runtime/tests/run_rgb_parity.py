"""Ensure real model file + owned RGB worker replay functions with no temp directory."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def main():
    # Keep JSONL UTF-8 even when the Windows redirected console defaults to cp1252.
    # The replay subprocess is independently decoded with strict UTF-8 below.
    sys.stdout.reconfigure(encoding="utf-8", errors="strict", newline="\n")
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("exe", "native_root", "manifest"):
        p.add_argument(name, type=lambda s: Path(s).resolve(strict=True))
    p.add_argument("--runs", type=int, default=1)
    args = p.parse_args()
    expected = [c["id"] for c in json.loads(args.manifest.read_text(encoding="utf8"))["cases"]
                if "rawRGB" in c]
    if not expected:
        raise ValueError("prepare.py must create raw RGB fixtures")
    with tempfile.TemporaryDirectory() as directory:
        # A regular file as every override prevents creating any temporary PNG.
        # The process can still decode the explicitly supplied fixture files.
        blocked = Path(directory) / "not-a-directory"
        blocked.write_bytes(b"no temporary image directory")
        env = dict(os.environ, TEMP=str(blocked), TMP=str(blocked), TMPDIR=str(blocked))
        proc = subprocess.run([str(args.exe), str(args.native_root), str(args.manifest),
                               str(args.runs)], env=env, capture_output=True, text=True,
                              encoding="utf-8", timeout=1200)
        print(proc.stdout, end="")
        if proc.returncode:
            raise RuntimeError(proc.stderr)
        rows = [r for l in proc.stdout.splitlines()
                if "rawParity" in (r := json.loads(l))]
        if [r["id"] for r in rows] != expected:
            raise AssertionError("missing raw RGB replay")
        if not all(r["rawParity"]["passed"] for r in rows):
            raise AssertionError("different file/RGB results")
        if blocked.read_bytes() != b"no temporary image directory" or list(Path(directory).iterdir()) != [blocked]:
            raise AssertionError("temporary directory sentinel changed")
        print(f"PASS: {len(rows)} exact file/RGB pairs, no usable temp directory")


if __name__ == "__main__":
    main()
