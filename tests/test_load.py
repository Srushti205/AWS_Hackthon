"""Cover the bridge between A's curated tables and the engine's dataclasses.

These skip when the curated data is absent, because the engine branch does not
carry it: the files arrive when A's branch is merged. Skipping keeps the suite
green for anyone working on the engine alone, while still catching a broken
loader the moment real data is present.
"""
from __future__ import annotations

from pathlib import Path

import pytest

from engine.demand import build_demand_table
from engine.plan import build_access_weights, even_spread_plan
from engine.simulate import simulate
from engine.types import CRITICALITY, COMMODITIES, Plan

load = pytest.importorskip("engine.load")

DATA = Path(__file__).resolve().parents[1] / "data" / "curated"
pytestmark = pytest.mark.skipif(
    not (DATA / "centres.parquet").is_file() or not (DATA / "winters.parquet").is_file(),
    reason="curated data arrives with A's branch",
)


@pytest.fixture(scope="module")
def centres():
    return load.load_centres()


@pytest.fixture(scope="module")
def winters():
    return load.load_winters()


def test_centre_ids_are_unique(centres) -> None:
    """Every downstream dict is keyed on centre_id.

    Duplicates do not raise, they silently collapse rows out of the engine, so
    this is the one invariant worth asserting loudly. Three-character circle
    slugs once collided (Shargole/Shakar-Chiktan, Khaltse/Kharu) and dropped 38
    centres before anything noticed.
    """
    ids = [c.centre_id for c in centres]
    assert len(set(ids)) == len(ids)


def test_dispatch_grid_is_dense(centres, winters) -> None:
    """simulate() reshapes on_hand into centres x commodities, so it must be full."""
    plan = even_spread_plan()
    outcome = simulate(plan, winters[0], centres,
                       build_demand_table(centres), build_access_weights(centres))
    assert outcome.total_target_mt > 0


def test_conservation_holds_on_real_data(centres, winters) -> None:
    plan = even_spread_plan()
    demand, access = build_demand_table(centres), build_access_weights(centres)
    for winter in winters[:5]:
        outcome = simulate(plan, winter, centres, demand, access)
        assert abs(outcome.delivered_mt + outcome.undelivered_mt
                   - outcome.total_target_mt) < 1e-6


def test_weights_are_normalised(winters) -> None:
    assert abs(sum(w.weight for w in winters) - 1.0) < 1e-9


def test_every_centre_has_aay_cards(centres) -> None:
    """The fixtures set cards_aay to zero, so real data is the only cover."""
    assert all(c.cards_aay > 0 for c in centres)


def test_commodity_order_decides_whether_medicine_is_stocked(centres, winters) -> None:
    """Capacity binds, so a low-criticality bulk commodity can starve a vital one.

    Fodder is ~7,000 MT a month across Ladakh and medicine ~3.5. Ordered the
    default way, fodder consumes the weekly capacity and medicine never ships,
    leaving every centre fully short of the highest-criticality commodity.
    """
    demand, access = build_demand_table(centres), build_access_weights(centres)
    base = even_spread_plan()
    by_criticality = tuple(sorted(COMMODITIES, key=lambda k: -CRITICALITY[k]))

    default = simulate(base, winters[0], centres, demand, access)
    reordered = simulate(
        Plan(base.weekly_fractions, base.access_priority, base.safety_multiplier,
             by_criticality),
        winters[0], centres, demand, access,
    )
    medicine_short = sum(v for (_, k), v in default.shortage_days.items() if k == "medicine")
    assert medicine_short > 0
    assert not reordered.shortage_days
