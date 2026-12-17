"""Statutory entitlements are fixed; assumptions are editable modelling choices.

Kerosene is in kilolitres and deliberately shares the tonne capacity budget.
Planning targets never depend on the eventual winter duration.
"""
from __future__ import annotations

from .types import COMMODITIES, Centre

# Statutory entitlements: do not tune these to improve a plan's score.
KG_PER_SOUL_PHH_MONTH = 5.0
KG_PER_CARD_AAY_MONTH = 35.0
KG_PER_SOUL_NPNH_MONTH = 5.0
LITRES_KEROSENE_PER_HOUSEHOLD_MONTH = 5.0
RICE_SHARE = 0.84
ATTA_SHARE = 0.16

# Assumptions: explicitly editable, independent of scenario outcomes.
KG_FODDER_PER_HOUSEHOLD_MONTH = 120.0
FODDER_CIRCLE_MULTIPLIER = {"Changthang": 3.0, "Nyoma": 2.5, "Durbuk": 2.0}
DEFAULT_FODDER_CIRCLE_MULTIPLIER = 1.0
KG_MEDICINE_PER_1000_POP_MONTH = 15.0
PLANNING_MONTHS = 3.0
DAYS_PER_MONTH = 30.0

# Unit conversions.
KG_PER_MT = 1000.0
LITRES_PER_KILOLITRE = 1000.0
MEDICINE_POPULATION_UNIT = 1000.0


def foodgrain_kg_per_month(c: Centre) -> float:
    """AAY uses cards, rather than the population estimate used for medicine."""
    return (c.souls_phh * KG_PER_SOUL_PHH_MONTH
            + c.cards_aay * KG_PER_CARD_AAY_MONTH
            + c.souls_npnh * KG_PER_SOUL_NPNH_MONTH)


def monthly_requirement_mt(c: Centre, commodity: str) -> float:
    """Keep mixed physical units explicit at the entitlement boundary."""
    if commodity in ("rice", "atta"):
        return foodgrain_kg_per_month(c) * (RICE_SHARE if commodity == "rice" else ATTA_SHARE) / KG_PER_MT
    if commodity == "kerosene":
        return c.households * LITRES_KEROSENE_PER_HOUSEHOLD_MONTH / LITRES_PER_KILOLITRE
    if commodity == "fodder":
        return c.households * KG_FODDER_PER_HOUSEHOLD_MONTH * FODDER_CIRCLE_MULTIPLIER.get(c.circle, DEFAULT_FODDER_CIRCLE_MULTIPLIER) / KG_PER_MT
    if commodity == "medicine":
        return c.population / MEDICINE_POPULATION_UNIT * KG_MEDICINE_PER_1000_POP_MONTH / KG_PER_MT
    raise ValueError(f"Unknown commodity: {commodity!r}")


def requirement_for_isolation_mt(c: Centre, commodity: str, isolation_days: int) -> float:
    """Use realised duration only when estimating isolation consumption."""
    return monthly_requirement_mt(c, commodity) * isolation_days / DAYS_PER_MONTH


def planning_target_mt(c: Centre, commodity: str, safety_multiplier: float) -> float:
    """Prevent hindsight from leaking into pre-closure stocking decisions."""
    return monthly_requirement_mt(c, commodity) * PLANNING_MONTHS * safety_multiplier


def build_demand_table(centres: list[Centre]) -> dict[tuple[str, str], float]:
    """Let scenario searches reuse monthly demand rather than recomputing it."""
    return {(c.centre_id, k): monthly_requirement_mt(c, k) for c in centres for k in COMMODITIES}
