from __future__ import annotations

from dataclasses import FrozenInstanceError, asdict, replace

import pytest

from engine.fixtures import make_centres, make_winters, toy_case
from engine.types import Outcome


def test_fixture_determinism_and_ranges():
    assert make_winters(20, seed=7) == make_winters(20, seed=7)
    assert make_centres(40, seed=11) == make_centres(40, seed=11)
    assert make_winters(20, seed=7) != make_winters(20, seed=8)
    assert all(20 <= w.duration_days <= 150 and w.weight == 0.05 for w in make_winters())
    assert all(60 <= c.population <= 900 and 15 <= c.storage_capacity_mt <= 90 for c in make_centres())


def test_toy_contracts():
    centres, winter = toy_case()
    normalized = [{k: v for k, v in asdict(c).items() if k not in {"centre_id", "access_class", "walk_hours"}} for c in centres]
    assert normalized[0] == normalized[1] == normalized[2]
    assert len({c.centre_id for c in centres}) == 3
    assert (winter.closure_end - winter.closure_start).days == winter.duration_days == 69
    assert replace(centres[0], souls_phh=10, cards_aay=2, souls_npnh=3).population == 23
    with pytest.raises(FrozenInstanceError):
        winter.weight = 2.0


def test_outcome_helpers_and_independent_defaults():
    first, second = Outcome(0), Outcome(1)
    first.shortage_days.update({("a", "rice"): 1.5, ("a", "atta"): 2.5})
    assert first.centres_short() == {"a"}
    assert first.total_shortage_days() == 4.0
    assert second.shortage_days == {}
