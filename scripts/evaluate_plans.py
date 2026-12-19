"""Score candidate plans across the real winter scenarios, on mean and CVaR.

The project's whole risk stance is that a prepositioning plan should not be
chosen on its average cost. A plan that is cheap in a typical winter and
catastrophic in a long one is the wrong plan, because the thing being
protected is a population that cannot be resupplied once the pass shuts.

So every plan is scored two ways:

  mean      expected cost across all scenarios, weighted
  CVaR@10%  mean cost of the worst 10% of scenarios

Where those two disagree about which plan wins, the CVaR answer is the one
that matters, and the disagreement is the point worth showing.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np

from engine.cost import score
from engine.demand import build_demand_table
from engine.fixtures import make_centres, make_winters
from engine.plan import build_access_weights, even_spread_plan
from engine.risk import cvar
from engine.simulate import simulate
from engine.types import CRITICALITY, COMMODITIES, Plan

BY_CRITICALITY = tuple(sorted(COMMODITIES, key=lambda k: -CRITICALITY[k]))
CVAR_TAIL = 0.10


def candidates() -> dict[str, Plan]:
    base = even_spread_plan()
    fractions = base.weekly_fractions
    candidates = {"default order, safety 1.5": base}
    for safety in (1.0, 1.5, 2.0):
        candidates[f"criticality, safety {safety}, access 0.0"] = Plan(
            fractions, 0.0, safety, BY_CRITICALITY
        )
    # access_priority has an interior optimum once targets are clamped to
    # storage: some weighting protects the hard-to-reach, too much starves the
    # many. Sweeping it is the point, not a single arbitrary value.
    for access in (0.25, 0.5, 1.0):
        candidates[f"criticality, safety 1.5, access {access}"] = Plan(
            fractions, access, 1.5, BY_CRITICALITY
        )
    return candidates


def _load(limit: int, force_fixtures: bool):
    """Prefer A's curated data, fall back to fixtures so this runs standalone.

    The engine branch does not carry the curated tables - they arrive when A's
    branch is merged. Falling back keeps the comparison runnable in the
    meantime, and the source is printed so no one mistakes synthetic numbers
    for real ones.
    """
    if not force_fixtures:
        try:
            from engine.load import load_centres, load_winters

            return load_centres(), load_winters()[:limit], "curated data"
        except (ImportError, FileNotFoundError, OSError, ValueError):
            pass
    return (make_centres(404), make_winters(limit),
            "SYNTHETIC FIXTURES - not real figures")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--winters", type=int, default=1200,
                        help="how many scenarios to score (default 1200)")
    parser.add_argument("--fixtures", action="store_true",
                        help="use synthetic fixtures even if curated data is present")
    parser.add_argument("--out", type=Path, default=Path("plan_evaluation.json"))
    args = parser.parse_args()

    centres, winters, source = _load(args.winters, args.fixtures)
    demand = build_demand_table(centres)
    access_weights = build_access_weights(centres)
    weights = np.array([w.weight for w in winters], dtype=float)

    print(f"{len(centres)} centres x {len(winters)} winters  [{source}]\n")
    header = (f"{'plan':<42}{'mean':>15}{'CVaR@10%':>15}"
              f"{'worst':>15}{'p90 people':>12}")
    print(header)
    print("-" * len(header))

    results: dict[str, dict[str, float]] = {}
    for label, plan in candidates().items():
        started = time.perf_counter()
        costs = np.empty(len(winters))
        people = np.empty(len(winters))
        for i, winter in enumerate(winters):
            outcome = simulate(plan, winter, centres, demand, access_weights)
            costs[i] = score(outcome)
            # People, not centres: a plan is judged by who it leaves short.
            people[i] = sum(outcome.population.get(cid, 0)
                            for cid in outcome.centres_short())
        entry = {
            "mean": float(np.average(costs, weights=weights)),
            "cvar_10": cvar(costs, weights),
            "worst": float(costs.max()),
            "p90_people_affected": float(np.percentile(people, 90)),
            "seconds": round(time.perf_counter() - started, 1),
        }
        results[label] = entry
        print(f"{label:<42}{entry['mean']:>15,.0f}{entry['cvar_10']:>15,.0f}"
              f"{entry['worst']:>15,.0f}{entry['p90_people_affected']:>12,.0f}")

    best_mean = min(results, key=lambda k: results[k]["mean"])
    best_cvar = min(results, key=lambda k: results[k]["cvar_10"])
    print(f"\ncheapest on average : {best_mean}")
    print(f"cheapest on CVaR@10%: {best_cvar}")
    if best_mean == best_cvar:
        print("\nBoth criteria agree here. The tail is not pulling against the mean "
              "for these candidates, so the risk stance costs nothing to adopt.")
    else:
        penalty = results[best_mean]["cvar_10"] - results[best_cvar]["cvar_10"]
        print(f"\nThey disagree. Choosing on the average would cost {penalty:,.0f} "
              f"more in the worst 10% of winters - which is the decision this "
              f"project exists to get right.")

    args.out.write_text(json.dumps(
        {"centres": len(centres), "winters": len(winters),
         "cvar_tail": CVAR_TAIL, "source": source, "results": results,
         "best_by_mean": best_mean, "best_by_cvar": best_cvar}, indent=2) + "\n")
    print(f"\nwrote {args.out}")


if __name__ == "__main__":
    main()
