"""Choose a stocking plan and report it on winters the search never saw.

    python scripts/choose_plan.py --fixtures --winters 200

The search minimises CVaR at 10% by default. Pass --compare-objectives to run
it again under the average cost and under people-left-short, which shows how
much of the answer is being decided by the choice of objective rather than by
the data.
"""

from __future__ import annotations

import argparse
import csv
import json
import time
from collections import Counter
from pathlib import Path

from engine.demand import build_demand_table
from engine.fixtures import make_centres, make_winters
from engine.optimise import (
    BY_CRITICALITY,
    Candidate,
    FeasibilityRules,
    choose_plan,
    describe_schedule,
    evaluate,
    fractions_from_front_load,
    sensitivity,
    split_winters,
)
from engine.cost import describe_priorities, resolve_criticality
from engine.plan import build_access_weights
from engine.types import CRITICALITY
from engine.schedule import build_stocking_schedule, explain_centre, schedule_rows

BASELINES = {
    "even spread, default order, safety 1.5":
        Candidate(0.0, 0.0, 1.5, ("rice", "atta", "kerosene", "fodder", "medicine")),
    "even spread, criticality order, safety 1.5":
        Candidate(0.0, 0.0, 1.5, BY_CRITICALITY),
}


def _load(limit: int, force_fixtures: bool):
    if not force_fixtures:
        try:
            from engine.load import load_centres, load_winters

            return load_centres(), load_winters()[:limit], "curated data"
        except (ImportError, FileNotFoundError, OSError, ValueError):
            pass
    return make_centres(404), make_winters(limit), "SYNTHETIC FIXTURES - not real figures"


