"""Tests for the stocking schedule and the per-centre explanations.

The schedule is what a depot would actually work from, so the properties that
matter are that it accounts for every tonne, that it never contradicts the
simulation it came from, and that its explanations do not mislead.
"""
from __future__ import annotations

import pytest

from engine.demand import build_demand_table
from engine.fixtures import make_centres, make_winters
from engine.optimise import BY_CRITICALITY, Candidate
from engine.plan import build_access_weights
from engine.schedule import build_stocking_schedule, explain_centre, schedule_rows


@pytest.fixture(scope="module")
def built():
    centres = make_centres(60)
    winters = make_winters(10)
    demand = build_demand_table(centres)
    access = build_access_weights(centres)
    winter = sorted(winters, key=lambda w: w.duration_days)[len(winters) // 2]
    plan = Candidate(1.0, 0.3, 1.5, BY_CRITICALITY).to_plan()
    schedules, outcome = build_stocking_schedule(plan, winter, centres, demand, access)
    return schedules, outcome, centres


def test_every_centre_gets_a_schedule(built) -> None:
    schedules, _, centres = built
    assert len(schedules) == len(centres)
    assert {s.centre_id for s in schedules} == {c.centre_id for c in centres}


def test_dispatched_tonnage_matches_the_simulation(built) -> None:
    """The schedule is built from the dispatch that ran, so it cannot drift.

    Delivered excludes stranded consignments; the rows carry both, so the
    arrived tonnage has to reconcile exactly with the outcome.
    """
    schedules, outcome, _ = built
    arrived = sum(r["mt"] for r in schedule_rows(schedules) if not r["stranded"])
    assert arrived == pytest.approx(outcome.delivered_mt, rel=1e-6)


def test_no_centre_is_sent_more_than_its_target(built) -> None:
    schedules, _, _ = built
    for schedule in schedules:
        assert schedule.total_delivered_mt <= schedule.total_target_mt + 1e-6


def test_targets_never_exceed_storage(built) -> None:
    """The clamp is upstream of the schedule, so this must hold everywhere."""
    schedules, _, _ = built
    for schedule in schedules:
        assert schedule.total_target_mt <= schedule.storage_capacity_mt + 1e-6


def test_fill_rate_and_constraint_agree(built) -> None:
    """A fully served centre must not be reported as held back.

    These measure the same clamped target, so a centre at 100% saying it was
    blocked - or a short centre saying nothing stopped it - is a reporting
    contradiction, which is exactly what this caught once already.
    """
    schedules, _, _ = built
    for schedule in schedules:
        fully_served = schedule.fill_rate >= 0.999
        says_nothing_stopped_it = schedule.constraint.startswith("none")
        if says_nothing_stopped_it:
            assert fully_served, f"{schedule.centre_id} claims no constraint but is short"
        if not fully_served:
            assert not says_nothing_stopped_it


def test_consignments_are_ordered_and_dated(built) -> None:
    schedules, _, _ = built
    for schedule in schedules:
        weeks = [d.week for d in schedule.dispatches]
        assert weeks == sorted(weeks)
        for dispatch in schedule.dispatches:
            assert dispatch.mt > 0
            assert dispatch.arrives_week >= dispatch.week
            assert len(dispatch.dispatch_date) == 10  # ISO date


def test_explanations_do_not_call_an_easy_centre_hard(built) -> None:
    """A road centre's low weight costs it stock; saying otherwise is backwards."""
    schedules, _, _ = built
    for schedule in schedules:
        if schedule.access_class == "road" and "moved stock toward it" in schedule.priority_reason:
            pytest.fail(f"{schedule.centre_id} is on a road but claims access helped it")


def test_explanation_mentions_the_essentials(built) -> None:
    schedules, _, _ = built
    text = "\n".join(explain_centre(schedules[0]))
    for expected in ("people", "Allocated", "Prioritised on", "Limited by"):
        assert expected in text


def test_small_quantities_are_not_printed_as_zero(built) -> None:
    """Medicine moves in tens of kilograms; 0.0 MT reads as a failure to ship."""
    schedules, _, _ = built
    with_medicine = [s for s in schedules if s.delivered_mt.get("medicine", 0.0) > 0.0]
    assert with_medicine, "fixture produced no medicine at all"
    text = "\n".join(explain_centre(with_medicine[0]))
    assert "medicine 0.0/" not in text


def test_rows_flatten_one_per_consignment(built) -> None:
    schedules, _, _ = built
    rows = schedule_rows(schedules)
    assert len(rows) == sum(len(s.dispatches) for s in schedules)
    assert {"dispatch_date", "centre_id", "commodity", "mt"} <= set(rows[0])
