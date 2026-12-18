"""Shortage must count people, not centres.

simulate() records shortage_days as a fraction of requirement unmet times days:
gap/weekly divides the population back out. Demand scales with population
correctly; the penalty did not. Two centres fully cut off for the same number
of days scored identically whether fifty people lived there or two thousand.
"""
from __future__ import annotations

from datetime import date

import pytest

from engine.cost import (
    REFERENCE_POPULATION,
    affected_person_days,
    breakdown,
    population_factor,
    score,
)
from engine.demand import build_demand_table
from engine.plan import build_access_weights
from engine.simulate import simulate
from engine.types import COMMODITIES, Centre, Outcome, Plan, Winter

STARVE = Plan((0.0,) * 16, 0.0, 1.0, COMMODITIES)
WINTER = Winter(1, date(2027, 1, 1), date(2027, 2, 5), 35, 1.0)


def _centre(centre_id: str, souls: int, access: str = "road", walk: float = 0.0) -> Centre:
    return Centre(centre_id, "x", "d", "Zanskar", 34.0, 77.0, 3500,
                  souls, 0, 0, max(1, souls // 5), 50.0, walk, access, 10_000.0, "depot")


def _outcome(centres: list[Centre]):
    return simulate(STARVE, WINTER, centres,
                    build_demand_table(centres), build_access_weights(centres))


def test_shortage_days_remain_population_normalised() -> None:
    """The underlying measure is unchanged; only its weighting in the score.

    Keeping shortage_days as a fraction is what makes it comparable between
    centres, so this guards against 'fixing' it in the wrong place.
    """
    outcome = _outcome([_centre("small", 50), _centre("big", 2000)])
    assert outcome.shortage_days[("small", "rice")] == pytest.approx(
        outcome.shortage_days[("big", "rice")]
    )


def test_a_larger_village_now_costs_more() -> None:
    small = score(_outcome([_centre("small", 50)]))
    big = score(_outcome([_centre("big", 2000)]))
    assert big > small


def test_cost_scales_with_the_people_affected() -> None:
    """Forty times the population, forty times the shortage cost."""
    small = score(_outcome([_centre("small", 50)]))
    big = score(_outcome([_centre("big", 2000)]))
    assert big / small == pytest.approx(40.0, rel=0.02)


def test_a_town_outweighs_a_harder_to_reach_hamlet() -> None:
    """The case that motivated this.

    A walk-in hamlet carries an access weight of 7.0 against a road town's 1.0.
    Before population weighting the hamlet dominated the objective no matter
    how few people lived there, so the plan would protect fifty people and
    abandon two thousand.
    """
    hamlet = score(_outcome([_centre("hamlet", 50, "walk_in", 24.0)]))
    town = score(_outcome([_centre("town", 2000)]))
    assert town > hamlet


def test_population_factor_is_one_at_the_reference_size() -> None:
    outcome = Outcome(1, population={"c": int(REFERENCE_POPULATION)})
    assert population_factor(outcome, "c") == pytest.approx(1.0)


def test_population_factor_defaults_to_one_when_unknown() -> None:
    """Hand-built Outcomes without population must score as they always did."""
    assert population_factor(Outcome(1), "missing") == 1.0


def test_affected_person_days_is_plain_people_times_days() -> None:
    outcome = Outcome(
        1,
        shortage_days={("a", "rice"): 10.0, ("b", "rice"): 2.0},
        population={"a": 100, "b": 50},
    )
    assert affected_person_days(outcome) == pytest.approx(10.0 * 100 + 2.0 * 50)


def test_breakdown_reports_the_human_cost() -> None:
    report = breakdown(_outcome([_centre("small", 50), _centre("big", 2000)]))
    assert report["people_affected"] == pytest.approx(2050.0, rel=0.05)
    assert report["affected_person_days"] > 0.0
