"""Replay the reconstructed Zojila closures through a plan and its alternatives.

    python scripts/backtest_history.py

Simulated scenarios show a plan works against winters a model invented. That
is not the same as showing it would have worked. This replays the actual
closures reconstructed from the record - eight winters from 2017-18 to
2024-25, four of them corroborated by a second independent source - and asks
what each plan would have delivered in each of them.

WHAT THIS DOES AND DOES NOT PROVE
---------------------------------
It does show how the recommended plan compares against the department's
current approach over real closure dates and durations.

It does not show that predicted requirements match actual consumption,
because actual offtake is not obtainable: the AePDS portal is unreachable by
every route tried, so demand here is the NFSA statutory entitlement, not what
was really collected. See DATA_SOURCES.md. The right reading is "how would
these plans have coped with the closures that happened", not "what really
happened".

Storage capacity per centre is also synthesised - nobody publishes shed
sizes - so any conclusion that storage did or did not bind is a conclusion
about that assumption.

THE BASELINES
-------------
official_calendar  Stock for the full 30 November to 15 April window the
                   department plans against - about 4.5 months. Safe and
                   expensive, and the status quo.
flat_three_month   Three months, spread evenly, default load order. What a
                   sensible planner does without any of this machinery.
chosen             Whatever scripts/choose_plan.py selected, read from its
                   JSON output.
"""

from __future__ import annotations

import argparse
import csv
import json
from datetime import date, datetime
from pathlib import Path

from engine.cost import breakdown, score
from engine.demand import build_demand_table
from engine.load import load_centres
from engine.optimise import BY_CRITICALITY, Candidate, fractions_from_front_load
from engine.plan import PLANNING_WEEKS, build_access_weights
from engine.simulate import simulate
from engine.types import COMMODITIES, Winter

CLOSURES = Path("data/curated/closures.csv")

# The official window is 30 Nov to 15 April, about 4.5 months, so a plan sized
# for it carries 1.5x the three months the engine plans against.
OFFICIAL_CALENDAR_SAFETY = 1.5

BASELINES = {
    "official calendar (30 Nov - 15 Apr)": Candidate(
        0.0, 0.0, OFFICIAL_CALENDAR_SAFETY, COMMODITIES),
    "flat three months, default order": Candidate(0.0, 0.0, 1.0, COMMODITIES),
    "flat three months, criticality order": Candidate(0.0, 0.0, 1.0, BY_CRITICALITY),
}


def load_historical_winters(path: Path) -> list[Winter]:
    """Build winters from the reconstructed record, equally weighted.

    Equal weights on purpose: these are the winters that happened, not draws
    from a distribution, so none is more probable than another.
    """
    rows = []
    with path.open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            if not row.get("closed_date") or not row.get("opened_date"):
                continue
            rows.append(row)
    if not rows:
        raise ValueError(f"no complete closures found in {path}")
    weight = 1.0 / len(rows)
    return [
        Winter(
            scenario_id=index + 1,
            closure_start=datetime.fromisoformat(row["closed_date"]).date(),
            closure_end=datetime.fromisoformat(row["opened_date"]).date(),
            duration_days=int(row["duration_days"]),
            weight=weight,
        )
        for index, row in enumerate(rows)
    ], [row["winter"] for row in rows]


