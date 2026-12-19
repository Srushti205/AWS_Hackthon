"""Tests for the plan search.

Kept to properties rather than expected plans: which plan wins depends on the
scenario distribution and the cost calibration, both of which are meant to
change. Asserting a particular winner would be testing the fixtures.
"""
from __future__ import annotations

import numpy as np
import pytest

from engine.demand import build_demand_table
from engine.fixtures import make_centres, make_winters
from engine.optimise import (
    ACCESS_GRID,
    BY_CRITICALITY,
    Candidate,
    choose_plan,
    describe_schedule,
    evaluate,
    fractions_from_front_load,
    split_winters,
)
from engine.plan import PLANNING_WEEKS, build_access_weights


@pytest.fixture(scope="module")
def case():
    centres = make_centres(40)
    winters = make_winters(16)
    return centres, winters, build_demand_table(centres), build_access_weights(centres)


# --- the schedule parameterisation ---------------------------------------

def test_fractions_always_sum_to_one() -> None:
    for front_load in (-2.0, -0.5, 0.0, 0.5, 3.0):
        assert sum(fractions_from_front_load(front_load)) == pytest.approx(1.0)


def test_zero_front_load_is_an_even_spread() -> None:
    fractions = fractions_from_front_load(0.0)
    assert len(fractions) == PLANNING_WEEKS
    assert all(f == pytest.approx(1.0 / PLANNING_WEEKS) for f in fractions)


def test_positive_front_load_sends_more_early() -> None:
    fractions = fractions_from_front_load(1.5)
    half = PLANNING_WEEKS // 2
    assert sum(fractions[:half]) > sum(fractions[half:])
    # and strictly decreasing, so it is a tilt rather than a lump
    assert all(a > b for a, b in zip(fractions, fractions[1:]))


def test_negative_front_load_sends_more_late() -> None:
    fractions = fractions_from_front_load(-1.5)
    half = PLANNING_WEEKS // 2
    assert sum(fractions[:half]) < sum(fractions[half:])


def test_fractions_are_never_negative() -> None:
    """A negative weekly fraction would mean un-sending cargo."""
    for front_load in (-4.0, 4.0):
        assert all(f >= 0.0 for f in fractions_from_front_load(front_load))


def test_single_week_is_the_whole_season() -> None:
    assert fractions_from_front_load(2.0, weeks=1) == (1.0,)


def test_describe_schedule_reports_the_early_share() -> None:
    assert "first 8 weeks" in describe_schedule(fractions_from_front_load(0.0))


# --- the holdout split ----------------------------------------------------

def test_split_covers_every_winter_exactly_once() -> None:
    winters = make_winters(20)
    search, holdout = split_winters(winters, holdout=0.4)
    assert len(search) + len(holdout) == len(winters)
    ids = {w.scenario_id for w in search} | {w.scenario_id for w in holdout}
    assert ids == {w.scenario_id for w in winters}


def test_each_side_of_the_split_is_renormalised() -> None:
    """Otherwise a subset is scored as though the winters left out were free."""
    search, holdout = split_winters(make_winters(20), holdout=0.4)
    assert sum(w.weight for w in search) == pytest.approx(1.0)
    assert sum(w.weight for w in holdout) == pytest.approx(1.0)


def test_split_is_reproducible() -> None:
    winters = make_winters(20)
    first, _ = split_winters(winters, seed=7)
    second, _ = split_winters(winters, seed=7)
    assert [w.scenario_id for w in first] == [w.scenario_id for w in second]


def test_different_seeds_give_different_splits() -> None:
    winters = make_winters(40)
    first, _ = split_winters(winters, seed=1)
    second, _ = split_winters(winters, seed=2)
    assert [w.scenario_id for w in first] != [w.scenario_id for w in second]


def test_rejects_an_impossible_holdout() -> None:
    winters = make_winters(10)
    for bad in (0.0, 1.0, -0.2, 1.5):
        with pytest.raises(ValueError):
            split_winters(winters, holdout=bad)


# --- the search itself ----------------------------------------------------

def test_search_returns_a_plan_at_least_as_good_as_its_start(case) -> None:
    """Coordinate descent must never end worse than where it began."""
    centres, winters, demand, access = case
    best, result, _ = choose_plan(winters, centres, demand, objective="cvar",
                                  screen_winters=4, access_weights=access)
    start = Candidate(0.0, 0.0, 1.5, BY_CRITICALITY)
    baseline = evaluate(start.to_plan(), winters, centres, demand, access)
    assert result.cvar_10 <= baseline.cvar_10 + 1e-6


