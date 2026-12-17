"""Score one winter so callers can aggregate scenario risk independently."""
from __future__ import annotations

from .plan import ROAD_ACCESS_WEIGHT
from .types import CRITICALITY, Outcome

SHORTAGE_DAY_VALUE = 25000.0
LAMBDA_EXCESS = 1500.0
LAMBDA_TRANSPORT = 1.0


def _components(outcome: Outcome) -> tuple[float, float]:
    # Stable summation order makes caller dictionary insertion order irrelevant.
    weighted_shortage = sum((outcome.shortage_days[key]
                             * outcome.access_weight.get(key[0], ROAD_ACCESS_WEIGHT)
                             * CRITICALITY[key[1]]
                             for key in sorted(outcome.shortage_days)), 0.0)
    excess = sum((outcome.leftover_mt[key] for key in sorted(outcome.leftover_mt)), 0.0)
    return weighted_shortage, excess


def score(outcome: Outcome) -> float:
    """Price shortages, surplus and transport without knowing the original plan."""
    weighted_shortage, excess = _components(outcome)
    return (weighted_shortage * SHORTAGE_DAY_VALUE + excess * LAMBDA_EXCESS
            + outcome.transport_cost * LAMBDA_TRANSPORT)


def breakdown(outcome: Outcome) -> dict[str, float]:
    """Expose the same score arithmetic so policy tradeoffs remain inspectable."""
    weighted_shortage, excess = _components(outcome)
    shortage_cost = weighted_shortage * SHORTAGE_DAY_VALUE
    excess_cost = excess * LAMBDA_EXCESS
    transport_cost = outcome.transport_cost * LAMBDA_TRANSPORT
    return {
        "weighted_shortage_days": weighted_shortage,
        "shortage_cost": shortage_cost,
        "excess_mt": excess,
        "excess_cost": excess_cost,
        "transport_cost": transport_cost,
        "undelivered_mt": outcome.undelivered_mt,
        "delivered_mt": outcome.delivered_mt,
        "centres_short": float(len(outcome.centres_short())),
        "total": shortage_cost + excess_cost + transport_cost,
    }
