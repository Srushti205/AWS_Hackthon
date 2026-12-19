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


# Weekly transport ceiling.
#
# Switched off: the fleet is not being modelled for now, so dispatch is
# limited by the plan's own weekly schedule and by what each centre's store
# will hold, and not by how much haulage exists in a given week.
#
# The logic is kept rather than deleted, because the ceiling is real in the
# field and will matter once the fleet is costed. Set WEEKLY_CAPACITY_LIMIT
# back to True to reinstate it, or pass week_capacity_mt explicitly, which
# always wins regardless of this flag.
#
# Note what this does NOT remove: transport is still costed per tonne-km with
# the walk-in premium, and consignments still take one week to reach a road or
# track centre and two to reach a walk-in one, so late dispatches can still be
# stranded by an early closure.
WEEKLY_CAPACITY_LIMIT = False


def _week_capacity(week_capacity_mt: float | None, total_target: float) -> float:
    if week_capacity_mt is not None:
        return week_capacity_mt
    if WEEKLY_CAPACITY_LIMIT:
        return total_target / DEFAULT_CAPACITY_DIVISOR
    return float("inf")


def _clamp_to_storage(
    remaining: dict[tuple[str, str], float], centres: list[Centre],
    commodity_order: tuple[str, ...],
) -> tuple[dict[tuple[str, str], float], float]:
    """Cap each centre's target at what it can physically hold.

    PLANNING_MONTHS x safety_multiplier asks for 4.5 months of supply, while a
    centre's shed holds nearer two. Left unclamped the plan targets roughly
    twice the total storage in Ladakh, and the excess is reported as
    "undelivered" as though it were a logistics failure. It is not: there is
    nowhere to put it.

    Worse, it made the plan's own levers inert. Because every centre wanted far
    more than it could hold, each one simply filled to the brim every week, and
    the available transport was just enough to do that for all of them - so
    which centres were prioritised changed nothing at all.

    Storage is handed out in the plan's commodity order, so a centre short of
    space keeps its most critical goods and loses bulk fodder first. That makes
    commodity_order a real decision at the storage boundary as well as at
    dispatch.

    Returns the clamped targets and the tonnage removed, which the caller
    reports so the constraint is visible rather than silent.
    """
    clamped = dict(remaining)
    removed = 0.0
    for centre in centres:
        wanted = sum(remaining.get((centre.centre_id, k), 0.0) for k in COMMODITIES)
        if wanted <= centre.storage_capacity_mt:
            continue
        space = centre.storage_capacity_mt
        for commodity in commodity_order:
            key = (centre.centre_id, commodity)
            want = remaining.get(key, 0.0)
            keep = min(want, space)
            clamped[key] = keep
            space -= keep
            removed += want - keep
        # Any commodity missing from commodity_order keeps nothing: it cannot
        # be stored and must not silently survive the clamp.
        for commodity in COMMODITIES:
            if commodity not in commodity_order:
                key = (centre.centre_id, commodity)
                removed += clamped.get(key, 0.0)
                clamped[key] = 0.0
    return clamped, removed


def _dispatch(
    plan: Plan, winter: Winter, centres: list[Centre],
    demand: dict[tuple[str, str], float], access_weights: dict[str, float],
    week_capacity_mt: float | None,
    trace: list[dict] | None = None,
    start_week: int = 0,
    initial_stock: dict[tuple[str, str], float] | None = None,
) -> tuple[Outcome, dict[tuple[str, str], float]]:
    centres = sorted(centres, key=lambda c: c.centre_id)
    start = planning_start(winter)
    closure_week = max(0, (winter.closure_start - start).days // DAYS_PER_WEEK)
    # The planning_target_mt formula applied to the caller's reusable monthly table.
    remaining = {(c.centre_id, k): demand[(c.centre_id, k)] * PLANNING_MONTHS * plan.safety_multiplier
                 for c in centres for k in COMMODITIES}
    remaining, storage_limited = _clamp_to_storage(remaining, centres, plan.commodity_order)
    total_target = sum(remaining.values())
    capacity = _week_capacity(week_capacity_mt, total_target)

    # Mid-season replanning. Stock already at a centre counts against its
    # target, so the remaining schedule tops up rather than starting over,
    # and it occupies shelf space that later consignments cannot use.
    on_hand = dict.fromkeys(remaining, 0.0)
    if initial_stock:
        for key, amount in initial_stock.items():
            if key in on_hand:
                on_hand[key] = amount
                remaining[key] = max(0.0, remaining[key] - amount)
    occupied = on_hand.copy()  # Landed stock plus reserved space for arrivals.
    by_id = {c.centre_id: c for c in centres}
    outcome = Outcome(winter.scenario_id, total_target_mt=total_target,
                      storage_limited_mt=storage_limited,
                      access_weight={cid: access_weights[cid] for cid in sorted(access_weights)},
                      population={c.centre_id: c.population for c in centres},
                      monthly_demand_mt={
                          c.centre_id: sum(demand[(c.centre_id, k)] for k in COMMODITIES)
                          for c in centres})
    stranded_mt = 0.0
    in_transit: list[tuple[int, str, str, float]] = []
    for week in range(start_week, PLANNING_WEEKS):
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
            arrives_in_time = start + timedelta(weeks=arrival_week) < winter.closure_start
            if arrives_in_time:
                in_transit.append((arrival_week, cid, commodity, amount))
                occupied[(cid, commodity)] += amount
            else:
                stranded_mt += amount
            # Recording the decision, not changing it: the schedule and the
            # explanation are built from exactly the dispatch that ran, rather
            # than from a replay that could drift away from it.
            if trace is not None:
                trace.append({
                    "week": week,
                    "centre_id": cid,
                    "commodity": commodity,
                    "mt": amount,
                    "dispatch_date": (start + timedelta(weeks=week)).isoformat(),
                    "arrival_week": arrival_week,
                    "stranded": not arrives_in_time,
                })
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
    start_week: int = 0,
    initial_stock: dict[tuple[str, str], float] | None = None,
) -> Outcome:
    """Reference implementation retained as the oracle for vectorised isolation.

    Pass precomputed demand and access_weights across scenario searches.
    """
    demand = build_demand_table(centres) if demand is None else demand
    access_weights = build_access_weights(centres) if access_weights is None else access_weights
    outcome, on_hand = _dispatch(plan, winter, centres, demand, access_weights, week_capacity_mt, start_week=start_week, initial_stock=initial_stock)
    weeks_isolated = max(MIN_ISOLATION_WEEKS, round(winter.duration_days / DAYS_PER_WEEK))
    _isolate_naive(outcome, on_hand, demand, weeks_isolated)
    return outcome


def simulate(
    plan: Plan, winter: Winter, centres: list[Centre],
    demand: dict[tuple[str, str], float] | None = None,
    access_weights: dict[str, float] | None = None,
    week_capacity_mt: float | None = None,
    start_week: int = 0,
    initial_stock: dict[tuple[str, str], float] | None = None,
) -> Outcome:
    """Pass demand and access_weights when searching: both are scenario-invariant.

    Rebuilding these tables per call wastes the scenario time budget. Undelivered
    cargo includes stranded shipments and unsent stock. Isolation uses a dense
    centre-by-commodity grid while the returned Outcome keeps sparse dictionaries.
    """
    demand = build_demand_table(centres) if demand is None else demand
    access_weights = build_access_weights(centres) if access_weights is None else access_weights
    outcome, on_hand = _dispatch(plan, winter, centres, demand, access_weights,
                                 week_capacity_mt, start_week=start_week,
                                 initial_stock=initial_stock)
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