def test_search_reports_when_a_dial_hit_the_end_of_its_range(case) -> None:
    centres, winters, demand, access = case
    _, _, diagnostics = choose_plan(winters, centres, demand, objective="cvar",
                                    screen_winters=4, access_weights=access)
    assert isinstance(diagnostics["at_grid_edge"], list)
    assert set(diagnostics["at_grid_edge"]) <= {
        "front_load", "access_priority", "safety_multiplier"
    }


def test_the_objective_is_what_gets_optimised(case) -> None:
    """Searching on people-short must not return something worse on that measure."""
    centres, winters, demand, access = case
    _, on_people, _ = choose_plan(winters, centres, demand, objective="people",
                                  screen_winters=4, access_weights=access)
    start = Candidate(0.0, 0.0, 1.5, BY_CRITICALITY)
    baseline = evaluate(start.to_plan(), winters, centres, demand, access)
    assert on_people.people_p90 <= baseline.people_p90 + 1e-6


def test_unknown_objective_is_rejected(case) -> None:
    centres, winters, demand, access = case
    result = evaluate(Candidate(0.0, 0.0, 1.5, BY_CRITICALITY).to_plan(),
                      winters, centres, demand, access)
    with pytest.raises(ValueError):
        result.by("cheapest")


def test_candidate_round_trips_into_a_usable_plan() -> None:
    candidate = Candidate(0.5, ACCESS_GRID[1], 1.2, BY_CRITICALITY)
    plan = candidate.to_plan()
    assert plan.access_priority == candidate.access_priority
    assert plan.safety_multiplier == candidate.safety_multiplier
    assert plan.commodity_order == BY_CRITICALITY
    assert len(plan.weekly_fractions) == PLANNING_WEEKS


# --- feasibility rules and sensitivity ------------------------------------

def test_feasible_plan_reports_no_breaches() -> None:
    from engine.optimise import Evaluation, FeasibilityRules

    # Policy is zero shortage, so "feasible" now means nobody short at all.
    clean = Evaluation(mean=1.0, cvar_10=1.0, worst=1.0, people_p90=0.0,
                       worst_centre_food_days_p90=0.0,
                       worst_centre_medicine_days_p90=0.0,
                       total_population=1000)
    assert clean.breaches(FeasibilityRules()) == []


def test_any_shortage_at_all_now_breaches() -> None:
    """Waste is acceptable, shortage is not, so the floors are zero."""
    from engine.optimise import Evaluation, FeasibilityRules

    barely = Evaluation(mean=1.0, cvar_10=1.0, worst=1.0, people_p90=1.0,
                        worst_centre_food_days_p90=0.5,
                        worst_centre_medicine_days_p90=0.0,
                        total_population=1000)
    assert barely.breaches(FeasibilityRules())


def test_each_floor_is_checked_independently() -> None:
    from engine.optimise import Evaluation, FeasibilityRules

    rules = FeasibilityRules(max_food_shortage_days=5.0,
                             max_medicine_shortage_days=1.0,
                             max_share_people_short=0.10)
    food_only = Evaluation(1, 1, 1, people_p90=10.0, worst_centre_food_days_p90=9.0,
                           worst_centre_medicine_days_p90=0.0, total_population=1000)
    assert len(food_only.breaches(rules)) == 1
    all_three = Evaluation(1, 1, 1, people_p90=900.0, worst_centre_food_days_p90=9.0,
                           worst_centre_medicine_days_p90=4.0, total_population=1000)
    assert len(all_three.breaches(rules)) == 3


def test_rules_can_be_switched_off() -> None:
    from engine.optimise import Evaluation, FeasibilityRules

    result = Evaluation(1, 1, 1, people_p90=900.0, worst_centre_food_days_p90=99.0,
                        worst_centre_medicine_days_p90=99.0, total_population=1000)
    off = FeasibilityRules(max_food_shortage_days=None, max_medicine_shortage_days=None,
                           max_share_people_short=None)
    assert result.breaches(off) == []


