import json
from datetime import date, datetime, timezone
from pathlib import Path
from unittest.mock import patch
import pandas as pd
import pytest
from backend import global_hourly as g
from backend import philadelphia_history as phl
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"backend"))
import sf_live as sf

def test_boston_wall_time():
    assert g.boston_wall_time("2026-11-20 14:05:00+00", "14").hour==14
    assert g.boston_wall_time("2026-11-20T14:05:00",14).tzinfo is None
    for value,hour in [("2026-11-20T14:05:00+00:00",9),("2026-11-20T14:05:00-05:00",14)]:
        with pytest.raises(ValueError):g.boston_wall_time(value,hour)

def test_boston_aggregate():
    d=date(2026,11,20)
    rows=[{"OCCURRED_ON_DATE":f"{d} {h:02}:00:00+00","HOUR":str(h),"Lat":"42.3","Long":"-71.1"} for h in range(24)]
    _,hours,_,_,valid,geo,reconciled=g.aggregate("boston",rows,d,date(2026,11,21))
    assert valid==geo==24 and reconciled=={d} and hours[d][14]==1

def test_nyc_delayed_no_new_issuance():
    with patch.object(g,"newyork_latest",return_value=date(2026,9,30)),patch.object(g,"aggregate_partitions") as ingest:
        result=g.source("newyork",{},datetime(2026,12,28,12,tzinfo=timezone.utc))
        assert result["failure_stage"]=="provider_reporting_cutoff"
        assert result["provider_latest_date"]=="2026-09-30"
        assert "forecast" not in result
        ingest.assert_not_called()

def test_sf_history_delay_and_cache(tmp_path,monkeypatch):
    today=pd.Timestamp("2026-12-28")
    monkeypatch.setattr(sf,"STORE",tmp_path)
    def fetch(dataset,start):
        latest=today-(5 if dataset==sf.REPORTS else 1)*24*sf.H+23*sf.H
        return pd.Series(10,index=pd.date_range(start,latest,freq="h")),latest
    monkeypatch.setattr(sf,"hourly_counts",fetch)
    reports,closed=sf.history(today)
    assert reports.index[-1]==pd.Timestamp("2026-12-22T23:00")
    assert closed.index[-1]==pd.Timestamp("2026-12-26T23:00")
    assert sf._cached_history(json.loads((tmp_path/"history.json").read_text()),today) is not None
    (tmp_path/"history.json").unlink()
    def late(dataset,start):
        latest=today-15*24*sf.H
        return pd.Series(10,index=pd.date_range(start,latest,freq="h")),latest
    monkeypatch.setattr(sf,"hourly_counts",late)
    with pytest.raises(ValueError):sf.history(today)

def test_sf_daily_mismatch(monkeypatch):
    r=[dict(day="2026-12-20T00:00:00",hr="1",n="2",rows="2",keyed="2",latest="2026-12-20T01:05:00"),
       dict(day="2026-12-21T00:00:00",hr="1",n="1",rows="1",keyed="1",latest="2026-12-21T01:05:00")]
    replies=iter([r,[dict(day="2026-12-20T00:00:00",n="3")]])
    monkeypatch.setattr(sf,"fetch",lambda *a:json.dumps(next(replies)))
    with pytest.raises(ValueError,match="reconcile"):sf.hourly_counts(sf.REPORTS,pd.Timestamp("2026-12-20"))

def test_philadelphia_archive():
    assert phl.benchmark()==json.loads((phl.ROOT/"philadelphia-validation.json").read_text())
