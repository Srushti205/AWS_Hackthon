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

# Duration is resampled from the observed record, not forecast.
#
# Leave-one-winter-out backtesting split cleanly in two:
#
#   Closure START - the fitted model works. CRPS 13.0 against 19.2 for the
#   best baseline, and 80% intervals that contain the truth 80% of the time.
#   That half is kept exactly as it was.
#
#   Closure DURATION - the fitted model has no demonstrable skill. Coverage
#   stuck at 0.60 against a 0.80 target, and widening the intervals to 1.35x,
#   1.6x, 1.85x and 2.0x did not move it at all. That is the signature of
#   absent skill rather than over-confidence: the model misses in both
#   directions, predicting 81 days when 2018-19 ran 164, and 144 days when
#   2021-22 ran 73. Tuning the spread until coverage hit 0.80 on the same five
#   winters used to measure it would be calibration theatre.
#
# So durations are drawn from the five sourced winters (73, 75, 95, 117, 164),
# recency-weighted exactly as the fitted model weighted them, with light
# jitter so the optimiser downstream sees a continuous distribution rather
# than five spikes. Every sampled duration then sits near a winter we can
# cite, which is the claim we can actually defend.
#
# The jitter is deliberately small. A wide kernel was what smeared the old
# model across impossible territory in the first place.
USE_EMPIRICAL_DURATION = True
DURATION_JITTER_DAYS = 10.0

# Trend-aware duration model.
#
# With the record extended to eight winters the durations read
# 117, 164, 95, 75, 73, 68, 34, 33 - a steep, near-monotone decline. This is
# not weather noise. BRO says plainly that the closure period has been cut by
# better snow-clearance capability, and in 2024-25 it cleared the pass in
# fifteen days. The shrinking closure is an engineering fact, so the model
# should encode it rather than average over it.
#
# Leave-one-winter-out says the same. Resampling the observed winters scores
# CRPS 29.4 and loses to simple persistence at 24.5, because on a monotone
# series the last value is a good guess. Recency weighting does not rescue it:
# tightening the half-life makes it worse, since a short half-life misses the
# long early winters badly. A log-linear trend scores 14.2 - 52% better than
# resampling and 42% better than persistence - and unlike persistence it
# produces a distribution, which is what the CVaR objective downstream needs.
#
# Two dials guard the fit:
#   TREND_SPREAD_INFLATION widens the residual spread to fix calibration. The
#     bare fit covered only 50% of winters inside its nominal 80% interval;
#     1.6 lifts that to 88%. 1.3 scores a hair better on CRPS (14.15 against
#     14.18) at 75% coverage, but under-covering means understocking, and the
#     cost function punishes a shortage far harder than leftover stock. The
#     conservative dial is the right one here.
#   TREND_SHRINK pulls each prediction toward the record's geometric mean, so
#     if the trend reverses the model is wrong by less than a pure trend fit.
TREND_DURATION = True
TREND_SPREAD_INFLATION = 1.6
TREND_SHRINK = 0.15

# The trend cannot run forever: extrapolated far enough it predicts a closure
# of zero days, which is not a thing. The pass still has to be cleared, and
# the fastest clearance on record is fifteen days on top of the snowfall
# episode that caused the closure. This floors the central estimate; the
# distribution around it can still reach down to MIN_DURATION_DAYS. The floor
# starts to bind from roughly 2027, so it is load-bearing, not decoration.
TREND_FLOOR_DAYS = 25.0

# Physical bounds on closure duration.
#
# The kernel has unbounded Gaussian tails, so before these bounds were applied
# it produced closures of 300+ days. Zojila reopens every spring - the longest
# duration in our record is 164 days (2018-19) and historical accounts put the
# worst years at 160-180 - so a closure approaching a year cannot happen.
#
# This matters more than it looks: the optimiser downstream scores plans on the
# worst tenth of winters, so an impossible tail would drive stocking levels by
# scenarios that physically cannot occur. 200 days sits above the longest
# recorded closure with headroom; the model cannot resolve beyond its data, and
# scenarios at the cap should be read as "at least 200 days", not exactly 200.
MIN_DURATION_DAYS = 20
MAX_DURATION_DAYS = 200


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
    trend_enabled: bool = False
    trend_slope: float = 0.0
    trend_intercept: float = 0.0
    trend_residual_sd: float = 0.0
    trend_anchor_log: float = 0.0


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

    if USE_EMPIRICAL_DURATION:
        # Resample the observed winters with light jitter. No extrapolation
        # beyond what the record supports.
        sd = DURATION_JITTER_DAYS
    else:
        mean = float(np.average(values, weights=weights))
        if len(values) == 1:
            sd = 7.0
        else:
            sd = max(
                float(np.sqrt(np.average((values - mean) ** 2, weights=weights))), 7.0
            )
    chosen = rng.choice(len(values), size=size, p=weights)
    return (np.clip(rng.normal(values[chosen], sd), MIN_DURATION_DAYS, MAX_DURATION_DAYS)
            .round().astype(int))


