"""Independent prospective eligibility audit, not automatic model promotion."""
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from math import isfinite
from statistics import mean
from zoneinfo import ZoneInfo

MIN_DAYS = 28
BLOCK_DAYS = 14
MIN_GAIN = .05


def valid_vector(values):
    return isinstance(values,list) and len(values)==24 and all(type(v) in (int,float) and isfinite(v) and v>=0 for v in values)


def timestamp(value):
    t=datetime.fromisoformat(value)
    if t.tzinfo is None: raise ValueError("naive timestamp")
    return t


def review(rows, model, selected, zone, lag, now):
    """Two disjoint 14-day blocks of paired, mature, timely citywide forecasts.
    Only the exact issued model/candidate combination qualifies. Duplicate
    targets are excluded entirely. No unknown observations or reconstructed
    baseline. Provider revisions remain possible; human review required.
    """
    z=ZoneInfo(zone)
    if now.tzinfo is None or type(lag)!=int or lag<0:raise ValueError("invalid scoring context")
    if not model or not selected:
        return {"state":"insufficient_evidence","complete_days":0,"required_days":MIN_DAYS,"automatic_promotion":False}
    dates=Counter(r.get("day") for r in rows if isinstance(r,dict) and isinstance(r.get("day"),str))
    reasons=Counter(); matched=[]
    for r in rows:
        try:
            if r.get("model")!=model or r.get("selected")!=selected:
                reasons["different_model"]+=1;continue
            d=date.fromisoformat(r["day"])
            start=datetime.combine(d,datetime.min.time(),z)
            end=datetime.combine(d+timedelta(days=1),datetime.min.time(),z)
            mature=datetime.combine(d+timedelta(days=lag+1),datetime.min.time(),z)
            if dates[r["day"]]!=1: reasons["duplicate_target"]+=1;continue
            if end.astimezone(timezone.utc)-start.astimezone(timezone.utc)!=timedelta(days=1):
                reasons["dst_day"]+=1;continue
            if timestamp(r["issued_at"])>=start: reasons["late_issue"]+=1;continue
            if now<mature: reasons["awaiting_reporting_lag"]+=1;continue
            if r.get("observed_complete") is not True: reasons["unreconciled_observation"]+=1;continue
            observed_at=timestamp(r["observed_at"])
            if not mature<=observed_at<=now: reasons["invalid_observation_time"]+=1;continue
            p,a,b=(r.get(k) for k in ("expected","observed","baseline"))
            if not all(map(valid_vector,(p,a,b))): reasons["missing_paired_vector"]+=1;continue
            matched.append((d,mean(abs(x-y) for x,y in zip(p,a)),mean(abs(x-y) for x,y in zip(b,a))))
        except (ValueError,TypeError,KeyError,AttributeError):
            reasons["invalid_record"]+=1
    matched.sort()
    result={"state":"insufficient_evidence","complete_days":len(matched),"required_days":MIN_DAYS,
            "model":model,"selected":selected,"exclusions":dict(reasons),"automatic_promotion":False}
    if len(matched)<MIN_DAYS:return result
    blocks=[]
    for block in (matched[-MIN_DAYS:-BLOCK_DAYS],matched[-BLOCK_DAYS:]):
        model_mae=mean(r[1] for r in block); baseline=mean(r[2] for r in block)
        blocks.append({"first":block[0][0].isoformat(),"last":block[-1][0].isoformat(),
                       "days":len(block),"model_mae":round(model_mae,4),"baseline_mae":round(baseline,4),
                       "gain_pct":round(100*(baseline-model_mae)/baseline,2) if baseline>0 else None,
                       "passes":baseline>0 and model_mae<=baseline*(1-MIN_GAIN)})
    result["blocks"]=blocks
    result["state"]="eligible_for_human_review" if all(b["passes"] for b in blocks) else "not_improved_in_both_blocks"
    return result
