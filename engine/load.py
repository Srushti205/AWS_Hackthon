"""Load Person A's curated datasets into the engine's own dataclasses.

WHY A LOADER RATHER THAN READING PARQUET INLINE
-----------------------------------------------
The engine is deliberately ignorant of pandas and of where data comes from:
everything downstream takes `list[Centre]` and `list[Winter]`. That is what
lets the fixtures and the real data exercise exactly the same code path. This
module is the only place the two representations meet, so every mismatch
between A's contract and the engine's dataclasses is handled here, once, in
the open.

THE MISMATCHES, AND WHY EACH IS SAFE TO BRIDGE
----------------------------------------------
`altitude_m` is float64 in the curated table and `int` on Centre. Altitudes
are published to a tenth of a metre; nothing in the engine reads altitude, and
no decision turns on sub-metre precision, so rounding is lossless in practice.

`data_source` exists in the curated table and not on Centre. It is provenance
for display, not an input to any calculation, so it is dropped here and read
straight from the parquet by anything that needs to show it.

`closure_start` and `closure_end` arrive as ISO strings, not dates.

`scenario_id` starts at 1 in the curated winters. The engine never assumes
zero-based ids; the fixtures happen to start at 0, which is why this is worth
stating rather than assuming.

A missing `weight` column is filled with a uniform 1/n, so a hand-made winter
file still scores correctly rather than silently weighting everything at zero.
"""

from __future__ import annotations

from datetime import date, datetime
from pathlib import Path

import pandas as pd

from .types import Centre, Winter

DEFAULT_DATA_DIR = Path(__file__).resolve().parents[1] / "data" / "curated"

CENTRE_FIELDS = (
    "centre_id", "name", "district", "circle", "lat", "lon", "altitude_m",
    "souls_phh", "cards_aay", "souls_npnh", "households", "road_distance_km",
    "walk_hours", "access_class", "storage_capacity_mt", "depot",
)
VALID_ACCESS = {"road", "track", "walk_in"}


def _as_date(value: object) -> date:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, datetime):
        return value.date()
    return datetime.fromisoformat(str(value)[:10]).date()


def load_centres(path: Path | str | None = None) -> list[Centre]:
    """Read the curated centre table into Centre objects."""
    path = Path(path) if path else DEFAULT_DATA_DIR / "centres.parquet"
    frame = pd.read_parquet(path)

    missing = [c for c in CENTRE_FIELDS if c not in frame.columns]
    if missing:
        raise ValueError(f"{path} is missing required columns: {missing}")

    bad_access = set(frame["access_class"]) - VALID_ACCESS
    if bad_access:
        raise ValueError(f"{path} has unknown access_class values: {sorted(bad_access)}")

    centres = [
        Centre(
            centre_id=str(row.centre_id),
            name=str(row.name_),
            district=str(row.district),
            circle=str(row.circle),
            lat=float(row.lat),
            lon=float(row.lon),
            altitude_m=int(round(float(row.altitude_m))),
            souls_phh=int(row.souls_phh),
            cards_aay=int(row.cards_aay),
            souls_npnh=int(row.souls_npnh),
            households=int(row.households),
            road_distance_km=float(row.road_distance_km),
            walk_hours=float(row.walk_hours),
            access_class=str(row.access_class),
            storage_capacity_mt=float(row.storage_capacity_mt),
            depot=str(row.depot),
        )
        # `name` collides with the namedtuple's own attribute, so rename it.
        for row in frame[list(CENTRE_FIELDS)]
        .rename(columns={"name": "name_"})
        .itertuples(index=False)
    ]
    if not centres:
        raise ValueError(f"{path} has no centre rows")
    return centres


def load_winters(path: Path | str | None = None) -> list[Winter]:
    """Read the sampled winters into Winter objects, normalising the weights."""
    path = Path(path) if path else DEFAULT_DATA_DIR / "winters.parquet"
    frame = pd.read_parquet(path)

    required = ("scenario_id", "closure_start", "closure_end", "duration_days")
    missing = [c for c in required if c not in frame.columns]
    if missing:
        raise ValueError(f"{path} is missing required columns: {missing}")
    if frame.empty:
        raise ValueError(f"{path} has no winter rows")

    if "weight" in frame.columns:
        weights = frame["weight"].astype(float).to_numpy()
        total = float(weights.sum())
        # Renormalise rather than trusting the file: a filtered subset of
        # scenarios would otherwise score as though the rest still existed.
        weights = weights / total if total > 0 else [1.0 / len(frame)] * len(frame)
    else:
        weights = [1.0 / len(frame)] * len(frame)

    return [
        Winter(
            scenario_id=int(row.scenario_id),
            closure_start=_as_date(row.closure_start),
            closure_end=_as_date(row.closure_end),
            duration_days=int(row.duration_days),
            weight=float(weight),
        )
        for row, weight in zip(frame.itertuples(index=False), weights)
    ]