def test_feasible_beats_cheap_but_infeasible() -> None:
    """The whole point of the floors: cost does not rescue a broken plan."""
    from engine.optimise import Evaluation, FeasibilityRules, _rank

    rules = FeasibilityRules(max_food_shortage_days=5.0,
                             max_medicine_shortage_days=None,
                             max_share_people_short=None)
    cheap_bad = Evaluation(1, 1, 1, people_p90=0.0, worst_centre_food_days_p90=50.0)
    dear_good = Evaluation(99, 99, 99, people_p90=0.0, worst_centre_food_days_p90=1.0)
    assert _rank(dear_good, "cvar", rules) < _rank(cheap_bad, "cvar", rules)
    # and without rules the cheap one wins again
    assert _rank(cheap_bad, "cvar", None) < _rank(dear_good, "cvar", None)


def test_evaluate_reports_the_detail_behind_the_score(case) -> None:
    centres, winters, demand, access = case
    result = evaluate(Candidate(0.0, 0.0, 1.5, BY_CRITICALITY).to_plan(),
                      winters, centres, demand, access)
    assert result.total_population == sum(c.population for c in centres)
    for field in ("shortage_days_mean", "leftover_mt_mean", "transport_cost_mean"):
        assert getattr(result, field) >= 0.0
    assert result.centres_short_p90 <= len(centres)


def test_sensitivity_moves_one_setting_at_a_time(case) -> None:
    from engine.optimise import SAFETY_GRID, sensitivity

    centres, winters, demand, access = case
    best = Candidate(0.0, 0.0, SAFETY_GRID[2], BY_CRITICALITY)
    rows = sensitivity(best, winters, centres, demand, access)
    assert rows
    for row in rows:
        assert row["setting"] in {"safety_multiplier", "front_load", "access_priority"}
        assert row["from"] != row["to"]
        assert row["direction"] in {"lower", "higher"}


def test_sensitivity_skips_settings_at_the_end_of_their_range(case) -> None:
    """A dial at the top of its grid has no higher neighbour to report."""
    from engine.optimise import SAFETY_GRID, sensitivity

    centres, winters, demand, access = case
    best = Candidate(0.0, 0.0, max(SAFETY_GRID), BY_CRITICALITY)
    rows = sensitivity(best, winters, centres, demand, access)
    safety = [r for r in rows if r["setting"] == "safety_multiplier"]
    assert all(r["direction"] == "lower" for r in safety)


# --- commodity priorities -------------------------------------------------

def test_criticality_can_be_overridden_per_run() -> None:
    """These weights are a departmental judgement, not a constant of the code."""
    from engine.cost import resolve_criticality
    from engine.types import CRITICALITY

    assert resolve_criticality(None) is CRITICALITY
    custom = {**CRITICALITY, "fodder": 9.0}
    assert resolve_criticality(custom)["fodder"] == 9.0


def test_incomplete_or_nonpositive_priorities_are_rejected() -> None:
    from engine.cost import resolve_criticality
    from engine.types import CRITICALITY

    with pytest.raises(ValueError):
        resolve_criticality({"medicine": 4.0})           # missing commodities
    with pytest.raises(ValueError):
        resolve_criticality({**CRITICALITY, "fodder": 0.0})   # free to run short
    with pytest.raises(ValueError):
        resolve_criticality({**CRITICALITY, "fodder": -1.0})  # rewarded for it


def test_priorities_change_what_a_shortage_costs(case) -> None:
    from engine.cost import score
    from engine.simulate import simulate
    from engine.types import CRITICALITY

    centres, winters, demand, access = case
    outcome = simulate(Candidate(0.0, 0.0, 1.0, BY_CRITICALITY).to_plan(),
                       winters[0], centres, demand, access)
    dearer = {**CRITICALITY, "fodder": CRITICALITY["fodder"] * 10}
    assert score(outcome, dearer) > score(outcome)


def test_ordering_follows_whichever_priorities_apply() -> None:
    from engine.optimise import ordered_by
    from engine.types import CRITICALITY

    assert ordered_by()[0] == "medicine"
    upended = {**CRITICALITY, "fodder": 99.0}
    assert ordered_by(upended)[0] == "fodder"


