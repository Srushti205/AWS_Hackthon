"""Tests for mid-season revision.

The value of replanning is entirely in what it can still change, so these
check the boundary: already-sent cargo is not recallable, stock on the ground
counts against the target, and a revision has to beat the plan it replaces.
"""
from __future__ import annotations

from datetime import timedelta

import pytest

from engine.demand import build_demand_table
from engine.fixtures import make_centres, make_winters
from engine.optimise import BY_CRITICALITY, Candidate
from engine.plan import PLANNING_WEEKS, build_access_weights
from engine.replan import dispatches_at_risk, replan, stock_on_hand
from engine.schedule import build_stocking_schedule
from engine.simulate import planning_start, simulate


@pytest.fixture(scope="module")
def season():
    centres = make_centres(60)
    winters = make_winters(10)
    demand = build_demand_table(centres)
    access = build_access_weights(centres)
    winter = sorted(winters, key=lambda w: w.duration_days)[len(winters) // 2]
    plan = Candidate(1.0, 0.3, 1.5, BY_CRITICALITY)
    schedules, _ = build_stocking_schedule(plan.to_plan(), winter, centres, demand, access)
    return centres, winters, demand, access, winter, plan, schedules


# --- stock on the ground --------------------------------------------------

def test_stock_accumulates_through_the_season(season) -> None:
    *_, schedules = season
    landed = [sum(stock_on_hand(schedules, week).values())
              for week in range(0, PLANNING_WEEKS, 4)]
    assert landed == sorted(landed)
    assert landed[0] <= landed[-1]


def test_stock_counts_arrivals_not_departures(season) -> None:
    """A walk-in consignment sent in week 6 has not landed by week 7."""
    *_, schedules = season
    for schedule in schedules:
        for dispatch in schedule.dispatches:
            if dispatch.stranded:
                continue
            landed_at_dispatch = stock_on_hand([schedule], dispatch.week)
            key = (schedule.centre_id, dispatch.commodity)
            if dispatch.arrives_week > dispatch.week:
                counted = landed_at_dispatch.get(key, 0.0)
                later = stock_on_hand([schedule], dispatch.arrives_week).get(key, 0.0)
                assert later >= counted
            break


def test_stranded_cargo_is_never_counted_as_stock(season) -> None:
    *_, schedules = season
    full = stock_on_hand(schedules, PLANNING_WEEKS)
    stranded = sum(s.stranded_mt for s in schedules)
    delivered = sum(s.total_delivered_mt for s in schedules)
    if stranded > 0:
        assert sum(full.values()) == pytest.approx(delivered, rel=1e-6)


def test_existing_stock_reduces_what_still_needs_sending(season) -> None:
    """Replanning tops up; it does not start the season over."""
    centres, _, demand, access, winter, plan, schedules = season
    on_hand = stock_on_hand(schedules, 8)
    assert on_hand
    topped_up = simulate(plan.to_plan(), winter, centres, demand, access,
                         start_week=8, initial_stock=on_hand)
    from_scratch = simulate(plan.to_plan(), winter, centres, demand, access,
                            start_week=8)
    assert topped_up.delivered_mt <= from_scratch.delivered_mt + 1e-6


# --- the at-risk alert ----------------------------------------------------

def test_an_earlier_closure_puts_more_cargo_at_risk(season) -> None:
    *_, winter, _, schedules = season
    start = planning_start(winter)
    tonnage = [
        sum(d.mt for d in dispatches_at_risk(schedules, winter,
                                             start + timedelta(weeks=week)))
        for week in (14, 11, 8)
    ]
    assert tonnage == sorted(tonnage), "pulling the closure earlier must not reduce risk"


def test_cargo_already_sent_is_not_flagged(season) -> None:
    """It cannot be recalled, so reporting it would be noise, not an alert."""
    *_, winter, _, schedules = season
    start = planning_start(winter)
    at_risk = dispatches_at_risk(schedules, winter, start + timedelta(weeks=8),
                                 as_of_week=6)
    assert all(d.dispatch_date >= (start + timedelta(weeks=6)).isoformat()
               for d in at_risk)


def test_no_alert_when_the_closure_is_beyond_every_arrival(season) -> None:
    *_, winter, _, schedules = season
    far_off = planning_start(winter) + timedelta(weeks=PLANNING_WEEKS + 6)
    assert dispatches_at_risk(schedules, winter, far_off) == []


def test_at_risk_entries_describe_the_consignment(season) -> None:
    *_, winter, _, schedules = season
    at_risk = dispatches_at_risk(schedules, winter,
                                 planning_start(winter) + timedelta(weeks=8))
    assert at_risk
    first = at_risk[0]
    assert first.mt > 0 and first.days_late >= 0
    assert first.commodity and first.centre_name


# --- the revision itself --------------------------------------------------

def test_replan_never_returns_something_worse(season) -> None:
    """Churn in a depot has a cost the objective cannot see.

    A revision therefore has to beat the plan it replaces, not merely differ
    from it.
    """
    centres, winters, demand, access, _, plan, schedules = season
    result = replan(plan, schedules, 6, winters, centres, demand, access,
                    screen_winters=4)
    assert result.after.cvar_10 <= result.before.cvar_10 + 1e-6
    assert result.improvement_pct >= -1e-9


def test_replan_reports_where_the_season_stands(season) -> None:
    centres, winters, demand, access, _, plan, schedules = season
    result = replan(plan, schedules, 6, winters, centres, demand, access,
                    screen_winters=4)
    assert result.as_of_week == 6
    assert result.weeks_remaining == PLANNING_WEEKS - 6
    assert result.delivered_mt > 0


def test_replan_rejects_a_week_outside_the_season(season) -> None:
    centres, winters, demand, access, _, plan, schedules = season
    for bad in (-1, PLANNING_WEEKS, PLANNING_WEEKS + 5):
        with pytest.raises(ValueError):
            replan(plan, schedules, bad, winters, centres, demand, access,
                   screen_winters=4)
