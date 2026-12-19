"""Shared contracts keep scenario generation and search independent of simulation."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

COMMODITIES = ("rice", "atta", "kerosene", "fodder", "medicine")

# DEFAULT COMMODITY PRIORITIES
#
# How much worse a day short of one commodity is than a day short of another.
# A relative scale, not a price: the money is applied once, by
# SHORTAGE_DAY_VALUE in cost.py.
#
# These are the values in force unless a run overrides them with
# --criticality. They are a defensible starting position, not a measured
# finding, and the reasoning for each is written down so the department can
# argue with it rather than guess what it meant.
#
#   medicine  4.0  Harm arrives in days, there is no substitute, and a cut-off
#                  centre cannot be reached to fix it. The smallest commodity
#                  by mass - roughly 3 MT for all of Ladakh - so protecting it
#                  costs almost nothing in tonnage.
#   rice      3.0  Staple food and a legal entitlement under NFSA. Harm builds
#   atta      3.0  over weeks rather than days. Equal to each other because
#                  they are substitutes: a household short of one can eat more
#                  of the other.
#   kerosene  2.0  Heating and cooking. See the open question below.
#   fodder    1.5  Livestock, not people. Losing animals is severe economic
#                  harm and in herding areas it is a livelihood, but it is not
#                  the same as a household going without food or medicine.
#                  Also by far the heaviest commodity, so a high weight here
#                  would crowd out everything else.
#
# OPEN QUESTION: kerosene may be underweighted for Ladakh specifically.
# At -20C a household without heating fuel is in danger on a timescale closer
# to medicine than to food, which would argue for 3.0 or higher. It has been
# left at 2.0 deliberately rather than changed quietly, because every figure
# measured so far rests on these weights and because it is a policy judgement
# rather than a modelling one. Raise it with --criticality kerosene=3 to see
# what it does.
CRITICALITY = {"medicine": 4.0, "rice": 3.0, "atta": 3.0,
               "kerosene": 2.0, "fodder": 1.5}

# The load order these priorities imply: most critical first. Used as the
# starting point for the search and as the fallback when nothing is pinned.
DEFAULT_LOAD_ORDER = tuple(sorted(COMMODITIES, key=lambda k: -CRITICALITY[k]))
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
    # Monthly requirement per centre, so leftover can be priced relative to
    # the centre's own size rather than as an absolute tonnage.
    monthly_demand_mt: dict[str, float] = field(default_factory=dict)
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
