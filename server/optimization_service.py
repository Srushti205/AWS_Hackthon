"""Optimization (Screen 4) and Dispatch (Screen 5) layers built on top of `engine`.

All demand, allocation, simulation, and scoring rules come directly from `engine`.
Candidate search, Monte Carlo aggregation, vehicle sizing, and route ordering
extend the deterministic engine without altering its contracts.
"""
from __future__ import annotations

import csv
import importlib
import io
import math
import random
from datetime import datetime, timedelta, timezone
from typing import Any

from engine import Centre, Plan, Winter, breakdown, score, simulate
from engine.types import COMMODITIES

eng_demand = importlib.import_module("engine.demand")
eng_fixtures = importlib.import_module("engine.fixtures")
eng_plan = importlib.import_module("engine.plan")
eng_simulate = importlib.import_module("engine.simulate")


DEFAULT_FLEET_SPEC = {
    "road": {"vehicle_type": "Heavy Truck", "capacity_mt": 10.0, "available_vehicles": 12},
    "track": {"vehicle_type": "4x4 Utility Van", "capacity_mt": 3.0, "available_vehicles": 10},
    "walk_in": {"vehicle_type": "Pack Animal / Porter Squad", "capacity_mt": 0.4, "available_vehicles": 30},
}


def build_pattern_fractions(pattern_name: str, planning_weeks: int = eng_plan.PLANNING_WEEKS) -> tuple[float, ...]:
    """Return 16 legal weekly fractions summing to <= 1.0."""
    if pattern_name == "flat_8_weeks":
        n = min(8, planning_weeks)
        return (1.0 / n,) * n + (0.0,) * (planning_weeks - n)
    if pattern_name == "even_16_weeks":
        return (1.0 / planning_weeks,) * planning_weeks
    if pattern_name == "front_loaded":
        raw = [max(1, planning_weeks - i) for i in range(planning_weeks)]
        total = float(sum(raw))
        return tuple(round(x / total, 6) for x in raw[:-1]) + (round(1.0 - sum(round(x / total, 6) for x in raw[:-1]), 6),)
    if pattern_name == "back_loaded":
        raw = [i + 1 for i in range(planning_weeks)]
        total = float(sum(raw))
        return tuple(round(x / total, 6) for x in raw[:-1]) + (round(1.0 - sum(round(x / total, 6) for x in raw[:-1]), 6),)
    if pattern_name == "early_12_weeks":
        n = min(12, planning_weeks)
        return (1.0 / n,) * n + (0.0,) * (planning_weeks - n)
    raise ValueError(f"Unknown dispatch pattern: {pattern_name!r}")


def _commodity_orders_for_mode(order_mode: str) -> list[tuple[str, tuple[str, ...]]]:
    default_order = tuple(COMMODITIES)
    criticality_order = ("medicine", "rice", "atta", "kerosene", "fodder")
    food_first = ("rice", "atta", "medicine", "kerosene", "fodder")
    if order_mode == "default":
        return [("default", default_order)]
    if order_mode == "criticality":
        return [("criticality", criticality_order)]
    if order_mode == "all":
        return [
            ("default", default_order),
            ("criticality", criticality_order),
            ("food_first", food_first),
        ]
    return [("default", default_order)]


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    pos = (len(sorted_vals) - 1) * pct
    lo = int(math.floor(pos))
    hi = min(len(sorted_vals) - 1, lo + 1)
    frac = pos - lo
    return sorted_vals[lo] * (1.0 - frac) + sorted_vals[hi] * frac


def _histogram(values: list[float], bins: int = 8) -> list[dict[str, Any]]:
    if not values:
        return []
    lo, hi = min(values), max(values)
    if math.isclose(lo, hi, rel_tol=1e-9, abs_tol=1e-9):
        return [{"bin_start": round(lo, 2), "bin_end": round(hi, 2), "label": f"{lo:.1f}", "count": len(values)}]
    step = (hi - lo) / bins
    counts = [0] * bins
    for v in values:
        idx = min(bins - 1, max(0, int((v - lo) / step)))
        counts[idx] += 1
    result = []
    for i, c in enumerate(counts):
        b0 = lo + i * step
        b1 = lo + (i + 1) * step
        result.append({
            "bin_start": round(b0, 2),
            "bin_end": round(b1, 2),
            "label": f"{b0:.0f}" if hi >= 100 else f"{b0:.1f}",
            "count": c,
        })
    return result