def best_candidate(chosen: dict) -> Candidate:
    plan = chosen["plan"]
    return Candidate(plan["front_load"], plan["access_priority"],
                     plan["safety_multiplier"], tuple(plan["commodity_order"]))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--winters", type=int, default=200)
    parser.add_argument("--fixtures", action="store_true")
    parser.add_argument("--screen-winters", type=int, default=30,
                        help="scenarios used for the commodity-order screen")
    parser.add_argument("--holdout", type=float, default=0.4)
    parser.add_argument("--compare-objectives", action="store_true",
                        help="also search under mean cost and people-short")
    parser.add_argument("--max-food-days", type=float, default=14.0,
                        help="most days any one centre may be short of food")
    parser.add_argument("--max-medicine-days", type=float, default=7.0,
                        help="most days any one centre may be without medicine")
    parser.add_argument("--max-share-short", type=float, default=0.10,
                        help="largest share of people who may be left short")
    parser.add_argument("--criticality", default=None, metavar="SPEC",
                        help="override commodity priorities, e.g. "
                             "'medicine=10,fodder=0.5'. Unlisted commodities keep "
                             "their default weight")
    parser.add_argument("--pin", default="", metavar="LIST",
                        help="force this load order at the front, e.g. "
                             "'medicine' or 'medicine,rice'. The rest are searched")
    parser.add_argument("--no-rules", action="store_true",
                        help="rank on cost alone, ignoring the feasibility floors")
    parser.add_argument("--out", type=Path, default=Path("chosen_plan.json"))
    args = parser.parse_args()

    criticality = None
    if args.criticality:
        criticality = dict(CRITICALITY)
        for item in args.criticality.split(","):
            name, _, value = item.partition("=")
            name = name.strip()
            if name not in criticality:
                parser.error(f"unknown commodity {name!r}; expected one of "
                             f"{', '.join(sorted(criticality))}")
            try:
                criticality[name] = float(value)
            except ValueError:
                parser.error(f"criticality for {name!r} must be a number, got {value!r}")
        criticality = resolve_criticality(criticality)

    pinned = tuple(c.strip() for c in args.pin.split(",") if c.strip())

    rules = None if args.no_rules else FeasibilityRules(
        max_food_shortage_days=args.max_food_days,
        max_medicine_shortage_days=args.max_medicine_days,
        max_share_people_short=args.max_share_short,
    )

    centres, winters, source = _load(args.winters, args.fixtures)
    demand = build_demand_table(centres)
    access_weights = build_access_weights(centres)
    search_set, holdout_set = split_winters(winters, holdout=args.holdout)

    print(f"{len(centres)} centres  [{source}]")
    print(f"{len(search_set)} winters to search on, {len(holdout_set)} held back")
    print(f"  commodity priorities: {describe_priorities(criticality)}")
    if pinned:
        print(f"  load order pinned: {' then '.join(pinned)}")
    print()

    objectives = ["cvar"] + (["mean", "people"] if args.compare_objectives else [])
    results: dict[str, dict] = {}

    for objective in objectives:
        started = time.perf_counter()
        print(f"--- searching on {objective} ---")
        best, on_search, diagnostics = choose_plan(
            search_set, centres, demand, objective=objective,
            screen_winters=args.screen_winters, access_weights=access_weights,
            progress=lambda line: print(line), rules=rules,
            criticality=criticality, pinned=pinned,
        )
        on_holdout = evaluate(best.to_plan(), holdout_set, centres, demand,
                              access_weights, criticality)
        elapsed = time.perf_counter() - started
        print(f"  {diagnostics['evaluations']} plans evaluated in {elapsed:.0f}s")
        if diagnostics["at_grid_edge"]:
            print(f"  WARNING: {', '.join(diagnostics['at_grid_edge'])} sat at the "
                  f"end of the search range; the optimum may lie beyond it")
        print()
        results[objective] = {
            "plan": {
                "front_load": best.front_load,
                "schedule": describe_schedule(fractions_from_front_load(best.front_load)),
                "access_priority": best.access_priority,
                "safety_multiplier": best.safety_multiplier,
                "commodity_order": list(best.commodity_order),
            },
            "on_search_set": vars(on_search),
            "on_holdout_set": vars(on_holdout),
            "evaluations": diagnostics["evaluations"],
            "feasible": diagnostics["feasible"],
            "breaches": diagnostics["breaches"],
        }

    chosen = results["cvar"]
    plan = chosen["plan"]
    print("=" * 74)
    print("CHOSEN PLAN")
    print("=" * 74)
    print(f"  dispatch schedule   {plan['schedule']}")
    print(f"  safety multiplier   {plan['safety_multiplier']}")
    print(f"  access priority     {plan['access_priority']}")
    print(f"  load order          {' > '.join(plan['commodity_order'])}")

    if rules is not None:
        print()
        if results["cvar"]["feasible"]:
            print("  FEASIBLE: meets every service floor.")
        else:
            print("  NO FEASIBLE PLAN FOUND. This is the closest the search got;")
            print("  it still breaks the following floors:")
            for breach in results["cvar"]["breaches"]:
                print(f"    - {breach}")
            print("  Either the floors are stricter than the system can meet,")
            print("  or they are wrong. Both are worth knowing before a demo.")

    print("\nHow it does on winters the search never saw:")
    head = f"  {'':<26}{'search set':>18}{'held out':>18}"
    print(head)
    print("  " + "-" * (len(head) - 2))
    for key, label in (("cvar_10", "CVaR@10%"), ("mean", "mean cost"),
                       ("people_p90", "people short (p90)"),
                       ("shortage_days_mean", "shortage days (mean)"),
                       ("worst_centre_food_days_p90", "worst centre, food days"),
                       ("worst_centre_medicine_days_p90", "worst centre, medicine days"),
                       ("leftover_mt_mean", "leftover MT (mean)"),
                       ("transport_cost_mean", "transport cost (mean)"),
                       ("centres_short_p90", "centres short (p90)")):
        print(f"  {label:<26}{chosen['on_search_set'][key]:>18,.0f}"
              f"{chosen['on_holdout_set'][key]:>18,.0f}")
    drift = (chosen["on_holdout_set"]["cvar_10"] / chosen["on_search_set"]["cvar_10"] - 1) * 100
    print(f"\n  CVaR on unseen winters is {drift:+.1f}% versus the search set.")
    print("  A large positive gap would mean the search had fitted the sample"
          "\n  rather than the distribution.")

    print("\nIf an official overrides one setting:")
    rows = sensitivity(best_candidate(chosen), holdout_set, centres, demand,
                       access_weights, objective="cvar", criticality=criticality)
    header = f"  {'setting':<20}{'change':<22}{'cost':>10}{'people short':>15}"
    print(header)
    print("  " + "-" * (len(header) - 2))
    for row in rows:
        move = f"{row['from']} -> {row['to']} ({row['direction']})"
        print(f"  {row['setting']:<20}{move:<22}"
              f"{row['objective_change_pct']:>+9.1f}%{row['people_short_change']:>+15,.0f}")
    print("  A setting whose neighbours barely move the numbers is one officials"
          "\n  can set to taste; a sharp one is worth arguing about.")

    print("\nAgainst the baselines, on the held-out winters:")
    baseline_rows = {}
    for label, candidate in BASELINES.items():
        result = evaluate(candidate.to_plan(), holdout_set, centres, demand,
                          access_weights, criticality)
        baseline_rows[label] = vars(result)
        delta = (1 - chosen["on_holdout_set"]["cvar_10"] / result.cvar_10) * 100
        print(f"  {label:<46}{result.cvar_10:>16,.0f}   chosen is {delta:+.1f}%")

    if args.compare_objectives:
        print("\nDoes the objective change the answer?")
        for objective in objectives:
            p = results[objective]["plan"]
            print(f"  {objective:<8} safety {p['safety_multiplier']}, "
                  f"access {p['access_priority']}, front-load {p['front_load']}, "
                  f"p90 people {results[objective]['on_holdout_set']['people_p90']:,.0f}")

    # The plan was chosen across every scenario; the schedule makes it concrete
    # (best_candidate is defined below the printing so the sensitivity table
    # above can reuse it)
    # against one representative winter, because a depot loads trucks from a
    # single schedule, not from a distribution over them.
    median_winter = sorted(winters, key=lambda w: w.duration_days)[len(winters) // 2]
    schedules, _ = build_stocking_schedule(
        best_candidate(chosen).to_plan(), median_winter, centres, demand, access_weights)
    rows = schedule_rows(schedules)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    csv_path = args.out.with_name("dispatch_schedule.csv")
    with csv_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    filled = sum(1 for s in schedules if s.fill_rate >= 0.999)
    print(f"\nStocking schedule, against a representative "
          f"{median_winter.duration_days}-day closure:")
    print(f"  {len(rows):,} consignments to {len(schedules)} centres, "
          f"{sum(r['mt'] for r in rows):,.0f} MT total")
    print(f"  {filled} centres receive their full target; "
          f"{len(schedules) - filled} are constrained")
    constraints = Counter(s.constraint.split(":")[0] for s in schedules)
    for reason, count in constraints.most_common():
        print(f"    {count:>4}  {reason}")

    print("\nWorked example - the centre left shortest:")
    worst = min(schedules, key=lambda s: s.fill_rate)
    for line in explain_centre(worst):
        print(f"  {line}")

    explain_path = args.out.with_name("centre_explanations.txt")
    explain_path.write_text("\n".join(
        "\n".join(explain_centre(s)) + "\n" for s in schedules), encoding="utf-8")
    print(f"\nwrote {csv_path}  ({len(rows):,} rows)")
    print(f"wrote {explain_path}  (one explanation per centre)")

    args.out.write_text(json.dumps(
        {"source": source, "centres": len(centres),
         "search_winters": len(search_set), "holdout_winters": len(holdout_set),
         "commodity_priorities": dict(criticality or CRITICALITY),
         "pinned_order": list(pinned),
         "feasibility_rules": None if rules is None else vars(rules),
         "sensitivity": rows,
         "results": results, "baselines_on_holdout": baseline_rows,
         "schedule": {"winter_duration_days": median_winter.duration_days,
                      "consignments": len(rows),
                      "total_mt": round(sum(r["mt"] for r in rows), 1),
                      "centres_fully_stocked": filled,
                      "constraints": dict(constraints)}}, indent=2) + "\n")
    print(f"\nwrote {args.out}")


if __name__ == "__main__":
    main()
