# Phase 29: source health, prospective evidence and Los Angeles history

## Production diagnostic (2026-12-27 UTC)

Read-only requests to the public Cloudflare endpoints returned saved data; the scheduled receipt at 03:08 UTC reported Chicago, SF and global saved and verified. This receipt confirms publication, not source freshness or forecast accuracy. No credentials or private D1 records were accessed. The compact diagnostic in `data/phase29-validation.json` records the hashes of the six public aggregate responses. It is a point-in-time snapshot, not a live operational status.

Independent public provider queries during this check:

| Official endpoint | Query | Latest source wall-clock timestamp |
| --- | --- | --- |
| https://data.cityofchicago.org/resource/ijzp-q8t2.json | max(date) | 2026-12-18 00:00 |
| https://data.sf.gov/resource/wg3w-h783.json | max(incident_datetime) | 2026-12-23 23:19 |
| https://data.sf.gov/resource/gnap-fj3t.json | max(dispatch_datetime) | 2026-12-26 19:31 |

Chicago's saved last complete training hour is December 17 23:00; the source's latest occurrence timestamp is December 18, so the apparent delay is at least partly upstream. A maximum occurrence time is not a guarantee of publication completeness. SF dispatch is a different record stream from incident reports and is not the crime actual. Six citywide hourly sources were available; Boston and NYC remained unavailable, with original generic failure reasons. New refreshes expose a sanitized failure stage/class and attempt timestamp to distinguish provider/reconciliation failure from model/issuance errors; no request URLs, secrets or raw records are logged. Toronto's official batch source is older.

The public Chicago pilot had 191 distinct issued target hours and **zero** published comparisons at the audit. SF had 30 matched comparisons; recalculation yielded calendar MAE 2.857 and dispatch MAE 2.819. These are provisional public values; the public comparison view is not a complete immutable issuance archive. No claim of independently authenticated D1 rows. All eight global citywide ledgers had zero complete matched prospective days. The source publication lag means new issues must wait for reconciled outcomes. Zero evidence is not zero incidents.

## Scoring and model review

- Chicago refresh excludes late, missing-timestamp and ambiguous-hour issues from prospective scoring and calibration; comparison waits until the target hour ended plus seven days, and remains conditional on the available official count window. The pure two-argument verification helper remains compatible with offline test/replay callers.
- In global city-hour fitting, incomplete timestamp days are excluded from training. The independent retrospective holdout must improve upon the mean reference by at least 5% to use the selected candidate; otherwise use the reference for **new** issues and retain the research candidate's holdout result. This is not validation against production forecasts.
- The strict prospective gate additionally requires the exact issued model/candidate identity, aware issuance time preceding the target, valid observed time after the reporting lag and before the audit, complete vectors, frozen baseline, no duplicate dates, and regular 24-hour days. At least 28 paired complete days split into two disjoint chronological 14-day blocks must each show >=5% MAE gain. Eligibility is for human review, never automatic promotion. Days need not be consecutive; report bounds explicitly. No confidence/significance claim, and no claim of individual crime prediction or safety.
- The existing immutable archives and refresh schedule are retained. No D1 schema change or history deletion.

## Los Angeles archive

Official LAPD legacy dataset `2nrs-mtv8`: 2020–2024, local occurrence time by hour, 1,004,894 provider rows, 43,773 observed hour bins. Annual grouped row totals reconciled to independent before/after queries; 75 missing bins remain blank (2024). Archived source is frozen after the NIBRS transition; it is not operational/live and does not provide precise event times. The sharp volume reduction in 2024 is a reason to avoid claiming comparative crime risk or assuming stable reporting.

Reproduce historical collection explicitly (network required, no D1 write):

```sh
python -m backend.los_angeles_history
```

Reproduce the retrospective report from the SHA-verified compressed archive:

```sh
python -c 'from backend.phase29_audit import la_benchmark; import json; print(json.dumps(la_benchmark(),indent=2))'
```

Weekly fixed 168-wall-clock-hour schedules, simulated 21-day embargo, matched available bins (missing never imputed), trailing 180/365/730-day same-weekday/hour averages with at least 12 observed training bins per group. Select on 2022, lock window for two separate calendar-year holdouts in 2023 and 2024. Near the initial archive boundary the longest lookback is limited to available history. The 365-day candidate loses to 180-day reference in both years. Publication vintages are unavailable, so retrospective only. The dataset is distinct from Chicago and is not appended to the Phase 28 annual manifest.

The new read-only dashboard panel includes the committed audit, the LA historical comparison, and a button to read current saved citywide review states. No new background work or authentication changes. Local targeted tests and frontend build are the release gate; live verification happens only after owner-approved deployment.
