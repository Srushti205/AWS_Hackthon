# Data sources: what landed, what did not, and why

One row per source Person A was asked to land. "Status" is what is actually
in `data/` right now, not what was hoped for.

| Source | Status | Where it is |
|---|---|---|
| Zojila daily weather | **Landed.** 6,195 daily rows from 2010 via Open-Meteo | `data/curated/zojila_weather.parquet` |
| Zojila closure record | **Landed, 8 winters, 4 independently corroborated** | `data/curated/closures.csv` |
| High-reach centres | **Landed.** 31 named centres with published altitudes and card counts | `data/raw/high_reaches_manual.csv` |
| Centre table (404) | **Landed, structurally.** Real totals and units; allocation within a block synthesised | `data/curated/centres.parquet` + `centres_provenance.csv` |
| DGRE avalanche bulletins | **Partly landed.** Ingester written and unit-tested; one bulletin hand-verified | `data/raw/dgre_avalanche.csv`, `ingest/fetch_dgre_avalanche.py` |
| AePDS offtake | **Not landed.** Blocked, see below | — |
| Leh AAY/PHH/NPHH split | **Not published.** Searched and confirmed absent, see below | — |

## The closure record

Eight winters, up from the five A started with. Durations: 117, 164, 95, 75,
73, 68, 34, 33 days.

Three were added or resolved:

- **2022-23** — reopened 16 Mar 2023 after 68 days, reported by three
  independent outlets. `closed_date` is back-calculated from the reopening and
  the published duration, and is flagged as derived. India TV says 66 days
  rather than 68; the 68 figure has more independent support.
- **2023-24** — closure began 15 Feb 2024, reopened in a record 35 days.
  Corroborated by JKAC News and Daily Excelsior. A travel blog claims a 26 Jan
  closure and a mid-April opening; it contradicts both news sources and is not
  used.
- **2024-25** — 32 days ending 1 Apr 2025, from PIB and the Ministry of
  Defence, so this one is official rather than press. Snowfall ran 27 Feb to
  16 Mar and clearance 17-31 Mar. This resolves the old
  "Recent winter (year not provided)" row.

**2021-22 is now corroborated too**: the March 2023 reopening reports state
the pass was shut 68 days "as compared to 73 days last year", which confirms
A's 73-day figure from a different source.

Published durations and elapsed calendar days differ by a day in 2023-24 and
2024-25, because the published figure counts the first day inclusively. Both
are stored; `duration_days` is elapsed, matching A's original convention.

The five News18 winters (2017-18 to 2021-22) still rest on that one article
for their exact dates. Only 2021-22's duration is independently confirmed.

## Why the duration model changed

The eight-winter record shows a steep, near-monotone decline that five winters
only hinted at. This is not weather. BRO attributes it to better snow-clearance
capability, and cleared the pass in 15 days in 2024-25.

Leave-one-winter-out said the old approach was no longer good enough:

| Duration method | CRPS | 80% coverage |
|---|---|---|
| Resampling observed winters (previous) | 29.4 | 0.75 |
| Persistence (last winter repeats) | 24.5 | 0.00 |
| **Log-linear trend on closure year (now)** | **14.7** | **0.75** |

Recency weighting was tried first and does not work: tightening the half-life
makes it worse, because a short half-life misses the long early winters badly.
The trend is 52% better than resampling and 42% better than persistence, and
unlike persistence it produces a distribution, which the CVaR objective needs.

Its central estimate is floored at 25 days, since the pass still has to be
cleared. The floor begins to bind from roughly 2027.

## AePDS offtake — blocked

Three routes were tried:

1. `aepds.nic.in` and `epos.nic.in/ladakh/...` — the portal is form-driven and
   returns nothing to an automated request. It also refuses robots.
2. `data.gov.in` — publishes state-level allocation and offtake only. No
   district or FPS granularity for Ladakh.
3. The India Data Portal CKAN datastore, which does advertise district-wise
   monthly rice and wheat — both its API endpoints returned client errors.

**Fallback, and why it is defensible:** demand is computed from NFSA statutory
entitlements, 35 kg per AAY household per month and 5 kg per PHH person. For a
prepositioning decision that is the right basis anyway — the obligation is to
stock the entitlement, not last year's uptake. Offtake would refine the
estimate by showing actual collection rates; it is not load-bearing.

## Leh's category split — does not exist

NFSA publishes state-level totals for Ladakh and no per-district category
breakdown. The UT page gives Leh's totals and says only that the cards fall
under "categories such as PHH, AAY, and NPHH". Kargil publishes its own split;
Leh does not.

So `centres.parquet` applies **Kargil's published ratio to Leh**. This is the
weakest number in the table and it feeds the demand formula directly, since
AAY is paid per household and PHH per person. If Leh's AAY share differs much
from Kargil's, Leh demand moves proportionally. Flagged in
`centres.metadata.json`.
