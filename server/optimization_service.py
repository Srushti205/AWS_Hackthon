"""Optimization (Screen 4) and Dispatch (Screen 5) layers built on top of `engine`.

All demand, allocation, simulation, and scoring rules come directly from `engine`.
Candidate search, Monte Carlo aggregation, vehicle sizing, and route ordering
extend the deterministic engine without altering its contracts.
"""
from __future__ import annotations

import csv
import importlib
import io
import json
import math
import random
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from engine import Centre, Plan, Winter, breakdown, score, simulate
from engine.types import COMMODITIES, DEFAULT_LOAD_ORDER

eng_cost = importlib.import_module("engine.cost")
eng_demand = importlib.import_module("engine.demand")
eng_fixtures = importlib.import_module("engine.fixtures")
eng_optimise = importlib.import_module("engine.optimise")
eng_plan = importlib.import_module("engine.plan")
eng_replan = importlib.import_module("engine.replan")
eng_risk = importlib.import_module("engine.risk")
eng_schedule = importlib.import_module("engine.schedule")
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

    food_short_winters = 0
    med_short_winters = 0
    any_short_winters = 0

    by_id = {c.centre_id: c for c in centres}

    for idx, winter in enumerate(winters):
        wt = norm_weights[idx]
        outcome = simulate(plan, winter, centres, demand=demand, access_weights=access_weights)
        bd = breakdown(outcome)
        sc = bd["total"]
        s_days = outcome.total_shortage_days()
        c_short = outcome.centres_short()
        del_pct = (outcome.delivered_mt / outcome.total_target_mt * 100.0) if outcome.total_target_mt > 0 else 0.0

        has_food_short = any(
            days > 0 and comm in ("rice", "atta")
            for (_, comm), days in outcome.shortage_days.items()
        )
        has_med_short = any(
            days > 0 and comm == "medicine"
            for (_, comm), days in outcome.shortage_days.items()
        )
        if has_food_short:
            food_short_winters += 1
        if has_med_short:
            med_short_winters += 1
        if len(c_short) > 0:
            any_short_winters += 1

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
    tail_k = max(1, math.ceil(0.10 * len(sorted_scores))) if sorted_scores else 1
    cvar_10 = sum(sorted_scores[-tail_k:]) / tail_k if sorted_scores else 0.0
    worst_idx = max(range(len(scores)), key=lambda i: scores[i]) if scores else 0
    worst_winter = winters[worst_idx] if winters else None

    no_food_shortage = food_short_winters == 0
    no_medicine_shortage = med_short_winters == 0
    no_shortage_at_all = any_short_winters == 0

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
        "cvar_10_score": round(cvar_10, 2),
        "cvar_tail_count": tail_k,
        "worst_case_score": round(max(scores) if scores else 0.0, 2),
        "policy_compliance": {
            "no_food_shortage": no_food_shortage,
            "no_medicine_shortage": no_medicine_shortage,
            "no_shortage_at_all": no_shortage_at_all,
            "fully_compliant": no_food_shortage and no_medicine_shortage and no_shortage_at_all,
            "food_short_winters": food_short_winters,
            "medicine_short_winters": med_short_winters,
            "any_short_winters": any_short_winters,
            "total_winters": len(winters),
        },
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

    # Build top 3 distinct plans (include active_plan if provided, plus top distinct candidates)
    three_plans: list[dict[str, Any]] = []
    seen_sigs: set[tuple[Any, ...]] = set()

    def _plan_sig(p_dict: dict[str, Any]) -> tuple[Any, ...]:
        return (
            round(float(p_dict["safety_multiplier"]), 2),
            round(float(p_dict["access_priority"]), 2),
            tuple(p_dict["commodity_order"]),
            tuple(round(float(x), 3) for x in p_dict["weekly_fractions"]),
        )

    active_eval = config.get("active_plan_eval")
    if active_eval is not None:
        three_plans.append(active_eval)
        seen_sigs.add(_plan_sig(active_eval["plan"]))

    for cand in evaluated:
        if len(three_plans) >= 3:
            break
        sig = _plan_sig(cand["plan"])
        if sig not in seen_sigs:
            three_plans.append(cand)
            seen_sigs.add(sig)

    for base_cand in (flat_base, even_base):
        if len(three_plans) >= 3:
            break
        sig = _plan_sig(base_cand["plan"])
        if sig not in seen_sigs:
            three_plans.append(base_cand)
            seen_sigs.add(sig)

    # Sensitivity analysis across the 3 plans
    mean_vals = [p["mean_score"] for p in three_plans]
    cvar_vals = [p["cvar_10_score"] for p in three_plans]
    min_mean, max_mean = min(mean_vals), max(mean_vals)
    spread_pct = ((max_mean - min_mean) / min_mean * 100.0) if min_mean > 0 else 0.0
    varying_settings = []
    if len({round(p["plan"]["safety_multiplier"], 2) for p in three_plans}) > 1:
        varying_settings.append("safety_multiplier")
    if len({round(p["plan"]["access_priority"], 2) for p in three_plans}) > 1:
        varying_settings.append("access_priority")
    if len({tuple(p["plan"]["commodity_order"]) for p in three_plans}) > 1:
        varying_settings.append("commodity_order")
    if len({tuple(round(x, 3) for x in p["plan"]["weekly_fractions"]) for p in three_plans}) > 1:
        varying_settings.append("weekly_fractions")

    any_fully_compliant = any(p["policy_compliance"]["fully_compliant"] for p in evaluated)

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
        "three_plans": three_plans,
        "policy_summary": {
            "any_fully_compliant": any_fully_compliant,
            "compliant_count": sum(1 for p in evaluated if p["policy_compliance"]["fully_compliant"]),
            "total_evaluated": len(evaluated),
        },
        "sensitivity": {
            "spread_pct": round(spread_pct, 2),
            "within_one_pct": spread_pct <= 1.0,
            "varying_settings": varying_settings,
            "min_mean_score": round(min_mean, 2),
            "max_mean_score": round(max_mean, 2),
            "min_cvar_10": round(min(cvar_vals), 2),
            "max_cvar_10": round(max(cvar_vals), 2),
        },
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
    raw_target_by_centre = {
        c.centre_id: sum(remaining[(c.centre_id, k)] for k in COMMODITIES)
        for c in sorted_centres
    }
    remaining, _storage_limited = eng_simulate._clamp_to_storage(remaining, sorted_centres, plan.commodity_order)
    target_by_centre = {
        c.centre_id: sum(remaining[(c.centre_id, k)] for k in COMMODITIES)
        for c in sorted_centres
    }
    total_target = sum(remaining.values())
    capacity = eng_simulate._week_capacity(week_capacity_mt, total_target)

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
    consignments: list[dict[str, Any]] = []
    circle_region = {
        "Zanskar": "Kargil",
        "Khaltsi": "Leh",
        "Nubra": "Leh",
        "Changthang": "Leh",
        "Nyoma": "Leh",
        "Durbuk": "Leh",
    }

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

        budget = min(plan.weekly_fractions[week] * total_target, capacity) if math.isfinite(capacity) else plan.weekly_fractions[week] * total_target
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
            arrival_date = start + timedelta(weeks=arrival_week)
            is_on_time = arrival_date < winter.closure_start
            if is_on_time:
                in_transit.append((arrival_week, cid, commodity, amount))
                occupied[(cid, commodity)] += amount
            else:
                week_stranded += amount
                centre_stranded_mt[cid] += amount
                week_by_centre[cid]["_stranded"] += amount

            consignments.append({
                "consignment_id": f"CON-W{week:02d}-{len(consignments) + 1:04d}",
                "week": week,
                "dispatch_date": week_start.isoformat(),
                "expected_arrival": arrival_date.isoformat(),
                "centre_id": cid,
                "village": c.name,
                "circle": c.circle,
                "region": c.district if c.district in ("Leh", "Kargil") else circle_region.get(c.circle, "Leh"),
                "depot": c.depot,
                "access_class": c.access_class,
                "commodity": commodity,
                "tonnage_mt": round(amount, 3),
                "status": "planned_on_time" if is_on_time else "stranded_risk",
            })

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
        raw_t_mt = raw_target_by_centre[cid]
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
            "raw_target_mt": round(raw_t_mt, 2),
            "target_mt": round(t_mt, 2),
            "allocated_mt": round(allocated_total, 2),
            "delivered_mt": round(centre_delivered_mt[cid], 2),
            "stranded_mt": round(centre_stranded_mt[cid], 2),
            "by_commodity": {k: round(centre_dispatched_by_comm[cid][k], 2) for k in COMMODITIES},
            "vehicle_type": fleet[c.access_class]["vehicle_type"],
            "trips_needed": trips_needed,
            "transport_cost": round(centre_cost[cid], 2),
            "storage_limited": raw_t_mt > c.storage_capacity_mt + eng_plan.ZERO_THRESHOLD,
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
            "week_capacity_mt": round(capacity, 2) if math.isfinite(capacity) else None,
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
            "total_consignments": len(consignments),
            "open_weeks": min(closure_week, eng_plan.PLANNING_WEEKS),
        },
        "weekly_dispatch": weekly_rows,
        "consignments": consignments,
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


