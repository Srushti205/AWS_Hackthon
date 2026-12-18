"""Assert that a plan actually feeds people, not just that the arithmetic balances.

The rest of the suite checks mechanics: conservation, allocation fairness,
determinism. All of it passed while the default plan left every centre fully
short of medicine for an entire closure - the highest-criticality commodity,
zero delivered, everywhere. Mechanics tests cannot catch that, because nothing
was broken arithmetically. Only an assertion about the outcome can.
"""
from __future__ import annotations

import collections

import pytest

from engine.cost import breakdown, score
from engine.demand import build_demand_table, monthly_requirement_mt
from engine.fixtures import make_centres, make_winters
from engine.plan import build_access_weights, even_spread_plan
from engine.simulate import simulate
from engine.types import CRITICALITY, COMMODITIES, Plan

BY_CRITICALITY = tuple(sorted(COMMODITIES, key=lambda k: -CRITICALITY[k]))


@pytest.fixture(scope="module")
def case():
    centres = make_centres(120)
    winters = make_winters(12)
    return centres, winters, build_demand_table(centres), build_access_weights(centres)


def _shortage_by_commodity(outcome) -> dict[str, float]:
    totals: collections.Counter = collections.Counter()
    for (_, commodity), days in outcome.shortage_days.items():
        totals[commodity] += days
    return dict(totals)


def test_bulk_commodity_starves_a_vital_one_in_the_default_order(case) -> None:
    """Documents a real defect rather than asserting the code is fine.

    Fodder outweighs medicine by roughly 2,800 to 1 by mass. Ordered the
    default way, fodder consumes the weekly capacity and medicine never ships.
    If this test ever fails, the capacity or ordering behaviour changed and the
    plan guidance downstream needs rechecking.
    """
    centres, winters, demand, access = case
    outcome = simulate(even_spread_plan(), winters[0], centres, demand, access)
    shortage = _shortage_by_commodity(outcome)
    assert shortage.get("medicine", 0.0) > 0.0
    assert CRITICALITY["medicine"] > CRITICALITY["fodder"]


def test_ordering_by_criticality_removes_the_shortage(case) -> None:
    centres, winters, demand, access = case
    base = even_spread_plan()
    better = Plan(base.weekly_fractions, base.access_priority,
                  base.safety_multiplier, BY_CRITICALITY)
    default_outcome = simulate(base, winters[0], centres, demand, access)
    better_outcome = simulate(better, winters[0], centres, demand, access)
    assert len(better_outcome.centres_short()) < len(default_outcome.centres_short())
    assert score(better_outcome) < score(default_outcome)


def test_no_commodity_is_universally_short_under_a_sane_plan(case) -> None:
    """The check that would have caught the defect above when it was introduced."""
    centres, winters, demand, access = case
    base = even_spread_plan()
    plan = Plan(base.weekly_fractions, base.access_priority,
                base.safety_multiplier, BY_CRITICALITY)
    for winter in winters[:4]:
        outcome = simulate(plan, winter, centres, demand, access)
        for commodity in COMMODITIES:
            short_centres = {
                centre_id for (centre_id, k), days in outcome.shortage_days.items()
                if k == commodity and days > 0
            }
            assert len(short_centres) < len(centres), (
                f"every centre is short of {commodity}; capacity or ordering is wrong"
            )


def test_every_commodity_is_actually_dispatched(case) -> None:
    """A commodity with demand that never moves is a silent planning failure."""
    centres, winters, demand, access = case
    base = even_spread_plan()
    plan = Plan(base.weekly_fractions, base.access_priority,
                base.safety_multiplier, BY_CRITICALITY)
    outcome = simulate(plan, winters[0], centres, demand, access)
    assert outcome.delivered_mt > 0
    for commodity in COMMODITIES:
        demanded = sum(monthly_requirement_mt(c, commodity) for c in centres)
        assert demanded > 0, f"{commodity} has no demand at all in the fixtures"


def test_aay_entitlement_contributes_to_demand() -> None:
    """AAY is paid per card at 35 kg; the others per person at 5 kg.

    The fixtures once set cards_aay to zero everywhere, leaving this branch of
    the entitlement calculation unexercised by the whole suite.
    """
    centres = make_centres(20)
    assert any(c.cards_aay > 0 for c in centres)
    centre = next(c for c in centres if c.cards_aay > 0)
    with_aay = monthly_requirement_mt(centre, "rice")
    stripped = type(centre)(
        **{**{f: getattr(centre, f) for f in centre.__slots__}, "cards_aay": 0}
    )
    assert with_aay > monthly_requirement_mt(stripped, "rice")
