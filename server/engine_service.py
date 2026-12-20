"""JSON-RPC bridge over stdin/stdout wrapping the pure Python `engine` package.

Reads one JSON request per line on stdin and emits one JSON response per line
on stdout. Holds active session state (centres, assumptions, winter scenarios,
active plan, and latest simulation run) in memory so Screens 1–3 stay consistent.
"""
from __future__ import annotations

import csv
import io
import json
import math
import sys
import traceback
from dataclasses import asdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

# Ensure workspace and server directories are importable regardless of cwd.
ROOT = Path(__file__).resolve().parent.parent
SERVER_DIR = Path(__file__).resolve().parent
for p_dir in (str(ROOT), str(SERVER_DIR)):
    if p_dir not in sys.path:
        sys.path.insert(0, p_dir)

import importlib
from engine import Centre, Outcome, Plan, Winter, breakdown, score, simulate
eng_demand = importlib.import_module("engine.demand")
eng_fixtures = importlib.import_module("engine.fixtures")
eng_load = importlib.import_module("engine.load")
eng_plan = importlib.import_module("engine.plan")
eng_schedule = importlib.import_module("engine.schedule")
eng_simulate = importlib.import_module("engine.simulate")
from engine.types import COMMODITIES, CRITICALITY, PEOPLE_PER_AAY_CARD
import optimization_service as opt_svc


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_date(value: str) -> date:
    return date.fromisoformat(value)


def _centre_to_dict(c: Centre, assumptions: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "centre_id": c.centre_id,
        "name": c.name,
        "district": c.district,
        "circle": c.circle,
        "lat": c.lat,
        "lon": c.lon,
        "altitude_m": c.altitude_m,
        "souls_phh": c.souls_phh,
        "cards_aay": c.cards_aay,
        "souls_npnh": c.souls_npnh,
        "households": c.households,
        "population": c.population,
        "road_distance_km": round(c.road_distance_km, 2),
        "walk_hours": c.walk_hours,
        "access_class": c.access_class,
        "storage_capacity_mt": round(c.storage_capacity_mt, 2),
        "depot": c.depot,
        "access_weight": round(eng_plan.access_weight(c), 4),
    }


def _dict_to_centre(d: dict[str, Any]) -> Centre:
    return Centre(
        centre_id=str(d["centre_id"]).strip(),
        name=str(d["name"]).strip(),
        district=str(d["district"]).strip(),
        circle=str(d["circle"]).strip(),
        lat=float(d.get("lat", 0.0)),
        lon=float(d.get("lon", 0.0)),
        altitude_m=int(float(d.get("altitude_m", 0))),
        souls_phh=int(float(d.get("souls_phh", 0))),
        cards_aay=int(float(d.get("cards_aay", 0))),
        souls_npnh=int(float(d.get("souls_npnh", 0))),
        households=int(float(d.get("households", 0))),
        road_distance_km=float(d.get("road_distance_km", 0.0)),
        walk_hours=float(d.get("walk_hours", 0.0)),
        access_class=str(d.get("access_class", "road")).strip(),
        storage_capacity_mt=float(d.get("storage_capacity_mt", 0.0)),
        depot=str(d.get("depot", "")).strip(),
    )


