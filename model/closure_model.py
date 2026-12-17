"""Closure probability model and 10,000-winter sampler."""

from __future__ import annotations

import json
import sys
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from contracts.schemas import SampledWinter

CLOSURES_PATH = ROOT / "data" / "curated" / "closures.csv"
WEATHER_PATH = ROOT / "data" / "curated" / "zojila_weather.parquet"
CURATED_DIR = ROOT / "data" / "curated"

OFFICIAL_START_MONTH = 11
OFFICIAL_START_DAY = 30
OFFICIAL_DURATION_DAYS = 135
SAMPLE_COUNT = 10_000


@dataclass
class ClosureModel:
    duration_values: np.ndarray
    duration_weights: np.ndarray
    duration_bandwidth: float
    start_offsets: np.ndarray
    start_weights: np.ndarray
    start_bandwidth: float
    recency_weights: np.ndarray
    conditional_enabled: bool = False
    conditional_slope: float = 0.0
    conditional_intercept: float = 0.0
    conditional_residual_sd: float = 0.0
    season_year: int = 2026


def _winter_sort_key(winter: str) -> int:
    first = str(winter).split("-")[0]
    try:
        return int(first)
    except (TypeError, ValueError):
        return -1


def load_complete_closures(path: Path = CLOSURES_PATH) -> pd.DataFrame:
    """Load only rows with an explicit year, closed date, and duration."""
    closures = pd.read_csv(path)
    durations = pd.to_numeric(closures["duration_days"], errors="coerce")
    closure_dates = pd.to_datetime(closures["closed_date"], errors="coerce")
    complete = closures.assign(
        duration_days=durations,
        closed_date=closure_dates,
    )
    complete = complete[
        complete["duration_days"].notna()
        & complete["closed_date"].notna()
        & complete["closed_date"].dt.year.notna()
    ].copy()
    complete["duration_days"] = complete["duration_days"].astype(int)
    complete["_sort_key"] = complete["winter"].map(_winter_sort_key)
    complete = complete.sort_values("_sort_key")
    complete = complete.drop(columns="_sort_key")
    return complete.reset_index(drop=True)


def load_weather(path: Path = WEATHER_PATH) -> pd.DataFrame:
    weather = pd.read_parquet(path)
    weather["time"] = pd.to_datetime(weather["time"], errors="coerce")
    snowfall_column = "snowfall_sum"
    if snowfall_column not in weather.columns:
        raise KeyError("Weather data must contain snowfall_sum")
    weather[snowfall_column] = pd.to_numeric(
        weather[snowfall_column], errors="coerce"
    ).fillna(0.0)
    return weather


def _season_offset(closed_date: pd.Timestamp) -> int:
    season_start = date(closed_date.year - (1 if closed_date.month <= 4 else 0), 11, 1)
    return (closed_date.date() - season_start).days


def cumulative_snowfall(
    weather: pd.DataFrame, closed_date: pd.Timestamp
) -> float:
    season_year = closed_date.year - (1 if closed_date.month <= 4 else 0)
    season_start = pd.Timestamp(season_year, 11, 1)
    return float(
        weather[
            (weather["time"] >= season_start)
            & (weather["time"] <= closed_date)
        ]["snowfall_sum"].sum()
    )


def _recency_weights(records: pd.DataFrame, half_life_years: float = 4.0) -> np.ndarray:
    if len(records) == 0:
        return np.array([])
    latest_year = max(
        int(pd.Timestamp(date).year) for date in records["closed_date"]
    )
    ages = np.array(
        [
            max(0.0, latest_year - int(pd.Timestamp(date).year))
            for date in records["closed_date"]
        ],
        dtype=float,
    )
    weights = np.power(0.5, ages / half_life_years)
    return weights / weights.sum()


def _smoothed_duration_samples(
    values: np.ndarray,
    weights: np.ndarray,
    rng: np.random.Generator,
    size: int,
) -> np.ndarray:
    if len(values) == 0:
        values = np.array([OFFICIAL_DURATION_DAYS], dtype=float)
        weights = np.array([1.0])

    mean = float(np.average(values, weights=weights))
    if len(values) == 1:
        sd = 7.0
    else:
        sd = max(float(np.sqrt(np.average((values - mean) ** 2, weights=weights))), 7.0)
    chosen = rng.choice(len(values), size=size, p=weights)
    return np.clip(rng.normal(values[chosen], sd), 1, 366).round().astype(int)


def _weighted_kernel_bandwidth(values: np.ndarray, weights: np.ndarray) -> float:
    if len(values) <= 1:
        return 7.0
    mean = float(np.average(values, weights=weights))
    sd = float(np.sqrt(np.average((values - mean) ** 2, weights=weights)))
    return max(7.0, 1.06 * sd * len(values) ** -0.2)


def _conditional_model(
    records: pd.DataFrame, weather: pd.DataFrame, weights: np.ndarray
) -> tuple[bool, float, float, float]:
    if len(records) < 3:
        return False, 0.0, 0.0, 0.0

    covariates = np.array(
        [
            cumulative_snowfall(weather, pd.Timestamp(date))
            for date in records["closed_date"]
        ],
        dtype=float,
    )
    log_duration = np.log(records["duration_days"].astype(float).to_numpy())
    if np.unique(covariates).size < 2:
        return False, 0.0, 0.0, 0.0

    baseline_predictions = np.repeat(
        np.average(log_duration, weights=weights), len(records)
    )
    baseline_mae = float(np.mean(np.abs(np.exp(baseline_predictions) - records["duration_days"])))

    design = np.vstack([np.ones(len(records)), covariates]).T
    conditional_coefficients = np.linalg.lstsq(
        design * np.sqrt(weights[:, None]),
        log_duration * np.sqrt(weights),
        rcond=None,
    )[0]
    conditional_predictions = np.exp(design @ conditional_coefficients)
    conditional_mae = float(
        np.mean(np.abs(conditional_predictions - records["duration_days"]))
    )

    if conditional_mae >= baseline_mae:
        return False, 0.0, 0.0, 0.0

    residual_sd = float(np.std(log_duration - design @ conditional_coefficients))
    return True, float(conditional_coefficients[1]), float(
        conditional_coefficients[0]
    ), residual_sd


