"""Turn a chosen plan into the thing a storekeeper can act on.

A plan is four settings. Nobody can load a truck from four settings. What a
depot needs is: this centre, this commodity, this many tonnes, leaving in this
week. And what an official needs, before signing it off, is why - why this
centre got what it got, and what stopped it getting more.

This module produces both, from the dispatch that actually ran rather than
from a replay, so the schedule cannot drift from the simulation it came from.

WHAT "WHY" MEANS HERE
---------------------
Allocation is proportional to a priority score that mixes two things:

    priority = (1 - access_priority) x share of outstanding need
             +      access_priority  x access difficulty

so for any centre one of those two terms is the larger, and that is the honest
answer to "why this one". It is reported alongside the centre's population
factor and the criticality of each commodity, because those also scale what
the objective was willing to spend protecting it.

The constraint is whichever of three things actually stopped the centre
getting its full target: the shed was too small, the pass shut before the
cargo arrived, or the season ended with transport still unallocated.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field

from .cost import REFERENCE_POPULATION
from .plan import build_access_weights
from .simulate import PLANNING_MONTHS, _clamp_to_storage, _dispatch, planning_start
from .types import CRITICALITY, COMMODITIES, Centre, Outcome, Plan, Winter


@dataclass
class WeeklyDispatch:
    week: int
    dispatch_date: str
    commodity: str
    mt: float
    arrives_week: int
    stranded: bool


@dataclass
class CentreSchedule:
    centre_id: str
    name: str
    district: str
    circle: str
    access_class: str
    population: int
    access_weight: float
    target_mt: dict[str, float] = field(default_factory=dict)
    delivered_mt: dict[str, float] = field(default_factory=dict)
    dispatches: list[WeeklyDispatch] = field(default_factory=list)
    storage_capacity_mt: float = 0.0
    storage_limited_mt: float = 0.0
    stranded_mt: float = 0.0
    unsent_mt: float = 0.0
    priority_reason: str = ""
    constraint: str = ""

    @property
    def total_target_mt(self) -> float:
        return sum(self.target_mt.values())

    @property
    def total_delivered_mt(self) -> float:
        return sum(self.delivered_mt.values())

    @property
    def fill_rate(self) -> float:
        return self.total_delivered_mt / self.total_target_mt if self.total_target_mt else 1.0


def _priority_reason(centre: Centre, access_weight: float, max_weight: float,
                     mean_weight: float, outstanding_share: float,
                     access_priority: float) -> str:
    """Say what drove this centre's share, and whether access helped or hurt.

    The larger of the two terms is not the whole story. Every centre carries
    an access term, so for a road centre with a small need the access term can
    be the larger one while its low weight is actively costing it stock.
    Reporting that as "prioritised on difficulty of access" would be absurd,
    so the comparison is against the average centre, not against zero.
    """
    need = f"its share of outstanding need ({outstanding_share:.2%} of the total)"
    if access_priority <= 0.0:
        return f"{need}; access difficulty was switched off for this plan"

    access_class = centre.access_class.replace("_", "-")
    need_term = (1.0 - access_priority) * outstanding_share
    access_term = access_priority * (access_weight / max_weight if max_weight else 0.0)
    leading = "access difficulty" if access_term > need_term else "need"

    if access_weight > mean_weight * 1.05:
        effect = (f"its access weight of {access_weight:.1f} ({access_class}) is above "
                  f"the {mean_weight:.1f} average, so access moved stock toward it")
    elif access_weight < mean_weight * 0.95:
        effect = (f"its access weight of {access_weight:.1f} ({access_class}) is below "
                  f"the {mean_weight:.1f} average, so access moved stock away from it")
    else:
        effect = f"its access weight of {access_weight:.1f} ({access_class}) is about average"
    return f"{need}. The {leading} term led, and {effect}"


def _constraint(schedule: CentreSchedule) -> str:
    """What stopped this centre getting more, in order of what actually bound.

    Delivery against the storable target comes first. A centre can be storage
    clamped and still receive everything that will fit, and calling that
    "store is full" contradicts the fill rate, which is measured against the
    same clamped target. So the clamp is reported as context on a centre that
    was fully served, and as the cause only when stock really was held back.
    """
    clamped = schedule.storage_limited_mt > 1e-6
    footnote = (f"; a further {schedule.storage_limited_mt:,.1f} MT of demand "
                f"exceeds its {schedule.storage_capacity_mt:,.1f} MT of storage"
                if clamped else "")

    if schedule.stranded_mt > 1e-6:
        return (f"pass closed first: {schedule.stranded_mt:,.1f} MT was dispatched "
                f"but could not arrive in time{footnote}")
    if schedule.unsent_mt > 1e-6:
        return (f"transport ran out: {schedule.unsent_mt:,.1f} MT was never "
                f"dispatched before the season ended{footnote}")
    if clamped:
        return ("store is full: it received everything that fits, but "
                f"{schedule.storage_limited_mt:,.1f} MT of its demand exceeds "
                f"{schedule.storage_capacity_mt:,.1f} MT of storage")
    return "none - received its full target"


def build_stocking_schedule(
    plan: Plan, winter: Winter, centres: list[Centre],
    demand: dict[tuple[str, str], float], access_weights: dict[str, float] | None = None,
) -> tuple[list[CentreSchedule], Outcome]:
    """Produce per-centre quantities and a weekly dispatch list for one winter.

    The winter passed in should be a representative one - typically the median
    closure - because the schedule is what gets handed to a depot, and a depot
    needs one schedule, not a distribution over them. The plan behind it was
    chosen across all scenarios; this is that plan made concrete.
    """
    access_weights = access_weights or build_access_weights(centres)
    max_weight = max(access_weights.values()) if access_weights else 1.0
    mean_weight = (sum(access_weights.values()) / len(access_weights)
                   if access_weights else 1.0)
    trace: list[dict] = []
    outcome, _ = _dispatch(plan, winter, centres, demand, access_weights, None, trace=trace)

    raw = {(c.centre_id, k): demand[(c.centre_id, k)] * PLANNING_MONTHS * plan.safety_multiplier
           for c in centres for k in COMMODITIES}
    clamped, _ = _clamp_to_storage(raw, centres, plan.commodity_order)
    total_target = sum(clamped.values())

    dispatched: dict[tuple[str, str], float] = defaultdict(float)
    arrived: dict[tuple[str, str], float] = defaultdict(float)
    stranded: dict[str, float] = defaultdict(float)
    by_centre: dict[str, list[WeeklyDispatch]] = defaultdict(list)
    for row in trace:
        key = (row["centre_id"], row["commodity"])
        dispatched[key] += row["mt"]
        if row["stranded"]:
            stranded[row["centre_id"]] += row["mt"]
        else:
            arrived[key] += row["mt"]
        by_centre[row["centre_id"]].append(WeeklyDispatch(
            week=row["week"], dispatch_date=row["dispatch_date"],
            commodity=row["commodity"], mt=row["mt"],
            arrives_week=row["arrival_week"], stranded=row["stranded"],
        ))

    schedules: list[CentreSchedule] = []
    for centre in sorted(centres, key=lambda c: c.centre_id):
        cid = centre.centre_id
        target = {k: clamped[(cid, k)] for k in COMMODITIES if clamped[(cid, k)] > 1e-9}
        wanted = sum(raw[(cid, k)] for k in COMMODITIES)
        schedule = CentreSchedule(
            centre_id=cid, name=centre.name, district=centre.district,
            circle=centre.circle, access_class=centre.access_class,
            population=centre.population, access_weight=access_weights[cid],
            target_mt=target,
            delivered_mt={k: arrived[(cid, k)] for k in COMMODITIES if arrived[(cid, k)] > 1e-9},
            dispatches=sorted(by_centre[cid], key=lambda d: (d.week, d.commodity)),
            storage_capacity_mt=centre.storage_capacity_mt,
            storage_limited_mt=max(0.0, wanted - sum(target.values())),
            stranded_mt=stranded[cid],
            unsent_mt=max(0.0, sum(target.values()) - sum(dispatched[(cid, k)] for k in COMMODITIES)),
        )
        share = sum(target.values()) / total_target if total_target else 0.0
        schedule.priority_reason = _priority_reason(
            centre, access_weights[cid], max_weight, mean_weight, share,
            plan.access_priority)
        schedule.constraint = _constraint(schedule)
        schedules.append(schedule)
    return schedules, outcome


def explain_centre(schedule: CentreSchedule) -> list[str]:
    """A plain-language account of one centre's allocation."""
    lines = [
        f"{schedule.name} ({schedule.centre_id}), {schedule.circle}, {schedule.district}",
        f"  {schedule.population:,} people, {schedule.access_class.replace('_', '-')} "
        f"access, difficulty weight {schedule.access_weight:.1f}",
        f"  Allocated {schedule.total_delivered_mt:,.1f} MT of a "
        f"{schedule.total_target_mt:,.1f} MT target ({schedule.fill_rate:.0%} filled)",
        f"  Prioritised on: {schedule.priority_reason}",
        f"  Limited by: {schedule.constraint}",
    ]
    if schedule.target_mt:
        order = sorted(schedule.target_mt, key=lambda k: -CRITICALITY[k])
        def fmt(value: float) -> str:
            # Medicine is measured in tens of kilograms, so one decimal place
            # renders a real consignment as 0.0 and reads like a failure.
            return f"{value:,.1f}" if value >= 0.05 else f"{value:,.3f}"

        detail = ", ".join(
            f"{k} {fmt(schedule.delivered_mt.get(k, 0.0))}/{fmt(schedule.target_mt[k])} MT"
            for k in order)
        lines.append(f"  By commodity (most critical first): {detail}")
    # What the objective was willing to spend protecting this centre. Access
    # difficulty decides allocation; these decide how dearly a shortage here
    # is priced, which is a different question and worth stating separately.
    population_factor = schedule.population / REFERENCE_POPULATION
    lines.append(
        f"  Valued in the objective at: {population_factor:.1f}x the average centre "
        f"on population, {schedule.access_weight:.1f}x on access difficulty")
    if schedule.target_mt:
        most, least = max(order, key=lambda k: CRITICALITY[k]), min(order, key=lambda k: CRITICALITY[k])
        position = list(schedule_commodity_order(schedule)).index(most) + 1 \
            if most in schedule_commodity_order(schedule) else None
        lines.append(
            f"  Commodity priority: a shortage of {most} is priced "
            f"{CRITICALITY[most] / CRITICALITY[least]:.1f}x a shortage of {least}, "
            f"and {most} is loaded {_ordinal(position)} under this plan"
            if position else
            f"  Commodity priority: a shortage of {most} is priced "
            f"{CRITICALITY[most] / CRITICALITY[least]:.1f}x a shortage of {least}")
    if schedule.dispatches:
        first, last = schedule.dispatches[0], schedule.dispatches[-1]
        lines.append(f"  Dispatches: {len(schedule.dispatches)} consignments, "
                     f"{first.dispatch_date} to {last.dispatch_date}")
    return lines


