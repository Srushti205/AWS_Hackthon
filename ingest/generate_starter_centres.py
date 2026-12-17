"""Generate clearly labeled starter FCS&CA centre rows.

These 12 rows are synthetic handoff fixtures, not real scraped centre records.
"""
from pathlib import Path
import json
import sys

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from contracts.schemas import Centre

OUTPUT_DIR = ROOT / "data" / "curated"


def build_starter_centres() -> pd.DataFrame:
    rows = [
        {"centre_id": "LEH-ZAN-001", "name": "Padum Starter Centre", "district": "Kargil", "circle": "Zanskar", "lat": 33.4667, "lon": 76.8833, "altitude_m": 3669.0, "souls_phh": 420, "cards_aay": 80, "souls_npnh": 210, "households": 350, "road_distance_km": 240.0, "walk_hours": 0.0, "access_class": "road", "storage_capacity_mt": 180.0, "depot": "Padum Depot"},
        {"centre_id": "LEH-ZAN-002", "name": "Karsha Starter Centre", "district": "Kargil", "circle": "Zanskar", "lat": 33.5120, "lon": 76.9170, "altitude_m": 3550.0, "souls_phh": 310, "cards_aay": 55, "souls_npnh": 125, "households": 240, "road_distance_km": 8.0, "walk_hours": 1.5, "access_class": "track", "storage_capacity_mt": 90.0, "depot": "Padum Depot"},
        {"centre_id": "LEH-ZAN-003", "name": "Abran Starter Centre", "district": "Kargil", "circle": "Zanskar", "lat": 33.3900, "lon": 76.7700, "altitude_m": 3725.0, "souls_phh": 260, "cards_aay": 48, "souls_npnh": 110, "households": 205, "road_distance_km": 35.0, "walk_hours": 5.0, "access_class": "walk_in", "storage_capacity_mt": 55.0, "depot": "Padum Depot"},
        {"centre_id": "LEH-ZAN-004", "name": "Raru Starter Centre", "district": "Kargil", "circle": "Zanskar", "lat": 33.4520, "lon": 76.8200, "altitude_m": 3680.0, "souls_phh": 225, "cards_aay": 42, "souls_npnh": 95, "households": 180, "road_distance_km": 12.0, "walk_hours": 3.0, "access_class": "track", "storage_capacity_mt": 50.0, "depot": "Padum Depot"},
        {"centre_id": "LEH-ZAN-005", "name": "Stongdey Starter Centre", "district": "Kargil", "circle": "Zanskar", "lat": 33.5600, "lon": 76.9000, "altitude_m": 3605.0, "souls_phh": 340, "cards_aay": 64, "souls_npnh": 150, "households": 270, "road_distance_km": 18.0, "walk_hours": 2.5, "access_class": "track", "storage_capacity_mt": 75.0, "depot": "Padum Depot"},
        {"centre_id": "LEH-ZAN-006", "name": "Phugtal Starter Centre", "district": "Kargil", "circle": "Zanskar", "lat": 33.2650, "lon": 77.1400, "altitude_m": 3900.0, "souls_phh": 190, "cards_aay": 36, "souls_npnh": 82, "households": 150, "road_distance_km": 55.0, "walk_hours": 8.0, "access_class": "walk_in", "storage_capacity_mt": 40.0, "depot": "Padum Depot"},
        {"centre_id": "LEH-NYO-007", "name": "Nyoma Starter Centre", "district": "Leh", "circle": "Changthang / Nyoma", "lat": 33.2020, "lon": 78.6520, "altitude_m": 4141.0, "souls_phh": 520, "cards_aay": 98, "souls_npnh": 210, "households": 410, "road_distance_km": 180.0, "walk_hours": 0.0, "access_class": "road", "storage_capacity_mt": 220.0, "depot": "Nyoma Depot"},
        {"centre_id": "LEH-NYO-008", "name": "Hanle Starter Centre", "district": "Leh", "circle": "Changthang / Nyoma", "lat": 32.7930, "lon": 78.9650, "altitude_m": 4515.0, "souls_phh": 280, "cards_aay": 52, "souls_npnh": 120, "households": 220, "road_distance_km": 160.0, "walk_hours": 0.0, "access_class": "road", "storage_capacity_mt": 130.0, "depot": "Nyoma Depot"},
        {"centre_id": "LEH-NYO-009", "name": "Korzok Starter Centre", "district": "Leh", "circle": "Changthang / Nyoma", "lat": 32.9680, "lon": 78.2540, "altitude_m": 4545.0, "souls_phh": 210, "cards_aay": 40, "souls_npnh": 88, "households": 170, "road_distance_km": 48.0, "walk_hours": 4.0, "access_class": "track", "storage_capacity_mt": 70.0, "depot": "Nyoma Depot"},
        {"centre_id": "LEH-NYO-010", "name": "Chushul Starter Centre", "district": "Leh", "circle": "Changthang / Nyoma", "lat": 33.5970, "lon": 78.6060, "altitude_m": 4358.0, "souls_phh": 250, "cards_aay": 46, "souls_npnh": 105, "households": 200, "road_distance_km": 110.0, "walk_hours": 0.0, "access_class": "road", "storage_capacity_mt": 100.0, "depot": "Nyoma Depot"},
        {"centre_id": "LEH-NYO-011", "name": "Demchok Starter Centre", "district": "Leh", "circle": "Changthang / Nyoma", "lat": 32.6850, "lon": 79.4580, "altitude_m": 4150.0, "souls_phh": 170, "cards_aay": 31, "souls_npnh": 72, "households": 135, "road_distance_km": 85.0, "walk_hours": 6.0, "access_class": "walk_in", "storage_capacity_mt": 45.0, "depot": "Nyoma Depot"},
        {"centre_id": "LEH-NYO-014", "name": "Kharnak Starter Centre", "district": "Leh", "circle": "Changthang / Nyoma", "lat": 33.1020, "lon": 78.4200, "altitude_m": 4572.0, "souls_phh": 145, "cards_aay": 27, "souls_npnh": 65, "households": 115, "road_distance_km": 75.0, "walk_hours": 7.0, "access_class": "walk_in", "storage_capacity_mt": 35.0, "depot": "Nyoma Depot"},
    ]

    for row in rows:
        Centre.model_validate(row)
    return pd.DataFrame(rows)


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    frame = build_starter_centres()
    csv_path = OUTPUT_DIR / "starter_centres.csv"
    parquet_path = OUTPUT_DIR / "starter_centres.parquet"
    metadata_path = OUTPUT_DIR / "starter_centres.metadata.json"
    frame.to_csv(csv_path, index=False)
    frame.to_parquet(parquet_path, index=False)
    metadata_path.write_text(
        json.dumps({
            "is_mock": True,
            "row_count": len(frame),
            "description": "Synthetic Ladakh handoff fixtures; replace with authoritative 404-row centres.parquet.",
        }, indent=2),
        encoding="utf-8",
    )
    print(
        f"Wrote {len(frame)} synthetic starter centres to {csv_path} and {parquet_path}"
    )


if __name__ == "__main__":
    main()
