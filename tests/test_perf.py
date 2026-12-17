from __future__ import annotations

from dataclasses import replace
from statistics import median
from time import perf_counter

import pytest

from engine.cost import breakdown, score
from engine.demand import build_demand_table
from engine.fixtures import make_centres, make_winters, toy_case
from engine.plan import build_access_weights, even_spread_plan, flat_six_month_plan
from engine.simulate import simulate, simulate_naive
from engine.types import COMMODITIES, Outcome, Plan


def _assert_equivalent(actual: Outcome, reference: Outcome) -> None:
    assert actual.scenario_id == reference.scenario_id
    assert actual.access_weight == reference.access_weight
    assert actual.delivered_mt + actual.undelivered_mt == pytest.approx(actual.total_target_mt, abs=1e-6, rel=0.0)
    for field in ("shortage_days", "max_shortage_mt", "leftover_mt"):
        assert getattr(actual, field) == pytest.approx(getattr(reference, field), abs=1e-6, rel=0.0)
    for field in ("transport_cost", "undelivered_mt", "delivered_mt", "total_target_mt"):
        assert getattr(actual, field) == pytest.approx(getattr(reference, field), abs=1e-6, rel=0.0)
    assert actual.centres_short() == reference.centres_short()
    assert actual.total_shortage_days() == pytest.approx(reference.total_shortage_days(), abs=1e-6, rel=0.0)
    assert score(actual) == pytest.approx(score(reference), abs=1e-6, rel=0.0)
    assert breakdown(actual) == pytest.approx(breakdown(reference), abs=1e-6, rel=0.0)


@pytest.mark.parametrize("plan", [
    flat_six_month_plan(),
    even_spread_plan(1.0),
    replace(even_spread_plan(1.5), access_priority=0.65, commodity_order=tuple(reversed(COMMODITIES))),
], ids=["baseline", "three-month", "mixed-priority"])
def test_fast_matches_reference_for_twenty_winters(plan: Plan) -> None:
    centres = make_centres(100)
    demand, weights = build_demand_table(centres), build_access_weights(centres)
    for winter in make_winters(20):
        actual = simulate(plan, winter, centres, demand, weights)
        reference = simulate_naive(plan, winter, centres, demand, weights)
        _assert_equivalent(actual, reference)


def test_fast_matches_reference_with_empty_centres() -> None:
    _, winter = toy_case()
    plan = even_spread_plan()
    actual = simulate(plan, winter, [], {}, {})
    _assert_equivalent(actual, simulate_naive(plan, winter, [], {}, {}))
    assert actual.shortage_days == actual.max_shortage_mt == actual.leftover_mt == {}
    assert actual.total_target_mt == actual.delivered_mt == actual.undelivered_mt == 0.0


def test_fast_matches_reference_with_zero_and_tiny_demand() -> None:
    centres, winter = toy_case()
    demand = {(c.centre_id, commodity): 0.0 for c in centres for commodity in COMMODITIES}
    demand[("road", "rice")] = 1.0
    demand[("track", "atta")] = 1e-14
    demand[("walk_in", "medicine")] = 1e-10
    weights = build_access_weights(centres)
    plan = even_spread_plan()
    actual = simulate(plan, winter, centres, demand, weights)
    _assert_equivalent(actual, simulate_naive(plan, winter, centres, demand, weights))
    assert ("track", "atta") not in actual.shortage_days
    assert actual.shortage_days[("walk_in", "medicine")] == 70.0


def test_simulate_404_centres_under_fifty_ms() -> None:
    centres = make_centres(404)
    winter = make_winters(1)[0]
    plan = even_spread_plan()
    demand, weights = build_demand_table(centres), build_access_weights(centres)
    simulate(plan, winter, centres, demand, weights)
    elapsed = []
    for _ in range(20):
        start = perf_counter()
        simulate(plan, winter, centres, demand, weights)
        elapsed.append(perf_counter() - start)
    median_ms = median(elapsed) * 1000.0
    print(f"Median simulate time (404 centres, 20 runs): {median_ms:.3f} ms")
    assert median_ms < 50.0, f"Median scenario time was {median_ms:.3f} ms"
