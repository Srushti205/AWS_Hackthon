from pathlib import Path
from datetime import date
import json

import pandas as pd
import requests


ROOT = Path(__file__).resolve().parents[1]
RAW_PATH = ROOT / "data" / "raw" / "open_meteo_zojila.json"
CURATED_DIR = ROOT / "data" / "curated"

ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
LATITUDE = 34.28
LONGITUDE = 75.47
START_DATE = "2010-01-01"


def fetch_weather(end_date: str | None = None) -> dict:
    if end_date is None:
        end_date = date.today().isoformat()

    params = {
        "latitude": LATITUDE,
        "longitude": LONGITUDE,
        "start_date": START_DATE,
        "end_date": end_date,
        "daily": [
            "snowfall_sum",
            "temperature_2m_max",
            "temperature_2m_min",
            "temperature_2m_mean",
            "wind_speed_10m_max",
            "precipitation_sum",
        ],
        "timezone": "Asia/Kolkata",
    }

    response = requests.get(ARCHIVE_URL, params=params, timeout=120)
    response.raise_for_status()
    payload = response.json()
    if "daily" not in payload:
        raise RuntimeError(f"Open-Meteo response did not contain daily data: {payload}")
    return payload


def payload_to_dataframe(payload: dict) -> pd.DataFrame:
    daily = payload["daily"]
    frame = pd.DataFrame(daily)
    frame.insert(0, "latitude", payload["latitude"])
    frame.insert(1, "longitude", payload["longitude"])
    frame["time"] = pd.to_datetime(frame["time"]).dt.strftime("%Y-%m-%d")
    return frame


def main() -> None:
    RAW_PATH.parent.mkdir(parents=True, exist_ok=True)
    CURATED_DIR.mkdir(parents=True, exist_ok=True)

    payload = fetch_weather()
    RAW_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    weather = payload_to_dataframe(payload)
    weather.to_csv(CURATED_DIR / "zojila_weather.csv", index=False)
    weather.to_parquet(CURATED_DIR / "zojila_weather.parquet", index=False)
    print(
        f"Wrote {len(weather)} daily Zojila records to "
        f"{CURATED_DIR / 'zojila_weather.csv'} and "
        f"{CURATED_DIR / 'zojila_weather.parquet'}"
    )


if __name__ == "__main__":
    main()
