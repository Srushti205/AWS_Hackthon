"""Build a contract-validated centre table from available source records.

Cached FCS and AEPDS CSVs, when used, must contain the Centre contract fields.
High Reaches PDF/manual rows are preserved as source observations but are only
published when they contain enough genuine data to satisfy that contract.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Iterable

import pandas as pd
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from contracts.schemas import Centre
from ingest.fetch_aepds import fetch_aepds
from ingest.fetch_fcs_centres import fetch_centres
from ingest.parse_high_reaches import parse_pdf

RAW_DIR = ROOT / "data" / "raw"
CURATED_DIR = ROOT / "data" / "curated"
MANUAL_PATH = RAW_DIR / "high_reaches_manual.csv"
PDF_PATH = RAW_DIR / "high_reaches.pdf"
CENTRE_FIELDS = tuple(Centre.model_fields)
DATA_SOURCES = {
    "fcs_live",
    "high_reaches_pdf",
    "manual_transcription",
    "entitlement_fallback",
}


def _read_cached_records(path: Path) -> list[dict]:
    if not path.exists():
        return []
    return pd.read_csv(path, keep_default_na=False).to_dict("records")


def _coerce_csv_numbers(row: dict) -> dict:
    numeric_fields = {
        "lat", "lon", "altitude_m", "souls_phh", "cards_aay",
        "souls_npnh", "households", "road_distance_km", "walk_hours",
        "storage_capacity_mt",
    }
    integer_fields = {"souls_phh", "cards_aay", "souls_npnh", "households"}
    converted = dict(row)
    for field in numeric_fields & converted.keys():
        value = converted[field]
        if not isinstance(value, str) or value == "":
            continue
        try:
            converted[field] = int(value) if field in integer_fields else float(value)
        except (TypeError, ValueError):
            continue
    return converted


def _source_records(
    rows: Iterable[dict], data_source: str
) -> tuple[list[dict], int]:
    valid_rows = []
    invalid_count = 0
    for row_number, raw_row in enumerate(rows, start=1):
        source_row = _coerce_csv_numbers(dict(raw_row))
        source_row.pop("data_source", None)
        if (
            "access_class" not in source_row
            and source_row.get("walk_hours") == 0
        ):
            source_row["access_class"] = "road"
        if source_row.get("access_class") == "road":
            source_row["walk_hours"] = 0.0
        try:
            centre = Centre.model_validate(source_row)
        except ValidationError as exc:
            invalid_count += 1
            missing = sorted(
                error["loc"][0]
                for error in exc.errors()
                if error["type"] == "missing"
            )
            reason = (
                f"missing Centre fields: {', '.join(missing)}"
                if missing
                else exc.errors()[0]["msg"]
            )
            print(
                f"Skipping {data_source} row {row_number}: {reason}",
                file=sys.stderr,
            )
            continue
        valid_rows.append({**centre.model_dump(), "data_source": data_source})
    return valid_rows, invalid_count


def _high_reaches_rows() -> tuple[list[dict], str]:
    if PDF_PATH.exists():
        try:
            rows = parse_pdf(PDF_PATH)
        except Exception as exc:
            print(f"High Reaches PDF parsing failed: {exc}", file=sys.stderr)
            rows = []
        if rows:
            return rows, "high_reaches_pdf"
        print("High Reaches PDF produced no rows; checking manual transcription.")

    manual_rows = _read_cached_records(MANUAL_PATH)
    if manual_rows:
        return manual_rows, "manual_transcription"
    return [], "manual_transcription"


def build_centres(*, fallback_to_entitlements: bool = False) -> pd.DataFrame:
    candidates: list[tuple[list[dict], str]] = []

    try:
        candidates.append((fetch_centres(), "fcs_live"))
    except NotImplementedError as exc:
        print(f"FCS live source unavailable: {exc}")
        cached = _read_cached_records(RAW_DIR / "fcs_centres.csv")
        if cached:
            candidates.append((cached, "fcs_live"))

    high_reaches_rows, high_reaches_source = _high_reaches_rows()
    if high_reaches_rows:
        candidates.append((high_reaches_rows, high_reaches_source))

    if fallback_to_entitlements:
        try:
            entitlement_rows = fetch_aepds(fallback_to_entitlements=True)
            candidates.append((entitlement_rows, "entitlement_fallback"))
        except NotImplementedError as exc:
            print(f"AEPDS entitlement fallback unavailable: {exc}")
            cached = _read_cached_records(RAW_DIR / "aepds_centres.csv")
            if cached:
                candidates.append((cached, "entitlement_fallback"))

    centres: list[dict] = []
    invalid_rows = 0
    for rows, source in candidates:
        if source not in DATA_SOURCES:
            raise ValueError(f"Unsupported data_source label: {source}")
        validated, invalid_count = _source_records(rows, source)
        centres.extend(validated)
        invalid_rows += invalid_count

    if not centres:
        print(
            "No complete real centre rows are available; no curated files were written."
        )
        return pd.DataFrame(columns=[*CENTRE_FIELDS, "data_source"])

    frame = pd.DataFrame(centres, columns=[*CENTRE_FIELDS, "data_source"])
    duplicate_ids = frame["centre_id"].duplicated(keep=False)
    if duplicate_ids.any():
        ids = sorted(frame.loc[duplicate_ids, "centre_id"].unique())
        raise ValueError(f"Duplicate centre_id values across sources: {ids}")

    CURATED_DIR.mkdir(parents=True, exist_ok=True)
    csv_path = CURATED_DIR / "centres.csv"
    parquet_path = CURATED_DIR / "centres.parquet"
    frame.to_csv(csv_path, index=False)
    frame.to_parquet(parquet_path, index=False)
    print(
        f"Wrote {len(frame)} validated centres to {csv_path} and {parquet_path}"
    )
    if invalid_rows:
        print(f"Skipped {invalid_rows} incomplete or invalid source rows.")
    return frame


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build Contract 2 centres from available real source data."
    )
    parser.add_argument(
        "--fallback-to-entitlements",
        action="store_true",
        help="Explicitly allow entitlement-derived centre records.",
    )
    args = parser.parse_args()
    build_centres(fallback_to_entitlements=args.fallback_to_entitlements)


if __name__ == "__main__":
    main()