def evaluate_plan_monte_carlo(
    name: str,
    plan: Plan,
    winters: list[Winter],
    centres: list[Centre],
    demand: dict[tuple[str, str], float],
    access_weights: dict[str, float],
    pattern_label: str = "custom",
    order_label: str = "default",
    include_details: bool = False,
) -> dict[str, Any]:
    """Evaluate one legal Plan across all winters with scenario weights."""
    if not eng_plan.is_legal(plan):
        raise ValueError(f"Plan {name!r} failed engine.plan.is_legal check.")

    total_w = sum(max(0.0, w.weight) for w in winters)
    norm_weights = [
        (max(0.0, w.weight) / total_w) if total_w > 0 else (1.0 / max(1, len(winters)))
        for w in winters
    ]

    scores: list[float] = []
    shortage_days_list: list[float] = []
    winter_rows: list[dict[str, Any]] = []

    w_mean_score = 0.0
    w_mean_short_days = 0.0
    w_mean_centres_short = 0.0
    w_mean_delivered_pct = 0.0
    w_mean_undelivered = 0.0
    w_mean_transport = 0.0
    w_mean_excess_mt = 0.0
    w_mean_short_cost = 0.0
    w_mean_excess_cost = 0.0
    prob_any_shortage = 0.0

    centre_short_freq: dict[str, float] = {c.centre_id: 0.0 for c in centres}
    centre_short_days_sum: dict[str, float] = {c.centre_id: 0.0 for c in centres}
    commodity_short_freq: dict[str, float] = {k: 0.0 for k in COMMODITIES}
    access_short_days: dict[str, float] = {"road": 0.0, "track": 0.0, "walk_in": 0.0}

    by_id = {c.centre_id: c for c in centres}

    for idx, winter in enumerate(winters):
        wt = norm_weights[idx]
        outcome = simulate(plan, winter, centres, demand=demand, access_weights=access_weights)
        bd = breakdown(outcome)
        sc = bd["total"]
        s_days = outcome.total_shortage_days()
        c_short = outcome.centres_short()
        del_pct = (outcome.delivered_mt / outcome.total_target_mt * 100.0) if outcome.total_target_mt > 0 else 0.0

        scores.append(sc)
        shortage_days_list.append(s_days)

        w_mean_score += wt * sc
        w_mean_short_days += wt * s_days
        w_mean_centres_short += wt * len(c_short)
        w_mean_delivered_pct += wt * del_pct
        w_mean_undelivered += wt * outcome.undelivered_mt
        w_mean_transport += wt * bd["transport_cost"]
        w_mean_excess_mt += wt * bd["excess_mt"]
        w_mean_short_cost += wt * bd["shortage_cost"]
        w_mean_excess_cost += wt * bd["excess_cost"]
        if len(c_short) > 0:
            prob_any_shortage += wt

        if include_details:
            for cid in c_short:
                centre_short_freq[cid] += wt
            comm_hit = set()
            for (cid, comm), days in outcome.shortage_days.items():
                if days > 0:
                    centre_short_days_sum[cid] += wt * days
                    comm_hit.add(comm)
                    ac = by_id[cid].access_class
                    access_short_days[ac] = access_short_days.get(ac, 0.0) + wt * days
            for comm in comm_hit:
                commodity_short_freq[comm] += wt

            winter_rows.append({
                "scenario_id": winter.scenario_id,
                "closure_start": winter.closure_start.isoformat(),
                "duration_days": winter.duration_days,
                "weight": round(wt, 4),
                "score": round(sc, 2),
                "shortage_days": round(s_days, 2),
                "centres_short": len(c_short),
                "delivered_pct": round(del_pct, 1),
                "undelivered_mt": round(outcome.undelivered_mt, 2),
            })

    sorted_scores = sorted(scores)
    worst_idx = max(range(len(scores)), key=lambda i: scores[i]) if scores else 0
    worst_winter = winters[worst_idx] if winters else None

    summary = {
        "name": name,
        "pattern": pattern_label,
        "order_label": order_label,
        "plan": {
            "name": name,
            "weekly_fractions": list(plan.weekly_fractions),
            "access_priority": round(plan.access_priority, 3),
            "safety_multiplier": round(plan.safety_multiplier, 3),
            "commodity_order": list(plan.commodity_order),
            "is_legal": True,
        },
        "mean_score": round(w_mean_score, 2),
        "median_score": round(_percentile(sorted_scores, 0.5), 2),
        "p90_score": round(_percentile(sorted_scores, 0.9), 2),
        "worst_case_score": round(max(scores) if scores else 0.0, 2),
        "worst_winter": {
            "scenario_id": worst_winter.scenario_id,
            "closure_start": worst_winter.closure_start.isoformat(),
            "duration_days": worst_winter.duration_days,
        } if worst_winter else None,
        "mean_shortage_days": round(w_mean_short_days, 2),
        "mean_centres_short": round(w_mean_centres_short, 2),
        "mean_delivered_pct": round(w_mean_delivered_pct, 1),
        "mean_undelivered_mt": round(w_mean_undelivered, 2),
        "mean_transport_cost": round(w_mean_transport, 2),
        "mean_excess_mt": round(w_mean_excess_mt, 2),
        "expected_shortage_cost": round(w_mean_short_cost, 2),
        "expected_excess_cost": round(w_mean_excess_cost, 2),
        "expected_transport_cost": round(w_mean_transport, 2),
        "prob_any_shortage_pct": round(prob_any_shortage * 100.0, 1),
        "winter_scores": [round(s, 2) for s in scores],
    }

    if include_details:
        summary["details"] = {
            "score_histogram": _histogram(scores, bins=8),
            "shortage_days_histogram": _histogram(shortage_days_list, bins=8),
            "winter_rows": winter_rows,
            "centre_shortage_risk": sorted(
                [
                    {
                        "centre_id": c.centre_id,
                        "name": c.name,
                        "circle": c.circle,
                        "access_class": c.access_class,
                        "shortage_prob_pct": round(centre_short_freq[c.centre_id] * 100.0, 1),
                        "expected_shortage_days": round(centre_short_days_sum[c.centre_id], 2),
                    }
                    for c in centres
                ],
                key=lambda r: (-r["expected_shortage_days"], -r["shortage_prob_pct"], r["centre_id"]),
            ),
            "commodity_shortage_freq": [
                {
                    "commodity": k,
                    "shortage_prob_pct": round(commodity_short_freq[k] * 100.0, 1),
                }
                for k in COMMODITIES
            ],
            "shortage_by_access_class": [
                {"access_class": ac, "expected_shortage_days": round(access_short_days.get(ac, 0.0), 2)}
                for ac in ("road", "track", "walk_in")
            ],
            "cost_breakdown": {
                "shortage_cost": round(w_mean_short_cost, 2),
                "excess_cost": round(w_mean_excess_cost, 2),
                "transport_cost": round(w_mean_transport, 2),
                "total": round(w_mean_score, 2),
            },
        }

    return summary


