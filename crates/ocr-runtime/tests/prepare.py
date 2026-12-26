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
    source=next(c for c in data["cases"] if c["id"]=="reward-2-1440p")
    path=original.parent/"reward-2-1440p.jpeg"
    with Image.open(original.parent/source["input"]) as image:
        image.convert("RGB").save(path,quality=95,subsampling=0)
    case=dict(source,id="reward-2-1440p-jpeg",input=path.name,sha256=hashlib.sha256(path.read_bytes()).hexdigest())
    data["cases"].append(case)
    out=original.with_name("native-manifest.json")
    out.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(out)
if __name__=="__main__":
    main()
