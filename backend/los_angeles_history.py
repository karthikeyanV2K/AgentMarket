"""Bounded, reproducible LAPD historical aggregate (legacy UCR series only)."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen
import json
try:
    from .global_history_archive import write_shard
except ImportError:
    from global_history_archive import write_shard

URL = "https://data.lacity.org/resource/2nrs-mtv8.json"
YEARS = tuple(range(2020, 2025))
CAP = 10000
ROOT = Path(__file__).resolve().parents[1] / "data/hourly-history"


def request(params):
    with urlopen(URL + "?" + urlencode(params), timeout=90) as response:
        raw = response.read(2_000_001)
    if len(raw) > 2_000_000:
        raise ValueError("source response exceeds cap")
    return json.loads(raw)


def collect(year, fetch=request):
    if year not in YEARS:
        raise ValueError("unsupported legacy year")
    start, end = date(year, 1, 1), date(year+1, 1, 1)
    where = f"date_occ >= '{start}' AND date_occ < '{end}'"
    def total():
        r = fetch({"$select": "count(*) as n", "$where": where})
        if len(r)!=1 or int(r[0]["n"])<=0:
            raise ValueError("missing independent total")
        return int(r[0]["n"])
    before = total()
    # Provider stores a four-character local HHMM string; substring is 1-based.
    # Count only valid minute strings, reconcile against unfiltered total.
    rows = fetch({"$select":"date_trunc_ymd(date_occ) as day,substring(time_occ,1,2) as hr,count(*) as n",
                  "$where":where+" AND length(time_occ) = 4 AND substring(time_occ,3,2) between '00' and '59'",
                  "$group":"day,hr","$limit":CAP})
    if not isinstance(rows,list) or not 0<len(rows)<CAP:
        raise ValueError("empty/truncated hourly groups")
    bins = {}
    for row in rows:
        d = datetime.fromisoformat(row["day"])
        hr = row["hr"]; n = int(row["n"])
        if d.tzinfo or d.time()!=datetime.min.time() or not start<=d.date()<end or hr not in {f"{i:02d}" for i in range(24)} or n<=0:
            raise ValueError("invalid occurrence bin")
        key=(d.date(),int(hr))
        if key in bins: raise ValueError("duplicate hour")
        bins[key]=n
    if sum(bins.values()) != before or total()!=before:
        raise ValueError("hour totals differ from independent provider count")
    output=[]
    for i in range((end-start).days):
        d=start+timedelta(days=i)
        output.append([d.isoformat(),*[bins.get((d,h),"") for h in range(24)]])
    return output, {"reported_rows":before,"observed_hour_bins":len(bins),"missing_hour_bins":len(output)*24-len(bins)}


def build(out=ROOT, fetch=request):
    out=Path(out);out.mkdir(parents=True,exist_ok=True)
    with ThreadPoolExecutor(max_workers=3) as pool:
        results=list(pool.map(lambda y:collect(y,fetch),YEARS))
    files=[];years={}
    for year,(rows,meta) in zip(YEARS,results):
        shard=write_shard(out,f"los-angeles-{year}.csv.gz",["local_date",*map(str,range(24))],rows)
        files.append(shard);years[str(year)]=meta
    result={"schema":1,"source":"Los Angeles Police Department legacy crime records 2020–2024","source_url":URL,"timezone":"America/Los_Angeles","unit":"provider records by local occurrence hour","retrieved_at":datetime.now(timezone.utc).isoformat(),"status":"historical_only","years":years,"files":files,"limitations":["Legacy source frozen after NIBRS transition; no live forecast.","Missing bins remain unknown; local wall-clock DST bins and approximate occurrence times are not exact event times."]}
    (out/"los-angeles-manifest.json").write_text(json.dumps(result,indent=2,sort_keys=True)+"\n")
    return result

if __name__=="__main__":
    print(json.dumps(build(),indent=2))