CIRCLE_REGION_MAP = {
    "Zanskar": "Kargil",
    "Khaltsi": "Leh",
    "Nubra": "Leh",
    "Changthang": "Leh",
    "Nyoma": "Leh",
    "Durbuk": "Leh",
}


def build_village_allocations(
    plan: Plan,
    plan_name: str,
    winter: Winter,
    centres: list[Centre],
    demand: dict[tuple[str, str], float],
    access_weights: dict[str, float],
    week_capacity_mt: float | None = None,
    fleet_spec: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Build Screen 5 village allocation dataset using engine.schedule + engine.simulate."""
    schedules, outcome = eng_schedule.build_stocking_schedule(plan, winter, centres, demand, access_weights)
    schedule_by_id = {s.centre_id: s for s in schedules}
    dispatch_data = build_dispatch_plan(
        plan, plan_name, winter, centres, demand, access_weights, week_capacity_mt, fleet_spec
    )

    sorted_centres = sorted(centres, key=lambda c: c.centre_id)
    max_weight = max((access_weights[c.centre_id] for c in sorted_centres), default=1.0)
    total_target_all = max(1e-9, outcome.total_target_mt)

    # Index consignments per centre for weekly grants & stranded list
    consignments_by_centre: dict[str, list[dict[str, Any]]] = {c.centre_id: [] for c in sorted_centres}
    for con in dispatch_data["consignments"]:
        consignments_by_centre[con["centre_id"]].append(con)

    del_by_centre = {d["centre_id"]: d for d in dispatch_data["centre_deliveries"]}

    villages: list[dict[str, Any]] = []
    storage_limited_total_mt = 0.0

    for c in sorted_centres:
        cid = c.centre_id
        d_info = del_by_centre[cid]
        sched = schedule_by_id[cid]
        region = c.district if c.district in ("Leh", "Kargil") else CIRCLE_REGION_MAP.get(c.circle, "Leh")
        target_mt = sched.total_target_mt
        raw_target_mt = d_info["raw_target_mt"]
        allocated_mt = d_info["allocated_mt"]
        delivered_mt = sched.total_delivered_mt
        stranded_mt = sched.stranded_mt
        unsent_mt = sched.unsent_mt
        alloc_pct = (delivered_mt / target_mt * 100.0) if target_mt > 0 else 100.0
        storage_gap = sched.storage_limited_mt
        if storage_gap > eng_plan.ZERO_THRESHOLD:
            storage_limited_total_mt += storage_gap

        w = access_weights[cid]
        demand_share_score = (1.0 - plan.access_priority) * (target_mt / total_target_all)
        access_share_score = plan.access_priority * (w / max_weight) if max_weight > 0 else 0.0
        initial_priority_score = demand_share_score + access_share_score

        s_days = sum(outcome.shortage_days.get((cid, k), 0.0) for k in COMMODITIES)
        leftover_mt = sum(outcome.leftover_mt.get((cid, k), 0.0) for k in COMMODITIES)

        if s_days > 0 and (w > 1.0 or s_days >= 20 or stranded_mt > 0.01):
            status = "critical"
        elif storage_gap > eng_plan.ZERO_THRESHOLD or delivered_mt + 1e-6 < target_mt or s_days > 0:
            status = "constrained"
        else:
            status = "full"

        why_prioritised = [sched.priority_reason] if sched.priority_reason else []
        why_prioritised.append(
            f"Commodity grants fill sequentially in plan order: {' → '.join(plan.commodity_order)}."
        )

        prevented_reasons = [sched.constraint] if sched.constraint else []

        # Per-commodity detail (against storable target + raw target)
        commodity_rows = {}
        for k in COMMODITIES:
            m_mt = demand[(cid, k)]
            raw_k = m_mt * eng_demand.PLANNING_MONTHS * plan.safety_multiplier
            t_k = sched.target_mt.get(k, 0.0)
            a_k = d_info["by_commodity"][k]
            del_k = sched.delivered_mt.get(k, 0.0)
            s_k = outcome.shortage_days.get((cid, k), 0.0)
            ms_k = outcome.max_shortage_mt.get((cid, k), 0.0)
            lo_k = outcome.leftover_mt.get((cid, k), 0.0)
            stranded_k = sum(
                con["tonnage_mt"]
                for con in consignments_by_centre[cid]
                if con["commodity"] == k and con["status"] == "stranded_risk"
            )
            commodity_rows[k] = {
                "monthly_mt": round(m_mt, 4),
                "raw_target_mt": round(raw_k, 2),
                "target_mt": round(t_k, 2),
                "allocated_mt": round(a_k, 2),
                "delivered_mt": round(del_k, 2),
                "stranded_mt": round(stranded_k, 2),
                "shortage_days": round(s_k, 2),
                "max_shortage_mt": round(ms_k, 3),
                "leftover_mt": round(lo_k, 2),
            }

        weekly_grants: dict[int, float] = {}
        for con in consignments_by_centre[cid]:
            weekly_grants[con["week"]] = weekly_grants.get(con["week"], 0.0) + con["tonnage_mt"]

        stranded_list = [con for con in consignments_by_centre[cid] if con["status"] == "stranded_risk"]

        villages.append({
            "centre_id": cid,
            "name": c.name,
            "circle": c.circle,
            "region": region,
            "district": c.district,
            "depot": c.depot,
            "population": c.population,
            "households": c.households,
            "access_class": c.access_class,
            "access_weight": round(w, 2),
            "road_distance_km": round(c.road_distance_km, 1),
            "walk_hours": round(c.walk_hours, 1),
            "travel_weeks": d_info["travel_weeks"],
            "last_safe_dispatch_week": d_info["last_safe_dispatch_week"],
            "storage_capacity_mt": round(c.storage_capacity_mt, 2),
            "storage_gap_mt": round(storage_gap, 2),
            "storage_limited": storage_gap > eng_plan.ZERO_THRESHOLD,
            "raw_target_mt": round(raw_target_mt, 2),
            "target_mt": round(target_mt, 2),
            "allocated_mt": round(allocated_mt, 2),
            "delivered_mt": round(delivered_mt, 2),
            "stranded_mt": round(stranded_mt, 2),
            "unsent_mt": round(unsent_mt, 2),
            "allocation_pct": round(alloc_pct, 1),
            "shortage_days": round(s_days, 2),
            "leftover_mt": round(leftover_mt, 2),
            "status": status,
            "commodities": commodity_rows,
            "explanation": {
                "why_prioritised": why_prioritised,
                "what_prevented_more": prevented_reasons,
                "engine_account": eng_schedule.explain_centre(sched),
                "priority_components": {
                    "demand_share": round(demand_share_score, 5),
                    "access_share": round(access_share_score, 5),
                    "initial_priority": round(initial_priority_score, 5),
                },
                "weekly_grants": [
                    {"week": wk, "allocated_mt": round(mt, 2)}
                    for wk, mt in sorted(weekly_grants.items())
                ],
                "stranded_consignments": stranded_list,
                "detailed_calc": {
                    "foodgrain_kg_month": round(eng_demand.foodgrain_kg_per_month(c), 2),
                    "planning_months": eng_demand.PLANNING_MONTHS,
                    "safety_multiplier": plan.safety_multiplier,
                    "weeks_isolated": max(eng_simulate.MIN_ISOLATION_WEEKS, round(winter.duration_days / eng_simulate.DAYS_PER_WEEK)),
                },
            },
        })

    return {
        "plan": dispatch_data["plan"],
        "winter": dispatch_data["winter"],
        "summary": {
            "total_villages": len(villages),
            "total_target_mt": round(outcome.total_target_mt, 2),
            "total_allocated_mt": round(dispatch_data["summary"]["total_dispatched_mt"], 2),
            "total_delivered_mt": round(outcome.delivered_mt, 2),
            "total_stranded_mt": round(dispatch_data["summary"]["total_stranded_mt"], 2),
            "storage_limited_mt": round(outcome.storage_limited_mt, 2),
            "storage_limited_villages": sum(1 for v in villages if v["storage_limited"]),
        },
        "villages": villages,
    }


def build_storage_analysis(
    plan: Plan,
    centres: list[Centre],
    demand: dict[tuple[str, str], float],
) -> dict[str, Any]:
    """Build Screen 8 storage capacity analysis directly from centre storage vs planning target."""
    sorted_centres = sorted(centres, key=lambda c: c.centre_id)
    villages: list[dict[str, Any]] = []
    total_storage = 0.0
    total_required = 0.0
    total_gap = 0.0
    affected_count = 0
    changthang_affected = 0

    for c in sorted_centres:
        cid = c.centre_id
        cap = c.storage_capacity_mt
        total_storage += cap

        req_by_comm = {
            k: demand[(cid, k)] * eng_demand.PLANNING_MONTHS * plan.safety_multiplier
            for k in COMMODITIES
        }
        required = sum(req_by_comm.values())
        total_required += required
        gap = max(0.0, required - cap)
        total_gap += gap
        is_affected = gap > eng_plan.ZERO_THRESHOLD
        if is_affected:
            affected_count += 1
            if c.circle == "Changthang":
                changthang_affected += 1

        # Determine which commodities are displaced when filling in plan.commodity_order up to storage cap
        rem_cap = cap
        displaced: list[str] = []
        for k in plan.commodity_order:
            need_k = req_by_comm[k]
            if need_k <= eng_plan.ZERO_THRESHOLD:
                continue
            if rem_cap >= need_k - eng_plan.ZERO_THRESHOLD:
                rem_cap -= need_k
            elif rem_cap > eng_plan.ZERO_THRESHOLD:
                rem_cap = 0.0
                displaced.append(f"{k} (partial)")
            else:
                displaced.append(k)

        util_pct = (required / cap * 100.0) if cap > 0 else 0.0

        villages.append({
            "centre_id": cid,
            "name": c.name,
            "circle": c.circle,
            "region": c.district if c.district in ("Leh", "Kargil") else CIRCLE_REGION_MAP.get(c.circle, "Leh"),
            "depot": c.depot,
            "access_class": c.access_class,
            "lat": c.lat,
            "lon": c.lon,
            "available_capacity_mt": round(cap, 2),
            "required_capacity_mt": round(required, 2),
            "additional_space_required_mt": round(gap, 2),
            "utilization_pct": round(util_pct, 1),
            "affected": is_affected,
            "is_changthang": c.circle == "Changthang",
            "displaced_commodities": displaced,
        })

    villages.sort(key=lambda v: (-v["additional_space_required_mt"], -v["utilization_pct"], v["centre_id"]))

    return {
        "summary": {
            "total_storage_mt": round(total_storage, 2),
            "total_required_mt": round(total_required, 2),
            "total_storage_gap_mt": round(total_gap, 2),
            "affected_villages": affected_count,
            "total_villages": len(villages),
            "changthang_affected_in_dataset": changthang_affected,
            "overall_utilization_pct": round((total_required / total_storage * 100.0) if total_storage > 0 else 0.0, 1),
        },
        "project_finding": {
            "title": "Documented Project Finding: Changthang Storerooms",
            "changthang_storerooms_count": 7,
            "approx_additional_capacity_mt": 60,
            "description": (
                "Project assessment across the full 404-centre Ladakh baseline identified seven Changthang storerooms "
                "requiring approximately 60 MT of additional storage capacity. This benchmark is reported separately "
                "from the live dataset count above."
            ),
        },
        "villages": villages,
    }


def export_consignments_csv(dispatch_data: dict[str, Any]) -> str:
    """Serialize planned consignments to CSV."""
    buf = io.StringIO()
    fieldnames = [
        "consignment_id", "week", "dispatch_date", "expected_arrival",
        "centre_id", "village", "circle", "region", "depot", "access_class",
        "commodity", "tonnage_mt", "status",
    ]
    writer = csv.DictWriter(buf, fieldnames=fieldnames)
    writer.writeheader()
    for row in dispatch_data.get("consignments", []):
        writer.writerow({k: row.get(k) for k in fieldnames})
    return buf.getvalue()


def _parse_iso_date(value: str | date) -> date:
    if isinstance(value, date):
        return value
    return datetime.fromisoformat(str(value)[:10]).date()


def validate_and_parse_inventory_rows(
    centres: list[Centre],
    inventory_overrides: list[dict[str, Any]] | None = None,
    csv_text: str | None = None,
) -> tuple[dict[tuple[str, str], float], list[str], int]:
    """Validate manual or CSV-uploaded village inventory entries."""
    by_id = {c.centre_id: c for c in centres}
    parsed: dict[tuple[str, str], float] = {}
    errors: list[str] = []
    rows_read = 0

    def ingest_row(row: dict[str, Any], row_label: str) -> None:
        nonlocal rows_read
        norm = {str(k).strip().lower(): v for k, v in row.items() if k is not None}
        cid = str(norm.get("centre_id") or "").strip()
        if not cid:
            errors.append(f"{row_label}: missing centre_id")
            return
        if cid not in by_id:
            errors.append(f"{row_label}: unknown centre_id '{cid}'")
            return
        rows_read += 1
        for k in COMMODITIES:
            raw_val = norm.get(k, norm.get(f"{k}_mt", None))
            if raw_val is None or str(raw_val).strip() == "":
                continue
            try:
                val = float(raw_val)
            except (TypeError, ValueError):
                errors.append(f"{row_label} ({cid}): invalid {k} quantity '{raw_val}'")
                continue
            if not math.isfinite(val) or val < 0:
                errors.append(f"{row_label} ({cid}): {k} quantity must be >= 0 (got {raw_val})")
                continue
            parsed[(cid, k)] = val

    if csv_text and csv_text.strip():
        reader = csv.DictReader(io.StringIO(csv_text.strip()))
        if not reader.fieldnames or "centre_id" not in [f.strip().lower() for f in reader.fieldnames if f]:
            errors.append("CSV must include a 'centre_id' column header alongside commodity columns (medicine, rice, atta, kerosene, fodder).")
        else:
            for idx, r in enumerate(reader, start=2):
                ingest_row(r, f"CSV line {idx}")

    if inventory_overrides:
        for idx, r in enumerate(inventory_overrides, start=1):
            ingest_row(r, f"Row {idx}")

    return parsed, errors, rows_read


def build_replan_preview(
    active_plan: Plan,
    active_plan_name: str,
    winter: Winter,
    centres: list[Centre],
    demand: dict[tuple[str, str], float],
    access_weights: dict[str, float],
    as_of_week: int = 8,
    revised_closure_date: str | None = None,
    revised_duration_days: int | None = None,
) -> dict[str, Any]:
    """Compute at-risk consignments and baseline on-hand inventory for Mid-season Replanning."""
    as_of_week = max(0, min(eng_plan.PLANNING_WEEKS - 1, int(as_of_week)))
    p_start = eng_simulate.planning_start(winter)
    current_date = p_start + timedelta(weeks=as_of_week)
    rev_closure = _parse_iso_date(revised_closure_date) if revised_closure_date else winter.closure_start
    rev_dur = int(revised_duration_days) if revised_duration_days is not None else winter.duration_days
    rev_dur = max(14, min(220, rev_dur))

    schedules, baseline_outcome = eng_schedule.build_stocking_schedule(
        active_plan, winter, centres, demand, access_weights
    )
    at_risk_list = eng_replan.dispatches_at_risk(schedules, winter, rev_closure, as_of_week=as_of_week)
    on_hand = eng_replan.stock_on_hand(schedules, as_of_week)
    by_centre = {c.centre_id: c for c in centres}

    at_risk_rows = []
    affected_village_map: dict[str, dict[str, Any]] = {}
    affected_commodities: dict[str, float] = {k: 0.0 for k in COMMODITIES}

    for r in at_risk_list:
        c = by_centre[r.centre_id]
        region = c.district if c.district in ("Leh", "Kargil") else CIRCLE_REGION_MAP.get(c.circle, "Leh")
        at_risk_rows.append({
            "centre_id": r.centre_id,
            "centre_name": r.centre_name,
            "circle": c.circle,
            "region": region,
            "commodity": r.commodity,
            "mt": round(r.mt, 2),
            "dispatch_date": r.dispatch_date,
            "would_arrive": r.would_arrive,
            "access_class": r.access_class,
            "days_late": r.days_late,
        })
        affected_commodities[r.commodity] = round(affected_commodities[r.commodity] + r.mt, 2)
        if r.centre_id not in affected_village_map:
            affected_village_map[r.centre_id] = {
                "centre_id": r.centre_id,
                "name": c.name,
                "circle": c.circle,
                "region": region,
                "access_class": c.access_class,
                "lat": c.lat,
                "lon": c.lon,
                "at_risk_mt": 0.0,
                "at_risk_count": 0,
                "max_days_late": 0,
                "commodities": [],
            }
        v_entry = affected_village_map[r.centre_id]
        v_entry["at_risk_mt"] = round(v_entry["at_risk_mt"] + r.mt, 2)
        v_entry["at_risk_count"] += 1
        v_entry["max_days_late"] = max(v_entry["max_days_late"], r.days_late)
        if r.commodity not in v_entry["commodities"]:
            v_entry["commodities"].append(r.commodity)

    # Village inventory baseline summary (for Section B editable table / CSV template)
    village_inventory = []
    for c in sorted(centres, key=lambda x: x.centre_id):
        region = c.district if c.district in ("Leh", "Kargil") else CIRCLE_REGION_MAP.get(c.circle, "Leh")
        comm_vals = {k: round(on_hand.get((c.centre_id, k), 0.0), 2) for k in COMMODITIES}
        village_inventory.append({
            "centre_id": c.centre_id,
            "name": c.name,
            "circle": c.circle,
            "region": region,
            "access_class": c.access_class,
            "storage_capacity_mt": round(c.storage_capacity_mt, 2),
            "on_hand": comm_vals,
            "total_on_hand_mt": round(sum(comm_vals.values()), 2),
        })

    remaining_scheduled_mt = sum(
        d.mt
        for s in schedules
        for d in s.dispatches
        if d.week >= as_of_week
    )
    total_at_risk_mt = sum(r.mt for r in at_risk_list)
    delivered_to_date_mt = sum(on_hand.values())

    affected_villages = sorted(
        affected_village_map.values(),
        key=lambda v: (-v["at_risk_mt"], -v["max_days_late"]),
    )

    return {
        "conditions": {
            "planning_start": p_start.isoformat(),
            "current_date": current_date.isoformat(),
            "as_of_week": as_of_week,
            "original_scenario_id": winter.scenario_id,
            "original_closure_start": winter.closure_start.isoformat(),
            "original_duration_days": winter.duration_days,
            "revised_closure_date": rev_closure.isoformat(),
            "revised_closure_week": max(0, (rev_closure - p_start).days // eng_simulate.DAYS_PER_WEEK),
            "revised_duration_days": rev_dur,
            "weeks_remaining": eng_plan.PLANNING_WEEKS - as_of_week,
        },
        "original_plan": {
            "name": active_plan_name,
            "safety_multiplier": round(active_plan.safety_multiplier, 3),
            "access_priority": round(active_plan.access_priority, 3),
            "commodity_order": list(active_plan.commodity_order),
            "weekly_fractions": [round(float(x), 4) for x in active_plan.weekly_fractions],
            "delivered_mt_baseline": round(baseline_outcome.delivered_mt, 2),
        },
        "summary": {
            "at_risk_consignments": len(at_risk_rows),
            "tonnage_at_risk_mt": round(total_at_risk_mt, 2),
            "affected_villages_count": len(affected_villages),
            "affected_commodities": [
                {"commodity": k, "tonnage_mt": round(v, 2)}
                for k, v in affected_commodities.items()
                if v > 0
            ],
            "delivered_to_date_mt": round(delivered_to_date_mt, 2),
            "remaining_scheduled_mt": round(remaining_scheduled_mt, 2),
            "recoverable_mt": round(total_at_risk_mt, 2),
        },
        "at_risk_consignments": at_risk_rows[:300],
        "affected_villages": affected_villages,
        "village_inventory": village_inventory,
    }


def _remaining_window_fractions(front_load: float, as_of_week: int) -> tuple[float, ...]:
    """Allocate 100% of remaining budget across [as_of_week..15] using front_load decay."""
    rem_len = max(1, eng_plan.PLANNING_WEEKS - as_of_week)
    if rem_len == 1:
        tail = [1.0]
    else:
        raw = [math.exp(-front_load * i / (rem_len - 1)) for i in range(rem_len)]
        s = sum(raw) or 1.0
        tail = [v / s for v in raw]
    return tuple(([0.0] * as_of_week) + tail)


def _eval_midseason(
    plan: Plan,
    winters: list[Winter],
    centres: list[Centre],
    demand: dict[tuple[str, str], float],
    access_weights: dict[str, float],
    as_of_week: int,
    initial_stock: dict[tuple[str, str], float],
) -> tuple[float, float, float]:
    """Evaluate a plan from as_of_week + ground-truth initial_stock across winters."""
    scores: list[float] = []
    short_days: list[float] = []
    for w in winters:
        out = simulate(
            plan, w, centres, demand, access_weights,
            start_week=as_of_week, initial_stock=initial_stock,
        )
        scores.append(score(out))
        short_days.append(out.total_shortage_days())
    mean_cost = sum(scores) / max(1, len(scores))
    weights_arr = [w.weight for w in winters]
    cvar_10 = eng_risk.cvar(scores, weights_arr, 0.10) if scores else 0.0
    worst_short = max(short_days) if short_days else 0.0
    return mean_cost, cvar_10, worst_short


def run_midseason_replan(
    active_plan: Plan,
    active_plan_name: str,
    winter: Winter,
    centres: list[Centre],
    demand: dict[tuple[str, str], float],
    access_weights: dict[str, float],
    as_of_week: int = 8,
    revised_closure_date: str | None = None,
    revised_duration_days: int | None = None,
    objective: str = "cvar",
    inventory_overrides: list[dict[str, Any]] | None = None,
    csv_text: str | None = None,
) -> dict[str, Any]:
    """Run mid-season emergency replanning using engine.replan & engine.simulate(start_week, initial_stock)."""
    parsed_inv, val_errors, rows_read = validate_and_parse_inventory_rows(
        centres, inventory_overrides=inventory_overrides, csv_text=csv_text
    )
    if val_errors:
        raise ValueError("Inventory validation failed: " + "; ".join(val_errors[:5]))

    as_of_week = max(0, min(eng_plan.PLANNING_WEEKS - 1, int(as_of_week)))
    rev_closure = _parse_iso_date(revised_closure_date) if revised_closure_date else winter.closure_start
    rev_dur = int(revised_duration_days) if revised_duration_days is not None else winter.duration_days
    rev_dur = max(14, min(220, rev_dur))
    if objective not in ("cvar", "mean", "people"):
        objective = "cvar"

    exact_revised_winter = Winter(
        winter.scenario_id,
        rev_closure,
        rev_closure + timedelta(days=rev_dur),
        rev_dur,
        1.0,
    )
    revised_winters = [
        Winter(
            winter.scenario_id * 10 + i,
            rev_closure + timedelta(days=offset),
            rev_closure + timedelta(days=offset + rev_dur),
            rev_dur,
            0.2,
        )
        for i, offset in enumerate((-6, -3, 0, 3, 6))
    ]

    # Before state under revised closure from actual inventory on the ground
    base_schedules, _ = eng_schedule.build_stocking_schedule(
        active_plan, winter, centres, demand, access_weights
    )
    baseline_on_hand = eng_replan.stock_on_hand(base_schedules, as_of_week)

    actual_on_hand = dict(baseline_on_hand)
    actual_on_hand.update(parsed_inv)
    baseline_on_hand_mt = sum(baseline_on_hand.values())
    actual_on_hand_mt = sum(actual_on_hand.values())

    before_risk = eng_replan.dispatches_at_risk(base_schedules, winter, rev_closure, as_of_week=as_of_week)
    before_outcome = simulate(
        active_plan, exact_revised_winter, centres, demand, access_weights,
        start_week=as_of_week, initial_stock=actual_on_hand,
    )
    before_mean, before_cvar, before_worst_short = _eval_midseason(
        active_plan, revised_winters, centres, demand, access_weights, as_of_week, actual_on_hand
    )
    before_trace: list[dict] = []
    eng_simulate._dispatch(
        active_plan, exact_revised_winter, centres, demand, access_weights, None,
        trace=before_trace, start_week=as_of_week, initial_stock=actual_on_hand,
    )

    min_safety = min(
        eng_plan.MAX_SAFETY_MULTIPLIER,
        max(
            eng_plan.MIN_SAFETY_MULTIPLIER,
            round(eng_optimise.minimum_safety_multiplier(revised_winters), 2),
        ),
    )
    safety_choices = sorted({
        round(active_plan.safety_multiplier, 2),
        min_safety,
        min(eng_plan.MAX_SAFETY_MULTIPLIER, round(max(1.2, min_safety), 2)),
        1.5,
    })
    front_loads = (0.0, 2.0, 6.0, 12.0, 24.0)
    access_choices = (0.0, 0.5, 1.0)
    med_first = ("medicine",) + tuple(k for k in DEFAULT_LOAD_ORDER if k != "medicine")
    order_choices = (
        tuple(active_plan.commodity_order),
        DEFAULT_LOAD_ORDER,
        med_first,
    )

    best_meta: tuple[float, float, float, tuple[str, ...]] | None = None
    best_obj = before_mean if objective == "mean" else (before_worst_short if objective == "people" else before_cvar)
    best_mean, best_cvar = before_mean, before_cvar
    best_plan = active_plan
    evaluated_count = 0

    for order in dict.fromkeys(order_choices):
        for safety in safety_choices:
            for fl in front_loads:
                fracs = _remaining_window_fractions(fl, as_of_week)
                for ap in access_choices:
                    p = Plan(fracs, ap, safety, order)
                    if not eng_plan.is_legal(p):
                        continue
                    m_cost, c_cost, w_short = _eval_midseason(
                        p, revised_winters, centres, demand, access_weights, as_of_week, actual_on_hand
                    )
                    evaluated_count += 1
                    score_val = m_cost if objective == "mean" else (w_short if objective == "people" else c_cost)
                    if score_val < best_obj - 1e-6:
                        best_obj = score_val
                        best_mean, best_cvar = m_cost, c_cost
                        best_meta = (fl, ap, safety, order)
                        best_plan = p

    after_outcome = simulate(
        best_plan, exact_revised_winter, centres, demand, access_weights,
        start_week=as_of_week, initial_stock=actual_on_hand,
    )
    after_trace: list[dict] = []
    eng_simulate._dispatch(
        best_plan, exact_revised_winter, centres, demand, access_weights, None,
        trace=after_trace, start_week=as_of_week, initial_stock=actual_on_hand,
    )
    after_risk = [row for row in after_trace if row.get("stranded")]

    remaining_short_villages = []
    by_centre = {c.centre_id: c for c in centres}
    short_by_cid: dict[str, float] = {}
    max_short_by_cid: dict[str, float] = {}
    for (cid, _comm), sd in after_outcome.shortage_days.items():
        if sd > 0:
            short_by_cid[cid] = short_by_cid.get(cid, 0.0) + sd
            max_short_by_cid[cid] = max(max_short_by_cid.get(cid, 0.0), after_outcome.max_shortage_mt.get((cid, _comm), 0.0))

    for cid, total_sd in short_by_cid.items():
        c = by_centre[cid]
        region = c.district if c.district in ("Leh", "Kargil") else CIRCLE_REGION_MAP.get(c.circle, "Leh")
        remaining_short_villages.append({
            "centre_id": cid,
            "name": c.name,
            "circle": c.circle,
            "region": region,
            "access_class": c.access_class,
            "shortage_days": round(total_sd, 1),
            "max_shortage_mt": round(max_short_by_cid.get(cid, 0.0), 2),
        })
    remaining_short_villages.sort(key=lambda r: (-r["shortage_days"], -r["max_shortage_mt"]))

    before_at_risk_mt = sum(r.mt for r in before_risk)
    after_at_risk_mt = sum(row["mt"] for row in after_risk)
    before_stranded_mt = sum(row["mt"] for row in before_trace if row.get("stranded"))
    after_stranded_mt = after_at_risk_mt
    before_remaining_mt = sum(row["mt"] for row in before_trace if not row.get("stranded"))
    after_remaining_mt = sum(row["mt"] for row in after_trace if not row.get("stranded"))
    before_short_days = float(before_outcome.total_shortage_days())
    after_short_days = float(after_outcome.total_shortage_days())
    improvement_pct = (1.0 - (best_cvar / before_cvar)) * 100.0 if before_cvar > 0 else 0.0

    changes = []
    if best_meta is not None:
        fl, ap, safety, order = best_meta
        changes.append(f"Concentrated remaining weeks ({as_of_week}–15) with front-load={fl:+.1f} ({eng_optimise.describe_schedule(best_plan.weekly_fractions)})")
        if abs(safety - active_plan.safety_multiplier) > 1e-6:
            changes.append(f"Safety multiplier adjusted {active_plan.safety_multiplier:.2f}× → {safety:.2f}×")
        if abs(ap - active_plan.access_priority) > 1e-6:
            changes.append(f"Access priority shifted {active_plan.access_priority:.2f} → {ap:.2f}")
        if tuple(order) != tuple(active_plan.commodity_order):
            changes.append(f"Commodity load order updated to {' > '.join(order)}")
    else:
        changes.append("Original September plan already matched or outperformed tested remaining-window revisions.")

    return {
        "as_of_week": as_of_week,
        "weeks_remaining": eng_plan.PLANNING_WEEKS - as_of_week,
        "revised_closure_date": rev_closure.isoformat(),
        "revised_duration_days": rev_dur,
        "objective": objective,
        "candidates_evaluated": evaluated_count,
        "kept_original": best_meta is None,
        "inventory_check": {
            "rows_overridden": len(parsed_inv),
            "uploaded_rows_read": rows_read,
            "baseline_on_hand_mt": round(baseline_on_hand_mt, 2),
            "actual_on_hand_mt": round(actual_on_hand_mt, 2),
            "variance_mt": round(actual_on_hand_mt - baseline_on_hand_mt, 2),
        },
        "before": {
            "plan_name": active_plan_name,
            "at_risk_consignments": len(before_risk),
            "tonnage_at_risk_mt": round(before_at_risk_mt, 2),
            "projected_shortage_days": round(before_short_days, 1),
            "centres_short": len(before_outcome.centres_short()),
            "delivered_mt": round(before_outcome.delivered_mt, 2),
            "stranded_mt": round(before_stranded_mt, 2),
            "undelivered_mt": round(before_outcome.undelivered_mt, 2),
            "cvar_10": round(before_cvar, 1),
            "mean_cost": round(before_mean, 1),
            "remaining_dispatches_mt": round(before_remaining_mt, 2),
        },
        "after": {
            "plan_name": f"Revised Replan (front-load {best_meta[0]:+.1f})" if best_meta else active_plan_name,
            "at_risk_consignments": len(after_risk),
            "tonnage_at_risk_mt": round(after_at_risk_mt, 2),
            "projected_shortage_days": round(after_short_days, 1),
            "centres_short": len(after_outcome.centres_short()),
            "delivered_mt": round(after_outcome.delivered_mt, 2),
            "stranded_mt": round(after_stranded_mt, 2),
            "undelivered_mt": round(after_outcome.undelivered_mt, 2),
            "cvar_10": round(best_cvar, 1),
            "mean_cost": round(best_mean, 1),
            "remaining_dispatches_mt": round(after_remaining_mt, 2),
        },
        "deltas": {
            "at_risk_consignments": len(after_risk) - len(before_risk),
            "recoverable_tonnage_mt": round(max(0.0, before_at_risk_mt - after_at_risk_mt), 2),
            "shortage_days_saved": round(before_short_days - after_short_days, 1),
            "centres_short_delta": len(after_outcome.centres_short()) - len(before_outcome.centres_short()),
            "cvar_improvement_pct": round(improvement_pct, 1),
        },
        "revised_plan": {
            "name": f"Revised Emergency Plan ({rev_closure.isoformat()})",
            "weekly_fractions": [round(float(x), 4) for x in best_plan.weekly_fractions],
            "safety_multiplier": round(best_plan.safety_multiplier, 3),
            "access_priority": round(best_plan.access_priority, 3),
            "commodity_order": list(best_plan.commodity_order),
        },
        "changes": changes,
        "remaining_at_risk_villages": remaining_short_villages,
    }


def _policy_checks_from_outcome(outcome, population_total: int) -> dict[str, Any]:
    food_days = sum(
        days
        for (_, comm), days in outcome.shortage_days.items()
        if comm in ("rice", "atta")
    )
    med_days = sum(
        days
        for (_, comm), days in outcome.shortage_days.items()
        if comm == "medicine"
    )
    centres_short = len(outcome.centres_short())
    return {
        "no_food_shortage": food_days <= 0.0,
        "no_medicine_shortage": med_days <= 0.0,
        "nobody_left_short": centres_short == 0,
        "all_passed": food_days <= 0.0 and med_days <= 0.0 and centres_short == 0,
        "food_shortage_days": round(food_days, 1),
        "medicine_shortage_days": round(med_days, 1),
        "centres_short": centres_short,
        "total_population": population_total,
    }


def build_historical_validation(
    centres: list[Centre],
    demand: dict[tuple[str, str], float],
    access_weights: dict[str, float],
    active_plan: Plan,
    active_plan_name: str,
) -> dict[str, Any]:
    """Validate calendar-based baseline vs proposed/active plan on 8 reconstructed winters (2017-18 to 2024-25)."""
    closures_path = Path(__file__).resolve().parents[1] / "data" / "curated" / "closures.csv"
    if not closures_path.exists():
        raise FileNotFoundError(f"Historical closures file not found at {closures_path}")

    calendar_plan = eng_plan.even_spread_plan()
    # If active plan IS default calendar spread, also synthesize a front-loaded 1.5x proposed candidate for true comparison
    proposed_plan = active_plan
    proposed_name = active_plan_name
    if (
        tuple(round(x, 4) for x in active_plan.weekly_fractions)
        == tuple(round(x, 4) for x in calendar_plan.weekly_fractions)
        and abs(active_plan.safety_multiplier - calendar_plan.safety_multiplier) < 1e-4
        and abs(active_plan.access_priority - calendar_plan.access_priority) < 1e-4
    ):
        proposed_plan = Plan(
            eng_optimise.fractions_from_front_load(6.0),
            0.5,
            1.5,
            DEFAULT_LOAD_ORDER,
        )
        proposed_name = "Proposed Resilient Plan (Front-loaded 6.0, 1.5× safety)"

    total_pop = sum(c.population for c in centres)
    by_centre = {c.centre_id: c for c in centres}
    rows_out: list[dict[str, Any]] = []

    with closures_path.open("r", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        for idx, row in enumerate(reader, start=1):
            label = str(row["winter"]).strip()
            closed_d = _parse_iso_date(row["closed_date"])
            opened_d = _parse_iso_date(row["opened_date"])
            dur_days = int(row["duration_days"])
            published_dur = int(row["duration_days_published"]) if row.get("duration_days_published") else dur_days

            winter_obj = Winter(idx, closed_d, opened_d, dur_days, 1.0 / 8.0)

            cal_out = simulate(calendar_plan, winter_obj, centres, demand, access_weights)
            prop_out = simulate(proposed_plan, winter_obj, centres, demand, access_weights)
            cal_bk = breakdown(cal_out)
            prop_bk = breakdown(prop_out)

            cal_policy = _policy_checks_from_outcome(cal_out, total_pop)
            prop_policy = _policy_checks_from_outcome(prop_out, total_pop)

            prop_people_short = sum(
                by_centre[cid].population
                for cid in prop_out.centres_short()
                if cid in by_centre
            )
            cal_people_short = sum(
                by_centre[cid].population
                for cid in cal_out.centres_short()
                if cid in by_centre
            )

            # Failure explanation grounded in simulation metrics
            weeks_iso = max(1, round(dur_days / 7))
            cal_cover_days = round(eng_demand.PLANNING_MONTHS * 30 * calendar_plan.safety_multiplier)
            prop_cover_days = round(eng_demand.PLANNING_MONTHS * 30 * proposed_plan.safety_multiplier)
            failure_reason = ""
            if not prop_policy["all_passed"]:
                parts = []
                if dur_days > prop_cover_days:
                    parts.append(
                        f"Closure of {dur_days} days ({weeks_iso} isolated weeks) exceeded the {prop_cover_days}-day buffer "
                        f"({proposed_plan.safety_multiplier:.2f}× × 90d), exhausting reserves late in winter."
                    )
                if closed_d < _parse_iso_date(f"{closed_d.year}-12-15") and prop_out.undelivered_mt > 0:
                    parts.append(
                        f"Early closure on {closed_d.isoformat()} left {prop_out.undelivered_mt:.1f} MT undelivered or stranded before pass shut."
                    )
                if prop_out.centres_short():
                    parts.append(
                        f"{len(prop_out.centres_short())} centres (incl. storage-capped sheds) ran short of supplies."
                    )
                failure_reason = " ".join(parts)

            rows_out.append({
                "winter": label,
                "scenario_id": idx,
                "closed_date": closed_d.isoformat(),
                "opened_date": opened_d.isoformat(),
                "duration_days": dur_days,
                "duration_days_published": published_dur,
                "weeks_isolated": weeks_iso,
                "is_extreme_failure_case": label in ("2017-18", "2018-19"),
                "source_url": row.get("source_url") or "",
                "corroborating_url": row.get("corroborating_url") or "",
                "notes": row.get("notes") or "",
                "failure_reason": failure_reason,
                "calendar_baseline": {
                    "shortage_days": round(cal_out.total_shortage_days(), 1),
                    "centres_short": len(cal_out.centres_short()),
                    "people_short": cal_people_short,
                    "leftover_mt": round(cal_bk["excess_mt"], 2),
                    "total_cost": round(score(cal_out), 1),
                    "shortage_cost": round(cal_bk["shortage_cost"], 1),
                    "excess_cost": round(cal_bk["excess_cost"], 1),
                    "transport_cost": round(cal_bk["transport_cost"], 1),
                    "delivered_mt": round(cal_out.delivered_mt, 2),
                    "undelivered_mt": round(cal_out.undelivered_mt, 2),
                    "policy": cal_policy,
                },
                "proposed_plan": {
                    "shortage_days": round(prop_out.total_shortage_days(), 1),
                    "centres_short": len(prop_out.centres_short()),
                    "people_short": prop_people_short,
                    "leftover_mt": round(prop_bk["excess_mt"], 2),
                    "total_cost": round(score(prop_out), 1),
                    "shortage_cost": round(prop_bk["shortage_cost"], 1),
                    "excess_cost": round(prop_bk["excess_cost"], 1),
                    "transport_cost": round(prop_bk["transport_cost"], 1),
                    "delivered_mt": round(prop_out.delivered_mt, 2),
                    "undelivered_mt": round(prop_out.undelivered_mt, 2),
                    "policy": prop_policy,
                },
                "cover_days": {
                    "calendar": cal_cover_days,
                    "proposed": prop_cover_days,
                },
            })

    cal_passes = sum(1 for r in rows_out if r["calendar_baseline"]["policy"]["all_passed"])
    prop_passes = sum(1 for r in rows_out if r["proposed_plan"]["policy"]["all_passed"])
    cal_avg_cost = sum(r["calendar_baseline"]["total_cost"] for r in rows_out) / max(1, len(rows_out))
    prop_avg_cost = sum(r["proposed_plan"]["total_cost"] for r in rows_out) / max(1, len(rows_out))

    return {
        "period": "2017–18 to 2024–25",
        "winters_count": len(rows_out),
        "calendar_plan_name": "Existing Calendar-Based Stocking (16-week even spread, 1.5× safety)",
        "proposed_plan_name": proposed_name,
        "summary": {
            "calendar_compliant_winters": cal_passes,
            "proposed_compliant_winters": prop_passes,
            "calendar_mean_cost": round(cal_avg_cost, 1),
            "proposed_mean_cost": round(prop_avg_cost, 1),
            "calendar_worst_shortage_days": round(max(r["calendar_baseline"]["shortage_days"] for r in rows_out), 1),
            "proposed_worst_shortage_days": round(max(r["proposed_plan"]["shortage_days"] for r in rows_out), 1),
            "cost_reduction_pct": round((1.0 - prop_avg_cost / cal_avg_cost) * 100.0, 1) if cal_avg_cost > 0 else 0.0,
        },
        "winters": rows_out,
    }


def build_data_assumptions_metadata() -> dict[str, Any]:
    """Return data provenance, documented core assumptions, and discrepancies from curated metadata."""
    data_dir = Path(__file__).resolve().parents[1] / "data" / "curated"
    meta_path = data_dir / "centres.metadata.json"
    prov_path = data_dir / "centres_provenance.csv"

    metadata: dict[str, Any] = {}
    if meta_path.exists():
        metadata = json.loads(meta_path.read_text(encoding="utf-8"))

    provenance_counts: dict[str, int] = {}
    if prov_path.exists():
        with prov_path.open("r", encoding="utf-8") as fh:
            reader = csv.DictReader(fh)
            for row in reader:
                ds = str(row.get("data_source") or "unknown")
                provenance_counts[ds] = provenance_counts.get(ds, 0) + 1

    major_assumptions = [
        {
            "id": "shed_capacities",
            "title": "1. Shed capacities are synthesised from village size",
            "verification_status": "Synthesised baseline",
            "status_tone": "warning",
            "what_it_means": (
                "Individual fair-price shop shed capacities (MT) are estimated proportional to block population and card counts rather than physically surveyed per warehouse."
            ),
            "why_it_matters": (
                "Storage caps decide which villages are capped before winter (562.47 MT displaced across 28 centres in the current 404-shop baseline), directly gating safety-stock effectiveness."
            ),
            "what_improves_it": (
                "Physical shed capacity audits (floor area × stackable height in MT) from Leh and Kargil FCS&CA sub-depots."
            ),
        },
        {
            "id": "entitlement_vs_offtake",
            "title": "2. Consumption follows entitlement rather than actual offtake",
            "verification_status": "Legal norm (NFSA / UT)",
            "status_tone": "info",
            "what_it_means": (
                "Monthly foodgrain (5 kg/PHH soul, 35 kg/AAY card), kerosene (5 L/HH), fodder (120 kg/HH with circle multiplier), and medicine (15 kg/1,000 people) use statutory entitlements rather than POS sale registers."
            ),
            "why_it_matters": (
                "Overstates or understates real winter burn rates in villages where households maintain private stocks or lift less than full monthly quotas."
            ),
            "what_improves_it": (
                "Village-wise e-POS monthly offtake logs across October–April from FCS&CA Ladakh."
            ),
        },
        {
            "id": "waste_pricing",
            "title": "3. Waste pricing is judgement-based",
            "verification_status": "Model parameter",
            "status_tone": "warning",
            "what_it_means": (
                f"Leftover stock is priced using judgement-based carryover tiers (200 / 800 / 2,500 cost units per excess MT by months of cover, or {int(eng_cost.LAMBDA_EXCESS):,} flat fallback) against {int(eng_cost.SHORTAGE_DAY_VALUE):,} cost units × criticality × access weight per shortage day."
            ),
            "why_it_matters": (
                "Governs the trade-off between holding higher multi-month safety buffers and carrying excess grain/fodder at spring reopening."
            ),
            "what_improves_it": (
                "Historical spoilage write-off accounting and shelf-life loss audits from district civil supplies stores."
            ),
        },
        {
            "id": "eight_winters",
            "title": "4. Closure modelling uses eight reconstructed winters",
            "verification_status": "Historical + synthetic distribution",
            "status_tone": "ok",
            "what_it_means": (
                "Synthetic winter draws (10,000 scenarios) are calibrated around eight reconstructed Zojila closure records (2017–18 through 2024–25) compiled from official releases and news reports."
            ),
            "why_it_matters": (
                "Rare severe winters such as 2018–19 (164 days closed) and 2017–18 (117 days) establish tail-risk Tail/CVaR exposure."
            ),
            "what_improves_it": (
                "Complete multi-decade BRO / PWD daily pass logbooks (Zojila, Chang La, Khardung La, Penzi La) with weather co-variates."
            ),
        },
    ]

    return {
        "major_assumptions": major_assumptions,
        "curated_metadata": metadata,
        "provenance_counts": provenance_counts,
        "transport_assumptions": {
            "travel_weeks": dict(eng_simulate.TRAVEL_WEEKS),
            "cost_per_mt_km": float(eng_simulate.COST_PER_MT_KM),
            "walk_in_premium_per_mt_hour": float(eng_simulate.WALK_IN_PREMIUM_PER_MT_HOUR),
            "weekly_capacity_limit_enabled": eng_simulate.WEEKLY_CAPACITY_LIMIT,
        },
    }


def export_report_csv(report_type: str, payload: dict[str, Any]) -> str:
    """Export any of the 7 report types to CSV."""
    buf = io.StringIO()
    if report_type == "winter-readiness":
        writer = csv.writer(buf)
        writer.writerow(["Metric", "Value", "Unit"])
        for k, v in payload.get("kpis", {}).items():
            writer.writerow([k, v, ""])
        return buf.getvalue()
    if report_type == "plan-comparison":
        writer = csv.writer(buf)
        writer.writerow(["Plan", "Mean Cost", "CVaR 10%", "Worst Case", "Mean Shortage Days", "Leftover MT", "Transport Cost"])
        rows = payload.get("three_plans") or payload.get("candidates") or []
        for c in rows:
            writer.writerow([
                c.get("name"),
                c.get("mean_score"),
                c.get("cvar_10_score"),
                c.get("worst_case_score"),
                c.get("mean_shortage_days"),
                c.get("mean_excess_mt"),
                c.get("mean_transport_cost"),
            ])
        return buf.getvalue()
    if report_type == "village-allocation":
        writer = csv.writer(buf)
        writer.writerow(["Centre ID", "Village", "Circle", "Region", "Access", "Target MT", "Delivered MT", "Allocation %", "Storage Gap MT", "Shortage Days", "Status"])
        for v in payload.get("villages", []):
            writer.writerow([
                v.get("centre_id"), v.get("name"), v.get("circle"), v.get("region"),
                v.get("access_class"), v.get("target_mt"), v.get("delivered_mt"),
                v.get("allocation_pct"), v.get("storage_limited_mt"), v.get("shortage_days"), v.get("status"),
            ])
        return buf.getvalue()
    if report_type == "dispatch-schedule":
        return export_consignments_csv(payload)
    if report_type == "storage-analysis":
        writer = csv.writer(buf)
        writer.writerow(["Centre ID", "Village", "Circle", "Region", "Available MT", "Required MT", "Additional Space MT", "Utilization %", "Displaced Commodities"])
        for v in payload.get("villages", []):
            disp_str = "; ".join(
                d if isinstance(d, str) else f"{d.get('commodity')}:{d.get('displaced_mt')}"
                for d in v.get("displaced_commodities", [])
            )
            writer.writerow([
                v.get("centre_id"), v.get("name"), v.get("circle"), v.get("region"),
                v.get("available_capacity_mt"), v.get("required_capacity_mt"),
                v.get("additional_space_required_mt"), v.get("utilization_pct"), disp_str,
            ])
        return buf.getvalue()
    if report_type == "historical-validation":
        writer = csv.writer(buf)
        writer.writerow(["Winter", "Closed", "Opened", "Duration Days", "Calendar Cost", "Proposed Cost", "Calendar Shortage Days", "Proposed Shortage Days", "Proposed Policy Passed"])
        for w in payload.get("winters", []):
            writer.writerow([
                w.get("winter"), w.get("closed_date"), w.get("opened_date"), w.get("duration_days"),
                w["calendar_baseline"]["total_cost"], w["proposed_plan"]["total_cost"],
                w["calendar_baseline"]["shortage_days"], w["proposed_plan"]["shortage_days"],
                w["proposed_plan"]["policy"]["all_passed"],
            ])
        return buf.getvalue()
    if report_type == "replanning":
        writer = csv.writer(buf)
        if "before" in payload and "after" in payload:
            writer.writerow(["Metric", "Before Replan", "After Replan"])
            b = payload.get("before", {})
            a = payload.get("after", {})
            for k in ("at_risk_consignments", "tonnage_at_risk_mt", "projected_shortage_days", "centres_short", "cvar_10", "mean_cost", "remaining_dispatches_mt"):
                writer.writerow([k, b.get(k), a.get(k)])
        else:
            writer.writerow(["Preview Metric", "Value"])
            for k, v in payload.get("summary", {}).items():
                writer.writerow([k, v])
        return buf.getvalue()
    raise ValueError(f"Unknown report type: {report_type}")
