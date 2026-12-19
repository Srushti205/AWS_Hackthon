"""Tiered pricing for leftover stock.

A flat rate per tonne treats the ten-thousandth leftover tonne like the
first. These check the shape instead: nearly free while the surplus is small
enough to be used next winter, rising sharply once it is more than a centre
can work through.
"""
from __future__ import annotations

import pytest

from engine.cost import EXCESS_TIERS, LAMBDA_EXCESS, excess_cost
from engine.types import Outcome


def _centre(leftover_mt: float, monthly_mt: float = 10.0) -> Outcome:
    return Outcome(1, leftover_mt={("c", "rice"): leftover_mt},
                   monthly_demand_mt={"c": monthly_mt})


def test_nothing_left_over_costs_nothing() -> None:
    assert excess_cost(_centre(0.0)) == pytest.approx(0.0)


def test_the_first_month_is_charged_at_the_holding_rate() -> None:
    """Stock that will simply be eaten next winter is not a write-off."""
    cheapest = EXCESS_TIERS[0][1]
    assert excess_cost(_centre(10.0)) == pytest.approx(10.0 * cheapest)
    assert excess_cost(_centre(4.0)) == pytest.approx(4.0 * cheapest)


def test_tiers_price_only_the_portion_inside_them() -> None:
    """Brackets, like tax bands - not one rate applied to the whole amount."""
    first_rate, second_rate = EXCESS_TIERS[0][1], EXCESS_TIERS[1][1]
    # 20 MT at 10 MT/month: one month in the first band, one in the second.
    assert excess_cost(_centre(20.0)) == pytest.approx(
        10.0 * first_rate + 10.0 * second_rate)


def test_the_marginal_tonne_gets_dearer_and_never_cheaper() -> None:
    rates = [excess_cost(_centre(float(mt + 1))) - excess_cost(_centre(float(mt)))
             for mt in range(0, 60, 5)]
    assert rates == sorted(rates)


def test_a_small_surplus_is_cheaper_than_the_old_flat_rate(
) -> None:
    assert excess_cost(_centre(10.0)) < 10.0 * LAMBDA_EXCESS


def test_a_large_surplus_is_dearer_than_the_old_flat_rate() -> None:
    """Past about four months the tiering overtakes the flat charge."""
    assert excess_cost(_centre(100.0)) > 100.0 * LAMBDA_EXCESS


def test_tiers_scale_with_the_centre_not_the_tonnage() -> None:
    """20 MT spare is trivial at a large centre and a year's supply at a small one."""
    large = excess_cost(_centre(20.0, monthly_mt=100.0))
    small = excess_cost(_centre(20.0, monthly_mt=2.0))
    assert small > large
    assert large == pytest.approx(20.0 * EXCESS_TIERS[0][1])


def test_commodities_at_one_centre_are_pooled() -> None:
    """The shed is shared, so tiering must see the centre's total surplus."""
    split = Outcome(1, leftover_mt={("c", "rice"): 10.0, ("c", "atta"): 10.0},
                    monthly_demand_mt={"c": 10.0})
    assert excess_cost(split) == pytest.approx(excess_cost(_centre(20.0)))


def test_unknown_demand_falls_back_to_the_flat_rate() -> None:
    """Hand-built Outcomes carry no demand and must score as they always did."""
    bare = Outcome(1, leftover_mt={("c", "rice"): 7.0})
    assert excess_cost(bare) == pytest.approx(7.0 * LAMBDA_EXCESS)


def test_tiers_are_ordered_and_rising() -> None:
    bounds = [months for months, _ in EXCESS_TIERS]
    rates = [rate for _, rate in EXCESS_TIERS]
    assert bounds == sorted(bounds)
    assert rates == sorted(rates)
    assert bounds[-1] == float("inf"), "the top tier must catch any surplus"
