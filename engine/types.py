"""Shared contracts keep scenario generation and search independent of simulation."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

COMMODITIES = ("rice", "atta", "kerosene", "fodder", "medicine")
CRITICALITY = {"medicine": 4.0, "rice": 3.0, "atta": 3.0,
               "kerosene": 2.0, "fodder": 1.5}
PEOPLE_PER_AAY_CARD = 5  # Population estimate, not a grain entitlement.


@dataclass(slots=True, frozen=True)
class Winter:
    scenario_id: int
    closure_start: date
    closure_end: date
    duration_days: int
    weight: float = 1.0


@dataclass(slots=True, frozen=True)
class Centre:
    centre_id: str
    name: str
    district: str
    circle: str
    lat: float
    lon: float
    altitude_m: int
    souls_phh: int
    cards_aay: int
    souls_npnh: int
    households: int
    road_distance_km: float
    walk_hours: float
    access_class: str
    storage_capacity_mt: float
    depot: str

    @property
    def population(self) -> int:
        """Estimate people behind AAY cards only for population-scaled demand."""
        return self.souls_phh + self.souls_npnh + self.cards_aay * PEOPLE_PER_AAY_CARD


@dataclass(slots=True, frozen=True)
class Plan:
    weekly_fractions: tuple[float, ...]
    access_priority: float
    safety_multiplier: float
    commodity_order: tuple[str, ...]


@dataclass(slots=True)
class Outcome:
    scenario_id: int
    shortage_days: dict[tuple[str, str], float] = field(default_factory=dict)
    max_shortage_mt: dict[tuple[str, str], float] = field(default_factory=dict)
    leftover_mt: dict[tuple[str, str], float] = field(default_factory=dict)
    access_weight: dict[str, float] = field(default_factory=dict)
    population: dict[str, int] = field(default_factory=dict)
    transport_cost: float = 0.0
    undelivered_mt: float = 0.0
    delivered_mt: float = 0.0
    total_target_mt: float = 0.0
    storage_limited_mt: float = 0.0

    def centres_short(self) -> set[str]:
        """Count affected centres once even when multiple commodities run short."""
        return {centre_id for (centre_id, _), days in self.shortage_days.items() if days > 0}

    def total_shortage_days(self) -> float:
        """Keep the unweighted diagnostic separate from the policy score."""
        return sum(self.shortage_days[key] for key in sorted(self.shortage_days))