def _winter_to_dict(w: Winter, is_demo: bool = True) -> dict[str, Any]:
    p_start = eng_simulate.planning_start(w)
    closure_week = max(0, (w.closure_start - p_start).days // eng_simulate.DAYS_PER_WEEK)
    weeks_isolated = max(eng_simulate.MIN_ISOLATION_WEEKS, round(w.duration_days / eng_simulate.DAYS_PER_WEEK))
    return {
        "scenario_id": w.scenario_id,
        "closure_start": w.closure_start.isoformat(),
        "closure_end": w.closure_end.isoformat(),
        "duration_days": w.duration_days,
        "weight": w.weight,
        "planning_start": p_start.isoformat(),
        "closure_week": closure_week,
        "weeks_isolated": weeks_isolated,
        "is_demo": is_demo,
    }


def _plan_to_dict(p: Plan, name: str = "Custom plan", week_capacity_mt: float | None = None) -> dict[str, Any]:
    return {
        "name": name,
        "weekly_fractions": list(p.weekly_fractions),
        "access_priority": p.access_priority,
        "safety_multiplier": p.safety_multiplier,
        "commodity_order": list(p.commodity_order),
        "week_capacity_mt": week_capacity_mt,
        "is_legal": eng_plan.is_legal(p),
    }


def _dict_to_plan(d: dict[str, Any]) -> tuple[Plan, float | None, str]:
    fractions = tuple(float(x) for x in d.get("weekly_fractions", ()))
    order = tuple(str(x) for x in d.get("commodity_order", COMMODITIES))
    plan = Plan(
        weekly_fractions=fractions,
        access_priority=float(d.get("access_priority", 0.0)),
        safety_multiplier=float(d.get("safety_multiplier", eng_plan.DEFAULT_SAFETY_MULTIPLIER)),
        commodity_order=order,
    )
    cap = d.get("week_capacity_mt")
    week_capacity_mt = None if cap in (None, "", "null") else float(cap)
    name = str(d.get("name", "Custom plan"))
    return plan, week_capacity_mt, name


def _default_assumptions() -> dict[str, Any]:
    return {
        "kg_fodder_per_household_month": eng_demand.KG_FODDER_PER_HOUSEHOLD_MONTH,
        "fodder_circle_multiplier": dict(eng_demand.FODDER_CIRCLE_MULTIPLIER),
        "default_fodder_circle_multiplier": eng_demand.DEFAULT_FODDER_CIRCLE_MULTIPLIER,
        "kg_medicine_per_1000_pop_month": eng_demand.KG_MEDICINE_PER_1000_POP_MONTH,
        "planning_months": eng_demand.PLANNING_MONTHS,
        "days_per_month": eng_demand.DAYS_PER_MONTH,
        "planning_weeks": eng_plan.PLANNING_WEEKS,
        "safety_multiplier": eng_plan.DEFAULT_SAFETY_MULTIPLIER,
        "min_safety_multiplier": eng_plan.MIN_SAFETY_MULTIPLIER,
        "max_safety_multiplier": eng_plan.MAX_SAFETY_MULTIPLIER,
    }


def _fixed_entitlements() -> dict[str, Any]:
    return {
        "kg_per_soul_phh_month": eng_demand.KG_PER_SOUL_PHH_MONTH,
        "kg_per_card_aay_month": eng_demand.KG_PER_CARD_AAY_MONTH,
        "kg_per_soul_npnh_month": eng_demand.KG_PER_SOUL_NPNH_MONTH,
        "litres_kerosene_per_household_month": eng_demand.LITRES_KEROSENE_PER_HOUSEHOLD_MONTH,
        "rice_share": eng_demand.RICE_SHARE,
        "atta_share": eng_demand.ATTA_SHARE,
        "people_per_aay_card": PEOPLE_PER_AAY_CARD,
    }


def _compute_monthly_demand(centres: list[Centre], assumptions: dict[str, Any]) -> dict[tuple[str, str], float]:
    """Compute monthly demand using engine rules plus editable assumption overrides."""
    fodder_kg = float(assumptions["kg_fodder_per_household_month"])
    circle_mults = assumptions["fodder_circle_multiplier"]
    default_mult = float(assumptions["default_fodder_circle_multiplier"])
    med_kg = float(assumptions["kg_medicine_per_1000_pop_month"])

    table: dict[tuple[str, str], float] = {}
    for c in centres:
        fg_kg = eng_demand.foodgrain_kg_per_month(c)
        table[(c.centre_id, "rice")] = fg_kg * eng_demand.RICE_SHARE / eng_demand.KG_PER_MT
        table[(c.centre_id, "atta")] = fg_kg * eng_demand.ATTA_SHARE / eng_demand.KG_PER_MT
        table[(c.centre_id, "kerosene")] = (
            c.households * eng_demand.LITRES_KEROSENE_PER_HOUSEHOLD_MONTH / eng_demand.LITRES_PER_KILOLITRE
        )
        c_mult = float(circle_mults.get(c.circle, default_mult))
        table[(c.centre_id, "fodder")] = c.households * fodder_kg * c_mult / eng_demand.KG_PER_MT
        table[(c.centre_id, "medicine")] = (
            c.population / eng_demand.MEDICINE_POPULATION_UNIT * med_kg / eng_demand.KG_PER_MT
        )
    return table


def _validate_centres(centres_raw: list[dict[str, Any]]) -> list[dict[str, str]]:
    messages: list[dict[str, str]] = []
    seen_ids: set[str] = set()
    valid_access = set(eng_simulate.TRAVEL_WEEKS.keys())

    for idx, row in enumerate(centres_raw):
        cid = str(row.get("centre_id", "")).strip()
        label = cid or f"Row {idx + 1}"
        if not cid or not str(row.get("name", "")).strip() or not str(row.get("circle", "")).strip():
            messages.append({"severity": "error", "code": "missing_field", "message": f"{label}: Missing required centre_id, name, or circle."})
        if cid in seen_ids:
            messages.append({"severity": "error", "code": "duplicate_id", "message": f"Duplicate centre ID: {cid}."})
        seen_ids.add(cid)

        access = str(row.get("access_class", "")).strip()
        if access not in valid_access:
            messages.append({"severity": "error", "code": "invalid_access", "message": f"{label}: Unknown access_class '{access}'."})

        numeric_fields = [
            "souls_phh", "cards_aay", "souls_npnh", "households",
            "road_distance_km", "walk_hours", "storage_capacity_mt",
        ]
        for field_name in numeric_fields:
            val = row.get(field_name, 0)
            try:
                num = float(val)
                if num < 0 or not math.isfinite(num):
                    messages.append({"severity": "error", "code": "negative_quantity", "message": f"{label}: {field_name} cannot be negative or non-finite ({val})."})
            except (TypeError, ValueError):
                messages.append({"severity": "error", "code": "invalid_number", "message": f"{label}: {field_name} is not a valid number ({val})."})

        pop = int(float(row.get("souls_phh", 0) or 0)) + int(float(row.get("souls_npnh", 0) or 0)) + int(float(row.get("cards_aay", 0) or 0)) * PEOPLE_PER_AAY_CARD
        if pop == 0:
            messages.append({"severity": "warning", "code": "zero_population", "message": f"{label}: Zero population centre (demand is zero unless households > 0)."})

    return messages


def _trace_simulation(
    plan: Plan,
    winter: Winter,
    centres: list[Centre],
    demand: dict[tuple[str, str], float],
    access_weights: dict[str, float],
    week_capacity_mt: float | None,
) -> dict[str, Any]:
    """Run engine.simulate and collect exact per-week, per-centre, per-commodity trace."""
    outcome = simulate(plan, winter, centres, demand=demand, access_weights=access_weights, week_capacity_mt=week_capacity_mt)
    bd = breakdown(outcome)
    total_score = score(outcome)

    sorted_centres = sorted(centres, key=lambda c: c.centre_id)
    by_id = {c.centre_id: c for c in sorted_centres}
    start = eng_simulate.planning_start(winter)
    closure_week = max(0, (winter.closure_start - start).days // eng_simulate.DAYS_PER_WEEK)
    weeks_isolated = max(eng_simulate.MIN_ISOLATION_WEEKS, round(winter.duration_days / eng_simulate.DAYS_PER_WEEK))

    remaining = {
        (c.centre_id, k): demand[(c.centre_id, k)] * eng_demand.PLANNING_MONTHS * plan.safety_multiplier
        for c in sorted_centres for k in COMMODITIES
    }
    raw_target_by_pair = dict(remaining)
    remaining, storage_limited_total = eng_simulate._clamp_to_storage(remaining, sorted_centres, plan.commodity_order)
    target_by_pair = dict(remaining)
    total_target = sum(remaining.values())
    capacity = eng_simulate._week_capacity(week_capacity_mt, total_target)

    on_hand = dict.fromkeys(remaining, 0.0)
    occupied = on_hand.copy()
    in_transit: list[tuple[int, str, str, float]] = []

    delivered_by_pair = dict.fromkeys(remaining, 0.0)
    dispatched_by_pair = dict.fromkeys(remaining, 0.0)
    stranded_by_pair = dict.fromkeys(remaining, 0.0)
    transport_cost_by_centre = {c.centre_id: 0.0 for c in sorted_centres}
    weekly_timeline: list[dict[str, Any]] = []
    cumulative_delivered = 0.0

    for week in range(eng_simulate.PLANNING_WEEKS):
        week_start = start + timedelta(weeks=week)
        arrived_this_week = 0.0
        future = []
        for arrival_week, cid, commodity, amount in in_transit:
            if arrival_week <= week:
                on_hand[(cid, commodity)] += amount
                delivered_by_pair[(cid, commodity)] += amount
                arrived_this_week += amount
                cumulative_delivered += amount
            else:
                future.append((arrival_week, cid, commodity, amount))
        in_transit = future

        fraction = plan.weekly_fractions[week]
        raw_budget = fraction * total_target
        effective_budget = min(raw_budget, capacity) if math.isfinite(capacity) else raw_budget

        if week >= closure_week:
            weekly_timeline.append({
                "week": week,
                "week_start": week_start.isoformat(),
                "fraction": round(fraction, 4),
                "budget_mt": round(effective_budget, 3),
                "dispatched_mt": 0.0,
                "arrivals_mt": round(arrived_this_week, 3),
                "stranded_mt": 0.0,
                "cumulative_delivered_mt": round(cumulative_delivered, 3),
                "status": "closed",
            })
            continue

        dispatch = eng_plan.allocate(plan, week, remaining, occupied, sorted_centres, access_weights, capacity, total_target)
        dispatched_this_week = 0.0
        stranded_this_week = 0.0
        for (cid, commodity), amount in dispatch.items():
            c = by_id[cid]
            remaining[(cid, commodity)] -= amount
            dispatched_by_pair[(cid, commodity)] += amount
            dispatched_this_week += amount
            cost_part = amount * c.road_distance_km * eng_simulate.COST_PER_MT_KM
            if c.walk_hours > 0:
                cost_part += amount * c.walk_hours * eng_simulate.WALK_IN_PREMIUM_PER_MT_HOUR
            transport_cost_by_centre[cid] += cost_part

            arrival_week = week + eng_simulate.TRAVEL_WEEKS[c.access_class]
            if start + timedelta(weeks=arrival_week) < winter.closure_start:
                in_transit.append((arrival_week, cid, commodity, amount))
                occupied[(cid, commodity)] += amount
            else:
                stranded_by_pair[(cid, commodity)] += amount
                stranded_this_week += amount

        status = "arrival_stranded" if stranded_this_week > eng_plan.ZERO_THRESHOLD else (
            "no_dispatch" if effective_budget <= eng_plan.ZERO_THRESHOLD else "dispatched"
        )
        weekly_timeline.append({
            "week": week,
            "week_start": week_start.isoformat(),
            "fraction": round(fraction, 4),
            "budget_mt": round(effective_budget, 3),
            "dispatched_mt": round(dispatched_this_week, 3),
            "arrivals_mt": round(arrived_this_week, 3),
            "stranded_mt": round(stranded_this_week, 3),
            "cumulative_delivered_mt": round(cumulative_delivered, 3),
            "status": status,
        })

    # Post-window arrivals
    post_window_arrivals = 0.0
    for _, cid, commodity, amount in in_transit:
        on_hand[(cid, commodity)] += amount
        delivered_by_pair[(cid, commodity)] += amount
        post_window_arrivals += amount
        cumulative_delivered += amount

    # Per-centre summary rows
    centre_rows: list[dict[str, Any]] = []
    shortage_by_circle: dict[str, float] = {}
    for c in sorted_centres:
        cid = c.centre_id
        raw_target_mt = sum(raw_target_by_pair[(cid, k)] for k in COMMODITIES)
        target_mt = sum(target_by_pair[(cid, k)] for k in COMMODITIES)
        delivered_mt = sum(delivered_by_pair[(cid, k)] for k in COMMODITIES)
        stranded_mt = sum(stranded_by_pair[(cid, k)] for k in COMMODITIES)
        unsent_mt = sum(remaining[(cid, k)] for k in COMMODITIES)
        s_days = sum(outcome.shortage_days.get((cid, k), 0.0) for k in COMMODITIES)
        max_short = max((outcome.max_shortage_mt.get((cid, k), 0.0) for k in COMMODITIES), default=0.0)
        leftover = sum(outcome.leftover_mt.get((cid, k), 0.0) for k in COMMODITIES)
        w = access_weights[cid]
        weighted_short_cost = sum(
            outcome.shortage_days.get((cid, k), 0.0) * w * CRITICALITY[k] * 25000.0
            for k in COMMODITIES
        )
        score_impact = weighted_short_cost + leftover * 1500.0 + transport_cost_by_centre[cid]

        travel_weeks = eng_simulate.TRAVEL_WEEKS[c.access_class]
        last_safe_dispatch_week = closure_week - travel_weeks
        # Check exact boundary: start + timedelta(weeks=w + travel) < closure_start
        last_safe = -1
        for w_idx in range(min(closure_week, eng_simulate.PLANNING_WEEKS)):
            if start + timedelta(weeks=w_idx + travel_weeks) < winter.closure_start:
                last_safe = w_idx

        if s_days > 0 and (w > 1.0 or s_days >= 20):
            status = "critical"
        elif s_days > 0 or stranded_mt > eng_plan.ZERO_THRESHOLD or raw_target_mt > c.storage_capacity_mt + eng_plan.ZERO_THRESHOLD:
            status = "warning"
        else:
            status = "ok"

        shortage_by_circle[c.circle] = shortage_by_circle.get(c.circle, 0.0) + s_days

        centre_rows.append({
            "centre_id": cid,
            "name": c.name,
            "circle": c.circle,
            "district": c.district,
            "depot": c.depot,
            "lat": c.lat,
            "lon": c.lon,
            "altitude_m": c.altitude_m,
            "road_distance_km": round(c.road_distance_km, 2),
            "walk_hours": c.walk_hours,
            "access_class": c.access_class,
            "access_weight": round(w, 2),
            "population": c.population,
            "households": c.households,
            "storage_capacity_mt": round(c.storage_capacity_mt, 2),
            "storage_gap_mt": round(max(0.0, raw_target_mt - c.storage_capacity_mt), 2),
            "raw_target_mt": round(raw_target_mt, 2),
            "planned_target_mt": round(target_mt, 2),
            "delivered_mt": round(delivered_mt, 2),
            "undelivered_mt": round(stranded_mt + unsent_mt, 2),
            "stranded_mt": round(stranded_mt, 2),
            "unsent_mt": round(unsent_mt, 2),
            "shortage_days": round(s_days, 2),
            "max_shortage_mt": round(max_short, 2),
            "leftover_mt": round(leftover, 2),
            "transport_cost": round(transport_cost_by_centre[cid], 2),
            "score_impact": round(score_impact, 2),
            "travel_weeks": travel_weeks,
            "last_safe_dispatch_week": last_safe,
            "storage_constrained": raw_target_mt > c.storage_capacity_mt + eng_plan.ZERO_THRESHOLD,
            "commodities": {
                k: {
                    "target_mt": round(target_by_pair[(cid, k)], 2),
                    "delivered_mt": round(delivered_by_pair[(cid, k)], 2),
                    "shortage_days": round(outcome.shortage_days.get((cid, k), 0.0), 2),
                    "max_shortage_mt": round(outcome.max_shortage_mt.get((cid, k), 0.0), 2),
                }
                for k in COMMODITIES
            },
            "status": status,
        })

    centre_rows.sort(key=lambda r: (-r["score_impact"], -r["shortage_days"], r["centre_id"]))

    # Commodity breakdown chart
    commodity_summary: list[dict[str, Any]] = []
    for k in COMMODITIES:
        t_k = sum(target_by_pair[(c.centre_id, k)] for c in sorted_centres)
        d_k = sum(delivered_by_pair[(c.centre_id, k)] for c in sorted_centres)
        u_k = max(0.0, t_k - d_k)
        s_k = sum(outcome.shortage_days.get((c.centre_id, k), 0.0) for c in sorted_centres)
        commodity_summary.append({
            "commodity": k,
            "target_mt": round(t_k, 2),
            "delivered_mt": round(d_k, 2),
            "undelivered_mt": round(u_k, 2),
            "shortage_days": round(s_k, 2),
        })

    # Circle shortage chart
    circle_shortages = [
        {"circle": circle, "shortage_days": round(days, 2)}
        for circle, days in sorted(shortage_by_circle.items(), key=lambda item: -item[1])
    ]

    # Access class mix
    access_counts = {"road": 0, "track": 0, "walk_in": 0}
    for c in sorted_centres:
        access_counts[c.access_class] = access_counts.get(c.access_class, 0) + 1
    total_c = max(1, len(sorted_centres))
    access_mix = [
        {"access_class": ac, "count": cnt, "pct": round(100.0 * cnt / total_c, 1)}
        for ac, cnt in access_counts.items()
    ]

    # Shortage detail table (centre x commodity)
    shortage_details: list[dict[str, Any]] = []
    all_keys = sorted(set(outcome.shortage_days) | set(outcome.leftover_mt))
    for cid, commodity in all_keys:
        s_d = outcome.shortage_days.get((cid, commodity), 0.0)
        m_s = outcome.max_shortage_mt.get((cid, commodity), 0.0)
        l_o = outcome.leftover_mt.get((cid, commodity), 0.0)
        if s_d > 0 or l_o > 0:
            c_obj = by_id[cid]
            shortage_details.append({
                "centre_id": cid,
                "centre_name": c_obj.name,
                "circle": c_obj.circle,
                "access_class": c_obj.access_class,
                "commodity": commodity,
                "shortage_days": round(s_d, 2),
                "max_shortage_mt": round(m_s, 3),
                "leftover_mt": round(l_o, 3),
            })
    shortage_details.sort(key=lambda r: (-r["shortage_days"], -r["max_shortage_mt"], r["centre_id"]))

    # Data-driven alerts
    alerts: list[dict[str, Any]] = []
    short_centres = [r for r in centre_rows if r["shortage_days"] > 0]
    if short_centres:
        max_sd = max(r["shortage_days"] for r in short_centres)
        alerts.append({
            "severity": "danger",
            "title": f"{len(short_centres)} of {len(centre_rows)} centres have shortage days",
            "detail": f"Highest centre shortage sum is {max_sd:.1f} commodity-days ({short_centres[0]['name']}).",
            "centres": [r["name"] for r in short_centres[:5]],
        })

    stranded_centres = [r for r in centre_rows if r["stranded_mt"] > eng_plan.ZERO_THRESHOLD]
    if stranded_centres:
        total_stranded = sum(r["stranded_mt"] for r in stranded_centres)
        alerts.append({
            "severity": "warning",
            "title": f"Stranded stock in transit ({total_stranded:.1f} MT across {len(stranded_centres)} centres)",
            "detail": f"Dispatched before closure week {closure_week}, but travel time placed arrival on or after {winter.closure_start.isoformat()}.",
            "centres": [r["name"] for r in stranded_centres[:5]],
        })

    storage_limited = [r for r in centre_rows if r["storage_constrained"]]
    if storage_limited:
        alerts.append({
            "severity": "warning",
            "title": f"Storage capacity constrains target at {len(storage_limited)} centres",
            "detail": "Planned 3-month × multiplier target exceeds local depot storage capacity.",
            "centres": [r["name"] for r in storage_limited[:5]],
        })

    walkin_short = [r for r in centre_rows if r["access_weight"] > 1.0 and r["shortage_days"] > 0]
    if walkin_short:
        alerts.append({
            "severity": "danger",
            "title": f"High-priority remote centres short ({len(walkin_short)} centres with access weight > 1)",
            "detail": "Track and walk-in settlements carry higher shortage penalties and 1–2 week transit lead times.",
            "centres": [r["name"] for r in walkin_short[:5]],
        })

    delivery_rate = (outcome.delivered_mt / outcome.total_target_mt * 100.0) if outcome.total_target_mt > 0 else 0.0
    total_storage_mt = sum(c.storage_capacity_mt for c in sorted_centres)
    total_storage_gap_mt = sum(r["storage_gap_mt"] for r in centre_rows)

    return {
        "kpis": {
            "total_target_mt": round(outcome.total_target_mt, 2),
            "delivered_mt": round(outcome.delivered_mt, 2),
            "undelivered_mt": round(outcome.undelivered_mt, 2),
            "delivery_rate_pct": round(delivery_rate, 1),
            "centres_short": len(outcome.centres_short()),
            "total_centres": len(sorted_centres),
            "total_shortage_days": round(outcome.total_shortage_days(), 2),
            "total_storage_mt": round(total_storage_mt, 2),
            "total_storage_gap_mt": round(total_storage_gap_mt, 2),
            "storage_constrained_count": len(storage_limited),
            "score_total": round(total_score, 2),
            "transport_cost": round(outcome.transport_cost, 2),
            "weeks_isolated": weeks_isolated,
            "closure_week": closure_week,
            "post_window_arrivals_mt": round(post_window_arrivals, 2),
        },
        "breakdown": {k: round(v, 2) for k, v in bd.items()},
        "centre_rows": centre_rows,
        "alerts": alerts,
        "charts": {
            "by_commodity": commodity_summary,
            "shortage_by_circle": circle_shortages,
            "access_mix": access_mix,
        },
        "weekly_timeline": weekly_timeline,
        "shortage_details": shortage_details,
    }


class EngineState:
    def __init__(self) -> None:
        try:
            self.centres = eng_load.load_centres()
            self.centres_is_demo = False
        except Exception:
            self.centres = eng_fixtures.make_centres(40, seed=11)
            self.centres_is_demo = True

        self.assumptions: dict[str, Any] = _default_assumptions()

        try:
            all_w = eng_load.load_winters()
            # Sort by duration and pick 24 evenly spaced representative winters for UI dropdowns
            sorted_w = sorted(all_w, key=lambda w: (w.duration_days, w.closure_start))
            step = max(1, len(sorted_w) // 24)
            self.winters = sorted_w[::step][:24]
            self.all_winters_count = len(all_w)
            self.winters_is_demo = False
            # Default to median duration winter
            self.active_winter_id = self.winters[len(self.winters) // 2].scenario_id
        except Exception:
            self.winters = eng_fixtures.make_winters(20, seed=7)
            self.all_winters_count = len(self.winters)
            self.winters_is_demo = True
            self.active_winter_id = self.winters[0].scenario_id

        self.active_plan: Plan = eng_plan.even_spread_plan(self.assumptions["safety_multiplier"])
        self.active_plan_name: str = "Even spread (16 weeks)"
        self.active_week_capacity_mt: float | None = None
        self.fleet_spec: dict[str, dict[str, Any]] = {
            k: dict(v) for k, v in opt_svc.DEFAULT_FLEET_SPEC.items()
        }
        self.latest_optimization: dict[str, Any] | None = None
        self.confirmed_dispatch: dict[str, Any] | None = None
        self.latest_replan: dict[str, Any] | None = None
        self._cache: dict[tuple[Any, ...], Any] = {}
        self.last_run_at: str = _iso_now()
        self.latest_result: dict[str, Any] | None = None
        self.run_dashboard()

    def get_winter(self, scenario_id: int | None = None) -> Winter:
        sid = self.active_winter_id if scenario_id is None else scenario_id
        for w in self.winters:
            if w.scenario_id == sid:
                return w
        return self.winters[0]

    def run_dashboard(self, scenario_id: int | None = None, plan: Plan | None = None,
                      plan_name: str | None = None, week_capacity_mt: float | None = None) -> dict[str, Any]:
        if scenario_id is not None:
            self.active_winter_id = scenario_id
        if plan is not None:
            self.active_plan = plan
        if plan_name is not None:
            self.active_plan_name = plan_name
        if week_capacity_mt is not None:
            self.active_week_capacity_mt = week_capacity_mt

        winter = self.get_winter()
        demand = _compute_monthly_demand(self.centres, self.assumptions)
        weights = eng_plan.build_access_weights(self.centres)
        sim_data = _trace_simulation(self.active_plan, winter, self.centres, demand, weights, self.active_week_capacity_mt)
        self.last_run_at = _iso_now()
        self.latest_result = {
            "season_label": "2026–27",
            "is_demo": self.centres_is_demo or self.winters_is_demo,
            "centres_is_demo": self.centres_is_demo,
            "winters_is_demo": self.winters_is_demo,
            "last_run_at": self.last_run_at,
            "active_winter": _winter_to_dict(winter, self.winters_is_demo),
            "active_plan": _plan_to_dict(self.active_plan, self.active_plan_name, self.active_week_capacity_mt),
            **sim_data,
        }
        return self.latest_result

    def get_demand_payload(self) -> dict[str, Any]:
        raw_dicts = [_centre_to_dict(c) for c in self.centres]
        validation = _validate_centres(raw_dicts)
        demand_table = _compute_monthly_demand(self.centres, self.assumptions)
        mult = float(self.assumptions["safety_multiplier"])
        p_months = float(self.assumptions["planning_months"])

        rows: list[dict[str, Any]] = []
        by_commodity = {k: 0.0 for k in COMMODITIES}
        by_circle: dict[str, float] = {}

        for c in sorted(self.centres, key=lambda x: x.centre_id):
            cid = c.centre_id
            monthly = {k: round(demand_table[(cid, k)], 4) for k in COMMODITIES}
            monthly_total = sum(demand_table[(cid, k)] for k in COMMODITIES)
            target_total = monthly_total * p_months * mult
            for k in COMMODITIES:
                by_commodity[k] += demand_table[(cid, k)]
            by_circle[c.circle] = by_circle.get(c.circle, 0.0) + monthly_total

            rows.append({
                **_centre_to_dict(c),
                "monthly": monthly,
                "monthly_total_mt": round(monthly_total, 4),
                "target_total_mt": round(target_total, 2),
                "storage_gap_mt": round(target_total - c.storage_capacity_mt, 2),
                "exceeds_storage": target_total > c.storage_capacity_mt + eng_plan.ZERO_THRESHOLD,
            })

        return {
            "is_demo": self.centres_is_demo,
            "season_label": "2026–27",
            "centres": rows,
            "fixed_entitlements": _fixed_entitlements(),
            "assumptions": self.assumptions,
            "validation": validation,
            "summary": {
                "total_centres": len(rows),
                "total_population": sum(r["population"] for r in rows),
                "total_households": sum(r["households"] for r in rows),
                "total_monthly_mt": round(sum(by_commodity.values()), 2),
                "total_target_mt": round(sum(r["target_total_mt"] for r in rows), 2),
                "total_storage_mt": round(sum(r["storage_capacity_mt"] for r in rows), 2),
                "storage_constrained_count": sum(1 for r in rows if r["exceeds_storage"]),
            },
            "charts": {
                "by_commodity": [
                    {"commodity": k, "monthly_mt": round(by_commodity[k], 2), "target_mt": round(by_commodity[k] * p_months * mult, 2)}
                    for k in COMMODITIES
                ],
                "by_circle": [
                    {"circle": circ, "monthly_mt": round(val, 2), "target_mt": round(val * p_months * mult, 2)}
                    for circ, val in sorted(by_circle.items(), key=lambda x: -x[1])
                ],
                "target_vs_storage": [
                    {
                        "centre_id": r["centre_id"],
                        "name": r["name"],
                        "target_mt": r["target_total_mt"],
                        "storage_mt": r["storage_capacity_mt"],
                        "exceeds": r["exceeds_storage"],
                    }
                    for r in sorted(rows, key=lambda x: -x["target_total_mt"])[:15]
                ],
            },
        }


STATE = EngineState()


def handle_request(req: dict[str, Any]) -> dict[str, Any]:
    action = req.get("action")
    payload = req.get("payload") or {}

    if action == "health":
        return {"status": "ok", "centres": len(STATE.centres), "winters": len(STATE.winters)}

    if action == "get_dashboard":
        if STATE.latest_result is None:
            return STATE.run_dashboard()
        return STATE.latest_result

    if action == "run_dashboard":
        scenario_id = payload.get("scenario_id")
        plan_obj = None
        plan_name = None
        week_cap = payload.get("week_capacity_mt")
        if "plan" in payload and payload["plan"] is not None:
            plan_obj, parsed_cap, plan_name = _dict_to_plan(payload["plan"])
            if not eng_plan.is_legal(plan_obj):
                raise ValueError("Plan failed engine.plan.is_legal validation.")
            if week_cap is None:
                week_cap = parsed_cap
        return STATE.run_dashboard(
            scenario_id=int(scenario_id) if scenario_id is not None else None,
            plan=plan_obj,
            plan_name=plan_name,
            week_capacity_mt=None if week_cap is None else float(week_cap),
        )

    if action == "get_demand":
        return STATE.get_demand_payload()

    if action == "update_assumptions":
        a = dict(STATE.assumptions)
        for key in (
            "kg_fodder_per_household_month",
            "default_fodder_circle_multiplier",
            "kg_medicine_per_1000_pop_month",
            "planning_months",
            "days_per_month",
            "planning_weeks",
            "safety_multiplier",
        ):
            if key in payload and payload[key] is not None:
                val = float(payload[key])
                if val <= 0 or not math.isfinite(val):
                    raise ValueError(f"{key} must be positive and finite.")
                a[key] = int(val) if key == "planning_weeks" else val

        if not (eng_plan.MIN_SAFETY_MULTIPLIER <= a["safety_multiplier"] <= eng_plan.MAX_SAFETY_MULTIPLIER):
            raise ValueError(
                f"safety_multiplier must be between {eng_plan.MIN_SAFETY_MULTIPLIER} and {eng_plan.MAX_SAFETY_MULTIPLIER}."
            )
        if "fodder_circle_multiplier" in payload and isinstance(payload["fodder_circle_multiplier"], dict):
            mults = {}
            for k, v in payload["fodder_circle_multiplier"].items():
                fv = float(v)
                if fv < 0 or not math.isfinite(fv):
                    raise ValueError(f"Circle multiplier for {k} must be non-negative.")
                mults[str(k)] = fv
            a["fodder_circle_multiplier"] = mults

        STATE.assumptions = a
        STATE.active_plan = Plan(
            weekly_fractions=STATE.active_plan.weekly_fractions,
            access_priority=STATE.active_plan.access_priority,
            safety_multiplier=float(a["safety_multiplier"]),
            commodity_order=STATE.active_plan.commodity_order,
        )
        STATE.run_dashboard()
        return STATE.get_demand_payload()

    if action == "update_centre":
        centre_data = payload.get("centre")
        if not isinstance(centre_data, dict):
            raise ValueError("Missing centre payload.")
        updated = _dict_to_centre(centre_data)
        if updated.access_class not in eng_simulate.TRAVEL_WEEKS:
            raise ValueError(f"Invalid access_class: {updated.access_class}")
        idx = next((i for i, c in enumerate(STATE.centres) if c.centre_id == updated.centre_id), None)
        if idx is None:
            STATE.centres.append(updated)
        else:
            STATE.centres[idx] = updated
        STATE.centres_is_demo = False
        STATE.run_dashboard()
        return STATE.get_demand_payload()

    if action == "import_centres_csv":
        csv_text = str(payload.get("csv", ""))
        if not csv_text.strip():
            raise ValueError("CSV content is empty.")
        reader = csv.DictReader(io.StringIO(csv_text))
        rows = list(reader)
        if not rows:
            raise ValueError("CSV contains no data rows.")
        validation = _validate_centres(rows)
        errors = [m for m in validation if m["severity"] == "error"]
        if errors:
            raise ValueError("; ".join(e["message"] for e in errors[:5]))
        STATE.centres = [_dict_to_centre(r) for r in rows]
        STATE.centres_is_demo = bool(payload.get("is_demo", False))
        STATE.run_dashboard()
        return STATE.get_demand_payload()

    if action == "export_centres_csv":
        output = io.StringIO()
        fieldnames = [
            "centre_id", "name", "district", "circle", "lat", "lon", "altitude_m",
            "souls_phh", "cards_aay", "souls_npnh", "households", "road_distance_km",
            "walk_hours", "access_class", "storage_capacity_mt", "depot",
        ]
        writer = csv.DictWriter(output, fieldnames=fieldnames)
        writer.writeheader()
        for c in sorted(STATE.centres, key=lambda x: x.centre_id):
            row = asdict(c)
            writer.writerow({k: row[k] for k in fieldnames})
        return {"csv": output.getvalue()}

    if action == "reset_centres":
        STATE.centres = eng_fixtures.make_centres(40, seed=11)
        STATE.centres_is_demo = True
        STATE.assumptions = _default_assumptions()
        STATE.run_dashboard()
        return STATE.get_demand_payload()

    if action == "get_scenarios":
        flat = eng_plan.flat_six_month_plan()
        even = eng_plan.even_spread_plan(float(STATE.assumptions["safety_multiplier"]))
        return {
            "is_demo": STATE.winters_is_demo,
            "winters": [_winter_to_dict(w, STATE.winters_is_demo) for w in STATE.winters],
            "active_winter_id": STATE.active_winter_id,
            "preset_plans": [
                _plan_to_dict(even, "Even spread (16 weeks)"),
                _plan_to_dict(flat, "Flat 8-week baseline (2.0x)"),
            ],
            "active_plan": _plan_to_dict(STATE.active_plan, STATE.active_plan_name, STATE.active_week_capacity_mt),
            "commodities": list(COMMODITIES),
        }

    if action == "upsert_winter":
        w_data = payload.get("winter") or {}
        c_start = _parse_date(str(w_data["closure_start"]))
        duration = int(w_data["duration_days"])
        if duration < 1 or duration > 365:
            raise ValueError("duration_days must be between 1 and 365.")
        weight = float(w_data.get("weight", 1.0 / max(1, len(STATE.winters))))
        sid = w_data.get("scenario_id")
        if sid is None or sid == "":
            sid = max((w.scenario_id for w in STATE.winters), default=-1) + 1
        else:
            sid = int(sid)
        new_w = Winter(
            scenario_id=sid,
            closure_start=c_start,
            closure_end=c_start + timedelta(days=duration),
            duration_days=duration,
            weight=weight,
        )
        idx = next((i for i, w in enumerate(STATE.winters) if w.scenario_id == sid), None)
        if idx is None:
            STATE.winters.append(new_w)
        else:
            STATE.winters[idx] = new_w
        STATE.winters_is_demo = False
        return {
            "winter": _winter_to_dict(new_w, STATE.winters_is_demo),
            "winters": [_winter_to_dict(w, STATE.winters_is_demo) for w in STATE.winters],
        }

    if action == "reset_winters":
        STATE.winters = eng_fixtures.make_winters(20, seed=7)
        STATE.winters_is_demo = True
        STATE.active_winter_id = STATE.winters[0].scenario_id
        return {
            "winters": [_winter_to_dict(w, True) for w in STATE.winters],
            "active_winter_id": STATE.active_winter_id,
        }

    if action == "simulate_scenario":
        w_payload = payload.get("winter")
        if isinstance(w_payload, dict) and "closure_start" in w_payload:
            c_start = _parse_date(str(w_payload["closure_start"]))
            duration = int(w_payload["duration_days"])
            winter = Winter(
                scenario_id=int(w_payload.get("scenario_id", 0)),
                closure_start=c_start,
                closure_end=c_start + timedelta(days=duration),
                duration_days=duration,
                weight=float(w_payload.get("weight", 1.0)),
            )
        else:
            sid = payload.get("scenario_id")
            winter = STATE.get_winter(int(sid) if sid is not None else None)

        plan_dict = payload.get("plan")
        if not isinstance(plan_dict, dict):
            raise ValueError("Missing plan payload.")
        plan_obj, week_cap, plan_name = _dict_to_plan(plan_dict)
        legal = eng_plan.is_legal(plan_obj)
        if not legal:
            raise ValueError(
                "Plan violates engine.plan.is_legal: fractions must have length 16, be >= 0 with sum <= 1.0; "
                "access_priority in [0,1]; safety_multiplier in [0.5, 3.0]; 5 unique commodities."
            )

        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        sim_data = _trace_simulation(plan_obj, winter, STATE.centres, demand, weights, week_cap)
        result = {
            "winter": _winter_to_dict(winter, STATE.winters_is_demo),
            "plan": _plan_to_dict(plan_obj, plan_name, week_cap),
            **sim_data,
        }
        if payload.get("save_as_active"):
            STATE.run_dashboard(
                scenario_id=winter.scenario_id if any(w.scenario_id == winter.scenario_id for w in STATE.winters) else None,
                plan=plan_obj,
                plan_name=plan_name,
                week_capacity_mt=week_cap,
            )
        return result

    if action == "compare_plans":
        w_payload = payload.get("winter")
        if isinstance(w_payload, dict) and "closure_start" in w_payload:
            c_start = _parse_date(str(w_payload["closure_start"]))
            duration = int(w_payload["duration_days"])
            winter = Winter(
                scenario_id=int(w_payload.get("scenario_id", 0)),
                closure_start=c_start,
                closure_end=c_start + timedelta(days=duration),
                duration_days=duration,
                weight=float(w_payload.get("weight", 1.0)),
            )
        else:
            sid = payload.get("scenario_id")
            winter = STATE.get_winter(int(sid) if sid is not None else None)

        plan_a, cap_a, name_a = _dict_to_plan(payload["plan_a"])
        plan_b, cap_b, name_b = _dict_to_plan(payload["plan_b"])
        if not eng_plan.is_legal(plan_a):
            raise ValueError(f"Plan A ({name_a}) is not legal.")
        if not eng_plan.is_legal(plan_b):
            raise ValueError(f"Plan B ({name_b}) is not legal.")

        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        res_a = _trace_simulation(plan_a, winter, STATE.centres, demand, weights, cap_a)
        res_b = _trace_simulation(plan_b, winter, STATE.centres, demand, weights, cap_b)
        return {
            "winter": _winter_to_dict(winter, STATE.winters_is_demo),
            "plan_a": {"plan": _plan_to_dict(plan_a, name_a, cap_a), **res_a},
            "plan_b": {"plan": _plan_to_dict(plan_b, name_b, cap_b), **res_b},
        }

    if action == "optimize_inventory":
        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        opt_payload = dict(payload)
        if payload.get("include_active_plan", True):
            n_winters = max(1, min(60, int(payload.get("n_winters", 20))))
            winter_seed = int(payload.get("winter_seed", 7))
            winters = eng_fixtures.make_winters(n_winters, seed=winter_seed)
            opt_payload["active_plan_eval"] = opt_svc.evaluate_plan_monte_carlo(
                f"Submitted: {STATE.active_plan_name}",
                STATE.active_plan,
                winters,
                STATE.centres,
                demand,
                weights,
                "active",
                "active",
                include_details=False,
            )
        result = opt_svc.run_inventory_optimization(STATE.centres, demand, weights, opt_payload)
        STATE.latest_optimization = result
        return {
            "is_demo": STATE.centres_is_demo or STATE.winters_is_demo,
            "active_plan": _plan_to_dict(STATE.active_plan, STATE.active_plan_name, STATE.active_week_capacity_mt),
            **result,
        }

    if action == "select_plan":
        plan_dict = payload.get("plan")
        if not isinstance(plan_dict, dict):
            raise ValueError("Missing plan payload.")
        plan_obj, week_cap, plan_name = _dict_to_plan(plan_dict)
        if not eng_plan.is_legal(plan_obj):
            raise ValueError("Selected plan failed engine.plan.is_legal validation.")
        STATE.run_dashboard(plan=plan_obj, plan_name=plan_name, week_capacity_mt=week_cap)
        return {
            "active_plan": _plan_to_dict(STATE.active_plan, STATE.active_plan_name, STATE.active_week_capacity_mt),
            "dashboard_kpis": STATE.latest_result["kpis"] if STATE.latest_result else None,
        }

    if action in ("get_dispatch", "run_dispatch"):
        sid = payload.get("scenario_id")
        winter = STATE.get_winter(int(sid) if sid is not None else None)
        if "fleet" in payload and isinstance(payload["fleet"], dict):
            for ac in ("road", "track", "walk_in"):
                if ac in payload["fleet"] and isinstance(payload["fleet"][ac], dict):
                    merged = {**STATE.fleet_spec[ac], **payload["fleet"][ac]}
                    merged["capacity_mt"] = max(0.05, float(merged["capacity_mt"]))
                    merged["available_vehicles"] = max(1, int(float(merged["available_vehicles"])))
                    STATE.fleet_spec[ac] = merged

        plan_obj = STATE.active_plan
        plan_name = STATE.active_plan_name
        week_cap = STATE.active_week_capacity_mt
        if "plan" in payload and isinstance(payload["plan"], dict):
            plan_obj, week_cap, plan_name = _dict_to_plan(payload["plan"])
            if not eng_plan.is_legal(plan_obj):
                raise ValueError("Plan failed engine.plan.is_legal validation.")

        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        dispatch_data = opt_svc.build_dispatch_plan(
            plan_obj, plan_name, winter, STATE.centres, demand, weights, week_cap, STATE.fleet_spec
        )
        return {
            "is_demo": STATE.centres_is_demo or STATE.winters_is_demo,
            "winters": [_winter_to_dict(w, STATE.winters_is_demo) for w in STATE.winters],
            "confirmed": STATE.confirmed_dispatch is not None,
            "confirmed_at": STATE.confirmed_dispatch.get("confirmed_at") if STATE.confirmed_dispatch else None,
            **dispatch_data,
        }

    if action == "confirm_dispatch":
        sid = payload.get("scenario_id")
        winter = STATE.get_winter(int(sid) if sid is not None else None)
        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        dispatch_data = opt_svc.build_dispatch_plan(
            STATE.active_plan, STATE.active_plan_name, winter, STATE.centres, demand, weights,
            STATE.active_week_capacity_mt, STATE.fleet_spec,
        )
        STATE.confirmed_dispatch = {
            "confirmed_at": _iso_now(),
            "scenario_id": winter.scenario_id,
            "plan_name": STATE.active_plan_name,
            **dispatch_data,
        }
        return {
            "confirmed": True,
            "confirmed_at": STATE.confirmed_dispatch["confirmed_at"],
            "summary": dispatch_data["summary"],
        }

    if action == "get_final_plan":
        sid = payload.get("scenario_id")
        if sid is None and STATE.confirmed_dispatch is not None:
            sid = STATE.confirmed_dispatch.get("scenario_id")
        winter = STATE.get_winter(int(sid) if sid is not None else None)
        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        return opt_svc.build_final_action_plan(
            STATE.active_plan,
            STATE.active_plan_name,
            winter,
            STATE.centres,
            demand,
            weights,
            STATE.active_week_capacity_mt,
            STATE.fleet_spec,
            is_demo=STATE.centres_is_demo or STATE.winters_is_demo,
            confirmed=STATE.confirmed_dispatch is not None,
            confirmed_at=STATE.confirmed_dispatch.get("confirmed_at") if STATE.confirmed_dispatch else None,
        )

    if action == "export_final_plan_csv":
        kind = str(payload.get("kind", "weekly"))
        sid = payload.get("scenario_id")
        if sid is None and STATE.confirmed_dispatch is not None:
            sid = STATE.confirmed_dispatch.get("scenario_id")
        winter = STATE.get_winter(int(sid) if sid is not None else None)
        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        final_data = opt_svc.build_final_action_plan(
            STATE.active_plan,
            STATE.active_plan_name,
            winter,
            STATE.centres,
            demand,
            weights,
            STATE.active_week_capacity_mt,
            STATE.fleet_spec,
            is_demo=STATE.centres_is_demo or STATE.winters_is_demo,
            confirmed=STATE.confirmed_dispatch is not None,
            confirmed_at=STATE.confirmed_dispatch.get("confirmed_at") if STATE.confirmed_dispatch else None,
        )
        return {"csv": opt_svc.export_final_plan_csv(final_data, kind)}

    if action == "get_village_allocation":
        sid = payload.get("scenario_id")
        winter = STATE.get_winter(int(sid) if sid is not None else None)
        cache_key = (
            "village_allocation",
            winter.scenario_id,
            winter.closure_start.isoformat(),
            winter.duration_days,
            STATE.active_plan_name,
            STATE.active_plan.safety_multiplier,
            STATE.active_plan.access_priority,
            tuple(STATE.active_plan.commodity_order),
            tuple(STATE.active_plan.weekly_fractions),
            len(STATE.centres),
            STATE.last_run_at,
        )
        if cache_key in STATE._cache:
            return STATE._cache[cache_key]
        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        res = opt_svc.build_village_allocations(
            STATE.active_plan,
            STATE.active_plan_name,
            winter,
            STATE.centres,
            demand,
            weights,
            STATE.active_week_capacity_mt,
            STATE.fleet_spec,
        )
        STATE._cache[cache_key] = res
        return res

    if action == "get_storage_analysis":
        cache_key = (
            "storage_analysis",
            STATE.active_plan.safety_multiplier,
            tuple(STATE.active_plan.commodity_order),
            len(STATE.centres),
            STATE.last_run_at,
        )
        if cache_key in STATE._cache:
            return STATE._cache[cache_key]
        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        res = opt_svc.build_storage_analysis(STATE.active_plan, STATE.centres, demand)
        STATE._cache[cache_key] = res
        return res

    if action == "export_consignments_csv":
        sid = payload.get("scenario_id")
        winter = STATE.get_winter(int(sid) if sid is not None else None)
        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        dispatch_data = opt_svc.build_dispatch_plan(
            STATE.active_plan,
            STATE.active_plan_name,
            winter,
            STATE.centres,
            demand,
            weights,
            STATE.active_week_capacity_mt,
            STATE.fleet_spec,
        )
        return {"csv": opt_svc.export_consignments_csv(dispatch_data)}

    if action == "get_replan_preview":
        sid = payload.get("scenario_id")
        winter = STATE.get_winter(int(sid) if sid is not None else None)
        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        return opt_svc.build_replan_preview(
            STATE.active_plan,
            STATE.active_plan_name,
            winter,
            STATE.centres,
            demand,
            weights,
            as_of_week=int(payload.get("as_of_week", 8)),
            revised_closure_date=payload.get("revised_closure_date"),
            revised_duration_days=payload.get("revised_duration_days"),
        )

    if action == "run_midseason_replan":
        sid = payload.get("scenario_id")
        winter = STATE.get_winter(int(sid) if sid is not None else None)
        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        res = opt_svc.run_midseason_replan(
            STATE.active_plan,
            STATE.active_plan_name,
            winter,
            STATE.centres,
            demand,
            weights,
            as_of_week=int(payload.get("as_of_week", 8)),
            revised_closure_date=payload.get("revised_closure_date"),
            revised_duration_days=payload.get("revised_duration_days"),
            objective=str(payload.get("objective", "cvar")),
            inventory_overrides=payload.get("inventory_overrides"),
            csv_text=payload.get("csv_text"),
        )
        STATE.latest_replan = res
        return res

    if action == "get_historical_validation":
        cache_key = (
            "historical_validation",
            STATE.active_plan_name,
            STATE.active_plan.safety_multiplier,
            STATE.active_plan.access_priority,
            tuple(STATE.active_plan.commodity_order),
            tuple(STATE.active_plan.weekly_fractions),
            len(STATE.centres),
            STATE.last_run_at,
        )
        if cache_key in STATE._cache:
            return STATE._cache[cache_key]
        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)
        res = opt_svc.build_historical_validation(
            STATE.centres,
            demand,
            weights,
            STATE.active_plan,
            STATE.active_plan_name,
        )
        STATE._cache[cache_key] = res
        return res

    if action == "get_data_assumptions":
        cache_key = ("data_assumptions", len(STATE.centres), STATE.last_run_at, str(STATE.assumptions))
        if cache_key in STATE._cache:
            return STATE._cache[cache_key]
        base = STATE.get_demand_payload()
        meta = opt_svc.build_data_assumptions_metadata()
        base.update(meta)
        STATE._cache[cache_key] = base
        return base

    if action in ("get_report_data", "export_report_csv"):
        report_type = str(payload.get("report_type") or "winter-readiness")
        sid = payload.get("scenario_id")
        winter = STATE.get_winter(int(sid) if sid is not None else None)
        demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        weights = eng_plan.build_access_weights(STATE.centres)

        if report_type == "winter-readiness":
            report_payload = STATE.run_dashboard(winter.scenario_id)
        elif report_type == "plan-comparison":
            report_payload = STATE.latest_optimization or opt_svc.run_inventory_optimization(
                STATE.centres,
                demand,
                weights,
                {
                    "n_winters": 10,
                    "winter_seed": 7,
                    "search_mode": "grid",
                    "patterns": ["even_16_weeks", "front_loaded"],
                    "safety_values": [1.5],
                    "priority_values": [0.0, 0.5],
                    "order_mode": "default",
                },
            )
        elif report_type == "village-allocation":
            report_payload = opt_svc.build_village_allocations(
                STATE.active_plan, STATE.active_plan_name, winter, STATE.centres, demand, weights,
                STATE.active_week_capacity_mt, STATE.fleet_spec,
            )
        elif report_type == "dispatch-schedule":
            report_payload = opt_svc.build_dispatch_plan(
                STATE.active_plan, STATE.active_plan_name, winter, STATE.centres, demand, weights,
                STATE.active_week_capacity_mt, STATE.fleet_spec,
            )
        elif report_type == "storage-analysis":
            report_payload = opt_svc.build_storage_analysis(STATE.active_plan, STATE.centres, demand)
        elif report_type == "historical-validation":
            report_payload = opt_svc.build_historical_validation(
                STATE.centres, demand, weights, STATE.active_plan, STATE.active_plan_name,
            )
        elif report_type == "replanning":
            report_payload = STATE.latest_replan or opt_svc.build_replan_preview(
                STATE.active_plan, STATE.active_plan_name, winter, STATE.centres, demand, weights,
            )
        else:
            raise ValueError(f"Unsupported report type: {report_type}")

        if action == "export_report_csv":
            return {"csv": opt_svc.export_report_csv(report_type, report_payload)}
        return {
            "report_type": report_type,
            "generated_at": _iso_now(),
            "season_id": winter.scenario_id,
            "plan_name": STATE.active_plan_name,
            "data": report_payload,
        }

    if action == "what_if_simulate":
        sid = payload.get("scenario_id")
        base_winter = STATE.get_winter(int(sid) if sid is not None else None)
        base_demand = _compute_monthly_demand(STATE.centres, STATE.assumptions)
        base_weights = eng_plan.build_access_weights(STATE.centres)
        base_plan = STATE.active_plan
        base_week_cap = STATE.active_week_capacity_mt
        base_fleet = {k: dict(v) for k, v in STATE.fleet_spec.items()}

        base_sim = _trace_simulation(base_plan, base_winter, STATE.centres, base_demand, base_weights, base_week_cap)
        base_disp = opt_svc.build_dispatch_plan(
            base_plan, STATE.active_plan_name, base_winter, STATE.centres, base_demand, base_weights, base_week_cap, base_fleet
        )

        # Build temporary hypothetical copies (never mutate STATE)
        hyp_centres = list(STATE.centres)
        hyp_demand = dict(base_demand)
        hyp_winter = base_winter
        hyp_fleet = {k: dict(v) for k, v in base_fleet.items()}
        hyp_week_cap = base_week_cap
        applied_changes: list[str] = []
        limitations: list[str] = []

        demand_mult = float(payload.get("demand_multiplier", 1.0))
        if abs(demand_mult - 1.0) > 1e-6:
            if demand_mult <= 0 or demand_mult > 5.0:
                raise ValueError("demand_multiplier must be between 0.1 and 5.0.")
            hyp_demand = {k: v * demand_mult for k, v in hyp_demand.items()}
            applied_changes.append(f"demand_multiplier={demand_mult:.2f}x")

        storage_mult = float(payload.get("storage_multiplier", 1.0))
        storage_add = float(payload.get("storage_add_mt", 0.0))
        if abs(storage_mult - 1.0) > 1e-6 or abs(storage_add) > 1e-6:
            if storage_mult <= 0 or storage_mult > 10.0:
                raise ValueError("storage_multiplier must be between 0.1 and 10.0.")
            hyp_centres = [
                Centre(
                    c.centre_id, c.name, c.district, c.circle, c.lat, c.lon, c.altitude_m,
                    c.souls_phh, c.cards_aay, c.souls_npnh, c.households, c.road_distance_km,
                    c.walk_hours, c.access_class, max(0.0, c.storage_capacity_mt * storage_mult + storage_add), c.depot,
                )
                for c in hyp_centres
            ]
            applied_changes.append(f"storage_multiplier={storage_mult:.2f}x, add={storage_add:.1f} MT")

        # Transport capacity / fleet adjustment
        cap_mult = float(payload.get("transport_capacity_multiplier", 1.0))
        truck_delta = int(payload.get("truck_count_delta", 0))
        if truck_delta != 0:
            old_trucks = int(hyp_fleet["road"]["available_vehicles"])
            new_trucks = max(1, old_trucks + truck_delta)
            hyp_fleet["road"]["available_vehicles"] = new_trucks
            if abs(cap_mult - 1.0) <= 1e-6 and old_trucks > 0:
                cap_mult = new_trucks / old_trucks
            applied_changes.append(f"road_vehicles={old_trucks}->{new_trucks}")

        if abs(cap_mult - 1.0) > 1e-6:
            if cap_mult <= 0 or cap_mult > 10.0:
                raise ValueError("transport_capacity_multiplier must be between 0.1 and 10.0.")
            if truck_delta == 0:
                for ac in ("road", "track", "walk_in"):
                    hyp_fleet[ac]["available_vehicles"] = max(1, round(hyp_fleet[ac]["available_vehicles"] * cap_mult))
            base_cap_eff = base_sim["kpis"]["total_target_mt"] / eng_simulate.DEFAULT_CAPACITY_DIVISOR if base_week_cap is None else base_week_cap
            hyp_week_cap = max(1.0, base_cap_eff * cap_mult)
            applied_changes.append(f"week_capacity_mt={hyp_week_cap:.1f} ({cap_mult:.2f}x)")

        # Plan overrides
        safety_mult = float(payload.get("safety_multiplier", base_plan.safety_multiplier))
        if safety_mult < eng_plan.MIN_SAFETY_MULTIPLIER or safety_mult > eng_plan.MAX_SAFETY_MULTIPLIER:
            limitations.append(
                f"safety_multiplier clamped from {safety_mult:.2f} to legal bounds [{eng_plan.MIN_SAFETY_MULTIPLIER}, {eng_plan.MAX_SAFETY_MULTIPLIER}]."
            )
            safety_mult = max(eng_plan.MIN_SAFETY_MULTIPLIER, min(eng_plan.MAX_SAFETY_MULTIPLIER, safety_mult))
        if abs(safety_mult - base_plan.safety_multiplier) > 1e-6:
            applied_changes.append(f"safety_multiplier={safety_mult:.2f}x")

        access_pri = float(payload.get("access_priority", base_plan.access_priority))
        access_pri = max(0.0, min(1.0, access_pri))
        if abs(access_pri - base_plan.access_priority) > 1e-6:
            applied_changes.append(f"access_priority={access_pri:.2f}")

        comm_order = tuple(base_plan.commodity_order)
        top_comm = payload.get("prioritize_commodity")
        if top_comm and top_comm in COMMODITIES:
            comm_order = (top_comm,) + tuple(k for k in base_plan.commodity_order if k != top_comm)
            applied_changes.append(f"prioritize_commodity={top_comm}")

        dur_mult = float(payload.get("duration_multiplier", 1.0))
        dur_days = payload.get("duration_days")
        if dur_days is not None or abs(dur_mult - 1.0) > 1e-6:
            new_dur = int(dur_days) if dur_days is not None else round(base_winter.duration_days * dur_mult)
            new_dur = max(1, min(365, new_dur))
            hyp_winter = Winter(
                base_winter.scenario_id,
                base_winter.closure_start,
                base_winter.closure_start + timedelta(days=new_dur),
                new_dur,
                base_winter.weight,
            )
            applied_changes.append(f"duration_days={base_winter.duration_days}->{new_dur}")

        hyp_plan = Plan(base_plan.weekly_fractions, access_pri, safety_mult, comm_order)
        if not eng_plan.is_legal(hyp_plan):
            raise ValueError("Hypothetical plan failed engine.plan.is_legal check.")

        hyp_sim = _trace_simulation(hyp_plan, hyp_winter, hyp_centres, hyp_demand, base_weights, hyp_week_cap)
        hyp_disp = opt_svc.build_dispatch_plan(
            hyp_plan, f"{STATE.active_plan_name} (What-If)", hyp_winter, hyp_centres, hyp_demand, base_weights, hyp_week_cap, hyp_fleet
        )

        bk = base_sim["kpis"]
        hk = hyp_sim["kpis"]
        return {
            "supported": True,
            "applied_changes": applied_changes,
            "limitations": limitations,
            "baseline": {
                "kpis": bk,
                "breakdown": base_sim["breakdown"],
                "total_trips": base_disp["summary"]["total_trips"],
                "unspent_mt": base_disp["summary"]["total_unspent_mt"],
                "fleet_tight_weeks": sum(1 for w in base_disp["weekly_dispatch"] if w["fleet_over_capacity"]),
            },
            "hypothetical": {
                "kpis": hk,
                "breakdown": hyp_sim["breakdown"],
                "total_trips": hyp_disp["summary"]["total_trips"],
                "unspent_mt": hyp_disp["summary"]["total_unspent_mt"],
                "fleet_tight_weeks": sum(1 for w in hyp_disp["weekly_dispatch"] if w["fleet_over_capacity"]),
            },
            "deltas": {
                "delivered_mt": round(hk["delivered_mt"] - bk["delivered_mt"], 2),
                "undelivered_mt": round(hk["undelivered_mt"] - bk["undelivered_mt"], 2),
                "delivery_rate_pct": round(hk["delivery_rate_pct"] - bk["delivery_rate_pct"], 1),
                "centres_short": hk["centres_short"] - bk["centres_short"],
                "total_shortage_days": round(hk["total_shortage_days"] - bk["total_shortage_days"], 2),
                "score_total": round(hk["score_total"] - bk["score_total"], 2),
                "transport_cost": round(hk["transport_cost"] - bk["transport_cost"], 2),
                "total_trips": hyp_disp["summary"]["total_trips"] - base_disp["summary"]["total_trips"],
            },
        }

    raise ValueError(f"Unknown action: {action!r}")


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            result = handle_request(req)
            resp = {"id": req_id, "ok": True, "data": result}
        except Exception as exc:  # noqa: BLE001
            resp = {
                "id": req_id,
                "ok": False,
                "error": str(exc),
                "trace": traceback.format_exc(),
            }
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
