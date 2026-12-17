from __future__ import annotations

from dataclasses import replace

import pytest

from engine.demand import (build_demand_table, foodgrain_kg_per_month,
                           monthly_requirement_mt, planning_target_mt,
                           requirement_for_isolation_mt)
from engine.fixtures import toy_case
from engine.types import COMMODITIES


@pytest.mark.parametrize("commodity,expected", [("rice", 0.42), ("atta", 0.08),
    ("kerosene", 0.10), ("fodder", 2.40), ("medicine", 0.0015)])
def test_hand_checked_demand(commodity: str, expected: float) -> None:
    centre = toy_case()[0][0]
    assert monthly_requirement_mt(centre, commodity) == expected


def test_target_and_isolation_are_separate() -> None:
    centre = toy_case()[0][0]
    assert planning_target_mt(centre, "rice", 2.0) == 0.42 * 3 * 2 == 2.52
    assert requirement_for_isolation_mt(centre, "rice", 69) == pytest.approx(0.966)


def test_unknown_commodity_and_zero_demand() -> None:
    centre = replace(toy_case()[0][0], souls_phh=0, households=0)
    assert all(monthly_requirement_mt(centre, k) == 0 for k in COMMODITIES)
    with pytest.raises(ValueError, match="Unknown commodity"):
        monthly_requirement_mt(centre, "diesel")


def test_entitlements_circle_and_table() -> None:
    centres, _ = toy_case()
    mixed = replace(centres[0], souls_phh=10, cards_aay=2, souls_npnh=3, circle="Nyoma")
    assert foodgrain_kg_per_month(mixed) == 135.0
    assert monthly_requirement_mt(mixed, "fodder") == 6.0
    table = build_demand_table(centres)
    assert len(table) == 15
    assert all(table[(c.centre_id, k)] == monthly_requirement_mt(c, k) for c in centres for k in COMMODITIES)
