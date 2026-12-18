"""CVaR invariants.

These are properties of the measure itself, which is why they belong in a unit
test. Whether a thinner plan has a heavier tail is NOT such a property - it
depends entirely on the scenario distribution, so it is reported by
scripts/evaluate_plans.py rather than asserted here.
"""
from __future__ import annotations

import numpy as np
import pytest

from engine.risk import cvar, tail_ratio


def test_cvar_of_a_constant_is_that_constant() -> None:
    assert cvar([7.0] * 20) == pytest.approx(7.0)


def test_cvar_is_at_least_the_mean() -> None:
    costs = [1.0, 2.0, 3.0, 50.0, 5.0, 8.0, 13.0, 21.0, 34.0, 4.0]
    assert cvar(costs) >= np.mean(costs)


def test_cvar_picks_the_worst_scenarios() -> None:
    costs = list(range(100))
    # The worst 10 of 0..99 are 90..99, averaging 94.5.
    assert cvar(costs, tail=0.10) == pytest.approx(94.5)


def test_cvar_respects_unequal_weights() -> None:
    """A rare catastrophe must not dominate a tail it does not fill."""
    costs = np.array([100.0, 1.0, 1.0, 1.0])
    heavy_disaster = cvar(costs, weights=np.array([0.5, 0.2, 0.2, 0.1]), tail=0.5)
    rare_disaster = cvar(costs, weights=np.array([0.01, 0.33, 0.33, 0.33]), tail=0.5)
    assert heavy_disaster > rare_disaster


def test_cvar_never_returns_nothing_for_a_tiny_tail() -> None:
    assert cvar([5.0, 9.0, 1.0], tail=0.0001) == pytest.approx(9.0)


def test_whole_tail_equals_the_weighted_mean() -> None:
    costs = [3.0, 1.0, 4.0, 1.0, 5.0]
    assert cvar(costs, tail=1.0) == pytest.approx(np.mean(costs))


def test_tail_ratio_is_one_when_every_scenario_costs_the_same() -> None:
    assert tail_ratio([4.0] * 10) == pytest.approx(1.0)


def test_rejects_bad_input() -> None:
    with pytest.raises(ValueError):
        cvar([])
    with pytest.raises(ValueError):
        cvar([1.0, 2.0], tail=0.0)
    with pytest.raises(ValueError):
        cvar([1.0, 2.0], weights=[1.0])
