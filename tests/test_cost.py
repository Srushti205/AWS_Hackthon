from __future__ import annotations

from dataclasses import replace
from datetime import timedelta

import pytest

import engine
from engine import Outcome, breakdown, score, simulate
from engine.cost import LAMBDA_EXCESS, SHORTAGE_DAY_VALUE
from engine.fixtures import toy_case
from engine.plan import even_spread_plan, flat_six_month_plan


def test_public_exports() -> None:
    assert set(engine.__all__) == {"simulate", "score", "breakdown", "Winter", "Centre", "Plan", "Outcome"}


def test_zero_cost() -> None:
    outcome = Outcome(0)
    assert score(outcome) == 0.0
    assert set(breakdown(outcome).values()) == {0.0}


def test_hand_computed_breakdown() -> None:
    outcome = Outcome(
        7,
        shortage_days={("road", "rice"): 2.0, ("walk", "medicine"): 0.5, ("road", "atta"): 1.0},
        leftover_mt={("road", "rice"): 1.25, ("walk", "atta"): 0.75},
        access_weight={"road": 1.0, "walk": 7.0},
        transport_cost=1234.5, undelivered_mt=4.0, delivered_mt=8.0,
    )
    assert breakdown(outcome) == {
        "weighted_shortage_days": 23.0,
        "shortage_cost": 23.0 * SHORTAGE_DAY_VALUE,
        "excess_mt": 2.0,
        "excess_cost": 3000.0,
        "transport_cost": 1234.5,
        "undelivered_mt": 4.0,
        "storage_limited_mt": 0.0,
        "delivered_mt": 8.0,
        "centres_short": 2.0,
        # No population on this hand-built Outcome, so the weighting falls back
        # to 1.0 and the costs above are unchanged by it.
        "affected_person_days": 0.0,
        "people_affected": 0.0,
        "total": 23.0 * SHORTAGE_DAY_VALUE + 2.0 * LAMBDA_EXCESS + 1234.5,
    }
    assert score(outcome) == (23.0 * SHORTAGE_DAY_VALUE
                              + 2.0 * LAMBDA_EXCESS + 1234.5)


def test_access_weight_and_missing_weight() -> None:
    road = Outcome(0, shortage_days={("a", "rice"): 2.0}, access_weight={"a": 1.0})
    walk = replace(road, access_weight={"a": 7.0})
    missing = replace(road, access_weight={})
    # 2 shortage-days of rice at criticality 3.0, access weight 1.0.
    assert score(road) == score(missing) == 2.0 * 3.0 * SHORTAGE_DAY_VALUE
    assert score(walk) == 7 * score(road)


@pytest.mark.parametrize("duration", [20, 69, 150])
@pytest.mark.parametrize("plan", [flat_six_month_plan(), even_spread_plan(1.0)])
def test_breakdown_total_matches_score_for_toy_scenarios(duration: int, plan: engine.Plan) -> None:
    centres, winter = toy_case()
    winter = replace(winter, duration_days=duration,
                     closure_end=winter.closure_start + timedelta(days=duration))
    outcome = simulate(plan, winter, centres)
    assert breakdown(outcome)["total"] == score(outcome)


def test_three_month_plan_scores_lower_than_baseline() -> None:
    centres, winter = toy_case()
    lean = simulate(even_spread_plan(1.0), winter, centres)
    baseline = simulate(flat_six_month_plan(), winter, centres)
    assert score(lean) < score(baseline)


def test_dictionary_insertion_order_cannot_change_score() -> None:
    values = {("a", "medicine"): 1e16, ("b", "medicine"): 1.0, ("c", "medicine"): 1.0}
    outcome = Outcome(0, shortage_days=values, leftover_mt=values.copy())
    reversed_outcome = replace(outcome, shortage_days=dict(reversed(list(values.items()))),
                               leftover_mt=dict(reversed(list(values.items()))))
    assert breakdown(outcome) == breakdown(reversed_outcome)
    assert score(outcome) == score(reversed_outcome)
