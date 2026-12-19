"""Produce the best few stocking plans to choose between, not one answer.

    python scripts/choose_plan.py --winters 200

The search scores dozens of candidates; this reports the top three rather
than only the winner, each with its own dispatch schedule so any of them is
ready to act on.

They are often close together, and that is worth seeing rather than hiding.
Three near-identical plans say the choice is insensitive - several ways of
stocking do about equally well - which is useful to whoever signs it off. A
wide spread says the opposite, that the decision matters and is worth
arguing over.

Where two differ only in load order and score identically, that is reported
too: it means the ordering is not binding, because nothing is scarce enough
for it to matter.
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
    minimum_safety_multiplier,
    sensitivity,
    stratified_sample,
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
    """Return centres, the winters to search, and every winter available.

    The third value matters: the safety floor must be sized against the whole
    scenario set, not the slice being searched. Capping the load would put the
    sampling trap of finding 27 straight back - the longest closure in a
    160-winter slice is 106 days against 125 in the full 10,000, which sizes
    the plan a whole multiplier step too small.
    """
    if not force_fixtures:
        try:
            from engine.load import load_centres, load_winters

            every = load_winters()
            return (load_centres(), stratified_sample(every, limit), every,
                    "curated data")
        except (ImportError, FileNotFoundError, OSError, ValueError):
            pass
    every = make_winters(max(limit, 2000))
    return (make_centres(404), stratified_sample(every, limit), every,
            "SYNTHETIC FIXTURES - not real figures")


def best_candidate(chosen: dict) -> Candidate:
    plan = chosen["plan"]
    return Candidate(plan["front_load"], plan["access_priority"],
                     plan["safety_multiplier"], tuple(plan["commodity_order"]))






def summarise(candidate: Candidate) -> dict:
    return {
        "front_load": candidate.front_load,
        "schedule": describe_schedule(fractions_from_front_load(candidate.front_load)),
        "access_priority": candidate.access_priority,
        "safety_multiplier": candidate.safety_multiplier,
        "commodity_order": list(candidate.commodity_order),
    }


def differences(plans: list[Candidate]) -> list[str]:
    """Which dials actually vary across the shortlist.

    Saying "these three differ only in load order" is more use than three
    rows a reader has to diff by eye.
    """
    fields = (("safety_multiplier", "stock level"), ("front_load", "dispatch timing"),
              ("access_priority", "access priority"), ("commodity_order", "load order"))
    return [label for name, label in fields
            if len({getattr(p, name) for p in plans}) > 1]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--winters", type=int, default=200)
    parser.add_argument("--fixtures", action="store_true")
    parser.add_argument("--screen-winters", type=int, default=20)
    parser.add_argument("--holdout", type=float, default=0.4)
    parser.add_argument("--top", type=int, default=3,
                        help="how many plans to offer (default 3)")
    parser.add_argument("--verify-winters", type=int, default=2000,
                        help="scenarios each plan's verdict is checked against")
    parser.add_argument("--criticality", default=None, metavar="SPEC")
    parser.add_argument("--pin", default="", metavar="LIST")
    parser.add_argument("--quiet", action="store_true")
    _floors = FeasibilityRules()
    parser.add_argument("--max-food-days", type=float,
                        default=_floors.max_food_shortage_days)
    parser.add_argument("--max-medicine-days", type=float,
                        default=_floors.max_medicine_shortage_days)
    parser.add_argument("--max-share-short", type=float,
                        default=_floors.max_share_people_short)
    parser.add_argument("--percentile", type=float, default=_floors.percentile)
    parser.add_argument("--no-rules", action="store_true")
    parser.add_argument("--out", type=Path, default=Path("plans.json"))
    args = parser.parse_args()

    criticality = None
    if args.criticality:
        criticality = dict(CRITICALITY)
        for item in args.criticality.split(","):
            name, _, value = item.partition("=")
            name = name.strip()
            if name not in criticality:
                parser.error(f"unknown commodity {name!r}")
            try:
                criticality[name] = float(value)
            except ValueError:
                parser.error(f"criticality for {name!r} must be a number")
        criticality = resolve_criticality(criticality)
    pinned = tuple(c.strip() for c in args.pin.split(",") if c.strip())
    rules = None if args.no_rules else FeasibilityRules(
        max_food_shortage_days=args.max_food_days,
        max_medicine_shortage_days=args.max_medicine_days,
        max_share_people_short=args.max_share_short,
        percentile=args.percentile,
    )

    centres, winters, every_winter, source = _load(args.winters, args.fixtures)
    demand = build_demand_table(centres)
    access_weights = build_access_weights(centres)
    search_set, holdout_set = split_winters(winters, holdout=args.holdout)
    verify_set = every_winter[: args.verify_winters]

    print(f"{len(centres)} centres  [{source}]")
    print(f"{len(search_set)} winters searched, {len(holdout_set)} held back, "
          f"{len(verify_set):,} used to judge")
    print(f"  commodity priorities: {describe_priorities(criticality)}")
    if rules is not None:
        print(f"  service floors: food {rules.max_food_shortage_days:g}d, "
              f"medicine {rules.max_medicine_shortage_days:g}d, "
              f"people {rules.max_share_people_short:.0%}, "
              f"judged at p{rules.percentile:g}\n")

    started = time.perf_counter()
    _, _, diagnostics = choose_plan(
        search_set, centres, demand, objective="cvar",
        screen_winters=args.screen_winters, access_weights=access_weights,
        progress=(lambda line: None) if args.quiet else print, rules=rules,
        criticality=criticality, pinned=pinned,
        safety_floor=minimum_safety_multiplier(every_winter), top_n=args.top,
    )
    print(f"  {diagnostics['candidates_scored']} candidates scored in "
          f"{time.perf_counter() - started:.0f}s")

    # Every offered plan is re-judged on the wide verification set, not on
    # the winters it was selected against.
    plans = []
    for rank, (candidate, _) in enumerate(diagnostics["top"], start=1):
        on_verify = evaluate(candidate.to_plan(), verify_set, centres, demand,
                             access_weights, criticality,
                             percentile=rules.percentile if rules else 100.0)
        breaches = [] if rules is None else on_verify.breaches(rules)
        plans.append({"rank": rank, "candidate": candidate,
                      "plan": summarise(candidate),
                      "on_verify_set": vars(on_verify),
                      "feasible": not breaches, "breaches": breaches})

    print("\n" + "=" * 94)
    print(f"TOP {len(plans)} PLANS TO CHOOSE BETWEEN")
    print("=" * 94)
    header = (f"  {'#':<3}{'safety':>8}{'front':>8}{'access':>8}{'load order':>34}"
              f"{'surplus MT':>13}{'worst centre':>14}")
    print(header)
    print("  " + "-" * (len(header) - 2))
    for p in plans:
        v, d = p["on_verify_set"], p["plan"]
        order = " ".join(c[:4] for c in d["commodity_order"])
        print(f"  {p['rank']:<3}{d['safety_multiplier']:>8.3f}"
              f"{d['front_load']:>8.1f}{d['access_priority']:>8.2f}{order:>34}"
              f"{v['leftover_mt_mean']:>13,.0f}"
              f"{v['worst_centre_food_days_p90']:>10.0f} days")

    varies = differences([p["candidate"] for p in plans])
    spread = ([p["on_verify_set"]["leftover_mt_mean"] for p in plans]
              if plans else [0.0])
    if len(plans) > 1:
        if not varies:
            print("\n  These are the same plan; the search found no distinct runner-up.")
        else:
            print(f"\n  They differ in: {', '.join(varies)}.")
        if max(spread) - min(spread) < 0.01 * max(max(spread), 1.0):
            print("  Their outcomes are within 1% of each other, so the choice is"
                  "\n  insensitive - any of them does about equally well.")

    print("\n  Each in full:")
    for p in plans:
        v, d = p["on_verify_set"], p["plan"]
        print(f"    {p['rank']}. {d['schedule']}, safety {d['safety_multiplier']:.3f}, "
              f"access priority {d['access_priority']:g}")
        print(f"       load order: {' > '.join(d['commodity_order'])}")
        if p["feasible"]:
            print("       Meets every service floor.")
        else:
            print(f"       Worst winter: a centre goes "
                  f"{v['worst_centre_food_days_p90']:.0f} days short of food, "
                  f"{v['worst_centre_medicine_days_p90']:.0f} without medicine.")
        print(f"       Surplus {v['leftover_mt_mean']:,.0f} MT, "
              f"transport {v['transport_cost_mean']:,.0f}.")

    args.out.parent.mkdir(parents=True, exist_ok=True)
    median_winter = sorted(winters, key=lambda w: w.duration_days)[len(winters) // 2]
    print("\n  Dispatch schedules, one per plan:")
    for p in plans:
        schedules, _ = build_stocking_schedule(
            p["candidate"].to_plan(), median_winter, centres, demand, access_weights)
        rows = schedule_rows(schedules)
        path = args.out.with_name(f"dispatch_plan{p['rank']}.csv")
        with path.open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(rows[0].keys()))
            writer.writeheader()
            writer.writerows(rows)
        args.out.with_name(f"explanations_plan{p['rank']}.txt").write_text(
            "\n".join("\n".join(explain_centre(s)) + "\n" for s in schedules),
            encoding="utf-8")
        p["consignments"] = len(rows)
        p["schedule_file"] = path.name
        print(f"    {path.name:<26}{len(rows):>7,} consignments")

    for p in plans:
        p.pop("candidate", None)
    args.out.write_text(json.dumps(
        {"source": source, "centres": len(centres),
         "search_winters": len(search_set), "verify_winters": len(verify_set),
         "candidates_scored": diagnostics["candidates_scored"],
         "varies_in": varies,
         "commodity_priorities": dict(criticality or CRITICALITY),
         "feasibility_rules": None if rules is None else vars(rules),
         "plans": plans}, indent=2) + "\n")
    print(f"\n  wrote {args.out}")


if __name__ == "__main__":
    main()
