# Person A Handoff

## Status: use the model, not the fallback

The backtest verdict changed. An earlier version of this file said to use a
fixed 30 / 70 / 130-day fallback if the model failed validation. **It did not
fail.** Re-scored on CRPS rather than point MAE, the model beats all three
baselines on both closure start and duration, and is the only method producing
calibrated intervals.

**Use `data/curated/winters.parquet`. Do not use the 30 / 70 / 130 fallback.**

Full reasoning and caveats are in `model/validation_report.json` under
`method`, `verdict` and `caveats`.

### How the model is built

| Component | Method | Backtest result |
| --- | --- | --- |
| Closure **start** | Fitted kernel model on observed offsets, recency-weighted | CRPS 13.0 vs 19.2 best baseline; coverage 0.80 |
| Closure **duration** | Empirical resampling of the five sourced winters, 10-day jitter | CRPS 26.5 vs 31.2 best baseline; coverage 0.80 |

The duration half is resampled rather than forecast because the fitted
duration model showed no skill — coverage stayed at 0.60 however far the
intervals were widened, and it missed in both directions. Swapping it for
resampling improved CRPS from 33.3 to 26.5 and fixed the calibration.

Durations are physically bounded at 20–200 days. Before this, the unbounded
kernel was generating closures of up to 366 days, which cannot happen — and
those scenarios would have landed squarely in the optimiser's worst-tenth
calculation.

## Person B — demand, simulator and cost

- Sampled winters: `pd.read_parquet("data/curated/winters.parquet")` — 10,000
  rows, contract 1. Mean duration 98 days, p10 65, p90 161.
- Centres: `pd.read_parquet("data/curated/centres.parquet")` — **404 rows,
  contract 2**, validated against `contracts/schemas.Centre`. Columns match the
  schema exactly. Provenance per centre is in `centres_provenance.csv`; the
  older 12-row `starter_centres.parquet` is superseded.
- High-reach centres: `data/raw/high_reaches_manual.csv` — **31 real Ladakh
  centres** with names, altitudes, ration card counts and the three published
  walk times. Published and derived values are in separate columns; check
  `souls_basis` and `access_basis` before using a figure.
- Contract reference: `contracts/schemas.py`, `contracts/*.schema.json`.

Two small drifts to watch: `scenario_id` starts at 1 here and the schema
requires it to be positive; `altitude_m` is a float in the data.

## Person C — scale, search and comparison

- Scenarios: `pd.read_parquet("data/curated/winters.parquet")`, weight column
  is 1/10000 per row.
- Verdict: `json.load(open("model/validation_report.json"))["verdict"]` — now
  PROCEED. The fallback branch in your code can be removed.
- Durations are bounded at 20–200 days by design. If you see scenarios piling
  at a bound, that is the physical cap, not a bug.

## Person D — interface

- Contracts: `contracts/sampled_winter.schema.json`,
  `contracts/centre.schema.json` for generated types.
- Validation view: `model/validation_report.json` carries per-winter
  prediction-vs-actual, the three baselines, and the caveats list. The
  `caveats` array is written to be displayed verbatim.
- Centres: `data/curated/centres.parquet` — 404 rows with real block and
  circle names, 31 of them named centres carrying published figures. Join
  `centres_provenance.csv` on `centre_id` to show which rows are sourced and
  which are synthesised; `centres.metadata.json` lists both lists in full and
  is written to be displayed.

## The centre table

404 rows. Per-centre beneficiary data is published nowhere — NFSA gives UT
totals only, the AePDS portal needs form posts, and no FPS list exists for
Ladakh the way it does for Kashmir division. So the table is built
structurally, and `centres.metadata.json` records exactly what is sourced and
what is not.

**Sourced:** 404 centres split 191 Kargil / 213 Leh; district totals of 27,001
cards and 1,24,574 souls in Kargil and 25,584 / 1,02,083 in Leh; Kargil's
AAY/PHH/NPHH card split; Kargil's nine blocks with 2011 populations; Leh's
nine circles by name; 26 pony sale outlets; 34 snowbound centres, 25 in Kargil
and 9 in Leh; and 31 named high-reach centres with real altitudes, card counts
and three published walk times.

**Synthesised:** names of the other 373 centres, allocation of cards within a
block, storage capacity, road distance, coordinates, Leh's split of centres
across circles, and Leh's category split borrowed from Kargil's ratio.

Reconciliation: card totals land within 4 of the published figures, and the
access classes match the sourced counts — 26 walk-in, 51 track, 327 road.
Access weights span 1.0 to 7.0, the top being Sku/Markha/Hankar at 24 hours'
walk from Chiling.

## The closure model changed

The record went from 5 winters to 8. That changed the right answer.

Durations are 117, 164, 95, 75, 73, 68, 34, 33 days - a steep, near-monotone
decline. It is not weather: BRO attributes it to better snow-clearance
capability and cleared the pass in 15 days in 2024-25.

Leave-one-winter-out, duration:

| Method | CRPS | 80% coverage |
|---|---|---|
| Resampling observed winters (what A built) | 29.4 | 0.75 |
| Persistence (last winter repeats) | 24.5 | 0.00 |
| **Log-linear trend on closure year (now)** | **14.7** | **0.75** |

Recency weighting was tried first and made it worse - a short half-life misses
the long early winters badly. The trend is 52% better than resampling and 42%
better than persistence, and unlike persistence it yields a distribution,
which the CVaR objective needs.

Start date is unchanged and still wins outright: CRPS 23.7 against 37.5 for
every baseline.

**What this means for stocking.** Sampled durations now have a median of 35
days against the old model's 98, with a p90 of 54 and nothing at the 200-day
cap. Plans sized on the old model will be heavily overstocked.

**What the sample size supports.** The model is significantly better than the
official calendar and the long-run mean on duration (t = -3.4) and than
persistence on start date (t = -6.5). Its duration edge over persistence is
real on average but not significant at n=8. The `significance` block in
`validation_report.json` reports all six comparisons, and `caveats` is written
for D to display verbatim.

## Still outstanding

1. **Run the DGRE backfill.** `ingest/fetch_dgre_avalanche.py` is written and
   its parser is unit-tested against three real bulletin layouts, but
   `drdo.gov.in` is unreachable from the sandbox it was written in. Run
   `python ingest/fetch_dgre_avalanche.py --start 2017-11-01 --end 2025-05-31`
   anywhere with egress. One bulletin is hand-verified in
   `data/raw/dgre_avalanche.csv` as a seed.
2. **Point S3 at a real bucket.** `WSR_S3_BUCKET=<bucket> python
   ingest/upload_to_s3.py`. `--dry-run` lists all 12 artifacts without
   touching AWS. The weather parquet was missing from the plan and is now in
   it - without it the bucket could not refit the model.
3. **The five News18 winters** (2017-18 to 2021-22) still rest on one article
   for their exact dates. Only 2021-22's duration is independently confirmed.

Two things were chased and do not exist; see `DATA_SOURCES.md` for what was
tried. **AePDS offtake** is blocked on every route found, and demand falls back
to NFSA statutory entitlements, which is the right basis for prepositioning
anyway. **Leh's AAY/PHH/NPHH split** is not published at all, so Kargil's ratio
is applied to Leh - the weakest number in the centre table, and it feeds the
demand formula directly.
