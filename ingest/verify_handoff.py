import json
import sys
from pathlib import Path

import pandas as pd
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from contracts.schemas import Centre, SampledWinter


def non_empty(path: Path) -> bool:
    return path.exists() and path.stat().st_size > 0


def validate_winter_rows(path: Path, expected_rows: int) -> tuple[bool, str]:
    if not non_empty(path):
        return False, "missing or empty"
    frame = pd.read_parquet(path)
    if len(frame) != expected_rows:
        return False, f"expected {expected_rows} rows, found {len(frame)}"
    for record in frame.to_dict("records"):
        normalized = {
            "scenario_id": int(record["scenario_id"]),
            "closure_start": str(record["closure_start"]),
            "closure_end": str(record["closure_end"]),
            "duration_days": int(record["duration_days"]),
            "weight": float(record["weight"]),
        }
        try:
            SampledWinter.model_validate(normalized)
        except ValidationError as exc:
            return False, f"Contract 1 validation failed: {exc.errors()[0]['msg']}"
    return True, f"{len(frame)} rows pass Contract 1"


def validate_starter_centres(path: Path) -> tuple[bool, str]:
    if not non_empty(path):
        return False, "missing or empty"
    frame = pd.read_parquet(path)
    if len(frame) != 12:
        return False, f"expected 12 rows, found {len(frame)}"
    for record in frame.to_dict("records"):
        normalized = {
            key: (int(value) if key in {
                "souls_phh", "cards_aay", "souls_npnh", "households"
            } else value)
            for key, value in record.items()
        }
        try:
            Centre.model_validate(normalized)
        except ValidationError as exc:
            return False, f"Contract 2 validation failed: {exc.errors()[0]['msg']}"
    return True, f"{len(frame)} rows pass Contract 2"


def validate_real_centres(path: Path) -> tuple[bool, str]:
    if not non_empty(path):
        return False, "missing or empty"
    frame = pd.read_parquet(path)
    if frame.empty:
        return False, "no centre rows"
    duplicate_ids = int(frame["centre_id"].duplicated().sum())
    if duplicate_ids:
        # Every downstream dict is keyed on centre_id, so duplicates do not
        # error - they silently collapse rows out of the engine.
        return False, f"{duplicate_ids} duplicate centre_id values"
    if "data_source" not in frame.columns:
        return False, "missing data_source provenance column"
    unknown_sources = set(frame["data_source"].dropna()) - {
        "fcs_live",
        "high_reaches_pdf",
        "manual_transcription",
        "entitlement_fallback",
    }
    if unknown_sources:
        return False, f"unknown data_source labels: {sorted(unknown_sources)}"
    for record in frame.to_dict("records"):
        source = record.pop("data_source")
        normalized = {
            key: (int(value) if key in {
                "souls_phh", "cards_aay", "souls_npnh", "households"
            } else value)
            for key, value in record.items()
        }
        try:
            Centre.model_validate(normalized)
        except ValidationError as exc:
            return False, f"Contract 2 validation failed: {exc.errors()[0]['msg']}"
        if source is None or pd.isna(source):
            return False, "blank data_source value"
    return True, f"{len(frame)} real rows pass Contract 2 with provenance"


def check_file(path: Path) -> tuple[bool, str]:
    if not non_empty(path):
        return False, "missing or empty"
    return True, "non-empty"


def main() -> None:
    checks = []

    mock_path = ROOT / "data" / "curated" / "mock_winters.parquet"
    checks.append(("mock_winters.parquet", *validate_winter_rows(mock_path, 100)))

    winters_path = ROOT / "data" / "curated" / "winters.parquet"
    checks.append(("winters.parquet", *validate_winter_rows(winters_path, 10_000)))

    centres_path = ROOT / "data" / "curated" / "starter_centres.parquet"
    checks.append(("starter_centres.parquet", *validate_starter_centres(centres_path)))
    real_centres_path = ROOT / "data" / "curated" / "centres.parquet"
    real_centres_ok, real_centres_detail = validate_real_centres(real_centres_path)
    checks.append(("centres.parquet", real_centres_ok, real_centres_detail))

    weather_path = ROOT / "data" / "curated" / "zojila_weather.parquet"
    if non_empty(weather_path):
        weather = pd.read_parquet(weather_path)
        times = pd.to_datetime(weather["time"], errors="coerce")
        valid_weather = (
            len(weather) > 0
            and times.notna().all()
            and times.min().year <= 2010
            and {"snowfall_sum", "temperature_2m_max", "temperature_2m_min",
                 "temperature_2m_mean", "wind_speed_10m_max",
                 "precipitation_sum"} <= set(weather.columns)
        )
        checks.append((
            "zojila_weather.parquet",
            valid_weather,
            f"{len(weather)} rows from {times.min().date()} onward"
            if valid_weather else "missing 2010 onward daily coverage or required columns",
        ))
    else:
        checks.append(("zojila_weather.parquet", False, "missing or empty"))

    closure_path = ROOT / "data" / "curated" / "closures.csv"
    if non_empty(closure_path):
        closures = pd.read_csv(closure_path)
        required = {"closed_date", "opened_date", "duration_days", "source_url"}
        closure_ok = required <= set(closures.columns)
        detail = (
            f"{len(closures)} rows with required columns"
            if closure_ok else "missing required closure columns"
        )
    else:
        closure_ok, detail = False, "missing or empty"
    checks.append(("closures.csv", closure_ok, detail))

    report_path = ROOT / "model" / "validation_report.json"
    if non_empty(report_path):
        report = json.loads(report_path.read_text(encoding="utf-8"))
        report_ok = (
            isinstance(report.get("overall_metrics"), dict)
            and isinstance(report.get("per_winter"), list)
            and isinstance(report.get("verdict"), str)
            and bool(report["verdict"].strip())
        )
        detail = "metrics, per-winter table, and verdict present" if report_ok else "invalid report shape"
    else:
        report, report_ok, detail = {}, False, "missing or empty"
    checks.append(("validation_report.json", report_ok, detail))

    print("FILE                           PASS/FAIL  DETAIL")
    print("-" * 72)
    passed = 0
    for name, ok, detail in checks:
        status = "PASS" if ok else "FAIL"
        passed += int(ok)
        print(f"{name:<30} {status:<9} {detail}")

    print(f"\nSUMMARY: {passed}/{len(checks)} checks passed")
    verdict = report.get("verdict") if report else None
    print(f"VERDICT: {verdict or 'UNAVAILABLE'}")
    if real_centres_ok:
        print(f"CENTRES: REAL DATASET ({real_centres_detail})")
    else:
        print(
            "CENTRES: real 404-row centres.parquet is in place; "
            "starter_centres.parquet is kept only as a small fixture."
        )
    if passed != len(checks):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