def run_inventory_optimization(
    centres: list[Centre],
    demand: dict[tuple[str, str], float],
    access_weights: dict[str, float],
    config: dict[str, Any],
) -> dict[str, Any]:
    """Generate legal candidate plans, run Monte Carlo across winters, and rank best."""
    n_winters = max(1, min(60, int(config.get("n_winters", 20))))
    winter_seed = int(config.get("winter_seed", 7))
    winters = eng_fixtures.make_winters(n_winters, seed=winter_seed)

    search_mode = str(config.get("search_mode", "grid"))
    patterns = list(config.get("patterns") or ["flat_8_weeks", "even_16_weeks", "front_loaded", "back_loaded"])
    safety_values = [float(x) for x in (config.get("safety_values") or [1.0, 1.5, 2.0, 2.5])]
    priority_values = [float(x) for x in (config.get("priority_values") or [0.0, 0.5, 1.0])]
    order_mode = str(config.get("order_mode", "all"))
    ranking_rule = str(config.get("ranking_rule", "lowest_mean"))
    shortage_cap = config.get("shortage_cap")
    shortage_cap_val = None if shortage_cap in (None, "", "null") else float(shortage_cap)
    random_samples = max(6, min(40, int(config.get("random_samples", 20))))

    candidates_raw: list[tuple[str, str, str, Plan]] = []

    if search_mode == "random":
        rng = random.Random(int(config.get("search_seed", 42)))
        orders = _commodity_orders_for_mode(order_mode)
        for i in range(random_samples):
            pat = rng.choice(patterns)
            sm = round(rng.uniform(eng_plan.MIN_SAFETY_MULTIPLIER, eng_plan.MAX_SAFETY_MULTIPLIER), 2)
            ap = round(rng.uniform(0.0, 1.0), 2)
            o_label, order = rng.choice(orders)
            p = Plan(build_pattern_fractions(pat), ap, sm, order)
            candidates_raw.append((f"Rand #{i + 1} ({pat}, {sm}x, p={ap})", pat, o_label, p))
    else:
        orders = _commodity_orders_for_mode(order_mode)
        for pat in patterns:
            for sm in safety_values:
                for ap in priority_values:
                    for o_label, order in orders:
                        p = Plan(build_pattern_fractions(pat), ap, sm, order)
                        candidates_raw.append((f"{pat} · {sm:.1f}x · pri={ap:.1f} · {o_label}", pat, o_label, p))

    # Filter strictly with engine.plan.is_legal and cap total count for fast UI response
    legal_candidates: list[tuple[str, str, str, Plan]] = []
    rejected_count = 0
    for item in candidates_raw:
        if eng_plan.is_legal(item[3]):
            legal_candidates.append(item)
        else:
            rejected_count += 1

    max_eval = 48
    legal_candidates = legal_candidates[:max_eval]

    evaluated = [
        evaluate_plan_monte_carlo(name, plan, winters, centres, demand, access_weights, pat, o_label, include_details=False)
        for name, pat, o_label, plan in legal_candidates
    ]

    # Baselines
    flat_base = evaluate_plan_monte_carlo(
        "Baseline: Flat 8-week (2.0x)",
        eng_plan.flat_six_month_plan(),
        winters, centres, demand, access_weights,
        "flat_8_weeks", "default", include_details=True,
    )
    even_base = evaluate_plan_monte_carlo(
        "Baseline: Even spread (1.5x)",
        eng_plan.even_spread_plan(),
        winters, centres, demand, access_weights,
        "even_16_weeks", "default", include_details=True,
    )

    if not evaluated:
        evaluated = [even_base, flat_base]

    # Ranking
    eligible = evaluated
    cap_relaxed = False
    if ranking_rule == "min_mean_under_shortage_cap" and shortage_cap_val is not None:
        under_cap = [c for c in evaluated if c["mean_shortage_days"] <= shortage_cap_val]
        if under_cap:
            eligible = under_cap
        else:
            cap_relaxed = True

    if ranking_rule == "lowest_worst_case":
        winner_summary = min(eligible, key=lambda c: (c["worst_case_score"], c["mean_score"]))
        evaluated.sort(key=lambda c: (c["worst_case_score"], c["mean_score"]))
    else:
        winner_summary = min(eligible, key=lambda c: (c["mean_score"], c["worst_case_score"]))
        evaluated.sort(key=lambda c: (c["mean_score"], c["worst_case_score"]))

    # Re-evaluate winner with full per-centre/per-winter details for Monte Carlo charts
    w_plan_dict = winner_summary["plan"]
    w_plan = Plan(
        tuple(w_plan_dict["weekly_fractions"]),
        float(w_plan_dict["access_priority"]),
        float(w_plan_dict["safety_multiplier"]),
        tuple(w_plan_dict["commodity_order"]),
    )
    winner_full = evaluate_plan_monte_carlo(
        winner_summary["name"],
        w_plan,
        winters, centres, demand, access_weights,
        winner_summary["pattern"],
        winner_summary["order_label"],
        include_details=True,
    )

    mean_gain_vs_flat = flat_base["mean_score"] - winner_full["mean_score"]
    mean_gain_vs_even = even_base["mean_score"] - winner_full["mean_score"]
    if ranking_rule == "lowest_worst_case":
        rule_reason = f"Selected for lowest worst-case score ({winner_full['worst_case_score']:,.0f} cost units)."
    elif ranking_rule == "min_mean_under_shortage_cap" and shortage_cap_val is not None:
        if cap_relaxed:
            rule_reason = (
                f"No candidate stayed under {shortage_cap_val:.1f} shortage days; "
                f"fell back to lowest mean score ({winner_full['mean_score']:,.0f} cost units)."
            )
        else:
            rule_reason = (
                f"Lowest mean score ({winner_full['mean_score']:,.0f} cost units) "
                f"while meeting shortage cap <= {shortage_cap_val:.1f} days."
            )
    else:
        rule_reason = f"Selected for lowest weighted mean score ({winner_full['mean_score']:,.0f} cost units) across {n_winters} winters."

    return {
        "config": {
            "n_winters": n_winters,
            "winter_seed": winter_seed,
            "search_mode": search_mode,
            "ranking_rule": ranking_rule,
            "shortage_cap": shortage_cap_val,
            "candidates_evaluated": len(evaluated),
            "rejected_illegal": rejected_count,
        },
        "winters_summary": {
            "count": len(winters),
            "earliest_closure": min(w.closure_start for w in winters).isoformat(),
            "latest_closure": max(w.closure_start for w in winters).isoformat(),
            "min_duration": min(w.duration_days for w in winters),
            "max_duration": max(w.duration_days for w in winters),
        },
        "winner": winner_full,
        "why_it_won": (
            f"{rule_reason} Reduces expected score by {mean_gain_vs_flat:,.0f} cost units vs Flat 8-week baseline "
            f"and {mean_gain_vs_even:,.0f} cost units vs Even 16-week baseline."
        ),
        "baselines": {
            "flat_six_month": flat_base,
            "even_spread": even_base,
        },
        "candidates": evaluated,
    }


