#!/usr/bin/env python3
"""Offline archive gate for #27. Never extracts, builds, starts or publishes an app."""
import argparse
import hashlib
import json
import re
import stat
import subprocess
import tomllib
from pathlib import Path
from zipfile import ZipFile


def checked(condition, message):
    if not condition:
        raise ValueError(message)


def digest(stream):
    sha = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        sha.update(block)
    return sha.hexdigest()


def file_digest(path):
    with path.open("rb") as file:
        return digest(file)


def record(path):
    return {"bytes": path.stat().st_size, "sha256": file_digest(path)}


def valid_pin(row):
    checked(type(row["bytes"]) is int and 0 < row["bytes"] <= 150_000_000 and
            re.fullmatch(r"[a-f0-9]{64}", row["sha256"]), "Invalid file pin")
    return {"bytes": row["bytes"], "sha256": row["sha256"]}


def expected_files(repo, market_pin):
    pins = json.loads((repo / "scripts/native-ocr-assets.json").read_text(encoding="utf-8"))
    native = {}
    for row in pins["files"]:
        checked(re.fullmatch(r"(?:models/|licenses/)?[A-Za-z0-9][A-Za-z0-9_.-]*\.[A-Za-z0-9]+",
                             row["path"]), "Unsafe native pin path")
        name = "runtime/ocr-native/" + row["path"]
        checked(name.casefold() not in {p.casefold() for p in native}, "Duplicate native pin")
        native[name] = valid_pin(row)
    dlls = {p for p in native if p.lower().endswith(".dll")}
    # The official VC++ x64 redistributable is a separately installed
    # prerequisite. A stale pin that includes privately sourced VC DLLs
    # must not make those binaries acceptable in the app archive.
    checked(dlls == {"runtime/ocr-native/onnxruntime.dll"},
            "Only the reviewed official ORT CPU DLL may ship in the native OCR subtree")
    models = {p for p in native if p.startswith("runtime/ocr-native/models/")}
    checked(models == {"runtime/ocr-native/models/" + p for p in
                       ("det.onnx", "rec.onnx", "keys.txt", "manifest.json")},
            "Incorrect or duplicate model set")
    expected = {**native, "LICENSE": record(repo / "LICENSE"),
                "aa-warframe.exe": None, "WebView2Loader.dll": None}
    if market_pin:
        # An explicit reviewed repo pin is required for the temporary legacy
        # MARKET worker only. Never accept generic files or trust an archive's own manifest.
        pin = json.loads((repo / "scripts/market-node-assets.json").read_text(encoding="utf-8"))
        checked(set(pin) == {"node.exe", "node-LICENSE.txt"}, "Invalid market runtime pin")
        expected.update({"runtime/" + k: valid_pin(v) for k, v in pin.items()})
        expected["runtime/wm-worker.cjs"] = record(repo / "src/wm-worker.cjs")
    return expected


