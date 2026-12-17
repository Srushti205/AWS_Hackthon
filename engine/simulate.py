"""Separate dispatch from isolation so realised duration cannot inform a plan."""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np

from .demand import DAYS_PER_MONTH, PLANNING_MONTHS, build_demand_table
from .plan import PLANNING_WEEKS, ZERO_THRESHOLD, allocate, build_access_weights
from .types import COMMODITIES, Centre, Outcome, Plan, Winter

PLANNING_START_MONTH, PLANNING_START_DAY = 9, 1
DAYS_PER_WEEK = 7
TRAVEL_WEEKS = {"road": 1, "track": 1, "walk_in": 2}
COST_PER_MT_KM = 12.0
WALK_IN_PREMIUM_PER_MT_HOUR = 900.0
DEFAULT_CAPACITY_DIVISOR = 4.0
MIN_ISOLATION_WEEKS = 1
MIN_WEEKLY_REQUIREMENT = 1e-12


def planning_start(winter: Winter) -> date:
    """January closures belong to the dispatch season in the previous year."""
    year = winter.closure_start.year - (winter.closure_start.month < PLANNING_START_MONTH)
    return date(year, PLANNING_START_MONTH, PLANNING_START_DAY)


def _dispatch(
    plan: Plan, winter: Winter, centres: list[Centre],
    demand: dict[tuple[str, str], float], access_weights: dict[str, float],
    week_capacity_mt: float | None,
) -> tuple[Outcome, dict[tuple[str, str], float]]:
    centres = sorted(centres, key=lambda c: c.centre_id)
    start = planning_start(winter)
    closure_week = max(0, (winter.closure_start - start).days // DAYS_PER_WEEK)
    # The planning_target_mt formula applied to the caller's reusable monthly table.
    remaining = {(c.centre_id, k): demand[(c.centre_id, k)] * PLANNING_MONTHS * plan.safety_multiplier
                 for c in centres for k in COMMODITIES}
    total_target = sum(remaining.values())
    capacity = total_target / DEFAULT_CAPACITY_DIVISOR if week_capacity_mt is None else week_capacity_mt
    on_hand = dict.fromkeys(remaining, 0.0)
    occupied = on_hand.copy()  # Landed stock plus reserved space for arrivals.
    by_id = {c.centre_id: c for c in centres}
    outcome = Outcome(winter.scenario_id, total_target_mt=total_target,
                      access_weight={cid: access_weights[cid] for cid in sorted(access_weights)})
    stranded_mt = 0.0
    in_transit: list[tuple[int, str, str, float]] = []
    for week in range(PLANNING_WEEKS):
        future = []
        for arrival_week, cid, commodity, amount in in_transit:
            if arrival_week <= week:
                on_hand[(cid, commodity)] += amount
                outcome.delivered_mt += amount
            else:
                future.append((arrival_week, cid, commodity, amount))
        in_transit = future
        if week >= closure_week:
            break
        dispatch = allocate(plan, week, remaining, occupied, centres, access_weights, capacity, total_target)
        for (cid, commodity), amount in dispatch.items():
            c = by_id[cid]
            remaining[(cid, commodity)] -= amount
            outcome.transport_cost += amount * c.road_distance_km * COST_PER_MT_KM
            if c.walk_hours > 0:
                outcome.transport_cost += amount * c.walk_hours * WALK_IN_PREMIUM_PER_MT_HOUR
            arrival_week = week + TRAVEL_WEEKS[c.access_class]
            if start + timedelta(weeks=arrival_week) < winter.closure_start:
                in_transit.append((arrival_week, cid, commodity, amount))
                occupied[(cid, commodity)] += amount
            else:
                stranded_mt += amount
    # Eligible arrivals after the last planning week still reach their destination.
    for _, cid, commodity, amount in in_transit:
        on_hand[(cid, commodity)] += amount
        outcome.delivered_mt += amount
    unsent_mt = sum(remaining.values())
    outcome.undelivered_mt = stranded_mt + unsent_mt
    return outcome, on_hand


def _isolate_naive(
    outcome: Outcome, on_hand: dict[tuple[str, str], float],
    demand: dict[tuple[str, str], float], weeks_isolated: int,
) -> None:
    for key, initial_stock in on_hand.items():
        weekly = demand[key] * DAYS_PER_WEEK / DAYS_PER_MONTH
        if weekly < MIN_WEEKLY_REQUIREMENT:
            continue
        stock, shortage, maximum = initial_stock, 0.0, 0.0
        for _ in range(weeks_isolated):
            if stock >= weekly:
                stock -= weekly
            else:
                gap = weekly - stock
                shortage += DAYS_PER_WEEK * (gap / weekly)
                maximum = max(maximum, gap)
                stock = 0.0
        if shortage > 0:
            outcome.shortage_days[key] = shortage
            outcome.max_shortage_mt[key] = maximum
        if stock > ZERO_THRESHOLD:
            outcome.leftover_mt[key] = stock


def simulate_naive(
    plan: Plan, winter: Winter, centres: list[Centre],
    demand: dict[tuple[str, str], float] | None = None,
    access_weights: dict[str, float] | None = None,
    week_capacity_mt: float | None = None,
) -> Outcome:
    """Reference implementation retained as the oracle for vectorised isolation.

    Pass precomputed demand and access_weights across scenario searches.
    """
    demand = build_demand_table(centres) if demand is None else demand
    access_weights = build_access_weights(centres) if access_weights is None else access_weights
    outcome, on_hand = _dispatch(plan, winter, centres, demand, access_weights, week_capacity_mt)
    weeks_isolated = max(MIN_ISOLATION_WEEKS, round(winter.duration_days / DAYS_PER_WEEK))
    _isolate_naive(outcome, on_hand, demand, weeks_isolated)
    return outcome


def simulate(
    plan: Plan, winter: Winter, centres: list[Centre],
    demand: dict[tuple[str, str], float] | None = None,
    access_weights: dict[str, float] | None = None,
    week_capacity_mt: float | None = None,
) -> Outcome:
    """Pass demand and access_weights when searching: both are scenario-invariant.

    Rebuilding these tables per call wastes the scenario time budget. Undelivered
    cargo includes stranded shipments and unsent stock. Isolation uses a dense
    centre-by-commodity grid while the returned Outcome keeps sparse dictionaries.
    """
    demand = build_demand_table(centres) if demand is None else demand
    access_weights = build_access_weights(centres) if access_weights is None else access_weights
    outcome, on_hand = _dispatch(plan, winter, centres, demand, access_weights, week_capacity_mt)
    # One canonical index mapping for both arrays, independent of caller dict order.
    keys = tuple(on_hand)
    shape = (len(centres), len(COMMODITIES))
    stock = np.array([on_hand[key] for key in keys], dtype=float).reshape(shape)
    monthly = np.array([demand[key] for key in keys], dtype=float).reshape(shape)
    weekly = monthly * DAYS_PER_WEEK / DAYS_PER_MONTH
    active = weekly >= MIN_WEEKLY_REQUIREMENT
    shortages, maximum = np.zeros(shape), np.zeros(shape)
    weeks_isolated = max(MIN_ISOLATION_WEEKS, round(winter.duration_days / DAYS_PER_WEEK))
    for _ in range(weeks_isolated):
        gap = np.maximum(weekly - stock, 0.0)
        shortages += DAYS_PER_WEEK * np.divide(gap, weekly, out=np.zeros(shape), where=active)
        np.maximum(maximum, gap, out=maximum)
        stock = np.maximum(stock - weekly, 0.0)
    for index in np.flatnonzero(shortages):
        outcome.shortage_days[keys[index]] = float(shortages.flat[index])
        outcome.max_shortage_mt[keys[index]] = float(maximum.flat[index])
    for index in np.flatnonzero(active & (stock > ZERO_THRESHOLD)):
        outcome.leftover_mt[keys[index]] = float(stock.flat[index])
    return outcome