def _ordinal(position: int) -> str:
    """1 -> first, 2 -> second, 3 -> third. Naive suffixing gives '3th'."""
    names = {1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth"}
    return names.get(position, f"{position}th")


def schedule_commodity_order(schedule: CentreSchedule) -> tuple[str, ...]:
    """The order this centre's consignments actually went out in.

    Read from the dispatches rather than from the plan, so it reflects what
    happened at this centre - a commodity it had no demand for simply does
    not appear.
    """
    seen: list[str] = []
    for dispatch in schedule.dispatches:
        if dispatch.commodity not in seen:
            seen.append(dispatch.commodity)
    return tuple(seen)


def schedule_rows(schedules: list[CentreSchedule]) -> list[dict]:
    """Flatten to one row per consignment, for a CSV a depot can work from."""
    return [
        {
            "dispatch_date": d.dispatch_date,
            "week": d.week,
            "centre_id": s.centre_id,
            "centre_name": s.name,
            "district": s.district,
            "circle": s.circle,
            "access_class": s.access_class,
            "commodity": d.commodity,
            "mt": round(d.mt, 3),
            "arrives_week": d.arrives_week,
            "stranded": d.stranded,
        }
        for s in schedules for d in s.dispatches
    ]


@dataclass
class StorageGap:
    centre_id: str
    name: str
    district: str
    circle: str
    population: int
    storage_capacity_mt: float
    needed_mt: float

    @property
    def shortfall_mt(self) -> float:
        return max(0.0, self.needed_mt - self.storage_capacity_mt)

    @property
    def days_covered(self) -> float:
        """How long the shed can feed the centre, at its own consumption rate."""
        if self.needed_mt <= 0:
            return float("inf")
        return 90.0 * self.storage_capacity_mt / self.needed_mt


def storage_gap(
    centres: list[Centre], demand: dict[tuple[str, str], float],
    closure_days: int = 106, safety_multiplier: float = 1.5,
) -> list[StorageGap]:
    """Centres whose shed cannot hold enough to sit out a long closure.

    When the policy is "no shortage", these are the centres that make it
    impossible. Not because the plan is wrong - every one of them receives
    everything that fits - but because the building is too small. No
    stocking schedule solves that; it is a construction decision.

    The default of 106 days is the longest closure in the sampled scenarios.
    Worst first, by how much space is missing.
    """
    months = closure_days / 30.0
    gaps = []
    for centre in centres:
        needed = sum(demand[(centre.centre_id, k)] for k in COMMODITIES) * months
        if needed > centre.storage_capacity_mt + 1e-6:
            gaps.append(StorageGap(
                centre_id=centre.centre_id, name=centre.name,
                district=centre.district, circle=centre.circle,
                population=centre.population,
                storage_capacity_mt=centre.storage_capacity_mt,
                needed_mt=needed,
            ))
    return sorted(gaps, key=lambda g: -g.shortfall_mt)
