"""Augment #15's reproducible manual labels with a JPEG file route."""
import argparse
import hashlib
import json
from pathlib import Path
from PIL import Image

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("manifest",type=Path)
    args=p.parse_args()
    original=args.manifest
    data=json.loads(original.read_text(encoding="utf-8"))
    # Store the exact PNG RGB8 pixels as an independent simulated capture input.
    # Existing original manifest is untouched; these extra keys are optional.
    for case in data["cases"]:
        with Image.open(original.parent/case["input"]) as image:
            rgb=image.convert("RGB").tobytes()
        raw=original.parent/(case["id"]+".rgb")
        raw.write_bytes(rgb)
        case["rawRGB"]=raw.name
        case["rawSHA256"]=hashlib.sha256(rgb).hexdigest()
    source=next(c for c in data["cases"] if c["id"]=="reward-2-1440p")
    path=original.parent/"reward-2-1440p.jpeg"
    with Image.open(original.parent/source["input"]) as image:
        image.convert("RGB").save(path,quality=95,subsampling=0)
    case=dict(source,id="reward-2-1440p-jpeg",input=path.name,sha256=hashlib.sha256(path.read_bytes()).hexdigest())
    case.pop("rawRGB",None);case.pop("rawSHA256",None)
    data["cases"].append(case)
    out=original.with_name("native-manifest.json")
    out.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(out)
if __name__=="__main__":
    main()