def _fit_duration_trend(
    closure_data: pd.DataFrame,
) -> tuple[bool, float, float, float, float]:
    """Fit log(duration) against closure year.

    Returns (enabled, slope, intercept, residual_sd, anchor_log). Needs at
    least four winters: below that a two-parameter fit has almost no residual
    degrees of freedom and the spread estimate is meaningless.
    """
    if len(closure_data) < 4:
        return False, 0.0, 0.0, 0.0, 0.0
    years = np.array(
        [pd.Timestamp(d).year for d in closure_data["closed_date"]], dtype=float
    )
    log_durations = np.log(closure_data["duration_days"].astype(float).to_numpy())
    slope, intercept = np.polyfit(years, log_durations, 1)
    residuals = log_durations - np.polyval([slope, intercept], years)
    residual_sd = max(float(residuals.std(ddof=1)), 0.05)
    return True, float(slope), float(intercept), residual_sd, float(log_durations.mean())


def _trend_duration_samples(
    model: "ClosureModel", rng: np.random.Generator, size: int
) -> np.ndarray:
    """Draw durations from the trend fit, shrunk, inflated, floored, clipped."""
    predicted_log = model.trend_intercept + model.trend_slope * model.season_year
    centre = (
        (1.0 - TREND_SHRINK) * predicted_log + TREND_SHRINK * model.trend_anchor_log
    )
    centre = max(centre, float(np.log(TREND_FLOOR_DAYS)))
    draws = rng.normal(centre, model.trend_residual_sd * TREND_SPREAD_INFLATION, size)
    return (
        np.clip(np.exp(draws), MIN_DURATION_DAYS, MAX_DURATION_DAYS)
        .round()
        .astype(int)
    )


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

    (
        trend_enabled,
        trend_slope,
        trend_intercept,
        trend_residual_sd,
        trend_anchor_log,
    ) = _fit_duration_trend(closure_data) if len(closure_data) else (
        False, 0.0, 0.0, 0.0, 0.0
    )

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
        trend_enabled=trend_enabled,
        trend_slope=trend_slope,
        trend_intercept=trend_intercept,
        trend_residual_sd=trend_residual_sd,
        trend_anchor_log=trend_anchor_log,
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
    use_trend = TREND_DURATION and model.trend_enabled
    if use_trend:
        # Independent of the start date, so this vectorises.
        duration_values = _trend_duration_samples(model, rng, count)
    for i, start_date in enumerate([] if use_trend else start_dates):
        if model.conditional_enabled and not USE_EMPIRICAL_DURATION:
            start_timestamp = pd.Timestamp(start_date)
            cumulative_snow = cumulative_snowfall(weather, start_timestamp)
            log_duration = (
                model.conditional_intercept
                + model.conditional_slope * cumulative_snow
                + rng.normal(0, model.conditional_residual_sd)
            )
            duration_values[i] = int(
                np.clip(np.rint(np.exp(log_duration)),
                        MIN_DURATION_DAYS, MAX_DURATION_DAYS)
            )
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
        "start_method": "fitted kernel model on observed closure offsets",
        "duration_method": "log-linear trend on closure year, shrunk and spread-inflated" if (TREND_DURATION and model.trend_enabled) else (
            "empirical resampling of observed durations with "
            f"{DURATION_JITTER_DAYS:.0f}-day jitter"
            if USE_EMPIRICAL_DURATION and not (TREND_DURATION and model.trend_enabled)
            else "fitted model"
        ),
        "conditional_log_duration_fitted": model.conditional_enabled,
        "conditional_log_duration_used": (
            model.conditional_enabled and not USE_EMPIRICAL_DURATION
        ),
        "duration_bounds_days": [MIN_DURATION_DAYS, MAX_DURATION_DAYS],
        "trend_duration_used": bool(TREND_DURATION and model.trend_enabled),
        "trend_annual_change_pct": (
            round(100.0 * (np.exp(model.trend_slope) - 1.0), 1)
            if model.trend_enabled
            else None
        ),
        "trend_central_estimate_days": (
            round(
                float(
                    max(
                        np.exp(
                            (1.0 - TREND_SHRINK)
                            * (model.trend_intercept + model.trend_slope * model.season_year)
                            + TREND_SHRINK * model.trend_anchor_log
                        ),
                        TREND_FLOOR_DAYS,
                    )
                ),
                1,
            )
            if model.trend_enabled
            else None
        ),
        "trend_spread_inflation": TREND_SPREAD_INFLATION if model.trend_enabled else None,
        "trend_shrink": TREND_SHRINK if model.trend_enabled else None,
        "trend_floor_days": TREND_FLOOR_DAYS if model.trend_enabled else None,
        "season_year": model.season_year,
    }
    print(
        f"Wrote {len(winters)} closure scenarios to {csv_path} and {parquet_path}"
    )
    print(json.dumps(fit_metadata, indent=2))


if __name__ == "__main__":
    main()
