"""Read-only production evidence audit from exported aggregate public responses."""
import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from statistics import mean
try:
    from .promotion_review import review
    from .history_validation import rows, manifest, digest
except ImportError:
    from promotion_review import review
    from history_validation import rows, manifest, digest

ROOT=Path(__file__).resolve().parents[1]/"data"


def public_audit(folder, now):
    folder=Path(folder)
    def load(name):return json.loads((folder/(name+".json")).read_text())
    latest,sf,issued,verified,global_hourly,receipt=(load(v) for v in ("latest","sf","issued","verified","global-hourly","refresh-status"))
    # The public pilot endpoint does not expose the full immutable issuance
    # payload for every target. Verify only exposed comparison arithmetic.
    sf_comparisons=sf.get("prospective",{}).get("comparisons",[])
    pairs=[r for r in sf_comparisons if all(type(r.get(k)) in (int,float) for k in ("calendar","with_dispatch","observed"))]
    sf_errors={k:round(mean(abs(r[k]-r["observed"]) for r in pairs),3) for k in ("calendar","with_dispatch")} if pairs else None
    if len(pairs)!=sf["prospective"]["hours"] or sf_errors!=sf["prospective"]["mean_absolute_error"]:
        raise ValueError("SF published score does not reconcile")
    city={}
    for key,item in global_hourly["locations"].items():
        current=item.get("forecast_day",{})
        strict=review(item.get("issued_days",[]),current.get("model"),current.get("selected"),item.get("timezone","UTC"),
                      item.get("assumed_reporting_lag_days",14),now)
        city[key]={"state":item["state"],"through":item.get("through"),
                   "issued_days":len(item.get("issued_days",[])),"public_complete_days":item.get("prospective",{}).get("complete_days",0),
                   "strict_review":strict,"archive_days":item.get("history_archive_status",{}).get("days",0)}
    return {"as_of":now.isoformat(),"response_sha256":{name:digest((folder/(name+".json")).read_bytes()) for name in ("latest","sf","issued","verified","global-hourly","refresh-status")},"refresh":receipt,"global_hourly_fetched_at":global_hourly["fetched_at"],
            "chicago":{"last_reported_hour":latest["last_reported_hour"],"issued_hours":len(set(issued)),"published_comparisons":len(verified),
                       "state":"awaiting_published_actuals" if not verified else "published_comparison_snapshot"},
            "san_francisco":{"latest_dispatch":sf["latest_dispatch"],"published_comparisons":len(pairs),"recomputed_mae":sf_errors,
                             "stale_flag":sf["stale"],"state":"provisional_public_scores; full issuance records not exposed"},
            "cities":city,"limitations":["Snapshot of public aggregate responses, not an audit of private D1 issuance rows.",
                                          "No observed values are fabricated. Later provider revisions are possible."]}


def la_benchmark(root=ROOT/"hourly-history"):
    from bisect import bisect_left
    from collections import defaultdict
    from datetime import date,timedelta
    root=Path(root);m,sha=manifest(root/"los-angeles-manifest.json")
    groups=defaultdict(lambda:([],[0]));history={}
    for f in m["files"]:
        header,data=rows(root,f)
        if header!=["local_date",*map(str,range(24))]:raise ValueError("invalid header")
        n=0;bins=0;year=f["file"].split("-")[-1][:4]
        for r in data:
            d=date.fromisoformat(r[0]);v=tuple(int(x) if x else None for x in r[1:])
            if d in history or str(d.year)!=year or any(x is not None and x<0 for x in v):raise ValueError("invalid LA shard")
            history[d]=v;n+=sum(x or 0 for x in v);bins+=sum(x is not None for x in v)
        if n!=m["years"][year]["reported_rows"] or bins!=m["years"][year]["observed_hour_bins"]:raise ValueError("archive totals mismatch")
    for d,vs in sorted(history.items()):
        for h,v in enumerate(vs):
            if v is not None:
                dates,sums=groups[d.weekday(),h];dates.append(d.toordinal());sums.append(sums[-1]+v)
    windows={"180d":180,"365d":365,"730d":730}
    metrics={str(y):{k:[] for k in windows} for y in (2022,2023,2024)}
    origin=date(2022,1,3)
    while origin+timedelta(days=6)<=date(2024,12,31):
        # Use complete weekly targets wholly within a calendar benchmark year.
        if origin.year==(origin+timedelta(days=6)).year:
            cutoff=(origin-timedelta(days=21)).toordinal()
            for i in range(7):
                d=origin+timedelta(days=i)
                for h,actual in enumerate(history.get(d,())):
                    if actual is None:continue
                    dates,sums=groups[d.weekday(),h];end=bisect_left(dates,cutoff);pred={}
                    for k,w in windows.items():
                        start=bisect_left(dates,cutoff-w)
                        if end-start>=12:pred[k]=(sums[end]-sums[start])/(end-start)
                    if len(pred)==len(windows):
                        for k,p in pred.items():metrics[str(origin.year)][k].append(abs(p-actual))
        origin+=timedelta(days=7)
    selected=min(windows,key=lambda k:mean(metrics["2022"][k]))
    return {"source":m["source"],"source_url":m["source_url"],"manifest_sha256":sha,"historical_only":True,
            "reported_rows":sum(x["reported_rows"] for x in m["years"].values()),
            "observed_hour_bins":sum(x["observed_hour_bins"] for x in m["years"].values()),
            "years":sorted(m["years"]),"selection":"2022","holdouts":["2023","2024"],"selected":selected,
            "mae":{y:{k:round(mean(v),4) for k,v in a.items()} for y,a in metrics.items()},
            "scored_hours":{y:len(a["180d"]) for y,a in metrics.items()},
            "limitations":["21-day simulated reporting lag; historical publication vintages unavailable","Provider legacy records, not NIBRS successor; no live forecast or model promotion"]}


if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("responses",type=Path);p.add_argument("--as-of",required=True)
    a=p.parse_args();now=datetime.fromisoformat(a.as_of)
    print(json.dumps({"schema":1,"public_audit":public_audit(a.responses,now),"los_angeles":la_benchmark()},indent=2,sort_keys=True,allow_nan=False))
