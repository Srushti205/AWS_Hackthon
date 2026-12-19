"""Every figure here is invented and must never be quoted as real.

Named synthetic sampling choices are not calibrated domain assumptions. A local,
seeded quantile sequence makes fixtures reproducible without random APIs or state.
"""
from __future__ import annotations

from datetime import date, timedelta
from math import exp, log
from statistics import NormalDist

from .types import Centre, Winter

# Invented fixture settings, including otherwise unspecified distribution parameters.
FIXTURE_SEASON_YEAR = 2026
# Widened to span the model's sampled closure starts (1 Nov to 30 Apr) rather
# than the narrow mid-December to early-March window these fixtures used.
# The narrow window hid a real effect: access_priority only changes what is on
# hand at isolation when the closure truncates the dispatch window. With every
# closure starting late, everything shipped regardless of priority, so varying
# access_priority moved cargo between weeks and left the score byte-identical.
# Early closures are exactly the case access prioritisation exists to hedge.
EARLIEST_CLOSURE = date(FIXTURE_SEASON_YEAR, 11, 1)
LATEST_CLOSURE = date(FIXTURE_SEASON_YEAR + 1, 4, 30)
CLOSURE_EARLY_SKEW = 2.0
# Shaped to match the closure model's current output rather than the old
# five-winter record. Zojila closures have shortened sharply as BRO's clearance
# capability improved - the fitted model's sampled durations now have a median
# near 35 days and a 90th percentile near 54, where these fixtures previously
# assumed a 69-day median. Anything tuned against the old numbers was tuned for
# closures twice as long as the model expects. Still invented figures: they
# imitate the shape of the real distribution, they are not drawn from it.
DURATION_MEDIAN_DAYS = 35.0
DURATION_LOG_SIGMA = 0.34
DURATION_MIN_DAYS, DURATION_MAX_DAYS = 20, 200
CIRCLES = ("Zanskar", "Changthang", "Nyoma", "Khaltsi", "Nubra", "Durbuk")
WALK_SHARE, TRACK_SHARE = 0.15, 0.20
WALK_HOURS = (3.0, 6.0, 12.0, 24.0)
POPULATION_MIN, POPULATION_MAX = 60, 900
# Invented card-category shares. Real ration cards split across AAY, PHH and
# NPHH, and AAY is paid per card (35 kg) while the others are paid per person
# (5 kg). Leaving AAY at zero, as these fixtures once did, left the per-card
# branch of foodgrain_kg_per_month unexercised by every test in the suite.
AAY_CARD_SHARE, NPNH_SOUL_SHARE = 0.16, 0.36
PEOPLE_PER_HOUSEHOLD = 5
STORAGE_MIN_MT, STORAGE_MAX_MT = 15.0, 90.0
DISTANCE_MIN_KM, DISTANCE_MAX_KM = 15.0, 220.0
SYNTHETIC_LAT, SYNTHETIC_LON, SYNTHETIC_ALTITUDE_M = 34.0, 77.0, 3500
TOY_POPULATION, TOY_HOUSEHOLDS = 100, 20
TOY_STORAGE_MT, TOY_DISTANCE_KM, TOY_WALK_HOURS = 50.0, 50.0, 24.0
TOY_CLOSURE_START, TOY_DURATION_DAYS = date(2027, 1, 1), 69
# Arithmetic sequence parameters only; they carry no physical meaning.
_MODULUS, _MULTIPLIER, _INCREMENT = 2**32, 1664525, 1013904223


def _quantiles(seed: int, count: int) -> list[float]:
    state = seed % _MODULUS
    values = []
    for _ in range(count):
        state = (_MULTIPLIER * state + _INCREMENT) % _MODULUS
        values.append((state + 0.5) / _MODULUS)
    return values


def make_winters(n: int = 20, seed: int = 7) -> list[Winter]:
    """Cover a synthetic season reproducibly without touching global state."""
    quantiles = _quantiles(seed, max(0, n) * 2)
    span = (LATEST_CLOSURE - EARLIEST_CLOSURE).days
    winters = []
    for i in range(n):
        start = EARLIEST_CLOSURE + timedelta(days=int(span * quantiles[2 * i] ** CLOSURE_EARLY_SKEW))
        duration = round(exp(log(DURATION_MEDIAN_DAYS) + DURATION_LOG_SIGMA * NormalDist().inv_cdf(quantiles[2 * i + 1])))
        duration = min(DURATION_MAX_DAYS, max(DURATION_MIN_DAYS, duration))
        winters.append(Winter(i, start, start + timedelta(days=duration), duration, 1.0 / n))
    return winters


def make_centres(n: int = 40, seed: int = 11) -> list[Centre]:
    """Supply varied synthetic demand and access without external datasets."""
    values = _quantiles(seed, max(0, n) * 6)
    centres = []
    for i in range(n):
        access, walking, population, storage, distance, circle = values[i * 6:(i + 1) * 6]
        kind = "walk_in" if access < WALK_SHARE else "track" if access < WALK_SHARE + TRACK_SHARE else "road"
        souls = POPULATION_MIN + int(population * (POPULATION_MAX - POPULATION_MIN + 1))
        households = round(souls / PEOPLE_PER_HOUSEHOLD)
        # Split the population across the three categories the way a real
        # centre's cards do, so both entitlement branches carry load.
        cards_aay = round(households * AAY_CARD_SHARE)
        souls_npnh = round(souls * NPNH_SOUL_SHARE)
        souls_phh = souls - souls_npnh - cards_aay * PEOPLE_PER_HOUSEHOLD
        centres.append(Centre(
            f"centre-{i:04d}", f"Invented centre {i}", "Invented district",
            CIRCLES[int(circle * len(CIRCLES))], SYNTHETIC_LAT, SYNTHETIC_LON,
            SYNTHETIC_ALTITUDE_M, max(souls_phh, 0), cards_aay, souls_npnh, households,
            DISTANCE_MIN_KM + distance * (DISTANCE_MAX_KM - DISTANCE_MIN_KM),
            WALK_HOURS[int(walking * len(WALK_HOURS))] if kind == "walk_in" else 0.0,
            kind, STORAGE_MIN_MT + storage * (STORAGE_MAX_MT - STORAGE_MIN_MT), "Invented depot",
        ))
    return centres


def toy_case() -> tuple[list[Centre], Winter]:
    """Hold demand fixed so tests isolate access effects; IDs must remain unique."""
    centres = [Centre(
        kind, "Toy centre", "Invented district", "Zanskar", SYNTHETIC_LAT,
        SYNTHETIC_LON, SYNTHETIC_ALTITUDE_M, TOY_POPULATION, 0, 0, TOY_HOUSEHOLDS,
        TOY_DISTANCE_KM, hours, kind, TOY_STORAGE_MT, "Invented depot",
    ) for kind, hours in (("road", 0.0), ("track", 0.0), ("walk_in", TOY_WALK_HOURS))]
    winter = Winter(0, TOY_CLOSURE_START, TOY_CLOSURE_START + timedelta(days=TOY_DURATION_DAYS), TOY_DURATION_DAYS)
    return centres, winter
