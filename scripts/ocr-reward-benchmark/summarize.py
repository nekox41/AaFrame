"""Retain failures, report nearest-rank latency and separate RSS of each process."""
import argparse
import json
import math
from collections import Counter
from pathlib import Path


def p(xs, fraction):
    return round(sorted(xs)[max(0, math.ceil(len(xs)*fraction)-1)], 2)


def summary(rows, cases, runs, old):
    starts=[x for x in rows if x["stage"]=="ready"]
    first=[x for x in rows if x["stage"]=="first"]
    warmups=[x for x in rows if x["stage"]=="warmup"]
    assert len(starts)==len(first)==1
    assert Counter(x["id"] for x in warmups)=={k:1 for k in cases}
    warm = [x for x in rows if x["stage"]=="warm"]
    assert Counter((x["iteration"],x["id"]) for x in warm)=={
        (i,k):1 for i in range(runs) for k in cases}
    per={}
    for key, case in cases.items():
        expected=case["expected"]
        rows=[x for x in warm if x["id"]==key]
        name_ok=full_ok=rejected=errors=0
        for row in rows:
            r=row["result"]
            if (r.get("error") or r.get("resourceLimited")
                or r.get("reason") in ("invalid_image","model_unavailable","ocr_inference_error")):
                errors+=1
                continue
            detected=r.get("success") is True and r.get("rewardReady") is True
            if expected["detected"]:
                names=expected["fields"]["replacements"]
                if detected and names==r.get("replacements"):
                    name_ok+=1
                    if r.get("quantities")==expected["fields"].get("quantities",[1]*len(names)):
                        full_ok+=1
            elif not detected:
                # Explicit rejection evidence required; unknown errors are not successes.
                if r.get("incompleteGrid") or r.get("reason") in ("no card grid","no-complete-reward"):
                    rejected+=1
                    if ("incomplete" not in expected and r.get("reason") in ("no card grid","no-complete-reward")) or (
                        r.get("incompleteGrid") and r.get("missingSlots")==expected.get("incomplete") and r.get("replacements") is None):
                        full_ok+=1
                else: errors+=1
        per[key]={"runs":len(rows),"p50Ms":p([r["ms"] for r in rows],.5),"p95Ms":p([r["ms"] for r in rows],.95),
                  "exactNameOrder":name_ok if expected["detected"] else None,"verifiedFull":full_ok,
                  "quantityAvailable":any(x["result"].get("quantities") is not None for x in rows),
                  "rejected":rejected if not expected["detected"] else None,"errors":errors,
                  "latencySamplesMs":[round(x["ms"],3) for x in rows],
                  "lastResult":rows[-1]["result"]}
    def memory(role):
        readings=[(i, x.get(role)) for i,x in enumerate(warm)]
        if any(not v or v.get("rssKb") is None or v.get("peakKb") is None for _,v in readings):
            return None
        last=readings[-8:]; first=readings[:8]
        return {"peakMiB":round(max(v["peakKb"] for _,v in readings)/1024,2),
                "firstCycleMedianMiB":round(p([v["rssKb"] for _,v in first],.5)/1024,2),
                "lastCycleMedianMiB":round(p([v["rssKb"] for _,v in last],.5)/1024,2)}
    return {"modelReadyMs":starts[0]["ms"],"firstMs":first[0]["ms"],
            "p50Ms":p([x["ms"] for x in warm],.5),"p95Ms":p([x["ms"] for x in warm],.95),
            "measured":len(warm),"parentMemory":memory("parent"),"workerMemory":memory("worker") if old else None,
            "workerPids":len({x.get("workerPid") for x in warm}) if old else None,"cases":per}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("cases", type=Path);p.add_argument("legacy",type=Path);p.add_argument("rust",type=Path)
    p.add_argument("--runs",type=int,default=13)
    args=p.parse_args()
    cases={x["id"]:x for x in json.loads(args.cases.read_text())}
    load=lambda file:[json.loads(x) for x in file.read_text().splitlines()]
    print(json.dumps({"legacy":summary(load(args.legacy),cases,args.runs,True),
                      "rust":summary(load(args.rust),cases,args.runs,False)},ensure_ascii=False,indent=2))
if __name__=="__main__":
    main()
