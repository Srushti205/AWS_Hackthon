"""Choose a plan, rather than printing a table for a human to squint at.

Scoring plans against a thousand winters answers "how good is this plan?".
It does not answer "which plan?". This module does that: it searches the plan
space and returns one plan, with the evidence for why that one.

THE DECISION RULE
-----------------
Minimise CVaR at 10% - the mean cost of the worst tenth of winters - not the
average cost. A plan that is cheap in nine winters and catastrophic in the
tenth has a fine average and is the wrong plan, because the tenth winter is a
real winter and the people in it cannot be resupplied.

The objective is selectable all the same. Running the same search under
"mean" or "people" and seeing the answer move is the honest way to show how
much the choice of objective is doing, and it exposes the calibration
question in finding 8 rather than burying it.

THE SEARCH SPACE
----------------
A Plan has 16 weekly fractions, two continuous dials and an ordering of five
commodities. Searching 16 free fractions is both slow and useless: it yields
a jagged week-by-week schedule nobody can act on or defend.

So the schedule is parameterised by one number, `front_load`, which tilts a
geometric shape earlier or later. Positive sends more early, negative sends
more late, zero is an even spread. One interpretable dial instead of fifteen,
and the answer comes out as advice a department can follow - "send 60% of the
season's tonnage in the first six weeks" - rather than a vector.

The commodity order is enumerated in full (120 permutations) on a small
scenario sample, because it proved to be the single highest-leverage choice
and it is cheap to screen. The continuous dials are then fitted by coordinate
descent, which suits an objective this expensive to evaluate.

NOT OVERFITTING THE SAMPLE
--------------------------
The winters are themselves a random draw. Tuning hard enough against one draw
finds the plan that suits those thousand winters rather than the distribution
they came from. So the scenarios are split: the search sees only the search
set, and the chosen plan is reported on winters it never saw.
"""

from __future__ import annotations

import itertools
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass

import numpy as np

from .cost import score
from .plan import PLANNING_WEEKS, build_access_weights
from .risk import cvar
from .simulate import simulate
from .types import CRITICALITY, COMMODITIES, DEFAULT_LOAD_ORDER, Centre, Plan, Winter

# Kept as an alias: DEFAULT_LOAD_ORDER is the single definition, in types.py
# next to the weights it is derived from.
BY_CRITICALITY = DEFAULT_LOAD_ORDER

# Search grids. Deliberately coarse: the objective is noisy at the margin and
# a finer grid buys precision the scenario sample cannot support.
# Extended to 8.0 because the optimum kept landing on the ceiling. With the
# season opening on 1 September and closures possible from November, sending
# early is close to free, so the curve only flattens once nearly everything
# ships in the first weeks and storage becomes the binding constraint.
# Extended until the optimum sits inside the range rather than on its edge.
# Sending early is close to free once storage is the binding constraint, so the
# curve keeps improving well past the old ceiling of 8.0 and only flattens when
# almost everything ships in the opening weeks. Values above ~16 are nearly
# indistinguishable from "send it all in week one".
FRONT_LOAD_GRID = (-0.6, -0.3, 0.0, 0.3, 0.6, 1.0, 1.5, 2.2, 3.0, 4.0, 6.0,
                   8.0, 11.0, 15.0, 20.0, 28.0)
ACCESS_GRID = (0.0, 0.15, 0.3, 0.5, 0.75, 1.0, 1.5, 2.0)
SAFETY_GRID = (0.8, 1.0, 1.2, 1.5, 1.8, 2.2, 2.6)
# How many screened orders reach stage 2. Three was too few to absorb the
# noise in a small-sample screen.
SHORTLIST_SIZE = 5


def fractions_from_front_load(front_load: float, weeks: int = PLANNING_WEEKS) -> tuple[float, ...]:
    """Turn one tilt parameter into a weekly dispatch schedule.

    Week w gets weight exp(-front_load * w / (weeks - 1)), normalised to sum
    to 1. Positive front_load sends more early; negative sends more late; zero
    is the even spread. Expressed this way the result is advice rather than a
    vector of sixteen numbers.
    """
    if weeks < 1:
        raise ValueError("weeks must be at least 1")
    if weeks == 1:
        return (1.0,)
    index = np.arange(weeks, dtype=float)
    weights = np.exp(-front_load * index / (weeks - 1))
    return tuple(weights / weights.sum())


