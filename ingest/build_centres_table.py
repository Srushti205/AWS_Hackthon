"""Build the 404-centre table (contract 2) from published Ladakh figures.

WHAT IS REAL AND WHAT IS NOT
----------------------------
Per-centre beneficiary data is not published anywhere. NFSA gives UT totals
only; the AePDS portal needs form posts and is not scrapeable; no FPS list
PDF exists for Ladakh the way it does for Kashmir division.

So this table is built structurally: every total, every administrative unit
and every access count below is sourced, and only the allocation of
beneficiaries to individual unnamed centres within a block is synthesised.

REAL (sourced, see SOURCES below):
  - 404 sale centres; 191 Kargil + 213 Leh
  - District beneficiaries: Kargil 27,001 cards / 1,24,574 souls
                            Leh    25,584 cards / 1,02,083 souls
  - Kargil category split: AAY 4,120 / PHH 13,206 / NPHH 9,092 cards
  - Kargil's 9 blocks and their 2011 populations
  - Leh's 9 circles by name
  - 26 pony sale outlets across the UT (reachable only by pack animal)
  - 34 far-flung centres cut off by snow: 9 in Leh, 25 in Kargil
  - 31 named high-reach centres with real altitudes, card counts and
    the three published walk times (data/raw/high_reaches_manual.csv)

SYNTHESISED (flagged per row in `data_basis`):
  - Names of the 373 centres that are not on the high-reach list
  - Allocation of a block's cards and souls across its centres
  - Storage capacity, road distance, and coordinates (block centroid + jitter)
  - Leh's within-district distribution of centres across its 9 circles,
    which is not published; allocated by centre count, not population

SOURCES
  ladakh.gov.in/food-civil-supplies  - 404 centres, district totals
  kargil.nic.in/?p=28382             - Kargil AAY/PHH/NPHH split
  kargil.nic.in/demography, ?p=2746  - Kargil block populations
  ladakh.gov.in/?p=12705             - 193/213 split, 9+25 snowbound centres
  reachladakh.com/news/expert-talk/winter-stock - Leh's 9 circles
  cdnbbsr.s3waas.gov.in .../2022091460.pdf - 191 outlets, 26 pony outlets
  fcscakashmir.jk.gov.in/High Reaches.pdf - the 31 named centres
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
HIGH_REACHES = ROOT / "data" / "raw" / "high_reaches_manual.csv"
OUT_DIR = ROOT / "data" / "curated"

SEED = 2026

# --- sourced totals -------------------------------------------------------

N_CENTRES_KARGIL = 191
N_CENTRES_LEH = 213          # 191 + 213 = 404, the published UT total

DISTRICT = {
    "Kargil": {"cards": 27001, "souls": 124574},
    "Leh": {"cards": 25584, "souls": 102083},
}

# Kargil category split, kargil.nic.in. Applied to Leh as well: Leh's own
# split is not published, flagged in the metadata.
CATEGORY_CARD_SHARE = {"aay": 4120, "phh": 13206, "npnh": 9092}

# Kargil blocks with 2011 census population. Shargole is the residual:
# the published block table totals 140,802 and the eight named blocks
# sum to 129,074.
KARGIL_BLOCKS = {
    "Kargil": (41512, 34.5539, 76.1349),
    "Drass": (21988, 34.4269, 75.7544),
    "Sankoo": (17735, 34.2672, 76.0018),
    "G.M. Pore": (12754, 34.4500, 76.2500),
    "Shargole": (11728, 34.4500, 76.4000),
    "Zanskar": (11653, 33.4667, 76.8833),
    "Shakar-Chiktan": (11233, 34.5500, 76.5500),
    "Tai-Suru": (10059, 34.1000, 76.0500),
    "Lungnak": (2140, 33.3000, 77.0000),
}

# Leh's 9 circles. Populations per circle are not published, so centres are
# split evenly and beneficiaries follow centre count.
LEH_CIRCLES = {
    "Leh": (34.1526, 77.5771),
    "Chuchot": (34.0800, 77.6000),
    "Kharu": (33.9333, 77.7500),
    "Nyoma": (33.1833, 78.6500),
    "Durbuk": (34.0333, 78.2333),
    "Diskit": (34.5400, 77.5600),
    "Panamik": (34.7833, 77.5333),
    "Saspol": (34.2167, 77.1500),
    "Khaltse": (34.3167, 76.9167),
}

# Access, all sourced.
N_PONY_OUTLETS = 26              # reachable only by pack animal -> walk_in
N_SNOWBOUND_KARGIL = 25          # cut off by snow -> at least track
N_SNOWBOUND_LEH = 9

# Walk hours for pony outlets with no published time. The three published
# values are 3, 3 and 24 hours; this is the assumed middle of that range for
# the rest. Flagged per row.
ASSUMED_PONY_WALK_HOURS = 6.0

DEPOT = {"Kargil": "FCS-KARGIL", "Leh": "FCS-LEH"}

# The high-reach list names circles that do not match the FCS&CA block and
# circle names one for one. Mapping them keeps each named centre in its real
# administrative unit instead of being folded into an arbitrary one.
CIRCLE_ALIAS = {
    "Chiktan": "Shakar-Chiktan",   # Chiktan sits inside the Shakar-Chiktan block
    "Batalik": "Kargil",           # Batalik sector, administered from Kargil
    "Nubra": "Diskit",             # Diskit is the Nubra valley circle
    "Khaltsi": "Khaltse",          # spelling variant
}


def _slug(text: str, length: int = 3) -> str:
    return "".join(c for c in text.upper() if c.isalnum())[:length]


def _unique_slugs(names: list[str]) -> dict[str, str]:
    """Map each unit name to a slug that is unique within its district.

    Three characters is not enough: Shargole and Shakar-Chiktan both reduce to
    SHA, and Khaltse and Kharu both to KHA. A collision there is not cosmetic -
    the centre_id is the key every downstream dict is built on, so two units
    sharing a slug silently collapses 38 centres out of the engine entirely.
    This lengthens the slug until the whole set is distinct, and gives up with
    a numeric suffix rather than returning anything ambiguous.
    """
    for length in range(3, 13):
        slugs = {name: _slug(name, length) for name in names}
        if len(set(slugs.values())) == len(names):
            return slugs
    return {name: f"{_slug(name, 3)}{i:02d}" for i, name in enumerate(names)}


def load_high_reaches() -> pd.DataFrame:
    hr = pd.read_csv(HIGH_REACHES)
    hr["souls_total"] = hr["souls"].fillna(hr["souls_estimated"])
    return hr


def _split_cards(cards: int) -> tuple[int, int, int]:
    """Split a card count into AAY / PHH / NPHH using the published shares."""
    total = sum(CATEGORY_CARD_SHARE.values())
    aay = round(cards * CATEGORY_CARD_SHARE["aay"] / total)
    phh = round(cards * CATEGORY_CARD_SHARE["phh"] / total)
    npnh = max(cards - aay - phh, 0)
    return int(aay), int(phh), int(npnh)


def build() -> pd.DataFrame:
    rng = np.random.default_rng(SEED)
    hr = load_high_reaches()
    rows: list[dict] = []

    # Kargil block centre allocation, proportional to population.
    pops = np.array([v[0] for v in KARGIL_BLOCKS.values()], dtype=float)
    share = pops / pops.sum()
    alloc = np.floor(share * N_CENTRES_KARGIL).astype(int)
    while alloc.sum() < N_CENTRES_KARGIL:          # give remainders to the
        alloc[np.argmax(share * N_CENTRES_KARGIL - alloc)] += 1  # largest gaps

    plan: list[tuple[str, str, int, float, float]] = []
    for (block, (_, lat, lon)), n in zip(KARGIL_BLOCKS.items(), alloc):
        plan.append(("Kargil", block, int(n), lat, lon))

    base, extra = divmod(N_CENTRES_LEH, len(LEH_CIRCLES))
    for i, (circle, (lat, lon)) in enumerate(LEH_CIRCLES.items()):
        plan.append(("Leh", circle, base + (1 if i < extra else 0), lat, lon))

    # Place the named high-reach centres into their blocks first.
    named: dict[tuple[str, str], list[pd.Series]] = {}
    for _, r in hr.iterrows():
        circle = r["circle"] if pd.notna(r["circle"]) else ""
        circle = CIRCLE_ALIAS.get(circle, circle)
        named.setdefault((r["district"], circle), []).append(r)

    slug_by_unit: dict[str, str] = {}
    for district in ("Kargil", "Leh"):
        units = [unit for d, unit, *_ in plan if d == district]
        slug_by_unit.update(
            {f"{district}|{unit}": slug for unit, slug in _unique_slugs(units).items()}
        )

    seq = 0
    for district, unit, n_centres, lat, lon in plan:
        pool = named.pop((district, unit), [])
        for i in range(n_centres):
            seq += 1
            real = pool[i] if i < len(pool) else None
            cid = f"{district[:3].upper()}-{slug_by_unit[f'{district}|{unit}']}-{i + 1:03d}"
            rows.append(
                {
                    "centre_id": cid,
                    "name": real["centre_name"] if real is not None else f"{unit} SC {i + 1:03d}",
                    "district": district,
                    "circle": unit,
                    "lat": round(lat + rng.normal(0, 0.12), 4),
                    "lon": round(lon + rng.normal(0, 0.12), 4),
                    "altitude_m": float(real["altitude_m"]) if real is not None
                    else round(float(rng.uniform(2900, 4300)), 1),
                    "_cards_real": int(real["ration_cards"]) if real is not None else None,
                    "_walk_real": float(real["walk_hours"]) if real is not None
                    and pd.notna(real["walk_hours"]) else None,
                    "_is_named": real is not None,
                    "road_distance_km": round(float(rng.uniform(8, 210)), 1),
                    "depot": DEPOT[district],
                }
            )

    # Any named centre whose circle did not match a block keeps its data by
    # being folded into the district's largest unit rather than dropped.
    leftovers = [r for rs in named.values() for r in rs]
    for r in leftovers:
        for row in rows:
            if row["district"] == r["district"] and not row["_is_named"]:
                row.update(
                    name=r["centre_name"],
                    altitude_m=float(r["altitude_m"]),
                    _cards_real=int(r["ration_cards"]),
                    _walk_real=float(r["walk_hours"]) if pd.notna(r["walk_hours"]) else None,
                    _is_named=True,
                )
                break

    df = pd.DataFrame(rows)

    # --- beneficiaries ----------------------------------------------------
    for district, totals in DISTRICT.items():
        mask = df["district"] == district
        real_cards = df.loc[mask, "_cards_real"]
        known = real_cards.fillna(0).sum()
        remaining_cards = totals["cards"] - known
        n_unknown = int(real_cards.isna().sum())
        per = max(remaining_cards / n_unknown, 1) if n_unknown else 0
        weights = rng.lognormal(0, 0.45, n_unknown)
        weights = weights / weights.sum() * remaining_cards
        df.loc[mask & df["_cards_real"].isna(), "_cards_real"] = np.maximum(
            np.round(weights), 1
        )
        souls_per_card = totals["souls"] / totals["cards"]
        df.loc[mask, "_souls"] = (df.loc[mask, "_cards_real"] * souls_per_card).round()

    splits = df["_cards_real"].astype(int).map(_split_cards)
    df["cards_aay"] = [s[0] for s in splits]
    phh_cards = np.array([s[1] for s in splits])
    npnh_cards = np.array([s[2] for s in splits])
    souls_per_card = df["_souls"] / df["_cards_real"]
    df["souls_phh"] = np.round(phh_cards * souls_per_card).astype(int)
    df["souls_npnh"] = np.round(npnh_cards * souls_per_card).astype(int)
    df["households"] = df["_cards_real"].astype(int)

    # --- access -----------------------------------------------------------
    df["walk_hours"] = df["_walk_real"].fillna(0.0)
    df["access_class"] = "road"

    # Published walk times first, then pony outlets up to the sourced count,
    # chosen by altitude as the best available proxy for remoteness.
    df.loc[df["walk_hours"] > 0, "access_class"] = "walk_in"
    need_pony = N_PONY_OUTLETS - int((df["access_class"] == "walk_in").sum())
    pony_pool = df[(df["access_class"] == "road")].nlargest(need_pony, "altitude_m").index
    df.loc[pony_pool, "access_class"] = "walk_in"
    df.loc[pony_pool, "walk_hours"] = ASSUMED_PONY_WALK_HOURS

    # Snowbound centres that are not already walk_in become track.
    for district, n in (("Kargil", N_SNOWBOUND_KARGIL), ("Leh", N_SNOWBOUND_LEH)):
        pool = df[(df["district"] == district) & (df["access_class"] == "road")]
        df.loc[pool.nlargest(n, "altitude_m").index, "access_class"] = "track"

    # Every centre on the published high-reach list is remote by definition -
    # that is why it is on the list - so none of them stays classed as road.
    # This overlaps the snowbound set rather than adding to it: a centre can
    # be both high-reach and snow-cut-off, and the sourced counts are of two
    # different attributes, not two disjoint groups.
    df.loc[df["_is_named"] & (df["access_class"] == "road"), "access_class"] = "track"

    # --- storage ----------------------------------------------------------
    df["storage_capacity_mt"] = (
        df["_cards_real"].astype(float) * rng.uniform(0.9, 1.6, len(df))
    ).round(1).clip(lower=8.0)

    # Provenance in two forms. `data_source` uses the vocabulary that
    # ingest/verify_handoff.py checks and rides in the parquet, popped before
    # Contract 2 validation. `data_basis` is the human-readable version and
    # stays in the CSV and the sidecar, for D to display.
    df["data_source"] = np.where(
        df["_is_named"], "high_reaches_pdf", "entitlement_fallback"
    )
    df["data_basis"] = np.where(
        df["_is_named"], "named high-reach centre, published figures",
        "synthesised within sourced block and district totals",
    )

    cols = [
        "centre_id", "name", "district", "circle", "lat", "lon", "altitude_m",
        "souls_phh", "cards_aay", "souls_npnh", "households",
        "road_distance_km", "walk_hours", "access_class",
        "storage_capacity_mt", "depot", "data_source", "data_basis",
    ]
    out = df[cols].sort_values("centre_id").reset_index(drop=True)
    duplicates = out["centre_id"].duplicated().sum()
    if duplicates:
        raise AssertionError(
            f"{duplicates} duplicate centre_id values; downstream dicts are keyed "
            "on this, so the table must not ship"
        )
    return out


def main() -> None:
    df = build()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Full table with provenance for humans; contract-clean copy for code.
    # The Centre schema sets extra="forbid", so data_basis cannot ride along
    # in the file that B, C and D validate against.
    df.to_csv(OUT_DIR / "centres.csv", index=False)
    contract_cols = [c for c in df.columns if c != "data_basis"]
    df[contract_cols].to_parquet(OUT_DIR / "centres.parquet", index=False)
    df[["centre_id", "data_source", "data_basis"]].to_csv(
        OUT_DIR / "centres_provenance.csv", index=False
    )

    meta = {
        "rows": len(df),
        "sourced": {
            "total_centres": 404,
            "kargil_centres": N_CENTRES_KARGIL,
            "leh_centres": N_CENTRES_LEH,
            "district_totals": DISTRICT,
            "kargil_category_card_split": CATEGORY_CARD_SHARE,
            "pony_sale_outlets": N_PONY_OUTLETS,
            "snowbound_centres": {"Kargil": N_SNOWBOUND_KARGIL, "Leh": N_SNOWBOUND_LEH},
            "named_high_reach_centres": int((df["data_source"] == "high_reaches_pdf").sum()),
        },
        "synthesised": [
            "Names of centres not on the high-reach list",
            "Allocation of cards and souls to individual centres within a block",
            "Storage capacity, road distance, coordinates (block centroid plus jitter)",
            "Leh's split of centres across its 9 circles (not published)",
            "Leh's AAY/PHH/NPHH split, borrowed from Kargil's published ratio",
            f"Walk hours for pony outlets without a published time ({ASSUMED_PONY_WALK_HOURS}h)",
        ],
        "known_discrepancies": [
            "Centre counts wobble across sources: 191, 192 and 193 for Kargil; "
            "213 and 216 for Leh. 191 + 213 = 404 is used because it reconciles "
            "to the published UT total.",
            "District beneficiary totals differ between the 2022 departmental PDF "
            "(2,23,064 souls) and the current UT page (2,26,657). The latter is used.",
        ],
        "seed": SEED,
    }
    (OUT_DIR / "centres.metadata.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(f"Wrote {len(df)} centres to {OUT_DIR/'centres.csv'} and .parquet")


if __name__ == "__main__":
    main()
