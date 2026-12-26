"""Build a legacy fixture list from the verified #18 RGB list and original PNGs."""
import hashlib
import json
from pathlib import Path
import sys

source, prepared = map(Path,sys.argv[1:])
cases=json.loads((prepared/"cases.json").read_text(encoding="utf-8"))
for c in cases:
    name = c["id"] + ".png"
    png = source/name
    if not png.exists():
        png=prepared/name
    if hashlib.sha256(png.read_bytes()).hexdigest()!=c["sha256"]:
        raise ValueError("case hash mismatch")
    c["png"]=str(png.resolve())
with (prepared/"legacy-cases.json").open("x", encoding="utf-8") as f:
    json.dump(cases,f,ensure_ascii=False)
