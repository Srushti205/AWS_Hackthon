from __future__ import annotations

from dataclasses import replace
from datetime import date, timedelta
from importlib import import_module

import pytest

from engine.demand import build_demand_table
from engine.fixtures import toy_case
from engine.plan import build_access_weights, even_spread_plan, flat_six_month_plan
from engine.simulate import planning_start, simulate
from engine.types import COMMODITIES


def test_baseline_and_three_month_stock() -> None:
    centres, winter = toy_case()
    baseline = simulate(flat_six_month_plan(), winter, centres)
    lean = simulate(even_spread_plan(1.0), winter, centres)
    assert baseline.shortage_days == lean.shortage_days == {}
    assert baseline.delivered_mt == pytest.approx(54.027)
    assert lean.delivered_mt == pytest.approx(27.0135)
    assert baseline.total_target_mt == pytest.approx(54.027)
    assert lean.total_target_mt == pytest.approx(27.0135)
    assert sum(baseline.leftover_mt.values()) == pytest.approx(33.0165)
    assert sum(lean.leftover_mt.values()) == pytest.approx(6.003)


def test_determinism_and_caller_inputs_unchanged() -> None:
    centres, winter = toy_case()
    demand, weights = build_demand_table(centres), build_access_weights(centres)
    originals = demand.copy(), weights.copy()
    first = simulate(even_spread_plan(), winter, centres, demand, weights)
    second = simulate(even_spread_plan(), winter, centres, demand, weights)
    assert first == second
    assert (demand, weights) == originals
    assert first.access_weight is not weights
    assert first == simulate(even_spread_plan(), winter, centres,
                             dict(reversed(list(demand.items()))), dict(reversed(list(weights.items()))))
    reordered = simulate(even_spread_plan(), winter, list(reversed(centres)),
                         dict(reversed(list(demand.items()))), dict(reversed(list(weights.items()))))
    assert repr(first) == repr(second) == repr(reordered)


def test_week_two_closure_counts_stranded_and_unsent(monkeypatch: pytest.MonkeyPatch) -> None:
    module = import_module("engine.simulate")
    original = module.allocate
    dispatched = []

    def recording(*args, **kwargs):
        result = original(*args, **kwargs)
        dispatched.extend(result.values())
        return result

    monkeypatch.setattr(module, "allocate", recording)
    centres, winter = toy_case()
    start = date(2026, 9, 15)
    winter = replace(winter, closure_start=start, closure_end=start + timedelta(days=winter.duration_days))
    plan = replace(even_spread_plan(1.0), access_priority=1.0)
    outcome = simulate(plan, winter, centres)
    assert 0 < outcome.delivered_mt < sum(dispatched)
    stranded = sum(dispatched) - outcome.delivered_mt
    unsent = outcome.total_target_mt - sum(dispatched)
    assert stranded > 0 and unsent > 0
    assert outcome.undelivered_mt == pytest.approx(stranded + unsent)
    assert outcome.delivered_mt + outcome.undelivered_mt == pytest.approx(outcome.total_target_mt, abs=1e-6, rel=0.0)
    assert outcome.undelivered_mt > outcome.total_target_mt / 2
    assert outcome.transport_cost > 0


def test_zero_population() -> None:
    centres, winter = toy_case()
    empty = replace(centres[0], souls_phh=0, souls_npnh=0, cards_aay=0, households=0)
    result = simulate(even_spread_plan(), winter, [empty])
    assert result.shortage_days == result.leftover_mt == {}
    assert result.delivered_mt == result.undelivered_mt == result.transport_cost == result.total_target_mt == 0.0


def test_week_zero_closure() -> None:
    centres, winter = toy_case()
    start = date(2026, 9, 1)
    winter = replace(winter, closure_start=start, closure_end=start + timedelta(days=winter.duration_days))
    outcome = simulate(even_spread_plan(), winter, centres)
    assert outcome.delivered_mt == outcome.transport_cost == 0.0
    assert outcome.undelivered_mt == outcome.total_target_mt == pytest.approx(40.52025)
    assert len(outcome.shortage_days) == 15
    assert set(outcome.shortage_days.values()) == {70.0}


def test_storage_includes_shipments_in_transit() -> None:
    """Storage caps what lands, and what cannot be stored is not a delivery failure.

    The target is clamped to the shed, so the 8.2 MT with nowhere to go is
    reported as storage_limited_mt rather than undelivered_mt. Nothing is
    hidden by that: the centre still runs short during isolation and still
    carries the shortage cost. Only the accounting label moved, from "we
    failed to deliver it" to "there was never anywhere to put it".
    """
    centres, winter = toy_case()
    centre = replace(centres[2], storage_capacity_mt=0.8)
    outcome = simulate(even_spread_plan(1.0), winter, [centre])
    assert outcome.delivered_mt == pytest.approx(0.8)
    assert outcome.delivered_mt <= centre.storage_capacity_mt + 1e-9
    assert outcome.total_target_mt == pytest.approx(0.8)
    assert outcome.undelivered_mt == pytest.approx(0.0)
    assert outcome.storage_limited_mt == pytest.approx(9.0045 - 0.8)
    assert outcome.delivered_mt + outcome.undelivered_mt == pytest.approx(outcome.total_target_mt, abs=1e-6, rel=0.0)
    # The consequence still lands where it matters.
    assert outcome.shortage_days