def check_archive(repo, archive, market_pin=False):
    expected = expected_files(repo, market_pin)
    checked(archive.stat().st_size < 300_000_000, "Archive exceeds hard validation bound")
    entries = {}
    seen = set()
    size = 0
    with ZipFile(archive) as z:
        for info in z.infolist():
            name = info.filename
            # No path prefix, symlink, duplicate, directory entries (except
            # known prefixes), Windows ADS/path aliases, or unknown files.
            checked(not info.flag_bits & 1, "Encrypted entry")
            kind = stat.S_IFMT(info.external_attr >> 16)
            checked(kind in (0, stat.S_IFREG, stat.S_IFDIR), "Special ZIP entry")
            checked(name.casefold() not in seen, "Duplicate/case-folding ZIP path")
            seen.add(name.casefold())
            if info.is_dir():
                checked(any(p.startswith(name) for p in expected), "Unexpected directory")
                checked(kind != stat.S_IFREG, "Directory with regular-file mode")
                continue
            checked(kind != stat.S_IFDIR and name in expected, "Unexpected file: " + name)
            want = expected[name]
            checked(info.file_size > 0 and info.file_size <= 150_000_000, "Invalid entry length")
            size += info.file_size
            checked(size <= 300_000_000, "Extraction size bound")
            with z.open(info) as stream:
                got = {"bytes": info.file_size, "sha256": digest(stream)}
            if want is not None:
                checked(got == want, "Pinned entry mismatch: " + name)
            if name.endswith((".exe", ".dll")):
                # PE header check without loading the file or using the host DLL search path.
                with z.open(info) as stream:
                    header = stream.read(64)
                    checked(len(header) == 64 and header[:2] == b"MZ", "Invalid PE: " + name)
                    offset = int.from_bytes(header[60:64], "little")
                    checked(64 <= offset <= min(info.file_size - 26, 1_048_576), "Invalid PE offset")
                    stream.seek(offset)
                    hdr = stream.read(26)
                    checked(hdr[:6] == b"PE\x00\x00\x64\x86" and hdr[24:26] == b"\x0b\x02",
                            "Not Windows PE32+ x64: " + name)
            entries[name] = got
    checked(entries.keys() == expected.keys(), "Archive misses required files")
    total = archive.stat().st_size
    target = total < 40_000_000 and size < 80_000_000
    checked(target or market_pin, "Native-only candidate exceeds 40 MB ZIP / 80 MB unpacked target")
    return {"zipBytes": total, "zipSha256": file_digest(archive), "unpackedBytes": size,
            "exeBytes": entries["aa-warframe.exe"]["bytes"], "targetMet": target,
            "marketNodeRetained": market_pin, "files": entries}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--sha", required=True, help="Exact reviewed source commit")
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--version", required=True, help="Unique intended release version; no v prefix")
    parser.add_argument("--market-node-transition", action="store_true",
                        help="Allow ONLY reviewed pinned Node executable, license and matching WM worker")
    args = parser.parse_args()

    def git(*command):
        return subprocess.check_output(["git", "-C", str(args.repo), *command], text=True).strip()

    checked(re.fullmatch(r"[0-9a-f]{40}", args.sha), "Exact commit required")
    checked(git("rev-parse", "HEAD") == args.sha, "Wrong checkout")
    checked(not git("status", "--porcelain", "--untracked-files=no"), "Dirty tracked source")
    required = ["Cargo.toml", "Cargo.lock", "tauri.conf.json", "LICENSE",
                "scripts/native-ocr-assets.json"]
    if args.market_node_transition:
        required += ["scripts/market-node-assets.json", "src/wm-worker.cjs"]
    for path in required:
        checked(git("ls-files", "--", path) == path, "Unreviewed input file: " + path)
    checked(re.fullmatch(r"\d+\.\d+\.\d+", args.version), "Expected numeric release version")
    cargo = tomllib.loads((args.repo / "Cargo.toml").read_text(encoding="utf-8"))
    lock = tomllib.loads((args.repo / "Cargo.lock").read_text(encoding="utf-8"))
    tauri = json.loads((args.repo / "tauri.conf.json").read_text(encoding="utf-8"))
    versions = [cargo["package"]["version"], tauri["version"]] + [
        p["version"] for p in lock["package"] if p["name"] == cargo["package"]["name"]]
    checked(len(versions) == 3 and all(v == args.version for v in versions),
            "Cargo/Tauri/lock version mismatch")
    checked(not git("tag", "-l", "v" + args.version), "Release tag already exists locally")
    result = check_archive(args.repo, args.archive, args.market_node_transition)
    # This is an inspection report, not a claim of provenance, test results,
    # authenticity, or approval. Publish gates MUST also verify the trusted run.
    print(json.dumps({"source": args.sha, "version": args.version,
                      "archiveInspectionOnly": True, **result}, indent=2))


if __name__ == "__main__":
    main()