def describe_schedule(fractions: Sequence[float]) -> str:
    """Say what a schedule does, in words a planner can act on."""
    half = max(1, len(fractions) // 2)
    early = sum(fractions[:half])
    return (f"{early:.0%} of the season's tonnage in the first {half} weeks, "
            f"{1 - early:.0%} in the last {len(fractions) - half}")


@dataclass(frozen=True)
class Candidate:
    front_load: float
    access_priority: float
    safety_multiplier: float
    commodity_order: tuple[str, ...]

    def to_plan(self) -> Plan:
        return Plan(fractions_from_front_load(self.front_load), self.access_priority,
                    self.safety_multiplier, self.commodity_order)


@dataclass
class FeasibilityRules:
    """Conditions a plan must meet before cost is even considered.

    Ranking purely on one number treats every plan as acceptable, which is
    wrong: a plan can be cheap because it abandons a few centres completely.
    These are the floors. A plan that breaks one is not a cheap plan, it is
    not a plan.

    THE DEFAULTS ARE A STARTING POSITION, NOT A FINDING. They were chosen to
    be defensible rather than discovered, and they should be replaced with
    whatever the department will actually sign up to:

      max_food_shortage_days   14 days. Two weeks is a long time to be short
                               of rice and atta, and NFSA makes supply a legal
                               entitlement, so this is already generous.
      max_medicine_shortage_days  7 days. Medicine is the highest-criticality
                               commodity and the smallest by mass - roughly
                               3 MT for all of Ladakh - so a centre going
                               without is a planning failure, not a trade-off.
      max_share_people_short   0.10. At most a tenth of the population may be
                               short of anything at all.
      max_transport_cost       None. No ceiling by default; set one when the
                               budget is known.

    Rules are tested at `percentile` across the scenarios, so they must hold
    in that share of winters rather than in every conceivable one. Requiring
    them in the single worst winter would leave nothing feasible.
    """
    max_food_shortage_days: float | None = 14.0
    max_medicine_shortage_days: float | None = 7.0
    max_share_people_short: float | None = 0.10
    max_transport_cost: float | None = None
    percentile: float = 90.0


@dataclass
class Evaluation:
    mean: float
    cvar_10: float
    worst: float
    people_p90: float
    # Reported so a comparison shows why one plan beat another, not just that
    # it did. A lower score with more shortage days is a trade worth seeing.
    shortage_days_mean: float = 0.0
    worst_centre_food_days_p90: float = 0.0
    worst_centre_medicine_days_p90: float = 0.0
    leftover_mt_mean: float = 0.0
    transport_cost_mean: float = 0.0
    centres_short_p90: float = 0.0
    total_population: int = 0

    def by(self, objective: str) -> float:
        if objective == "cvar":
            return self.cvar_10
        if objective == "mean":
            return self.mean
        if objective == "people":
            return self.people_p90
        raise ValueError(f"unknown objective: {objective!r}")

    def breaches(self, rules: FeasibilityRules) -> list[str]:
        """Which floors this plan fails, in words. Empty means feasible."""
        failures = []
        if (rules.max_food_shortage_days is not None
                and self.worst_centre_food_days_p90 > rules.max_food_shortage_days):
            failures.append(
                f"a centre goes {self.worst_centre_food_days_p90:.0f} days short of food "
                f"(limit {rules.max_food_shortage_days:.0f})")
        if (rules.max_medicine_shortage_days is not None
                and self.worst_centre_medicine_days_p90 > rules.max_medicine_shortage_days):
            failures.append(
                f"a centre goes {self.worst_centre_medicine_days_p90:.0f} days without "
                f"medicine (limit {rules.max_medicine_shortage_days:.0f})")
        if rules.max_share_people_short is not None and self.total_population:
            share = self.people_p90 / self.total_population
            if share > rules.max_share_people_short:
                failures.append(
                    f"{share:.0%} of people are left short "
                    f"(limit {rules.max_share_people_short:.0%})")
        if (rules.max_transport_cost is not None
                and self.transport_cost_mean > rules.max_transport_cost):
            failures.append(
                f"transport costs {self.transport_cost_mean:,.0f} "
                f"(limit {rules.max_transport_cost:,.0f})")
        return failures


FOOD_COMMODITIES = ("rice", "atta")


def ordered_by(criticality: Mapping[str, float] | None = None) -> tuple[str, ...]:
    """Commodities most critical first, under whichever priorities apply."""
    weights = criticality or CRITICALITY
    return tuple(sorted(COMMODITIES, key=lambda k: -weights[k]))


def candidate_orders(pinned: Sequence[str] = ()) -> list[tuple[str, ...]]:
    """Every load order consistent with a mandate.

    A department may simply rule that medicine loads first, and that is not
    something to rediscover by search every run. Pinned commodities keep the
    given order at the front; the rest are permuted as before. With nothing
    pinned this is the full 120.
    """
    unknown = [c for c in pinned if c not in COMMODITIES]
    if unknown:
        raise ValueError(f"cannot pin unknown commodities: {unknown}")
    if len(set(pinned)) != len(pinned):
        raise ValueError(f"a commodity is pinned twice: {list(pinned)}")
    rest = [c for c in COMMODITIES if c not in pinned]
    return [tuple(pinned) + tail for tail in itertools.permutations(rest)]


def evaluate(
    plan: Plan, winters: Sequence[Winter], centres: Sequence[Centre],
    demand, access_weights, criticality: Mapping[str, float] | None = None,
) -> Evaluation:
    """Score a plan across scenarios, keeping the detail behind the score.

    The extra series cost nothing to collect while the simulation is running
    and are what make a comparison readable: two plans with similar cost can
    differ entirely in whether the shortage is spread thinly or concentrated
    on a handful of centres.
    """
    centres = list(centres)
    n = len(winters)
    costs = np.empty(n)
    people = np.empty(n)
    shortage_days = np.empty(n)
    worst_food = np.empty(n)
    worst_medicine = np.empty(n)
    leftover = np.empty(n)
    transport = np.empty(n)
    centres_short = np.empty(n)

    for i, winter in enumerate(winters):
        outcome = simulate(plan, winter, centres, demand, access_weights)
        costs[i] = score(outcome, criticality)
        short_ids = outcome.centres_short()
        people[i] = sum(outcome.population.get(cid, 0) for cid in short_ids)
        centres_short[i] = len(short_ids)
        shortage_days[i] = sum(outcome.shortage_days.values())
        leftover[i] = sum(outcome.leftover_mt.values())
        transport[i] = outcome.transport_cost

        # Worst single centre, per commodity group. A total across centres
        # hides one place starving while everywhere else is comfortable.
        food: dict[str, float] = {}
        medicine: dict[str, float] = {}
        for (cid, commodity), days in outcome.shortage_days.items():
            if commodity in FOOD_COMMODITIES:
                food[cid] = food.get(cid, 0.0) + days
            elif commodity == "medicine":
                medicine[cid] = medicine.get(cid, 0.0) + days
        worst_food[i] = max(food.values(), default=0.0)
        worst_medicine[i] = max(medicine.values(), default=0.0)

    weights = np.array([w.weight for w in winters], dtype=float)
    total_population = sum(c.population for c in centres)
    return Evaluation(
        mean=float(np.average(costs, weights=weights)),
        cvar_10=cvar(costs, weights),
        worst=float(costs.max()),
        people_p90=float(np.percentile(people, 90)),
        shortage_days_mean=float(np.average(shortage_days, weights=weights)),
        worst_centre_food_days_p90=float(np.percentile(worst_food, 90)),
        worst_centre_medicine_days_p90=float(np.percentile(worst_medicine, 90)),
        leftover_mt_mean=float(np.average(leftover, weights=weights)),
        transport_cost_mean=float(np.average(transport, weights=weights)),
        centres_short_p90=float(np.percentile(centres_short, 90)),
        total_population=total_population,
    )


def split_winters(
    winters: Sequence[Winter], holdout: float = 0.4, seed: int = 20261219,
) -> tuple[list[Winter], list[Winter]]:
    """Split into a search set and a held-out set, renormalising the weights.

    Renormalising matters: a subset whose weights still sum to the original
    total would be scored as though the winters left out were simply free.
    """
    if not 0.0 < holdout < 1.0:
        raise ValueError(f"holdout must be in (0, 1), got {holdout}")
    order = np.random.default_rng(seed).permutation(len(winters))
    cut = int(len(winters) * (1.0 - holdout))
    if cut < 1 or cut >= len(winters):
        raise ValueError("not enough winters to split; pass more scenarios")

    def rebuild(indices) -> list[Winter]:
        chosen = [winters[i] for i in indices]
        total = sum(w.weight for w in chosen)
        if total <= 0:
            return [Winter(w.scenario_id, w.closure_start, w.closure_end,
                           w.duration_days, 1.0 / len(chosen)) for w in chosen]
        return [Winter(w.scenario_id, w.closure_start, w.closure_end,
                       w.duration_days, w.weight / total) for w in chosen]

    return rebuild(order[:cut]), rebuild(order[cut:])


def _rank(result: Evaluation, objective: str, rules: FeasibilityRules | None) -> tuple:
    """Sort key putting feasible plans ahead of infeasible ones.

    Among feasible plans, cost decides. Among infeasible plans, fewest broken
    rules first, then cost - so when nothing is feasible the search still
    returns the nearest miss rather than whatever happens to be cheapest
    while breaking everything.
    """
    if rules is None:
        return (0, 0, result.by(objective))
    breaches = result.breaches(rules)
    return (1 if breaches else 0, len(breaches), result.by(objective))


def choose_plan(
    winters: Sequence[Winter], centres: Sequence[Centre], demand,
    objective: str = "cvar", screen_winters: int = 40,
    access_weights=None, progress: Callable[[str], None] | None = None,
    rules: FeasibilityRules | None = None,
    criticality: Mapping[str, float] | None = None,
    pinned: Sequence[str] = (),
) -> tuple[Candidate, Evaluation, dict]:
    """Search the plan space and return the best candidate under `objective`.

    Staged, because evaluating one plan against the full search set is slow:
    enumerate commodity orders on a small sample, then fit the continuous
    dials by coordinate descent on the whole search set.
    """
    centres = list(centres)
    access_weights = access_weights or build_access_weights(centres)
    say = progress or (lambda _: None)
    evaluations = 0

    def measure(candidate: Candidate, sample: Sequence[Winter]) -> Evaluation:
        nonlocal evaluations
        evaluations += 1
        return evaluate(candidate.to_plan(), sample, centres, demand, access_weights,
                        criticality)

    # Stage 1 - commodity order, enumerated on a small sample.
    screen = list(winters[:screen_winters])
    base = Candidate(0.0, 0.0, 1.5, ordered_by(criticality))
    orders = candidate_orders(pinned)
    say(f"stage 1: screening {len(orders)} commodity orders on {len(screen)} winters"
        + (f" ({' then '.join(pinned)} pinned first)" if pinned else ""))
    scored_orders = []
    for order in orders:
        candidate = Candidate(base.front_load, base.access_priority,
                              base.safety_multiplier, order)
        scored_orders.append((measure(candidate, screen).by(objective), order))
    scored_orders.sort(key=lambda pair: pair[0])
    shortlist = [order for _, order in scored_orders[:SHORTLIST_SIZE]]

    # The screen runs on a handful of winters, so it is noisy enough to drop a
    # good order before the real search ever sees it - it has ranked medicine
    # third despite medicine being both the most critical commodity and the
    # lightest. The principled default therefore always survives the screen,
    # whatever the sample happened to say, and stage 2 decides on merit.
    default_order = ordered_by(criticality)
    if pinned:
        # A mandate outranks the default: only orders honouring it are valid.
        prefix = tuple(pinned)
        if default_order[:len(prefix)] != prefix:
            default_order = prefix + tuple(
                c for c in default_order if c not in prefix)
    if default_order not in shortlist:
        shortlist.append(default_order)
        say(f"  keeping the default order as a candidate: "
            f"{' > '.join(default_order)}")
    say(f"  best screened order: {' > '.join(shortlist[0])}")

    # Stage 2 - continuous dials by coordinate descent, on the full search set.
    say(f"stage 2: fitting dials on {len(winters)} winters")
    # The screen above ranks on cost alone: feasibility judged on a handful of
    # winters is too noisy to shortlist by. From here it leads.
    best = Candidate(0.0, 0.0, 1.5, shortlist[0])
    best_result = measure(best, winters)
    best_key = _rank(best_result, objective, rules)

    for sweep in range(2):
        for field, grid in (("safety_multiplier", SAFETY_GRID),
                            ("front_load", FRONT_LOAD_GRID),
                            ("access_priority", ACCESS_GRID),
                            ("commodity_order", tuple(shortlist))):
            improved = best
            for value in grid:
                trial = Candidate(**{**best.__dict__, field: value})
                if trial == best:
                    continue
                trial_result = measure(trial, winters)
                trial_key = _rank(trial_result, objective, rules)
                if trial_key < best_key:
                    best_key, best_result, improved = trial_key, trial_result, trial
            if improved is not best:
                best = improved
                flag = "" if best_key[0] == 0 else f", {best_key[1]} rule(s) still broken"
                say(f"  sweep {sweep + 1}: {field} -> "
                    f"{getattr(best, field)}  ({objective} {best_key[2]:,.0f}{flag})")
    # A chosen value sitting at the end of its grid means the search wanted to
    # keep going and ran out of room. Say so rather than presenting an edge as
    # an optimum.
    at_edge = [
        name for name, grid in (("front_load", FRONT_LOAD_GRID),
                                ("access_priority", ACCESS_GRID),
                                ("safety_multiplier", SAFETY_GRID))
        if getattr(best, name) in (min(grid), max(grid))
    ]
    diagnostics = {
        "objective": objective,
        "evaluations": evaluations,
        "commodity_shortlist": [list(o) for o in shortlist],
        "search_winters": len(winters),
        "at_grid_edge": at_edge,
        "feasible": rules is None or not best_result.breaches(rules),
        "breaches": [] if rules is None else best_result.breaches(rules),
    }
    return best, best_result, diagnostics


def sensitivity(
    best: Candidate, winters: Sequence[Winter], centres: Sequence[Centre], demand,
    access_weights=None, objective: str = "cvar",
    criticality: Mapping[str, float] | None = None,
) -> list[dict]:
    """What happens if an official overrides one setting.

    Officials will not accept a number from a black box and leave it alone,
    nor should they. This answers the question they will actually ask - "what
    if I push access priority up?" - by moving one dial at a time to its
    neighbouring grid values and reporting the cost of that choice.

    A setting whose neighbours barely differ is one they can set to taste. A
    setting that moves the answer sharply is one worth arguing about.
    """
    access_weights = access_weights or build_access_weights(list(centres))
    baseline = evaluate(best.to_plan(), winters, centres, demand, access_weights,
                        criticality)
    rows: list[dict] = []
    for field, grid in (("safety_multiplier", SAFETY_GRID),
                        ("front_load", FRONT_LOAD_GRID),
                        ("access_priority", ACCESS_GRID)):
        current = getattr(best, field)
        if current not in grid:
            continue
        position = grid.index(current)
        for offset in (-1, 1):
            neighbour = position + offset
            if not 0 <= neighbour < len(grid):
                continue
            trial = Candidate(**{**best.__dict__, field: grid[neighbour]})
            result = evaluate(trial.to_plan(), winters, centres, demand, access_weights,
                              criticality)
            rows.append({
                "setting": field,
                "from": current,
                "to": grid[neighbour],
                "direction": "lower" if offset < 0 else "higher",
                "objective_change_pct": (result.by(objective) / baseline.by(objective) - 1) * 100,
                "people_short_change": result.people_p90 - baseline.people_p90,
                "leftover_change_mt": result.leftover_mt_mean - baseline.leftover_mt_mean,
            })
    return rows
