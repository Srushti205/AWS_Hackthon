from __future__ import annotations

from dataclasses import replace

import pytest

from engine.demand import planning_target_mt
from engine.fixtures import toy_case
from engine.plan import (MAX_ALLOCATION_PASSES, PLANNING_WEEKS, allocate, build_access_weights,
                         even_spread_plan, flat_six_month_plan, is_legal)
from engine.types import COMMODITIES


def test_named_plans_and_legality() -> None:
    plan = even_spread_plan()
    assert is_legal(plan) and is_legal(flat_six_month_plan())
    invalid = [replace(plan, weekly_fractions=(1.5,) + (0.0,) * 15),
               replace(plan, weekly_fractions=(0.0,)),
               replace(plan, weekly_fractions=(-0.1,) + (0.0,) * 15),
               replace(plan, weekly_fractions=(float("nan"),) * 16),
               replace(plan, access_priority=1.1), replace(plan, access_priority=float("nan")),
               replace(plan, safety_multiplier=0.4), replace(plan, safety_multiplier=float("inf")),
               replace(plan, commodity_order=("rice",) * 5)]
    assert all(not is_legal(candidate) for candidate in invalid)
    assert is_legal(replace(plan, weekly_fractions=(1.0 + 5e-10,) + (0.0,) * 15))


def test_allocation_equal_needs_when_budget_suffices() -> None:
    centres, _ = toy_case()
    targets = {(c.centre_id, k): planning_target_mt(c, k, 1.0) for c in centres for k in COMMODITIES}
    total = sum(targets.values())
    plan = replace(even_spread_plan(1.0), weekly_fractions=(1.0,) + (0.0,) * (PLANNING_WEEKS - 1))
    result = allocate(plan, 0, targets, {}, centres, build_access_weights(centres), total, total)
    assert result == pytest.approx(targets)


@pytest.mark.parametrize("priority, expected", [
    (0.0, (1.0, 1.0, 1.0)),
    (0.5, (5 / 9, 8 / 9, 14 / 9)),
    (1.0, (3 / 11, 9 / 11, 21 / 11)),
])
def test_scarce_capacity_proportions_and_commodity_order(priority: float, expected: tuple[float, ...]) -> None:
    centres, _ = toy_case()
    plan = replace(even_spread_plan(), access_priority=priority, commodity_order=tuple(reversed(COMMODITIES)))
    need = {(c.centre_id, k): 10.0 for c in centres for k in COMMODITIES}
    result = allocate(plan, 0, need, {}, centres, build_access_weights(centres), 3.0, 150.0)
    assert result == pytest.approx({(c.centre_id, "medicine"): amount for c, amount in zip(centres, expected)})
    assert build_access_weights(centres) == {"road": 1.0, "track": 3.0, "walk_in": 7.0}


def test_equal_needs_receive_exactly_equal_shares_under_scarcity() -> None:
    centres, _ = toy_case()
    need = {(c.centre_id, k): 10.0 for c in centres for k in COMMODITIES}
    result = allocate(even_spread_plan(), 0, need, {}, centres, build_access_weights(centres), 3.0, 150.0)
    assert result == {(c.centre_id, "rice"): 1.0 for c in centres}


def test_volume_priority_shares_budget_proportionally_to_outstanding_need() -> None:
    centres, _ = toy_case()
    plan = replace(even_spread_plan(), weekly_fractions=(1.0,) + (0.0,) * (PLANNING_WEEKS - 1))
    need = {(c.centre_id, "rice"): amount for c, amount in zip(centres, (10.0, 20.0, 30.0))}
    result = allocate(plan, 0, need, {}, centres, build_access_weights(centres), 6.0, 60.0)
    assert result == {(c.centre_id, "rice"): amount for c, amount in zip(centres, (1.0, 2.0, 3.0))}


def test_access_priority_changes_shares_smoothly() -> None:
    centres, _ = toy_case()
    need = {(c.centre_id, k): 10.0 for c in centres for k in COMMODITIES}
    results = [allocate(replace(even_spread_plan(), access_priority=priority), 0, need, {},
                        centres, build_access_weights(centres), 3.0, 150.0)
               for priority in (0.0, 0.25, 0.5, 0.75, 1.0)]
    for previous, current in zip(results, results[1:]):
        assert 0 < current[("road", "rice")] < previous[("road", "rice")]
        assert previous[("walk_in", "rice")] < current[("walk_in", "rice")] < 3.0
        assert sum(current.values()) == pytest.approx(3.0)