def test_pinning_narrows_the_search_without_losing_valid_orders() -> None:
    from engine.optimise import candidate_orders

    assert len(candidate_orders()) == 120
    pinned = candidate_orders(["medicine"])
    assert len(pinned) == 24
    assert all(order[0] == "medicine" for order in pinned)
    assert len(candidate_orders(["medicine", "rice"])) == 6


def test_pinning_rejects_nonsense() -> None:
    from engine.optimise import candidate_orders

    with pytest.raises(ValueError):
        candidate_orders(["penicillin"])
    with pytest.raises(ValueError):
        candidate_orders(["medicine", "medicine"])


def test_every_pinned_order_is_a_full_permutation() -> None:
    from engine.optimise import candidate_orders
    from engine.types import COMMODITIES

    for order in candidate_orders(["medicine"]):
        assert sorted(order) == sorted(COMMODITIES)


# --- the default priority set ---------------------------------------------

def test_defaults_rank_people_above_livestock() -> None:
    """The ordering is the claim; the exact numbers are a starting position."""
    from engine.types import CRITICALITY

    assert CRITICALITY["medicine"] > CRITICALITY["rice"] == CRITICALITY["atta"]
    assert CRITICALITY["rice"] > CRITICALITY["kerosene"] > CRITICALITY["fodder"]


def test_rice_and_atta_are_equal_because_they_substitute() -> None:
    from engine.types import CRITICALITY

    assert CRITICALITY["rice"] == CRITICALITY["atta"]


def test_default_load_order_follows_the_default_weights() -> None:
    from engine.types import COMMODITIES, CRITICALITY, DEFAULT_LOAD_ORDER

    assert DEFAULT_LOAD_ORDER[0] == "medicine"
    assert DEFAULT_LOAD_ORDER[-1] == "fodder"
    assert sorted(DEFAULT_LOAD_ORDER) == sorted(COMMODITIES)
    weights = [CRITICALITY[c] for c in DEFAULT_LOAD_ORDER]
    assert weights == sorted(weights, reverse=True)


def test_the_search_starts_from_the_default_order() -> None:
    from engine.optimise import BY_CRITICALITY
    from engine.types import DEFAULT_LOAD_ORDER

    assert BY_CRITICALITY is DEFAULT_LOAD_ORDER


def test_a_run_says_whether_priorities_are_default_or_overridden() -> None:
    """A run using something other than the default must not look like one."""
    from engine.cost import describe_priorities
    from engine.types import CRITICALITY

    assert "(default)" in describe_priorities(None)
    assert "(default)" in describe_priorities(dict(CRITICALITY))
    overridden = describe_priorities({**CRITICALITY, "kerosene": 3.0})
    assert "OVERRIDDEN" in overridden
    assert "kerosene 2->3" in overridden


def test_override_description_names_every_change() -> None:
    from engine.cost import describe_priorities
    from engine.types import CRITICALITY

    text = describe_priorities({**CRITICALITY, "kerosene": 3.0, "fodder": 0.5})
    assert "kerosene" in text and "fodder" in text


# --- sizing the plan from the scenarios -----------------------------------

def test_minimum_safety_covers_the_longest_closure() -> None:
    """Below this the worst winter leaves everyone short; above it buys surplus."""
    from engine.optimise import minimum_safety_multiplier

    winters = make_winters(40)
    floor = minimum_safety_multiplier(winters)
    longest = max(w.duration_days for w in winters)
    assert floor * 3.0 * 30.0 == pytest.approx(longest)


def test_margin_adds_headroom_above_the_floor() -> None:
    from engine.optimise import minimum_safety_multiplier

    winters = make_winters(40)
    assert minimum_safety_multiplier(winters, margin=0.10) == pytest.approx(
        minimum_safety_multiplier(winters) * 1.10)


