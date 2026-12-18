"""Tail risk measures for scoring a plan across scenarios.

A prepositioning plan should not be chosen on its average cost. The thing being
protected is a population that cannot be resupplied once the pass shuts, so a
plan that is cheap in a typical winter and catastrophic in a long one is the
wrong plan even when its mean looks best.

CVaR (conditional value at risk) is the mean cost of the worst share of
scenarios. Unlike a plain quantile it is sensitive to how bad the bad cases
are, not merely where the cutoff falls, which is what makes it the right
objective here.
"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

DEFAULT_TAIL = 0.10


def cvar(
    costs: Sequence[float] | np.ndarray,
    weights: Sequence[float] | np.ndarray | None = None,
    tail: float = DEFAULT_TAIL,
) -> float:
    """Weighted mean of the worst `tail` share of scenarios.

    Walking the sorted weights, rather than slicing a fixed count, keeps this
    correct when scenarios carry unequal weight - which any filtered subset of
    the sampled winters will.
    """
    costs = np.asarray(costs, dtype=float)
    if costs.size == 0:
        raise ValueError("cvar needs at least one scenario")
    if not 0.0 < tail <= 1.0:
        raise ValueError(f"tail must be in (0, 1], got {tail}")

    weights = (np.full(costs.shape, 1.0 / costs.size) if weights is None
               else np.asarray(weights, dtype=float))
    if weights.shape != costs.shape:
        raise ValueError("costs and weights must have the same shape")
    total = float(weights.sum())
    if total <= 0:
        raise ValueError("weights must sum to a positive value")

    order = np.argsort(costs)[::-1]
    sorted_costs, sorted_weights = costs[order], weights[order]
    cumulative = np.cumsum(sorted_weights)
    # At least one scenario always counts, so a tail smaller than the single
    # heaviest scenario still returns that scenario rather than nothing.
    cutoff = min(int(np.searchsorted(cumulative, tail * total)) + 1, costs.size)
    return float(np.average(sorted_costs[:cutoff], weights=sorted_weights[:cutoff]))


def tail_ratio(costs: Sequence[float] | np.ndarray, tail: float = DEFAULT_TAIL) -> float:
    """How much heavier the tail is than the average outcome.

    A diagnostic for comparing plans of different sizes: 1.0 means the bad
    winters cost no more than a typical one.
    """
    costs = np.asarray(costs, dtype=float)
    mean = float(costs.mean())
    return cvar(costs, tail=tail) / mean if mean else float("inf")
