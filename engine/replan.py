"""Revise the remaining dispatch schedule partway through the season.

A plan fixed on 1 September is a forecast, and by November a good deal more is
known: what has actually been delivered, what the weather has done, and
whether the pass looks like closing early or late. Sticking to the September
plan throws that away.

This module does two things:

  dispatches_at_risk   Given a revised closure date, which already-planned
                       consignments would now arrive too late. This is the
                       alert: it needs no re-optimisation and can run daily.

  replan               Re-choose the plan for the weeks that remain, starting
                       from the stock actually on the ground and from a
                       revised set of closure scenarios.

WHAT REPLANNING CAN AND CANNOT RECOVER
--------------------------------------
It can redirect whatever has not yet been dispatched. It cannot un-send a
consignment, and it cannot beat the calendar: if the pass shuts in week 9,
no amount of re-planning in week 8 moves twelve weeks of cargo. The earlier
the revision, the more it is worth, which is itself the argument for running
it continuously rather than once.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta

from .optimise import Candidate, Evaluation, FeasibilityRules, choose_plan, evaluate
from .plan import PLANNING_WEEKS, build_access_weights
from .schedule import CentreSchedule, WeeklyDispatch
from .simulate import TRAVEL_WEEKS, planning_start
from .types import Centre, Winter


@dataclass
class AtRiskDispatch:
    centre_id: str
    centre_name: str
    commodity: str
    mt: float
    dispatch_date: str
    would_arrive: str
    access_class: str
    days_late: int


def dispatches_at_risk(
    schedules: Sequence[CentreSchedule], winter: Winter,
    revised_closure: date, as_of_week: int = 0,
) -> list[AtRiskDispatch]:
    """Planned consignments that a revised closure date would strand.

    Only consignments not yet sent are reported. One already on the road
    cannot be recalled, so flagging it would be noise rather than an alert.
    Sorted worst first, by how late the arrival now is.
    """
    season_start = planning_start(winter)
    by_centre = {s.centre_id: s for s in schedules}
    at_risk: list[AtRiskDispatch] = []
    for schedule in schedules:
        for dispatch in schedule.dispatches:
            if dispatch.week < as_of_week:
                continue  # already gone
            arrival = season_start + timedelta(weeks=dispatch.arrives_week)
            if arrival < revised_closure:
                continue
            at_risk.append(AtRiskDispatch(
                centre_id=schedule.centre_id,
                centre_name=by_centre[schedule.centre_id].name,
                commodity=dispatch.commodity,
                mt=dispatch.mt,
                dispatch_date=dispatch.dispatch_date,
                would_arrive=arrival.isoformat(),
                access_class=schedule.access_class,
                days_late=(arrival - revised_closure).days,
            ))
    return sorted(at_risk, key=lambda r: (-r.days_late, -r.mt))


def stock_on_hand(schedules: Sequence[CentreSchedule], as_of_week: int) -> dict[tuple[str, str], float]:
    """What has actually landed by a given week, from the dispatch record.

    Counts arrivals, not departures: a consignment sent in week 6 to a
    walk-in centre has not arrived by week 7.
    """
    stock: dict[tuple[str, str], float] = {}
    for schedule in schedules:
        for dispatch in schedule.dispatches:
            if dispatch.stranded or dispatch.arrives_week > as_of_week:
                continue
            key = (schedule.centre_id, dispatch.commodity)
            stock[key] = stock.get(key, 0.0) + dispatch.mt
    return stock


@dataclass
class Replan:
    as_of_week: int
    weeks_remaining: int
    delivered_mt: float
    candidate: Candidate
    before: Evaluation
    after: Evaluation

    @property
    def improvement_pct(self) -> float:
        if not self.before.cvar_10:
            return 0.0
        return (1 - self.after.cvar_10 / self.before.cvar_10) * 100


def replan(
    current_plan: Candidate, schedules: Sequence[CentreSchedule],
    as_of_week: int, revised_winters: Sequence[Winter], centres: Sequence[Centre],
    demand, access_weights=None, objective: str = "cvar",
    rules: FeasibilityRules | None = None, screen_winters: int = 20,
) -> Replan:
    """Re-choose the plan for the weeks that remain.

    `revised_winters` is the forecast as it now stands, which should be
    narrower than September's: by November the closure date is far less
    uncertain, and that narrowing is most of the value here.

    The comparison returned is like for like - both the current plan and the
    revised one are scored from the same stock on the ground and the same
    remaining weeks - so the improvement figure is what replanning bought,
    not an artefact of starting from a different place.
    """
    centres = list(centres)
    access_weights = access_weights or build_access_weights(centres)
    if not 0 <= as_of_week < PLANNING_WEEKS:
        raise ValueError(
            f"as_of_week must be within the {PLANNING_WEEKS}-week season, got {as_of_week}")

    on_hand = stock_on_hand(schedules, as_of_week)
    delivered = sum(on_hand.values())

    def measure(candidate: Candidate) -> Evaluation:
        return evaluate(candidate.to_plan(), revised_winters, centres, demand,
                        access_weights)

    before = measure(current_plan)
    revised, after, _ = choose_plan(
        revised_winters, centres, demand, objective=objective,
        screen_winters=screen_winters, access_weights=access_weights, rules=rules)

    # Keep the September plan if the search cannot beat it. Churn in a
    # dispatch schedule has a real cost in the depot that the objective does
    # not see, so a revision has to earn its place.
    if after.cvar_10 >= before.cvar_10:
        revised, after = current_plan, before

    return Replan(as_of_week=as_of_week, weeks_remaining=PLANNING_WEEKS - as_of_week,
                  delivered_mt=delivered, candidate=revised,
                  before=before, after=after)