def build_dispatch_plan(
    plan: Plan,
    plan_name: str,
    winter: Winter,
    centres: list[Centre],
    demand: dict[tuple[str, str], float],
    access_weights: dict[str, float],
    week_capacity_mt: float | None = None,
    fleet_spec: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Turn a Plan + Winter into weekly vehicle loads, route order, and constraint warnings."""
    fleet = {
        k: {**DEFAULT_FLEET_SPEC[k], **(fleet_spec or {}).get(k, {})}
        for k in ("road", "track", "walk_in")
    }

    sorted_centres = sorted(centres, key=lambda c: c.centre_id)
    by_id = {c.centre_id: c for c in sorted_centres}
    start = eng_simulate.planning_start(winter)
    closure_week = max(0, (winter.closure_start - start).days // eng_simulate.DAYS_PER_WEEK)

    remaining = {
        (c.centre_id, k): demand[(c.centre_id, k)] * eng_demand.PLANNING_MONTHS * plan.safety_multiplier
        for c in sorted_centres for k in COMMODITIES
    }
    target_by_centre = {
        c.centre_id: sum(remaining[(c.centre_id, k)] for k in COMMODITIES)
        for c in sorted_centres
    }
    total_target = sum(remaining.values())
    capacity = total_target / eng_simulate.DEFAULT_CAPACITY_DIVISOR if week_capacity_mt is None else week_capacity_mt

    on_hand = dict.fromkeys(remaining, 0.0)
    occupied = on_hand.copy()
    in_transit: list[tuple[int, str, str, float]] = []

    weekly_rows: list[dict[str, Any]] = []
    centre_dispatched_by_comm: dict[str, dict[str, float]] = {
        c.centre_id: {k: 0.0 for k in COMMODITIES} for c in sorted_centres
    }
    centre_stranded_mt: dict[str, float] = {c.centre_id: 0.0 for c in sorted_centres}
    centre_delivered_mt: dict[str, float] = {c.centre_id: 0.0 for c in sorted_centres}
    centre_cost: dict[str, float] = {c.centre_id: 0.0 for c in sorted_centres}
    centre_dispatch_weeks: dict[str, list[int]] = {c.centre_id: [] for c in sorted_centres}

    for week in range(eng_simulate.PLANNING_WEEKS):
        week_start = start + timedelta(weeks=week)
        future = []
        for arrival_week, cid, commodity, amount in in_transit:
            if arrival_week <= week:
                on_hand[(cid, commodity)] += amount
                centre_delivered_mt[cid] += amount
            else:
                future.append((arrival_week, cid, commodity, amount))
        in_transit = future

        budget = min(plan.weekly_fractions[week] * total_target, capacity)
        is_closed = week >= closure_week

        if is_closed:
            weekly_rows.append({
                "week": week,
                "week_start": week_start.isoformat(),
                "budget_mt": round(budget, 2),
                "dispatched_mt": 0.0,
                "unspent_mt": round(budget, 2),
                "stranded_mt": 0.0,
                "transport_cost": 0.0,
                "active_centres": 0,
                "trips_total": 0,
                "fleet_over_capacity": False,
                "by_access": {
                    ac: {"load_mt": 0.0, "trips": 0, "available": int(fleet[ac]["available_vehicles"]), "over": False}
                    for ac in ("road", "track", "walk_in")
                },
                "status": "closed",
                "centre_loads": [],
            })
            continue

        dispatch = eng_plan.allocate(plan, week, remaining, occupied, sorted_centres, access_weights, capacity, total_target)
        week_by_centre: dict[str, dict[str, float]] = {}
        week_cost = 0.0
        week_stranded = 0.0
        access_loads = {"road": 0.0, "track": 0.0, "walk_in": 0.0}

        for (cid, commodity), amount in dispatch.items():
            c = by_id[cid]
            remaining[(cid, commodity)] -= amount
            centre_dispatched_by_comm[cid][commodity] += amount
            if cid not in week_by_centre:
                week_by_centre[cid] = {k: 0.0 for k in COMMODITIES}
                week_by_centre[cid]["_total"] = 0.0
                week_by_centre[cid]["_cost"] = 0.0
                week_by_centre[cid]["_stranded"] = 0.0
                if week not in centre_dispatch_weeks[cid]:
                    centre_dispatch_weeks[cid].append(week)
            week_by_centre[cid][commodity] += amount
            week_by_centre[cid]["_total"] += amount

            cost_part = amount * c.road_distance_km * eng_simulate.COST_PER_MT_KM
            if c.walk_hours > 0:
                cost_part += amount * c.walk_hours * eng_simulate.WALK_IN_PREMIUM_PER_MT_HOUR
            week_cost += cost_part
            centre_cost[cid] += cost_part
            week_by_centre[cid]["_cost"] += cost_part

            access_loads[c.access_class] += amount
            arrival_week = week + eng_simulate.TRAVEL_WEEKS[c.access_class]
            if start + timedelta(weeks=arrival_week) < winter.closure_start:
                in_transit.append((arrival_week, cid, commodity, amount))
                occupied[(cid, commodity)] += amount
            else:
                week_stranded += amount
                centre_stranded_mt[cid] += amount
                week_by_centre[cid]["_stranded"] += amount

        dispatched_total = sum(v["_total"] for v in week_by_centre.values())
        unspent = max(0.0, budget - dispatched_total)

        by_access_summary = {}
        trips_total = 0
        fleet_over = False
        for ac in ("road", "track", "walk_in"):
            cap_mt = max(0.05, float(fleet[ac]["capacity_mt"]))
            avail = max(1, int(fleet[ac]["available_vehicles"]))
            load = access_loads[ac]
            trips = int(math.ceil(load / cap_mt)) if load > eng_plan.ZERO_THRESHOLD else 0
            over = trips > avail
            if over:
                fleet_over = True
            trips_total += trips
            by_access_summary[ac] = {
                "vehicle_type": fleet[ac]["vehicle_type"],
                "load_mt": round(load, 2),
                "capacity_mt": cap_mt,
                "trips": trips,
                "available": avail,
                "over": over,
            }

        centre_loads = []
        for cid, vals in sorted(week_by_centre.items(), key=lambda x: -x[1]["_total"]):
            c = by_id[cid]
            cap_mt = max(0.05, float(fleet[c.access_class]["capacity_mt"]))
            centre_loads.append({
                "centre_id": cid,
                "name": c.name,
                "depot": c.depot,
                "access_class": c.access_class,
                "total_mt": round(vals["_total"], 2),
                "commodities": {k: round(vals[k], 2) for k in COMMODITIES},
                "trips": int(math.ceil(vals["_total"] / cap_mt)),
                "stranded_mt": round(vals["_stranded"], 2),
                "transport_cost": round(vals["_cost"], 2),
            })

        status = (
            "stranded"
            if week_stranded > eng_plan.ZERO_THRESHOLD
            else "fleet_tight"
            if fleet_over
            else "zero_budget"
            if budget <= eng_plan.ZERO_THRESHOLD
            else "ok"
        )

        weekly_rows.append({
            "week": week,
            "week_start": week_start.isoformat(),
            "budget_mt": round(budget, 2),
            "dispatched_mt": round(dispatched_total, 2),
            "unspent_mt": round(unspent, 2),
            "stranded_mt": round(week_stranded, 2),
            "transport_cost": round(week_cost, 2),
            "active_centres": len(centre_loads),
            "trips_total": trips_total,
            "fleet_over_capacity": fleet_over,
            "by_access": by_access_summary,
            "status": status,
            "centre_loads": centre_loads,
        })

    # Post-window eligible arrivals
    for _, cid, commodity, amount in in_transit:
        on_hand[(cid, commodity)] += amount
        centre_delivered_mt[cid] += amount

    # Centre delivery list
    centre_deliveries: list[dict[str, Any]] = []
    zero_demand_centres: list[str] = []
    for c in sorted_centres:
        cid = c.centre_id
        t_mt = target_by_centre[cid]
        if t_mt <= eng_plan.ZERO_THRESHOLD:
            zero_demand_centres.append(c.name)
        allocated_total = sum(centre_dispatched_by_comm[cid].values())
        travel_wks = eng_simulate.TRAVEL_WEEKS[c.access_class]
        last_safe = -1
        for w_idx in range(min(closure_week, eng_plan.PLANNING_WEEKS)):
            if start + timedelta(weeks=w_idx + travel_wks) < winter.closure_start:
                last_safe = w_idx

        cap_mt = max(0.05, float(fleet[c.access_class]["capacity_mt"]))
        trips_needed = int(math.ceil(allocated_total / cap_mt)) if allocated_total > eng_plan.ZERO_THRESHOLD else 0

        centre_deliveries.append({
            "centre_id": cid,
            "name": c.name,
            "depot": c.depot,
            "circle": c.circle,
            "access_class": c.access_class,
            "road_distance_km": round(c.road_distance_km, 1),
            "walk_hours": round(c.walk_hours, 1),
            "travel_weeks": travel_wks,
            "last_safe_dispatch_week": last_safe,
            "storage_capacity_mt": round(c.storage_capacity_mt, 2),
            "target_mt": round(t_mt, 2),
            "allocated_mt": round(allocated_total, 2),
            "delivered_mt": round(centre_delivered_mt[cid], 2),
            "stranded_mt": round(centre_stranded_mt[cid], 2),
            "by_commodity": {k: round(centre_dispatched_by_comm[cid][k], 2) for k in COMMODITIES},
            "vehicle_type": fleet[c.access_class]["vehicle_type"],
            "trips_needed": trips_needed,
            "transport_cost": round(centre_cost[cid], 2),
            "storage_limited": t_mt > c.storage_capacity_mt + eng_plan.ZERO_THRESHOLD,
            "dispatch_weeks": centre_dispatch_weeks[cid],
        })

    # Route plan grouped by depot + circle, ordered by distance and walk hours
    route_groups: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for row in centre_deliveries:
        route_groups.setdefault((row["depot"], row["circle"]), []).append(row)

    routes: list[dict[str, Any]] = []
    for (depot, circle), stops in sorted(route_groups.items()):
        ordered_stops = sorted(stops, key=lambda s: (s["road_distance_km"], s["walk_hours"], s["centre_id"]))
        total_alloc = sum(s["allocated_mt"] for s in ordered_stops)
        total_trips = sum(s["trips_needed"] for s in ordered_stops)
        total_km = sum(s["road_distance_km"] * 2.0 * s["trips_needed"] for s in ordered_stops)  # round-trip km
        total_cost = sum(s["transport_cost"] for s in ordered_stops)
        routes.append({
            "route_id": f"{depot} -> {circle}",
            "depot": depot,
            "circle": circle,
            "stop_count": len(ordered_stops),
            "total_allocated_mt": round(total_alloc, 2),
            "total_trips": total_trips,
            "total_round_trip_km": round(total_km, 1),
            "estimated_cost": round(total_cost, 2),
            "stops": [
                {
                    "stop_order": idx + 1,
                    "centre_id": s["centre_id"],
                    "name": s["name"],
                    "access_class": s["access_class"],
                    "road_distance_km": s["road_distance_km"],
                    "walk_hours": s["walk_hours"],
                    "allocated_mt": s["allocated_mt"],
                    "trips": s["trips_needed"],
                    "last_safe_dispatch_week": s["last_safe_dispatch_week"],
                    "stranded_mt": s["stranded_mt"],
                    "transport_cost": s["transport_cost"],
                }
                for idx, s in enumerate(ordered_stops)
            ],
        })

    # Constraint warnings
    warnings: list[dict[str, str]] = []
    stranded_total = sum(r["stranded_mt"] for r in centre_deliveries)
    if stranded_total > eng_plan.ZERO_THRESHOLD:
        warnings.append({
            "severity": "danger",
            "code": "stranded_shipments",
            "message": f"{stranded_total:.2f} MT dispatched on/after safe cut-off lands on or after {winter.closure_start.isoformat()} and is stranded.",
        })
    storage_overflow = [r for r in centre_deliveries if r["storage_limited"]]
    if storage_overflow:
        warnings.append({
            "severity": "warning",
            "code": "storage_cap",
            "message": f"{len(storage_overflow)} centres have target > storage capacity; allocate() reserves in-transit space to prevent overflow.",
        })
    unspent_weeks = [w for w in weekly_rows if w["status"] != "closed" and w["unspent_mt"] > 0.5]
    if unspent_weeks:
        total_unspent = sum(w["unspent_mt"] for w in unspent_weeks)
        warnings.append({
            "severity": "warning",
            "code": "unspent_budget",
            "message": f"{total_unspent:.1f} MT weekly budget stayed unspent across {len(unspent_weeks)} open weeks after 3 allocation passes (storage/need caps).",
        })
    tight_weeks = [w for w in weekly_rows if w["fleet_over_capacity"]]
    if tight_weeks:
        warnings.append({
            "severity": "warning",
            "code": "fleet_capacity",
            "message": f"Required trips exceed available fleet count in {len(tight_weeks)} weeks (W{', W'.join(str(w['week']) for w in tight_weeks[:6])}).",
        })
    if zero_demand_centres:
        warnings.append({
            "severity": "info",
            "code": "zero_demand",
            "message": f"{len(zero_demand_centres)} zero-demand centres skipped in dispatch.",
        })

    total_dispatched = sum(r["allocated_mt"] for r in centre_deliveries)
    total_transport_cost = sum(r["transport_cost"] for r in centre_deliveries)
    total_trips = sum(w["trips_total"] for w in weekly_rows)

    return {
        "plan": {
            "name": plan_name,
            "weekly_fractions": list(plan.weekly_fractions),
            "access_priority": plan.access_priority,
            "safety_multiplier": plan.safety_multiplier,
            "commodity_order": list(plan.commodity_order),
            "week_capacity_mt": round(capacity, 2),
        },
        "winter": {
            "scenario_id": winter.scenario_id,
            "closure_start": winter.closure_start.isoformat(),
            "closure_end": winter.closure_end.isoformat(),
            "duration_days": winter.duration_days,
            "planning_start": start.isoformat(),
            "closure_week": closure_week,
        },
        "fleet": fleet,
        "summary": {
            "total_target_mt": round(total_target, 2),
            "total_dispatched_mt": round(total_dispatched, 2),
            "total_delivered_mt": round(sum(r["delivered_mt"] for r in centre_deliveries), 2),
            "total_stranded_mt": round(stranded_total, 2),
            "total_unspent_mt": round(sum(w["unspent_mt"] for w in weekly_rows if w["status"] != "closed"), 2),
            "total_transport_cost": round(total_transport_cost, 2),
            "total_trips": total_trips,
            "open_weeks": min(closure_week, eng_plan.PLANNING_WEEKS),
        },
        "weekly_dispatch": weekly_rows,
        "centre_deliveries": sorted(centre_deliveries, key=lambda r: (-r["transport_cost"], -r["allocated_mt"])),
        "routes": routes,
        "warnings": warnings,
        "charts": {
            "weekly_dispatched": [
                {"week": f"W{w['week']}", "dispatched_mt": w["dispatched_mt"], "unspent_mt": w["unspent_mt"], "trips": w["trips_total"]}
                for w in weekly_rows
            ],
            "top_centre_costs": [
                {"name": r["name"].replace("Invented ", ""), "cost": r["transport_cost"]}
                for r in sorted(centre_deliveries, key=lambda x: -x["transport_cost"])[:10]
            ],
        },
    }


def build_final_action_plan(
    plan: Plan,
    plan_name: str,
    winter: Winter,
    centres: list[Centre],
    demand: dict[tuple[str, str], float],
    access_weights: dict[str, float],
    week_capacity_mt: float | None = None,
    fleet_spec: dict[str, dict[str, Any]] | None = None,
    is_demo: bool = True,
    confirmed: bool = False,
    confirmed_at: str | None = None,
) -> dict[str, Any]:
    """Aggregate dispatch schedule, centre allocations, baseline comparison, and explanations."""
    outcome = simulate(plan, winter, centres, demand=demand, access_weights=access_weights, week_capacity_mt=week_capacity_mt)
    bd = breakdown(outcome)
    total_score = score(outcome)

    flat_plan = eng_plan.flat_six_month_plan()
    flat_out = simulate(flat_plan, winter, centres, demand=demand, access_weights=access_weights)
    flat_bd = breakdown(flat_out)

    even_plan = eng_plan.even_spread_plan()
    even_out = simulate(even_plan, winter, centres, demand=demand, access_weights=access_weights)
    even_bd = breakdown(even_out)

    dispatch_data = build_dispatch_plan(
        plan, plan_name, winter, centres, demand, access_weights, week_capacity_mt, fleet_spec
    )

    sorted_centres = sorted(centres, key=lambda c: c.centre_id)
    by_id = {c.centre_id: c for c in sorted_centres}
    weeks_isolated = max(eng_simulate.MIN_ISOLATION_WEEKS, round(winter.duration_days / eng_simulate.DAYS_PER_WEEK))
    start = eng_simulate.planning_start(winter)
    closure_week = max(0, (winter.closure_start - start).days // eng_simulate.DAYS_PER_WEEK)

    # Weekly schedule enriched with date range & per-commodity totals
    weekly_schedule: list[dict[str, Any]] = []
    for w_row in dispatch_data["weekly_dispatch"]:
        w_num = w_row["week"]
        w_start = start + timedelta(weeks=w_num)
        w_end = w_start + timedelta(days=6)
        frac = plan.weekly_fractions[w_num]
        comm_totals = {k: 0.0 for k in COMMODITIES}
        for cl in w_row["centre_loads"]:
            for k in COMMODITIES:
                comm_totals[k] += cl["commodities"][k]

        if w_num >= closure_week:
            closure_status = "closed"
        elif frac <= eng_plan.ZERO_THRESHOLD:
            closure_status = "no_dispatch"
        elif w_row["stranded_mt"] > eng_plan.ZERO_THRESHOLD:
            closure_status = "stranded"
        else:
            closure_status = "dispatched"

        weekly_schedule.append({
            "week": w_num,
            "week_start": w_start.isoformat(),
            "week_end": w_end.isoformat(),
            "date_range": f"{w_start.isoformat()} to {w_end.isoformat()}",
            "fraction": round(frac, 4),
            "closure_status": closure_status,
            "capacity_mt": dispatch_data["plan"]["week_capacity_mt"],
            "budget_mt": w_row["budget_mt"],
            "dispatched_mt": w_row["dispatched_mt"],
            "unspent_mt": w_row["unspent_mt"],
            "stranded_mt": w_row["stranded_mt"],
            "transport_cost": w_row["transport_cost"],
            "trips_total": w_row["trips_total"],
            "commodities": {k: round(comm_totals[k], 2) for k in COMMODITIES},
            "centre_loads": w_row["centre_loads"],
        })

    # Centre-wise (village-wise) allocation table
    centre_allocations: list[dict[str, Any]] = []
    for d_row in dispatch_data["centre_deliveries"]:
        cid = d_row["centre_id"]
        c = by_id[cid]
        s_days = sum(outcome.shortage_days.get((cid, k), 0.0) for k in COMMODITIES)
        leftover = sum(outcome.leftover_mt.get((cid, k), 0.0) for k in COMMODITIES)
        max_short = max((outcome.max_shortage_mt.get((cid, k), 0.0) for k in COMMODITIES), default=0.0)
        w = access_weights[cid]
        if s_days > 0 and (w > 1.0 or s_days >= 20):
            status = "critical"
        elif s_days > 0 or d_row["stranded_mt"] > eng_plan.ZERO_THRESHOLD or d_row["storage_limited"]:
            status = "warning"
        else:
            status = "ok"

        centre_allocations.append({
            "centre_id": cid,
            "name": c.name,
            "circle": c.circle,
            "district": c.district,
            "depot": c.depot,
            "access_class": c.access_class,
            "access_weight": round(w, 2),
            "population": c.population,
            "storage_capacity_mt": round(c.storage_capacity_mt, 2),
            "target_mt": d_row["target_mt"],
            "allocated_by_commodity": d_row["by_commodity"],
            "allocated_mt": d_row["allocated_mt"],
            "delivered_mt": d_row["delivered_mt"],
            "stranded_mt": d_row["stranded_mt"],
            "shortage_days": round(s_days, 2),
            "max_shortage_mt": round(max_short, 3),
            "leftover_mt": round(leftover, 2),
            "transport_cost": d_row["transport_cost"],
            "storage_limited": d_row["storage_limited"],
            "status": status,
        })
    centre_allocations.sort(key=lambda r: (-r["shortage_days"], -r["target_mt"], r["centre_id"]))

    # Shortage rows for CSV & inspection
    shortage_rows: list[dict[str, Any]] = []
    for (cid, comm) in sorted(set(outcome.shortage_days) | set(outcome.leftover_mt)):
        sd = outcome.shortage_days.get((cid, comm), 0.0)
        ms = outcome.max_shortage_mt.get((cid, comm), 0.0)
        lo = outcome.leftover_mt.get((cid, comm), 0.0)
        if sd > 0 or lo > 0:
            c_obj = by_id[cid]
            shortage_rows.append({
                "centre_id": cid,
                "name": c_obj.name,
                "circle": c_obj.circle,
                "access_class": c_obj.access_class,
                "commodity": comm,
                "shortage_days": round(sd, 2),
                "max_shortage_mt": round(ms, 3),
                "leftover_mt": round(lo, 3),
            })
    shortage_rows.sort(key=lambda r: (-r["shortage_days"], r["centre_id"], r["commodity"]))

    # Data-driven plain-language explanations
    short_centres_count = len(outcome.centres_short())
    total_shortage_days = outcome.total_shortage_days()
    stranded_total = dispatch_data["summary"]["total_stranded_mt"]
    storage_limited_count = sum(1 for r in centre_allocations if r["storage_limited"])
    unspent_total = dispatch_data["summary"]["total_unspent_mt"]
    walk_in_centres = [c for c in sorted_centres if c.access_class == "walk_in"]

    explanations = [
        {
            "topic": "Why shortages occur",
            "summary": (
                f"Winter #{winter.scenario_id} lasts {winter.duration_days} days, which the engine rounds to "
                f"{weeks_isolated} isolated weeks (max(1, round({winter.duration_days} / 7))). "
                f"Delivered stock was {outcome.delivered_mt:,.1f} MT against {outcome.total_target_mt:,.1f} MT planned target, "
                f"resulting in {short_centres_count} short centres ({total_shortage_days:,.1f} commodity-shortage days)."
            ),
        },
        {
            "topic": "Why stock can become stranded",
            "summary": (
                f"Road and track dispatches take 1 week and walk-in dispatches take 2 weeks. Any shipment whose arrival date "
                f"lands on or after closure ({winter.closure_start.isoformat()}) is marked stranded. "
                + (
                    f"In this run, {stranded_total:,.2f} MT was stranded in transit."
                    if stranded_total > eng_plan.ZERO_THRESHOLD
                    else "In this run, 0.00 MT was stranded because all dispatches arrived strictly before closure."
                )
            ),
        },
        {
            "topic": "Why some centres received less than target",
            "summary": (
                f"Each weekly allocation pass caps a centre's grant by min(outstanding need, storage headroom), reserving "
                f"in-transit cargo against storage, and redistributes leftover budget over at most 3 passes. "
                f"{storage_limited_count} centres have 3-month targets above local storage capacity, and "
                f"{unspent_total:,.1f} MT of weekly budget remained unspent after 3 passes."
            ),
        },
        {
            "topic": "How remote walk-in priority works",
            "summary": (
                f"Access weights scale shortage penalties: road = 1.0, track = 3.0, walk-in = 1.0 + 0.25 × walk_hours "
                f"(covering {len(walk_in_centres)} walk-in centres). With access_priority = {plan.access_priority:.2f}, "
                + (
                    "remote high-weight centres receive an explicit share boost during weekly allocation."
                    if plan.access_priority > 0
                    else "allocation is purely proportional to outstanding demand (0.00 access priority)."
                )
            ),
        },
        {
            "topic": "How the policy score is calculated",
            "summary": (
                f"Total score ({total_score:,.0f} cost units) = "
                f"Shortage cost (25,000 × access_weight × criticality × shortage_days = {bd['shortage_cost']:,.0f}) + "
                f"Excess cost (1,500 × {bd['excess_mt']:,.2f} MT leftover = {bd['excess_cost']:,.0f}) + "
                f"Transport cost (1 × {bd['transport_cost']:,.0f} = {bd['transport_cost']:,.0f})."
            ),
        },
    ]

    generated_at = datetime.now(timezone.utc).isoformat()
    data_source = "Season 2026–27 dataset" if is_demo else "Custom dataset / edited centres"

    return {
        "status": "confirmed" if confirmed else "ready",
        "confirmed": confirmed,
        "confirmed_at": confirmed_at,
        "generated_at": generated_at,
        "data_source": data_source,
        "is_demo": is_demo,
        "plan": dispatch_data["plan"],
        "winter": dispatch_data["winter"],
        "kpis": {
            "total_target_mt": round(outcome.total_target_mt, 2),
            "delivered_mt": round(outcome.delivered_mt, 2),
            "undelivered_mt": round(outcome.undelivered_mt, 2),
            "delivery_rate_pct": round((outcome.delivered_mt / outcome.total_target_mt * 100.0) if outcome.total_target_mt > 0 else 0.0, 1),
            "centres_short": short_centres_count,
            "total_centres": len(sorted_centres),
            "total_shortage_days": round(total_shortage_days, 2),
            "weeks_isolated": weeks_isolated,
            "score_total": round(total_score, 2),
        },
        "breakdown": {k: round(v, 2) for k, v in bd.items()},
        "baseline_comparison": {
            "flat_six_month": {
                "name": "Flat 8-week baseline (2.0x)",
                "score": round(flat_bd["total"], 2),
                "delta": round(total_score - flat_bd["total"], 2),
                "delivered_mt": round(flat_bd["delivered_mt"], 2),
                "centres_short": int(flat_bd["centres_short"]),
            },
            "even_spread": {
                "name": "Even spread (1.5x)",
                "score": round(even_bd["total"], 2),
                "delta": round(total_score - even_bd["total"], 2),
                "delivered_mt": round(even_bd["delivered_mt"], 2),
                "centres_short": int(even_bd["centres_short"]),
            },
        },
        "weekly_schedule": weekly_schedule,
        "centre_allocations": centre_allocations,
        "shortage_rows": shortage_rows,
        "explanations": explanations,
    }


def export_final_plan_csv(final_data: dict[str, Any], kind: str) -> str:
    """Serialize weekly schedule, centre allocation, or shortages as CSV."""
    buf = io.StringIO()
    meta_src = final_data["data_source"]
    meta_date = final_data["generated_at"]

    if kind == "weekly":
        fieldnames = [
            "week", "week_start", "week_end", "closure_status", "fraction",
            "capacity_mt", "budget_mt", "dispatched_mt", "unspent_mt", "stranded_mt",
            "rice_mt", "atta_mt", "kerosene_kl", "fodder_mt", "medicine_mt",
            "trips_total", "transport_cost_units", "data_source", "generated_at",
        ]
        writer = csv.DictWriter(buf, fieldnames=fieldnames)
        writer.writeheader()
        for w in final_data["weekly_schedule"]:
            writer.writerow({
                "week": w["week"],
                "week_start": w["week_start"],
                "week_end": w["week_end"],
                "closure_status": w["closure_status"],
                "fraction": w["fraction"],
                "capacity_mt": w["capacity_mt"],
                "budget_mt": w["budget_mt"],
                "dispatched_mt": w["dispatched_mt"],
                "unspent_mt": w["unspent_mt"],
                "stranded_mt": w["stranded_mt"],
                "rice_mt": w["commodities"]["rice"],
                "atta_mt": w["commodities"]["atta"],
                "kerosene_kl": w["commodities"]["kerosene"],
                "fodder_mt": w["commodities"]["fodder"],
                "medicine_mt": w["commodities"]["medicine"],
                "trips_total": w["trips_total"],
                "transport_cost_units": w["transport_cost"],
                "data_source": meta_src,
                "generated_at": meta_date,
            })
        return buf.getvalue()

    if kind == "centres":
        fieldnames = [
            "centre_id", "name", "circle", "district", "depot", "access_class",
            "access_weight", "population", "storage_capacity_mt", "target_mt",
            "rice_mt", "atta_mt", "kerosene_kl", "fodder_mt", "medicine_mt",
            "allocated_mt", "delivered_mt", "stranded_mt", "shortage_days",
            "leftover_mt", "transport_cost_units", "status", "data_source", "generated_at",
        ]
        writer = csv.DictWriter(buf, fieldnames=fieldnames)
        writer.writeheader()
        for c in final_data["centre_allocations"]:
            writer.writerow({
                "centre_id": c["centre_id"],
                "name": c["name"],
                "circle": c["circle"],
                "district": c["district"],
                "depot": c["depot"],
                "access_class": c["access_class"],
                "access_weight": c["access_weight"],
                "population": c["population"],
                "storage_capacity_mt": c["storage_capacity_mt"],
                "target_mt": c["target_mt"],
                "rice_mt": c["allocated_by_commodity"]["rice"],
                "atta_mt": c["allocated_by_commodity"]["atta"],
                "kerosene_kl": c["allocated_by_commodity"]["kerosene"],
                "fodder_mt": c["allocated_by_commodity"]["fodder"],
                "medicine_mt": c["allocated_by_commodity"]["medicine"],
                "allocated_mt": c["allocated_mt"],
                "delivered_mt": c["delivered_mt"],
                "stranded_mt": c["stranded_mt"],
                "shortage_days": c["shortage_days"],
                "leftover_mt": c["leftover_mt"],
                "transport_cost_units": c["transport_cost"],
                "status": c["status"],
                "data_source": meta_src,
                "generated_at": meta_date,
            })
        return buf.getvalue()

    if kind == "shortages":
        fieldnames = [
            "centre_id", "name", "circle", "access_class", "commodity",
            "shortage_days", "max_shortage_mt", "leftover_mt", "data_source", "generated_at",
        ]
        writer = csv.DictWriter(buf, fieldnames=fieldnames)
        writer.writeheader()
        for s in final_data["shortage_rows"]:
            writer.writerow({
                **s,
                "data_source": meta_src,
                "generated_at": meta_date,
            })
        return buf.getvalue()

    raise ValueError(f"Unknown CSV export kind: {kind!r}")
