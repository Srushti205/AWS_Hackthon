"""Score one winter so callers can aggregate scenario risk independently."""
from __future__ import annotations

from .plan import ROAD_ACCESS_WEIGHT
from .types import CRITICALITY, Outcome

SHORTAGE_DAY_VALUE = 25000.0
LAMBDA_EXCESS = 1500.0
LAMBDA_TRANSPORT = 1.0

# Population weighting.
#
# shortage_days is a *fraction* of requirement unmet, times days: simulate()
# computes gap/weekly, which divides the population back out. Demand scales
# with population correctly, but the penalty does not. A 50-person hamlet and
# a 2,000-person town, both fully cut off for 35 days, both score 35.00.
#
# Without this the objective will trade a town away to protect a hamlet that
# is marginally harder to reach, which is not a defensible policy and not what
# access weighting was meant to express.
#
# This is not double-counting. Double-counting would be the risk if
# shortage_days carried population already; it is measured precisely so that
# it does not.
#
# The factor is population relative to a reference centre rather than raw
# population, so the average centre scores ~1.0 and SHORTAGE_DAY_VALUE,
# LAMBDA_EXCESS and LAMBDA_TRANSPORT keep the calibration they were given.
# Raw affected person-days are reported separately by breakdown().
#
# REFERENCE_POPULATION is Ladakh's published mean: 2,26,657 souls across 404
# sale centres. It is a scale normaliser, not a tuning knob - changing it
# rescales every shortage equally and changes no ranking.
POPULATION_WEIGHTING = True
REFERENCE_POPULATION = 561.0


def population_factor(outcome: Outcome, centre_id: str) -> float:
    """How many reference-sized centres this one stands for.

    Falls back to 1.0 when population is absent, so an Outcome built by hand -
    as several tests do - scores exactly as it did before this existed.
    """
    if not POPULATION_WEIGHTING:
        return 1.0
    population = outcome.population.get(centre_id)
    if not population:
        return 1.0
    return population / REFERENCE_POPULATION


def _components(outcome: Outcome) -> tuple[float, float]:
    # Stable summation order makes caller dictionary insertion order irrelevant.
    weighted_shortage = sum((outcome.shortage_days[key]
                             * outcome.access_weight.get(key[0], ROAD_ACCESS_WEIGHT)
                             * CRITICALITY[key[1]]
                             * population_factor(outcome, key[0])
                             for key in sorted(outcome.shortage_days)), 0.0)
    excess = sum((outcome.leftover_mt[key] for key in sorted(outcome.leftover_mt)), 0.0)
    return weighted_shortage, excess


def affected_person_days(outcome: Outcome) -> float:
    """People x days of unmet requirement, in plain units anyone can check.

    Unweighted by access or criticality on purpose: this is the human cost of
    a plan, reported next to the score rather than inside it.
    """
    return sum((outcome.shortage_days[key] * outcome.population.get(key[0], 0)
                for key in sorted(outcome.shortage_days)), 0.0)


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
        "storage_limited_mt": outcome.storage_limited_mt,
        "delivered_mt": outcome.delivered_mt,
        "centres_short": float(len(outcome.centres_short())),
        "affected_person_days": affected_person_days(outcome),
        "people_affected": float(sum(outcome.population.get(cid, 0)
                                     for cid in sorted(outcome.centres_short()))),
        "total": shortage_cost + excess_cost + transport_cost,
    }