def test_a_shorter_closure_record_needs_less_stock() -> None:
    """If A's model predicts shorter closures, the plan should shrink itself."""
    from engine.optimise import minimum_safety_multiplier

    winters = make_winters(40)
    short = [w for w in winters if w.duration_days <= sorted(
        x.duration_days for x in winters)[len(winters) // 2]]
    assert minimum_safety_multiplier(short) <= minimum_safety_multiplier(winters)


def test_sizing_needs_at_least_one_winter() -> None:
    from engine.optimise import minimum_safety_multiplier

    with pytest.raises(ValueError):
        minimum_safety_multiplier([])


# --- severity and the percentile the floors are judged at -----------------

def test_the_nearest_miss_is_the_nearest_not_the_cheapest() -> None:
    """Two plans each breaking one rule are not equally bad."""
    from engine.optimise import Evaluation, FeasibilityRules, _rank

    rules = FeasibilityRules()
    mild = Evaluation(mean=100.0, cvar_10=100.0, worst=100.0, people_p90=2_338.0,
                      total_population=232_398)
    severe = Evaluation(mean=1.0, cvar_10=1.0, worst=1.0, people_p90=12_153.0,
                        total_population=232_398)
    assert severe.cvar_10 < mild.cvar_10            # the bad plan is cheaper
    assert mild.severity(rules) < severe.severity(rules)
    assert _rank(mild, "cvar", rules) < _rank(severe, "cvar", rules)


def test_severity_is_zero_for_a_plan_that_breaks_nothing() -> None:
    from engine.optimise import Evaluation, FeasibilityRules

    clean = Evaluation(mean=1.0, cvar_10=1.0, worst=1.0, people_p90=0.0,
                       total_population=1000)
    assert clean.severity(FeasibilityRules()) == pytest.approx(0.0)


def test_a_feasible_plan_always_outranks_an_infeasible_one() -> None:
    from engine.optimise import Evaluation, FeasibilityRules, _rank

    rules = FeasibilityRules()
    clean = Evaluation(mean=1e9, cvar_10=1e9, worst=1e9, people_p90=0.0,
                       total_population=1000)
    broken = Evaluation(mean=1.0, cvar_10=1.0, worst=1.0, people_p90=1.0,
                        total_population=1000)
    assert _rank(clean, "cvar", rules) < _rank(broken, "cvar", rules)


def test_the_percentile_is_actually_applied(case) -> None:
    """It was declared, documented and ignored: evaluate() hardcoded 90."""
    centres, winters, demand, access = case
    plan = Candidate(0.0, 0.0, 1.0, BY_CRITICALITY).to_plan()
    at_90 = evaluate(plan, winters, centres, demand, access, percentile=90.0)
    at_100 = evaluate(plan, winters, centres, demand, access, percentile=100.0)
    assert at_100.people_p90 >= at_90.people_p90
    assert at_100.worst_centre_food_days_p90 >= at_90.worst_centre_food_days_p90


def test_floors_default_to_judging_every_winter() -> None:
    """"No shortage" means no shortage, not nine winters in ten."""
    from engine.optimise import FeasibilityRules

    assert FeasibilityRules().percentile == 100.0


# --- stratified sampling --------------------------------------------------

def test_stratified_sample_keeps_the_longest_closures() -> None:
    """A random slice misses the winters that break a plan."""
    from engine.optimise import stratified_sample

    winters = make_winters(400)
    sample = stratified_sample(winters, 40)
    longest = max(w.duration_days for w in winters)
    assert max(w.duration_days for w in sample) == longest


def test_stratified_sample_keeps_the_earliest_closures() -> None:
    """The other way a winter breaks a plan: dispatch truncated mid-season."""
    from engine.optimise import stratified_sample

    winters = make_winters(400)
    sample = stratified_sample(winters, 40)
    assert min(w.closure_start for w in sample) == min(
        w.closure_start for w in winters)


def test_stratified_sample_is_the_size_asked_for() -> None:
    from engine.optimise import stratified_sample

    winters = make_winters(400)
    for size in (10, 40, 100):
        assert len(stratified_sample(winters, size)) == size


def test_stratified_weights_are_renormalised() -> None:
    from engine.optimise import stratified_sample

    assert sum(w.weight for w in stratified_sample(make_winters(400), 40)) == pytest.approx(1.0)


def test_stratified_sample_is_reproducible() -> None:
    from engine.optimise import stratified_sample

    winters = make_winters(400)
    first = [w.scenario_id for w in stratified_sample(winters, 40, seed=5)]
    assert first == [w.scenario_id for w in stratified_sample(winters, 40, seed=5)]


def test_asking_for_everything_returns_everything() -> None:
    from engine.optimise import stratified_sample

    winters = make_winters(30)
    assert len(stratified_sample(winters, 50)) == len(winters)


def test_stratified_sample_rejects_a_useless_size() -> None:
    from engine.optimise import stratified_sample

    with pytest.raises(ValueError):
        stratified_sample(make_winters(50), 2)
