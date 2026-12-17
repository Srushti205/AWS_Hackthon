"""Allocation keeps targets fixed while capacity and access compete for dispatch."""
from __future__ import annotations

from math import isfinite

from .types import COMMODITIES, Centre, Plan

PLANNING_WEEKS = 16
ZERO_THRESHOLD = 1e-9
MAX_ALLOCATION_PASSES = 3
MIN_SAFETY_MULTIPLIER, MAX_SAFETY_MULTIPLIER = 0.5, 3.0
BASELINE_DISPATCH_WEEKS, BASELINE_SAFETY_MULTIPLIER = 8, 2.0
DEFAULT_SAFETY_MULTIPLIER = 1.5
ROAD_ACCESS_WEIGHT, TRACK_ACCESS_WEIGHT = 1.0, 3.0
WALK_ACCESS_BASE, WALK_ACCESS_PER_HOUR = 1.0, 0.25


def access_weight(c: Centre) -> float:
    """Give isolated settlements proportionately greater shortage penalties."""
    if c.access_class == "road":
        return ROAD_ACCESS_WEIGHT
    if c.access_class == "track":
        return TRACK_ACCESS_WEIGHT
    if c.access_class == "walk_in":
        return WALK_ACCESS_BASE + WALK_ACCESS_PER_HOUR * c.walk_hours
    raise ValueError(f"Unknown access class: {c.access_class!r}")


def build_access_weights(centres: list[Centre]) -> dict[str, float]:
    """Allow scenario searches to reuse their constant access weights."""
    return {c.centre_id: access_weight(c) for c in centres}


def is_legal(plan: Plan) -> bool:
    """Reject impossible decisions cheaply before entering a simulation."""
    return (len(plan.weekly_fractions) == PLANNING_WEEKS
            and all(isfinite(f) and f >= 0 for f in plan.weekly_fractions)
            and sum(plan.weekly_fractions) <= 1.0 + ZERO_THRESHOLD
            and 0.0 <= plan.access_priority <= 1.0
            and MIN_SAFETY_MULTIPLIER <= plan.safety_multiplier <= MAX_SAFETY_MULTIPLIER
            and len(plan.commodity_order) == len(COMMODITIES)
            and set(plan.commodity_order) == set(COMMODITIES))


def flat_six_month_plan() -> Plan:
    """The comparison baseline must be able to physically deliver its own target."""
    fractions = (1.0 / BASELINE_DISPATCH_WEEKS,) * BASELINE_DISPATCH_WEEKS
    return Plan(fractions + (0.0,) * (PLANNING_WEEKS - BASELINE_DISPATCH_WEEKS),
                0.0, BASELINE_SAFETY_MULTIPLIER, COMMODITIES)


def even_spread_plan(safety_multiplier: float = DEFAULT_SAFETY_MULTIPLIER) -> Plan:
    """Spread exposure across the dispatch window without prioritising access."""
    return Plan((1.0 / PLANNING_WEEKS,) * PLANNING_WEEKS, 0.0, safety_multiplier, COMMODITIES)


def allocate(
    plan: Plan, week: int, remaining: dict[tuple[str, str], float],
    on_hand: dict[tuple[str, str], float], centres: list[Centre],
    access_weights: dict[str, float], week_capacity_mt: float, total_target_mt: float,
) -> dict[tuple[str, str], float]:
    """Share scarce capacity smoothly; callers include reserved transit in stock.

    Original priority scores stay fixed during redistribution. Three total passes,
    including the first allocation, bound the work; any remainder stays unspent.
    """
    budget = min(plan.weekly_fractions[week] * total_target_mt, week_capacity_mt)
    if budget <= ZERO_THRESHOLD or total_target_mt <= ZERO_THRESHOLD:
        return {}
    maximum_weight = max((access_weights[c.centre_id] for c in centres), default=ROAD_ACCESS_WEIGHT)
    active = []
    for c in sorted(centres, key=lambda centre: centre.centre_id):
        outstanding = sum(remaining.get((c.centre_id, k), 0.0) for k in COMMODITIES)
        headroom = c.storage_capacity_mt - sum(on_hand.get((c.centre_id, k), 0.0) for k in COMMODITIES)
        limit = min(outstanding, headroom)
        if limit > ZERO_THRESHOLD:
            priority = ((1.0 - plan.access_priority) * outstanding / total_target_mt
                        + plan.access_priority * access_weights[c.centre_id] / maximum_weight)
            active.append((c.centre_id, priority, limit))
    grants = dict.fromkeys((cid for cid, _, _ in active), 0.0)
    for _ in range(MAX_ALLOCATION_PASSES):
        if budget <= ZERO_THRESHOLD or not active:
            break
        total_priority = sum(priority for _, priority, _ in active)
        spent = 0.0
        uncapped = []
        for cid, priority, limit in active:
            amount = min(budget * (priority / total_priority), limit)
            if amount > ZERO_THRESHOLD:
                grants[cid] += amount
                spent += amount
                limit -= amount
            if limit > ZERO_THRESHOLD:
                uncapped.append((cid, priority, limit))
        budget -= spent
        active = uncapped
    dispatched = {}
    for cid, grant in grants.items():
        for commodity in plan.commodity_order:
            key = (cid, commodity)
            amount = min(remaining.get(key, 0.0), grant)
            if amount > ZERO_THRESHOLD:
                dispatched[key] = amount
                grant -= amount
            if grant <= ZERO_THRESHOLD:
                break
    return dispatched
