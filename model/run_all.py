"""Refresh sampled winters and the closure-model validation report."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
CLOSURES_PATH = ROOT / "data" / "curated" / "closures.csv"
REPORT_PATH = ROOT / "model" / "validation_report.json"
REQUIRED_CLOSURE_COLUMNS = {"winter", "closed_date", "duration_days"}


def count_complete_winter_rows(path: Path = CLOSURES_PATH) -> int:
    if not path.exists():
        raise FileNotFoundError(f"Closure records not found: {path}")
    closures = pd.read_csv(path, dtype=str, keep_default_na=False)
    missing_columns = REQUIRED_CLOSURE_COLUMNS - set(closures.columns)
    if missing_columns:
        raise ValueError(
            "closures.csv is missing required columns: "
            + ", ".join(sorted(missing_columns))
        )
    winter_present = closures["winter"].str.strip().ne("")
    dates_present = pd.to_datetime(
        closures["closed_date"], errors="coerce"
    ).notna()
    durations_present = pd.to_numeric(
        closures["duration_days"], errors="coerce"
    ).notna()
    return int((winter_present & dates_present & durations_present).sum())


def main() -> None:
    complete_rows = count_complete_winter_rows()
    print(f"Complete, non-blank winter rows in closures.csv: {complete_rows}")

    subprocess.run(
        [sys.executable, str(ROOT / "model" / "closure_model.py")],
        cwd=ROOT,
        check=True,
    )
    subprocess.run(
        [sys.executable, str(ROOT / "model" / "backtest.py")],
        cwd=ROOT,
        check=True,
    )

    report = json.loads(REPORT_PATH.read_text(encoding="utf-8"))
    print("\nUpdated backtest metrics:")
    print(json.dumps(report["overall_metrics"], indent=2))
    print(f"\nVerdict: {report['verdict']}")


if __name__ == "__main__":
    main()