@pytest.mark.parametrize("cap", ["need", "storage"])
def test_capped_share_is_redistributed(cap: str) -> None:
    toy, _ = toy_case()
    centres = [replace(toy[0], centre_id="a", storage_capacity_mt=1.0 if cap == "storage" else 50.0),
               replace(toy[0], centre_id="b")]
    need = {("a", "rice"): 1.0 if cap == "need" else 20.0, ("b", "rice"): 20.0}
    plan = replace(even_spread_plan(), access_priority=1.0,
                   weekly_fractions=(1.0,) + (0.0,) * (PLANNING_WEEKS - 1))
    result = allocate(plan, 0, need, {}, centres, build_access_weights(centres), 10.0, sum(need.values()))
    assert result == {("a", "rice"): 1.0, ("b", "rice"): 9.0}


def test_redistribution_uses_original_priorities() -> None:
    toy, _ = toy_case()
    centres = [replace(toy[0], centre_id=cid, storage_capacity_mt=capacity)
               for cid, capacity in (("a", 1.0), ("b", 50.0), ("c", 50.0))]
    need = {("a", "rice"): 10.0, ("b", "rice"): 20.0, ("c", "rice"): 30.0}
    plan = replace(even_spread_plan(), weekly_fractions=(1.0,) + (0.0,) * (PLANNING_WEEKS - 1))
    result = allocate(plan, 0, need, {}, centres, build_access_weights(centres), 12.0, 60.0)
    assert result == pytest.approx({("a", "rice"): 1.0, ("b", "rice"): 4.4, ("c", "rice"): 6.6})


def test_three_total_passes_leave_further_redistribution_unspent() -> None:
    toy, _ = toy_case()
    centres = [replace(toy[0], centre_id=str(i), storage_capacity_mt=capacity)
               for i, capacity in enumerate((1.0, 22.0, 25.0, 30.0, 100.0))]
    need = {(c.centre_id, "rice"): 100.0 for c in centres}
    plan = replace(even_spread_plan(), access_priority=1.0,
                   weekly_fractions=(0.2,) + (0.0,) * (PLANNING_WEEKS - 1))
    result = allocate(plan, 0, need, {}, centres, build_access_weights(centres), 100.0, 500.0)
    assert MAX_ALLOCATION_PASSES == 3
    assert result == pytest.approx({("0", "rice"): 1.0, ("1", "rice"): 22.0,
                                    ("2", "rice"): 25.0, ("3", "rice"): 25 + 2 / 3,
                                    ("4", "rice"): 25 + 2 / 3})
    assert 100.0 - sum(result.values()) == pytest.approx(2 / 3)


def test_shared_storage_and_non_mutation() -> None:
    centres, _ = toy_case()
    centres = [replace(c, storage_capacity_mt=1.0) for c in centres]
    plan = even_spread_plan()
    need = {(c.centre_id, k): 10.0 for c in centres for k in COMMODITIES}
    stock = {(c.centre_id, "medicine"): 0.75 for c in centres}
    before = need.copy(), stock.copy()
    result = allocate(plan, 0, need, stock, centres, build_access_weights(centres), 100.0, 150.0)
    assert sum(result.values()) == 0.75
    assert all(sum(v for (cid, _), v in result.items() if cid == c.centre_id) == 0.25 for c in centres)
    assert (need, stock) == before
    assert allocate(plan, 0, need, stock, centres, build_access_weights(centres), 0.0, 150.0) == {}


def test_allocation_is_independent_of_mapping_and_centre_order() -> None:
    centres, _ = toy_case()
    needs = {(c.centre_id, k): 1.0 for c in centres for k in COMMODITIES}
    weights = build_access_weights(centres)
    result = allocate(even_spread_plan(), 0, needs, {}, centres, weights, 0.5, 15.0)
    assert result == {(c.centre_id, "rice"): 1 / 6 for c in centres}
    assert result == allocate(even_spread_plan(), 0, dict(reversed(list(needs.items()))), {},
                              list(reversed(centres)), weights, 0.5, 15.0)