def fit_closure_probability_model(
    weather_data: pd.DataFrame,
    closure_data: pd.DataFrame,
    recency_decay: bool = True,
    season_year: int | None = None,
) -> ClosureModel:
    """Fit smoothed duration, conditional log-duration, and start-day models."""
    if len(closure_data):
        weights = (
            _recency_weights(closure_data)
            if recency_decay
            else np.repeat(1 / len(closure_data), len(closure_data))
        )
        durations = closure_data["duration_days"].astype(float).to_numpy()
        offsets = np.array(
            [_season_offset(pd.Timestamp(date)) for date in closure_data["closed_date"]],
            dtype=float,
        )
        duration_bandwidth = _weighted_kernel_bandwidth(durations, weights)
        start_bandwidth = _weighted_kernel_bandwidth(offsets, weights)
    else:
        durations = np.array([OFFICIAL_DURATION_DAYS], dtype=float)
        weights = np.array([1.0])
        offsets = np.array([29.0], dtype=float)
        duration_bandwidth = 7.0
        start_bandwidth = 7.0

    conditional_enabled, slope, intercept, residual_sd = _conditional_model(
        closure_data, weather_data, weights
    ) if len(closure_data) >= 3 else (False, 0.0, 0.0, 0.0)

    if season_year is None:
        today = date.today()
        season_year = today.year if today.month >= 11 else today.year - 1

    return ClosureModel(
        duration_values=durations,
        duration_weights=weights,
        duration_bandwidth=duration_bandwidth,
        start_offsets=offsets,
        start_weights=weights,
        start_bandwidth=start_bandwidth,
        recency_weights=weights,
        conditional_enabled=conditional_enabled,
        conditional_slope=slope,
        conditional_intercept=intercept,
        conditional_residual_sd=residual_sd,
        season_year=season_year,
    )


def sample_start_offsets(
    model: ClosureModel, rng: np.random.Generator, size: int
) -> np.ndarray:
    grid = np.arange(0, 181)
    if len(model.start_offsets) == 0:
        density = np.exp(-0.5 * ((grid - 29) / model.start_bandwidth) ** 2)
    else:
        density = np.zeros(len(grid))
        for offset, weight in zip(model.start_offsets, model.start_weights):
            density += weight * np.exp(
                -0.5 * ((grid - offset) / model.start_bandwidth) ** 2
            )
    density /= density.sum()
    return rng.choice(grid, size=size, p=density)


def generate_10k_winters(
    model: ClosureModel,
    weather: pd.DataFrame,
    count: int = SAMPLE_COUNT,
    seed: int = 2026,
) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    offsets = sample_start_offsets(model, rng, count)
    season_start = date(model.season_year, 11, 1)
    start_dates = [season_start + timedelta(days=int(offset)) for offset in offsets]

    duration_values = np.empty(count, dtype=int)
    for i, start_date in enumerate(start_dates):
        if model.conditional_enabled:
            start_timestamp = pd.Timestamp(start_date)
            cumulative_snow = cumulative_snowfall(weather, start_timestamp)
            log_duration = (
                model.conditional_intercept
                + model.conditional_slope * cumulative_snow
                + rng.normal(0, model.conditional_residual_sd)
            )
            duration_values[i] = int(np.clip(np.rint(np.exp(log_duration)), 1, 366))
        else:
            duration_values[i] = int(
                _smoothed_duration_samples(
                    model.duration_values,
                    model.duration_weights,
                    rng,
                    1,
                )[0]
            )

    end_dates = [
        start_date + timedelta(days=max(int(duration) - 1, 0))
        for start_date, duration in zip(start_dates, duration_values)
    ]
    rows = []
    for i, (start_date, end_date, duration) in enumerate(
        zip(start_dates, end_dates, duration_values)
    ):
        row = {
            "scenario_id": i + 1,
            "closure_start": start_date.isoformat(),
            "closure_end": end_date.isoformat(),
            "duration_days": int(duration),
            "weight": 1.0 / count,
        }
        rows.append(SampledWinter(**row).model_dump())

    return pd.DataFrame(rows)


def main() -> None:
    closures = load_complete_closures()
    weather = load_weather()
    model = fit_closure_probability_model(weather, closures)
    winters = generate_10k_winters(model, weather)

    CURATED_DIR.mkdir(parents=True, exist_ok=True)
    csv_path = CURATED_DIR / "winters.csv"
    parquet_path = CURATED_DIR / "winters.parquet"
    winters.to_csv(csv_path, index=False)
    winters.to_parquet(parquet_path, index=False)

    fit_metadata = {
        "sample_count": len(winters),
        "complete_closure_rows": len(closures),
        "conditional_log_duration_enabled": model.conditional_enabled,
        "season_year": model.season_year,
    }
    print(
        f"Wrote {len(winters)} closure scenarios to {csv_path} and {parquet_path}"
    )
    print(json.dumps(fit_metadata, indent=2))


if __name__ == "__main__":
    main()
