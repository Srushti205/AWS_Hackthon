from pathlib import Path
import random
from datetime import date, datetime, timedelta

import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
OUTPUT_DIR = ROOT / "data" / "curated"


def generate_mock_winters(count: int = 100, seed: int = 2026) -> pd.DataFrame:
    rng = random.Random(seed)
    rows = []

    for index in range(1, count + 1):
        start_year = rng.randint(2010, 2025)
        start_month = rng.choice([11, 12, 1, 2])
        if start_month == 11:
            start = date(start_year, 11, rng.randint(1, 30))
        elif start_month == 12:
            start = date(start_year, 12, rng.randint(1, 31))
        elif start_month == 1:
            start = date(start_year + 1, 1, rng.randint(1, 31))
        else:
            start = date(start_year + 1, 2, rng.randint(1, 28))

        duration = rng.randint(30, 120)
        end = start + timedelta(days=duration - 1)
        rows.append(
            {
                "scenario_id": index,
                "closure_start": start.isoformat(),
                "closure_end": end.isoformat(),
                "duration_days": duration,
                "weight": 1 / count,
            }
        )

    return pd.DataFrame(rows)


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    winters = generate_mock_winters()
    csv_path = OUTPUT_DIR / "mock_winters.csv"
    parquet_path = OUTPUT_DIR / "mock_winters.parquet"
    winters.to_csv(csv_path, index=False)
    winters.to_parquet(parquet_path, index=False)
    print(f"Wrote {len(winters)} mock winters to {csv_path} and {parquet_path}")


if __name__ == "__main__":
    main()
