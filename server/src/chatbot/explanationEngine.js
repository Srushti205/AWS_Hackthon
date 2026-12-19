/**
 * Dedicated Explainability Engine.
 * Produces structured, transparent 4-part explanations grounded strictly in live backend data:
 * 1. What happened?
 * 2. Why did it happen?
 * 3. Which data or constraint caused it?
 * 4. What could be done to improve it?
 */

export function explainUnallocatedStock(snapshot) {
  const { dashboard, dispatch, demand } = snapshot;
  const kpis = dashboard.kpis;
  const centres = dashboard.centre_rows || [];
  const demandCentres = demand.centres || [];
  const warnings = dispatch.warnings || [];

  const storageConstrained = centres.filter((c) => c.storage_constrained);
  const strandedCentres = centres.filter((c) => c.stranded_mt > 0.01);
  const tightWeeks = (dispatch.weekly_dispatch || []).filter((w) => w.fleet_over_capacity);
  const closedWeeks = (dispatch.weekly_dispatch || []).filter((w) => w.status === "closed");

  const reasons = [];
  if (storageConstrained.length > 0) {
    const totalExcessTarget = demandCentres
      .filter((c) => c.exceeds_storage)
      .reduce((acc, c) => acc + c.storage_gap_mt, 0);
    reasons.push({
      key: "storage",
      count: storageConstrained.length,
      excessMt: Number(totalExcessTarget.toFixed(1)),
      examples: storageConstrained.slice(0, 4).map((c) => `${c.name} (target ${c.planned_target_mt} MT vs storage ${c.storage_capacity_mt} MT)`),
    });
  }
  if (dispatch.summary.total_unspent_mt > 0.5) {
    reasons.push({
      key: "weekly_pass_cap",
      unspentMt: dispatch.summary.total_unspent_mt,
    });
  }
  if (strandedCentres.length > 0 || closedWeeks.length > 0) {
    reasons.push({
      key: "closure_cutoff",
      closureStart: dashboard.active_winter.closure_start,
      closureWeek: dashboard.active_winter.closure_week,
      strandedMt: dispatch.summary.total_stranded_mt,
      closedWeeksCount: closedWeeks.length,
    });
  }
  if (tightWeeks.length > 0) {
    reasons.push({
      key: "fleet_tight",
      tightWeeksCount: tightWeeks.length,
      weeks: tightWeeks.slice(0, 5).map((w) => `W${w.week}`),
    });
  }

  return {
    totalTargetMt: kpis.total_target_mt,
    deliveredMt: kpis.delivered_mt,
    undeliveredMt: kpis.undelivered_mt,
    unspentBudgetMt: dispatch.summary.total_unspent_mt,
    strandedMt: dispatch.summary.total_stranded_mt,
    reasons,
    warningsCount: warnings.length,
  };
}

export function explainCentreAllocation(centreIdOrName, commodityFilter, snapshot) {
  const { dashboard, demand, dispatch, finalPlan } = snapshot;
  const rows = dashboard.centre_rows || [];
  const demandRows = demand.centres || [];
  const allocRows = finalPlan.centre_allocations || [];
  const dispRows = dispatch.centre_deliveries || [];

  const targetRow =
    rows.find((r) => r.centre_id === centreIdOrName || r.name.toLowerCase() === String(centreIdOrName).toLowerCase()) ||
    rows[0]; // fallback to highest score_impact centre if none named

  if (!targetRow) return null;

  const cid = targetRow.centre_id;
  const dem = demandRows.find((d) => d.centre_id === cid);
  const alloc = allocRows.find((a) => a.centre_id === cid);
  const disp = dispRows.find((d) => d.centre_id === cid);
  const shortDetails = (dashboard.shortage_details || []).filter((s) => s.centre_id === cid);

  const comm = commodityFilter?.[0] || null;
  const commMonthly = comm && dem ? dem.monthly[comm] : null;
  const commAllocated = comm && alloc ? alloc.allocated_by_commodity[comm] : null;
  const commShort = comm ? shortDetails.find((s) => s.commodity === comm) : null;

  const limitingFactors = [];
  if (targetRow.storage_constrained) {
    limitingFactors.push("storage_cap");
  }
  if (targetRow.stranded_mt > 0.01) {
    limitingFactors.push("stranded_after_closure");
  }
  if (dashboard.active_plan?.access_priority === 0 && targetRow.access_weight > 1) {
    limitingFactors.push("zero_access_priority");
  }
  if (targetRow.unsent_mt > 0.01) {
    limitingFactors.push("budget_or_closure_unsent");
  }

  return {
    centre: targetRow,
    demand: dem,
    allocation: alloc,
    dispatch: disp,
    shortDetails,
    commodityFocus: comm
      ? {
          commodity: comm,
          monthlyMt: commMonthly,
          targetMt: commMonthly !== null ? Number((commMonthly * 3 * (dashboard.active_plan?.safety_multiplier || 1.5)).toFixed(2)) : null,
          allocatedMt: commAllocated,
          shortageDays: commShort?.shortage_days || 0,
          maxShortageMt: commShort?.max_shortage_mt || 0,
        }
      : null,
    limitingFactors,
    accessPriority: dashboard.active_plan?.access_priority ?? 0,
    commodityOrder: dashboard.active_plan?.commodity_order || [],
  };
}

export function explainVulnerableCentres(snapshot, limit = 5) {
  const { dashboard } = snapshot;
  const rows = dashboard.centre_rows || [];
  const shortCentres = rows.filter((r) => r.shortage_days > 0);
  const top = shortCentres.slice(0, limit);
  const walkInShort = shortCentres.filter((r) => r.access_weight > 1);

  return {
    totalCentres: rows.length,
    shortCentresCount: shortCentres.length,
    walkInShortCount: walkInShort.length,
    totalShortageDays: dashboard.kpis.total_shortage_days,
    weeksIsolated: dashboard.kpis.weeks_isolated,
    topCentres: top,
  };
}

export function explainScoreAndCost(snapshot) {
  const { dashboard, finalPlan } = snapshot;
  const bd = dashboard.breakdown;
  const total = Math.max(1, bd.total);
  const shortageSharePct = Number(((bd.shortage_cost / total) * 100).toFixed(1));
  const excessSharePct = Number(((bd.excess_cost / total) * 100).toFixed(1));
  const transportSharePct = Number(((bd.transport_cost / total) * 100).toFixed(1));

  return {
    breakdown: bd,
    shortageSharePct,
    excessSharePct,
    transportSharePct,
    baselines: finalPlan.baseline_comparison,
  };
}