def test_long_closure_sparse_nonnegative_outputs() -> None:
    centres, winter = toy_case()
    winter = replace(winter, duration_days=150, closure_end=winter.closure_start + timedelta(days=150))
    outcome = simulate(even_spread_plan(1.0), winter, centres)
    assert outcome.centres_short() == {c.centre_id for c in centres}
    assert all(v > 0 for mapping in (outcome.shortage_days, outcome.max_shortage_mt, outcome.leftover_mt) for v in mapping.values())
    assert set(outcome.shortage_days) == {(c.centre_id, k) for c in centres for k in COMMODITIES}
    assert outcome.leftover_mt == {}


def test_dispatch_cannot_see_duration() -> None:
    centres, winter = toy_case()
    longer = replace(winter, duration_days=150, closure_end=winter.closure_start + timedelta(days=150))
    first, second = [simulate(even_spread_plan(), w, centres) for w in (winter, longer)]
    assert (first.delivered_mt, first.undelivered_mt, first.transport_cost) == (second.delivered_mt, second.undelivered_mt, second.transport_cost)
    assert first.total_shortage_days() < second.total_shortage_days()


def test_season_year_and_empty_centres() -> None:
    _, winter = toy_case()
    assert planning_start(winter) == date(2026, 9, 1)
    assert planning_start(replace(winter, closure_start=date(2026, 12, 15))) == date(2026, 9, 1)
    outcome = simulate(even_spread_plan(), winter, [])
    assert outcome.delivered_mt == outcome.transport_cost == outcome.undelivered_mt == outcome.total_target_mt == 0.0
    assert outcome.shortage_days == outcome.leftover_mt == {}


@pytest.mark.parametrize("fraction", [0.0, 0.5])
def test_partial_or_zero_plan_counts_unsent_target(fraction: float) -> None:
    centres, winter = toy_case()
    plan = replace(even_spread_plan(1.0), weekly_fractions=(fraction,) + (0.0,) * 15)
    outcome = simulate(plan, winter, centres, week_capacity_mt=100.0)
    assert outcome.delivered_mt == pytest.approx(27.0135 * fraction)
    assert outcome.undelivered_mt == pytest.approx(27.0135 * (1 - fraction))
    assert outcome.delivered_mt + outcome.undelivered_mt == pytest.approx(outcome.total_target_mt, abs=1e-6, rel=0.0)
    if fraction == 0:
        assert outcome.transport_cost == 0.0


@pytest.mark.parametrize("closing_day,delivered", [(8, 0.0), (9, 9.0045)])
def test_arrival_must_precede_exact_closure_date(closing_day: int, delivered: float) -> None:
    centres, winter = toy_case()
    start = date(2026, 9, closing_day)
    winter = replace(winter, closure_start=start, closure_end=start + timedelta(days=69))
    plan = replace(even_spread_plan(1.0), weekly_fractions=(1.0,) + (0.0,) * 15)
    outcome = simulate(plan, winter, [centres[0]], week_capacity_mt=100.0)
    assert outcome.delivered_mt == pytest.approx(delivered)
    assert outcome.delivered_mt + outcome.undelivered_mt == pytest.approx(9.0045)
    assert outcome.transport_cost == pytest.approx(9.0045 * 50 * 12)


def test_last_week_walk_in_shipments_land_after_planning_window() -> None:
    centres, winter = toy_case()
    plan = replace(even_spread_plan(1.0), weekly_fractions=(0.0,) * 15 + (1.0,))
    outcome = simulate(plan, winter, [centres[2]], week_capacity_mt=100.0)
    assert outcome.delivered_mt == pytest.approx(9.0045)
    assert outcome.undelivered_mt == pytest.approx(0.0, abs=1e-9)
    assert outcome.shortage_days == {}


def test_shortage_is_prorated_and_duration_rounded() -> None:
    centres, winter = toy_case()
    centre = centres[0]
    demand = {(centre.centre_id, k): 1.0 if k == "rice" else 0.0 for k in COMMODITIES}
    plan = replace(even_spread_plan(0.5), weekly_fractions=(1.0,) + (0.0,) * 15)
    outcome = simulate(plan, winter, [centre], demand=demand, week_capacity_mt=2.0)
    assert outcome.delivered_mt == 1.5  # 45 days' rice, consumed over 10 rounded weeks.
    assert outcome.shortage_days == pytest.approx({("road", "rice"): 25.0})
    assert outcome.max_shortage_mt == pytest.approx({("road", "rice"): 7 / 30})
    assert outcome.leftover_mt == {}


def test_access_priority_reduces_walk_in_shortage_under_scarcity() -> None:
    centres, winter = toy_case()
    start = date(2026, 11, 24)
    winter = replace(winter, closure_start=start, closure_end=start + timedelta(days=69))
    volume = simulate(even_spread_plan(2.0), winter, centres, week_capacity_mt=3.0)
    priority = simulate(replace(even_spread_plan(2.0), access_priority=1.0),
                        winter, centres, week_capacity_mt=3.0)
    shortages = lambda result, cid: sum(value for (centre_id, _), value in result.shortage_days.items() if centre_id == cid)
    assert shortages(volume, "road") == shortages(volume, "track")
    assert shortages(volume, "walk_in") - shortages(volume, "road") < 7.0
    assert shortages(priority, "walk_in") < shortages(priority, "road")
    assert shortages(priority, "walk_in") < shortages(volume, "walk_in")
    for outcome in (volume, priority):
        assert outcome.delivered_mt + outcome.undelivered_mt == pytest.approx(outcome.total_target_mt, abs=1e-6, rel=0.0)
