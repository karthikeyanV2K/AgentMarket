import json
import unittest
from datetime import date,datetime,timedelta,timezone
from pathlib import Path
from unittest.mock import patch

from backend.promotion_review import review
from backend.los_angeles_history import collect
from backend.phase29_audit import la_benchmark

ROOT=Path(__file__).resolve().parents[1]
NOW=datetime(2026,12,27,tzinfo=timezone.utc)


def ledger():
    out=[]
    for i in range(28):
        d=date(2026,9,1)+timedelta(days=i)
        out.append({"day":d.isoformat(),"model":"m","selected":"weekday","issued_at":(d-timedelta(days=1)).isoformat()+"T12:00:00+00:00",
                    "observed_at":(d+timedelta(days=17)).isoformat()+"T12:00:00+00:00",
                    "observed_complete":True,"expected":[9]*24,"observed":[10]*24,"baseline":[6]*24})
    return out


class Phase29Test(unittest.TestCase):
    def test_two_independent_blocks(self):
        r=review(ledger(),"m","weekday","America/Chicago",14,NOW)
        self.assertEqual(r["state"],"eligible_for_human_review")
        self.assertFalse(r["automatic_promotion"])
        self.assertEqual([b["days"] for b in r["blocks"]],[14,14])
        self.assertLess(r["blocks"][0]["last"],r["blocks"][1]["first"])
        rows=ledger()
        for row in rows[14:]:row["expected"]=[0]*24
        self.assertEqual(review(rows,"m","weekday","America/Chicago",14,NOW)["state"],"not_improved_in_both_blocks")

    def test_no_late_mixed_or_incomplete_evidence(self):
        for patching in ({"observed_complete":False},{"observed":[0]*23+[None]},{"baseline":None},{"model":"x"},
                         {"issued_at":"2026-09-01T13:00:00+00:00"},{"observed_at":"2026-09-01T00:00:00+00:00"}):
            rows=ledger();rows[0].update(patching)
            r=review(rows,"m","weekday","America/Chicago",14,NOW)
            self.assertEqual(r["complete_days"],27)
            self.assertEqual(r["state"],"insufficient_evidence")
        rows=ledger();rows.append(dict(rows[0]))
        self.assertEqual(review(rows,"m","weekday","America/Chicago",14,NOW)["complete_days"],27)

    def test_zero_baseline_never_promotes(self):
        rows=ledger()
        for row in rows:row["baseline"]=row["observed"]
        r=review(rows,"m","weekday","America/Chicago",14,NOW)
        self.assertEqual(r["state"],"not_improved_in_both_blocks")

    def test_lapd_archive_report_reproduces(self):
        committed=json.loads((ROOT/"data/phase29-validation.json").read_text())["los_angeles"]
        self.assertEqual(la_benchmark(),committed)
        self.assertEqual(committed["reported_rows"],1004894)
        self.assertEqual(committed["observed_hour_bins"],43773)
        self.assertTrue(committed["historical_only"])

    def test_la_reconciles_and_preserves_missing_bins(self):
        def fetch(params):
            return [{"n":"3"}] if "$group" not in params else [{"day":"2023-01-01T00:00:00","hr":"07","n":"3"}]
        rows,meta=collect(2023,fetch)
        self.assertEqual(rows[0][8],3);self.assertEqual(rows[0][1],"")
        self.assertEqual(meta["reported_rows"],3)
        def bogus(params):
            return [{"n":"4"}] if "$group" not in params else [{"day":"2023-01-01T00:00:00","hr":"07","n":"3"}]
        with self.assertRaisesRegex(ValueError,"totals differ"):collect(2023,bogus)

    def test_independent_holdout_gate_keeps_baseline(self):
        from backend.hourly_models import benchmark
        import numpy as np
        dates=[date(2026,1,1)+timedelta(days=i) for i in range(150)]
        calls=[]
        def predictor(train,targets,vector,candidates):
            self.assertLess(max(train),min(targets)-timedelta(days=15))
            calls.append(targets)
            # Weekday wins development but loses independent holdout.
            return {c:np.full((len(targets),24),1 if (c=="weekday" and len(calls)==1) or c=="mean" and len(calls)>1 else 2) for c in candidates}
        r=benchmark(dates,dates[-1]+timedelta(days=16),lambda d:[1]*24,14,predictor)
        self.assertEqual(r["research_candidate"],"weekday");self.assertEqual(r["selected"],"mean")
        self.assertEqual(r["retrospective_gate"],"baseline_retained")

    def test_chicago_prospective_excludes_late_legacy_and_immature(self):
        import pandas as pd
        from backend.hourly import verify
        target=pd.Timestamp("2026-09-01T10:00:00")
        from backend.hourly import DISTRICTS
        counts=pd.DataFrame([[1]*22],index=[target],columns=DISTRICTS)
        row={"target_hour":str(target),"status":"pending","expected_incidents":22,"districts":dict.fromkeys(DISTRICTS,1)}
        now=pd.Timestamp("2026-09-10T00:00:00Z")
        self.assertEqual(verify(row,counts,scored_at=now)["status"],"pending")
        row["issued_utc"]="2026-09-01T16:00:00Z"
        self.assertEqual(verify(row,counts,scored_at=now)["status"],"pending")
        row["issued_utc"]="2026-09-01T14:00:00Z"
        self.assertEqual(verify(row,counts,scored_at=pd.Timestamp("2026-09-02T00:00:00Z"))["status"],"pending")
        self.assertEqual(verify(row,counts,scored_at=now)["observed"],22)
