"""Official City of Philadelphia citywide dispatch-time aggregates, historical only."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen
from zoneinfo import ZoneInfo
import json
try:
    from .global_history_archive import write_shard
    from .history_validation import rows, manifest
except ImportError:
    from global_history_archive import write_shard
    from history_validation import rows, manifest

URL="https://phl.carto.com/api/v2/sql"
DATASET="incidents_part1_part2"
YEARS=tuple(range(2020,2026))
ROOT=Path(__file__).resolve().parents[1]/"data/hourly-history"
ZONE=ZoneInfo("America/New_York")


def query(sql):
    with urlopen(URL+"?"+urlencode({"q":sql}),timeout=90) as response:
        raw=response.read(2_000_001)
    if len(raw)>2_000_000:raise ValueError("response too large")
    result=json.loads(raw)
    if result.get("error") or not isinstance(result.get("rows"),list) or result.get("total_rows")!=len(result["rows"]):
        raise ValueError("incomplete provider response")
    return result["rows"]


def collect(year,fetch=query):
    if year not in YEARS:raise ValueError("unsupported year")
    start,end=date(year,1,1),date(year+1,1,1)
    def utc(d):return datetime.combine(d,datetime.min.time(),ZONE).astimezone(timezone.utc).isoformat()
    where=f"dispatch_date_time >= '{utc(start)}' AND dispatch_date_time < '{utc(end)}'"
    def count():
        values=fetch(f"SELECT count(*) AS n FROM {DATASET} WHERE {where}")
        if len(values)!=1 or type(values[0]["n"])!=int or values[0]["n"]<=0:raise ValueError("missing count")
        return values[0]["n"]
    before=count()
    stamp="dispatch_date_time AT TIME ZONE 'America/New_York'"
    data=fetch(f"SELECT date_trunc('day',{stamp})::date::text AS day,extract(hour from {stamp})::integer AS hr,count(*) AS n FROM {DATASET} WHERE {where} GROUP BY 1,2 ORDER BY 1,2")
    if not 0<len(data)<10000:raise ValueError("invalid grouped response")
    bins={}
    for r in data:
        d=date.fromisoformat(r["day"]);h=r["hr"];n=r["n"]
        if not start<=d<end or type(h)!=int or not 0<=h<24 or type(n)!=int or n<=0 or (d,h) in bins:
            raise ValueError("invalid or duplicated bin")
        bins[d,h]=n
    if sum(bins.values())!=before or count()!=before:raise ValueError("grouped counts do not reconcile")
    output=[]
    for i in range((end-start).days):
        d=start+timedelta(days=i)
        output.append([d.isoformat(),*[bins.get((d,h),"") for h in range(24)]])
    return output,{"reported_rows":before,"observed_hour_bins":len(bins),"missing_hour_bins":24*len(output)-len(bins)}


def build(out=ROOT,fetch=query):
    out=Path(out);out.mkdir(parents=True,exist_ok=True)
    with ThreadPoolExecutor(max_workers=3) as pool:results=list(pool.map(lambda y:collect(y,fetch),YEARS))
    files=[];years={}
    for year,(data,details) in zip(YEARS,results):
        files.append(write_shard(out,f"philadelphia-{year}.csv.gz",["local_date",*map(str,range(24))],data));years[str(year)]=details
    m={"schema":1,"source":"City of Philadelphia Police incidents, Parts I and II","source_url":URL,"dataset":DATASET,"unit":"provider incident records by dispatch time, not occurrence time","timezone":str(ZONE),"status":"historical_only","retrieved_at":datetime.now(timezone.utc).isoformat(),"years":years,"files":files,"limitations":["Dispatch timestamps do not identify when an offence happened.","Missing bins remain unknown; DST repeated wall hours are aggregated."]}
    (out/"philadelphia-manifest.json").write_text(json.dumps(m,indent=2,sort_keys=True)+"\n");return m


def benchmark(root=ROOT):
    from collections import defaultdict
    from bisect import bisect_left
    from statistics import mean
    root=Path(root);m,sha=manifest(root/"philadelphia-manifest.json")
    hist={};groups=defaultdict(lambda:([],[0]))
    for f in m["files"]:
        head,data=rows(root,f);year=f["file"].split("-")[-1][:4]
        if head!=["local_date",*map(str,range(24))]:raise ValueError("invalid header")
        n=bins=0
        for r in data:
            d=date.fromisoformat(r[0]);v=tuple(int(x) if x else None for x in r[1:])
            if d in hist or str(d.year)!=year or any(x is not None and x<=0 for x in v):raise ValueError("invalid archive")
            hist[d]=v;n+=sum(x or 0 for x in v);bins+=sum(x is not None for x in v)
        if n!=m["years"][year]["reported_rows"] or bins!=m["years"][year]["observed_hour_bins"]:raise ValueError("archive mismatch")
    for d,vs in sorted(hist.items()):
        for h,v in enumerate(vs):
            if v is not None:
                ds,sums=groups[d.weekday(),h];ds.append(d.toordinal());sums.append(sums[-1]+v)
    windows={"180d":180,"365d":365,"730d":730}
    metrics={str(y):{k:[] for k in windows} for y in (2022,2023,2024,2025)}
    origin=date(2022,2,7) # enough history for the full longest lookback
    while origin+timedelta(days=6)<=date(2025,12,31):
        if origin.year==(origin+timedelta(days=6)).year:
            cutoff=(origin-timedelta(days=21)).toordinal()
            for i in range(7):
                d=origin+timedelta(days=i)
                for h,a in enumerate(hist.get(d,())):
                    if a is None:continue
                    ds,sums=groups[d.weekday(),h];end=bisect_left(ds,cutoff);pred={}
                    for k,w in windows.items():
                        start=bisect_left(ds,cutoff-w)
                        if end-start>=12:pred[k]=(sums[end]-sums[start])/(end-start)
                    if len(pred)==len(windows):
                        for k,p in pred.items():metrics[str(origin.year)][k].append(abs(p-a))
        origin+=timedelta(days=7)
    choice=min(windows,key=lambda k:mean(metrics["2022"][k]))
    return {"schema":1,"source":m["source"],"source_url":m["source_url"],"unit":m["unit"],"manifest_sha256":sha,"historical_only":True,"years":sorted(m["years"]),"reported_rows":sum(x["reported_rows"] for x in m["years"].values()),"observed_hour_bins":sum(x["observed_hour_bins"] for x in m["years"].values()),"selection":"2022","holdouts":["2023","2024","2025"],"selected":choice,"mae":{y:{k:round(mean(v),4) for k,v in a.items()} for y,a in metrics.items()},"scored_hours":{y:len(a["180d"]) for y,a in metrics.items()},"limitations":["21-day simulated publication embargo; no historical publication vintages.","Dispatch counts only; not exact occurrence time or prospective evidence."]}


if __name__=="__main__":
    build();(ROOT/"philadelphia-validation.json").write_text(json.dumps(benchmark(),indent=2,sort_keys=True)+"\n")