def chosen_from(path: Path) -> Candidate | None:
    """Read a plan from choose_plan.py's output.

    It now writes a shortlist under "plans"; the top one is taken, since the
    backtest answers "how would the recommendation have coped". The older
    single-plan shape is still accepted so an existing file keeps working.
    """
    if not path.is_file():
        return None
    data = json.loads(path.read_text())
    if "plans" in data and data["plans"]:
        plan = data["plans"][0]["plan"]
    elif "results" in data:
        plan = data["results"]["cvar"]["plan"]
    else:
        return None
    return Candidate(plan["front_load"], plan["access_priority"],
                     plan["safety_multiplier"], tuple(plan["commodity_order"]))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--chosen", type=Path, default=Path("plans.json"),
                        help="output of choose_plan.py; its top plan is used")
    parser.add_argument("--closures", type=Path, default=CLOSURES)
    parser.add_argument("--out", type=Path, default=Path("backtest_history.json"))
    args = parser.parse_args()

    centres = load_centres()
    demand = build_demand_table(centres)
    access_weights = build_access_weights(centres)
    winters, labels = load_historical_winters(args.closures)

    plans = dict(BASELINES)
    chosen = chosen_from(args.chosen)
    if chosen is not None:
        plans["chosen by the optimiser"] = chosen
    else:
        print(f"note: {args.chosen} not found, comparing baselines only\n")

    print(f"{len(centres)} centres against {len(winters)} reconstructed closures")
    print(f"  {', '.join(labels)}\n")

    results: dict[str, dict] = {}
    for label, candidate in plans.items():
        plan = candidate.to_plan()
        per_winter = []
        for winter, name in zip(winters, labels):
            outcome = simulate(plan, winter, centres, demand, access_weights)
            report = breakdown(outcome)
            per_winter.append({
                "winter": name,
                "duration_days": winter.duration_days,
                "shortage_days": sum(outcome.shortage_days.values()),
                "people_short": sum(outcome.population.get(cid, 0)
                                    for cid in outcome.centres_short()),
                "leftover_mt": report["excess_mt"],
                "transport_cost": report["transport_cost"],
                "total_cost": report["total"],
            })
        totals = {
            key: sum(row[key] for row in per_winter) / len(per_winter)
            for key in ("shortage_days", "people_short", "leftover_mt",
                        "transport_cost", "total_cost")
        }
        totals["worst_winter_cost"] = max(row["total_cost"] for row in per_winter)
        totals["winters_with_shortage"] = sum(
            1 for row in per_winter if row["shortage_days"] > 1e-6)
        results[label] = {"per_winter": per_winter, "average": totals}

    header = (f"{'plan':<38}{'shortage d':>12}{'people':>10}{'leftover MT':>13}"
              f"{'transport':>14}{'total':>16}")
    print(header)
    print("-" * len(header))
    for label, result in results.items():
        a = result["average"]
        print(f"{label:<38}{a['shortage_days']:>12,.0f}{a['people_short']:>10,.0f}"
              f"{a['leftover_mt']:>13,.0f}{a['transport_cost']:>14,.0f}"
              f"{a['total_cost']:>16,.0f}")

    if chosen is not None:
        print("\nAgainst each baseline, averaged over the eight winters:")
        mine = results["chosen by the optimiser"]["average"]
        for label in BASELINES:
            theirs = results[label]["average"]
            for key, name in (("total_cost", "total cost"),
                              ("leftover_mt", "leftover stock"),
                              ("transport_cost", "transport")):
                if theirs[key]:
                    # Spelled out rather than signed: a bare +36% against
                    # "leftover stock" reads as more waste when it means less.
                    change = (mine[key] / theirs[key] - 1) * 100
                    word = "lower" if change < 0 else "higher"
                    print(f"  vs {label:<38} {name:<16}"
                          f"{abs(change):6.1f}% {word}")
            print()

    print("Per-winter detail for the recommended plan:")
    detail = results.get("chosen by the optimiser", results[next(iter(BASELINES))])
    print(f"  {'winter':<10}{'days':>6}{'shortage d':>12}{'people':>10}{'cost':>16}")
    for row in detail["per_winter"]:
        print(f"  {row['winter']:<10}{row['duration_days']:>6}"
              f"{row['shortage_days']:>12,.0f}{row['people_short']:>10,.0f}"
              f"{row['total_cost']:>16,.0f}")

    args.out.write_text(json.dumps(
        {"centres": len(centres), "winters": labels, "results": results,
         "caveat": "Demand is the NFSA statutory entitlement, not measured "
                   "offtake, which is unobtainable. Storage capacity per centre "
                   "is synthesised. This shows how plans would have coped with "
                   "the closures that happened, not what actually happened."},
        indent=2) + "\n")
    print(f"\nwrote {args.out}")


if __name__ == "__main__":
    main()
