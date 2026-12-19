import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { IconCheck, IconPlay } from "../components/Icons";
import {
  Button,
  Card,
  KpiCard,
  PageHeader,
  StateNotice,
  StatusBadge,
  fmtCompactCost,
  fmtCost,
  fmtDateTime,
  fmtNum,
} from "../components/UiPrimitives";

export function FinalPlanScreen({ onNavigate, onMetaChange }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [winters, setWinters] = useState([]);
  const [selectedScenarioId, setSelectedScenarioId] = useState("");
  const [selectedWeek, setSelectedWeek] = useState(0);
  const [tableTab, setTableTab] = useState("weekly");
  const [centreSearch, setCentreSearch] = useState("");
  const [circleFilter, setCircleFilter] = useState("all");

  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  async function loadFinalPlan(sid) {
    setLoading(true);
    setError("");
    try {
      const [fp, scen] = await Promise.all([api.getFinalPlan(sid), api.getScenarios()]);
      setData(fp);
      setWinters(scen.winters || []);
      setSelectedScenarioId(String(fp.winter?.scenario_id ?? ""));
      setCleared(false);
      onMetaChange?.({ isDemo: fp.is_demo });
    } catch (err) {
      setError(err.message || "Failed to load Final Action Plan.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadFinalPlan();
  }, []);

  async function handleGenerateAndConfirm() {
    setGenerating(true);
    setError("");
    setSuccessMsg("");
    try {
      const sid = selectedScenarioId !== "" ? Number(selectedScenarioId) : undefined;
      await api.confirmDispatch(sid !== undefined ? { scenario_id: sid } : {});
      const fp = await api.getFinalPlan(sid);
      setData(fp);
      setCleared(false);
      setSuccessMsg(
        `Final Action Plan generated and confirmed for Scenario #${fp.winter.scenario_id} (${fp.plan.name}).`
      );
    } catch (err) {
      setError(err.message || "Failed to generate Final Action Plan.");
    } finally {
      setGenerating(false);
    }
  }

  async function handleScenarioChange(nextSid) {
    setSelectedScenarioId(nextSid);
    setGenerating(true);
    setError("");
    try {
      const fp = await api.getFinalPlan(Number(nextSid));
      setData(fp);
      setCleared(false);
    } catch (err) {
      setError(err.message || "Could not refresh Final Action Plan.");
    } finally {
      setGenerating(false);
    }
  }

  const circles = useMemo(() => {
    if (!data?.centre_allocations) return [];
    return [...new Set(data.centre_allocations.map((c) => c.circle))].sort();
  }, [data]);

  const filteredCentres = useMemo(() => {
    if (!data?.centre_allocations) return [];
    const q = centreSearch.trim().toLowerCase();
    return data.centre_allocations.filter((c) => {
      if (circleFilter !== "all" && c.circle !== circleFilter) return false;
      if (q && !c.name.toLowerCase().includes(q) && !c.centre_id.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, centreSearch, circleFilter]);

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("screens.finalPlan.title")} description="Week-wise dispatch schedule, village-wise allocation, reasons, and exports." />
        <StateNotice type="loading" title="Compiling Final Action Plan..." message="Aggregating weekly schedules, centre allocations, and plain-language explanations." />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("screens.finalPlan.title")} description="Week-wise dispatch schedule, village-wise allocation, reasons, and exports." />
        <StateNotice
          type="error"
          title="Unable to generate Final Action Plan"
          message={error}
          action={<Button onClick={() => loadFinalPlan()}>Retry</Button>}
        />
      </div>
    );
  }

  if (cleared || !data) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={t("screens.finalPlan.title")}
          description="Week-wise dispatch schedule, village-wise allocation, reasons, and exports."
          badge={<StatusBadge tone="warning" label="No plan selected" />}
        />
        <Card>
          <StateNotice
            type="empty"
            title="No plan selected for Final Action Plan"
            message="Choose an optimized plan in Inventory Optimization, confirm fleet routes in Dispatch, or reload the active engine plan."
            action={
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => loadFinalPlan()}>
                  Load active plan
                </Button>
                <Button variant="secondary" size="sm" onClick={() => onNavigate("inventory")}>
                  Go to Inventory Optimization
                </Button>
                <Button variant="secondary" size="sm" onClick={() => onNavigate("dispatch")}>
                  Go to Dispatch
                </Button>
              </div>
            }
          />
        </Card>
      </div>
    );
  }

  const { plan, winter, kpis, breakdown, baseline_comparison: baselines, weekly_schedule: weekly, explanations } = data;
  const activeWeekObj = weekly.find((w) => w.week === selectedWeek) || weekly[0];
  const sidQuery = `?scenario_id=${encodeURIComponent(winter.scenario_id)}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("screens.finalPlan.title")}
        description={`Source: ${data.data_source} · Generated: ${fmtDateTime(data.generated_at)}`}
        badge={
          data.confirmed ? (
            <StatusBadge tone="success" label={`Generated & Confirmed (${fmtDateTime(data.confirmed_at)})`} />
          ) : (
            <StatusBadge tone="info" label="Ready (active plan)" />
          )
        }
        right={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <select
              value={selectedScenarioId}
              onChange={(e) => handleScenarioChange(e.target.value)}
              aria-label="Winter scenario"
              className="h-9 rounded-[8px] border border-[#DCE5E2] bg-white px-2.5 text-xs"
            >
              {winters.map((w) => (
                <option key={w.scenario_id} value={w.scenario_id}>
                  Scenario #{w.scenario_id} · {w.closure_start} ({w.duration_days}d)
                </option>
              ))}
            </select>
            <Button variant="secondary" size="sm" onClick={() => setCleared(true)}>
              Clear selection
            </Button>
            <Button variant="secondary" size="sm" onClick={() => window.print()}>
              Print / Save PDF
            </Button>
            <Button size="sm" onClick={handleGenerateAndConfirm} disabled={generating}>
              {data.confirmed ? <IconCheck className="w-3.5 h-3.5" /> : <IconPlay className="w-3.5 h-3.5" />}
              {generating ? "Generating..." : data.confirmed ? "Regenerate & confirm" : "Confirm & generate"}
            </Button>
          </div>
        }
      />

      {error ? <StateNotice type="error" title="Error" message={error} /> : null}
      {successMsg ? <StateNotice type="success" title="Plan ready" message={successMsg} /> : null}

      {/* Summary & Plan Parameters */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-6 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#1B433B]">Selected Plan &amp; Winter Scenario</h2>
              <p className="text-xs text-[#5B6D68]">{plan.name}</p>
            </div>
            <StatusBadge tone="info" label={`Scenario #${winter.scenario_id}`} />
          </div>

          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs tabular-nums">
            <div className="rounded-[8px] bg-[#F4F7F6] border border-[#DCE5E2] p-2.5">
              <dt className="text-[#5B6D68]">Safety multiplier</dt>
              <dd className="font-semibold text-[#1B433B] mt-0.5">{plan.safety_multiplier}×</dd>
            </div>
            <div className="rounded-[8px] bg-[#F4F7F6] border border-[#DCE5E2] p-2.5">
              <dt className="text-[#5B6D68]">Access priority</dt>
              <dd className="font-semibold text-[#1B433B] mt-0.5">{plan.access_priority}</dd>
            </div>
            <div className="rounded-[8px] bg-[#F4F7F6] border border-[#DCE5E2] p-2.5">
              <dt className="text-[#5B6D68]">Week capacity</dt>
              <dd className="font-semibold text-[#1B433B] mt-0.5">{fmtNum(plan.week_capacity_mt, 1)} MT</dd>
            </div>
            <div className="rounded-[8px] bg-[#F4F7F6] border border-[#DCE5E2] p-2.5">
              <dt className="text-[#5B6D68]">Closure start</dt>
              <dd className="font-semibold text-[#1B433B] mt-0.5">{winter.closure_start}</dd>
            </div>
            <div className="rounded-[8px] bg-[#F4F7F6] border border-[#DCE5E2] p-2.5">
              <dt className="text-[#5B6D68]">Duration / Isolated</dt>
              <dd className="font-semibold text-[#1B433B] mt-0.5">{winter.duration_days}d ({kpis.weeks_isolated} wks)</dd>
            </div>
            <div className="rounded-[8px] bg-[#F4F7F6] border border-[#DCE5E2] p-2.5">
              <dt className="text-[#5B6D68]">Closure week</dt>
              <dd className="font-semibold text-[#1B433B] mt-0.5">Week {winter.closure_week}</dd>
            </div>
          </dl>

          <div className="text-xs text-[#1F302C]">
            <span className="font-medium text-[#5B6D68]">Commodity order:</span>{" "}
            <span className="capitalize font-semibold text-[#1B433B]">{plan.commodity_order.join(" → ")}</span>
          </div>

          <div className="text-xs">
            <div className="font-medium text-[#5B6D68] mb-1">Weekly Fractions (W0–W15)</div>
            <div className="grid grid-cols-8 sm:grid-cols-16 gap-1 text-[10px] tabular-nums">
              {plan.weekly_fractions.map((f, idx) => (
                <div
                  key={idx}
                  className={`rounded border px-1 py-1 text-center ${
                    idx >= winter.closure_week
                      ? "bg-[#C18B52]/10 border-[#C18B52]/30 text-[#8F5F2B]"
                      : f > 0
                      ? "bg-[#1B433B]/6 border-[#DCE5E2] text-[#1B433B]"
                      : "bg-[#F4F7F6] border-[#DCE5E2] text-[#5B6D68]"
                  }`}
                >
                  <div className="font-semibold">W{idx}</div>
                  <div>{Number(f).toFixed(2)}</div>
                </div>
              ))}
            </div>
          </div>
        </Card>

        <Card className="lg:col-span-6 space-y-3">
          <h2 className="text-base font-semibold text-[#1B433B]">Outcome, Breakdown &amp; Baseline Comparison</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
            <div className="rounded-[8px] border border-[#DCE5E2] p-2.5">
              <div className="text-[#5B6D68]">Total score</div>
              <div className="text-lg font-bold text-[#1B433B]">{fmtCompactCost(kpis.score_total)}</div>
            </div>
            <div className="rounded-[8px] border border-[#DCE5E2] p-2.5">
              <div className="text-[#5B6D68]">Delivered / Target</div>
              <div className="text-lg font-bold text-[#287A58]">
                {fmtNum(kpis.delivered_mt, 0)} / {fmtNum(kpis.total_target_mt, 0)}
              </div>
            </div>
            <div className="rounded-[8px] border border-[#DCE5E2] p-2.5">
              <div className="text-[#5B6D68]">Centres short</div>
              <div className="text-lg font-bold text-[#B54747]">
                {kpis.centres_short} / {kpis.total_centres}
              </div>
            </div>
            <div className="rounded-[8px] border border-[#DCE5E2] p-2.5">
              <div className="text-[#5B6D68]">Shortage days</div>
              <div className="text-lg font-bold text-[#B54747]">{fmtNum(kpis.total_shortage_days, 1)}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs tabular-nums">
            <div className="rounded-[8px] bg-[#F4F7F6] border border-[#DCE5E2] p-3 space-y-1.5">
              <div className="font-semibold text-[#1B433B]">Score Breakdown (cost units)</div>
              <div className="flex justify-between"><span className="text-[#5B6D68]">Shortage cost</span><span>{fmtCost(breakdown.shortage_cost)}</span></div>
              <div className="flex justify-between"><span className="text-[#5B6D68]">Excess cost</span><span>{fmtCost(breakdown.excess_cost)}</span></div>
              <div className="flex justify-between"><span className="text-[#5B6D68]">Transport cost</span><span>{fmtCost(breakdown.transport_cost)}</span></div>
              <div className="flex justify-between"><span className="text-[#5B6D68]">Undelivered / Excess MT</span><span>{fmtNum(breakdown.undelivered_mt, 1)} / {fmtNum(breakdown.excess_mt, 1)} MT</span></div>
            </div>

            <div className="rounded-[8px] bg-[#F4F7F6] border border-[#DCE5E2] p-3 space-y-1.5">
              <div className="font-semibold text-[#1B433B]">vs Baseline Plans (Same Winter)</div>
              {[baselines.flat_six_month, baselines.even_spread].map((b) => (
                <div key={b.name} className="border-b border-[#DCE5E2] last:border-0 pb-1.5 last:pb-0">
                  <div className="font-medium text-[#1F302C]">{b.name}</div>
                  <div className="flex justify-between text-[#5B6D68]">
                    <span>Score: {fmtCompactCost(b.score)}</span>
                    <span className={b.delta <= 0 ? "text-[#287A58] font-semibold" : "text-[#B54747] font-semibold"}>
                      Delta: {b.delta > 0 ? `+${fmtCompactCost(b.delta)}` : fmtCompactCost(b.delta)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      {/* Downloads Bar */}
      <Card className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 print:hidden">
        <div>
          <h2 className="text-sm font-semibold text-[#1B433B]">Official Exports &amp; Printable Summary</h2>
          <p className="text-xs text-[#5B6D68]">
            Every CSV includes data source ({data.data_source}) and UTC generation timestamp ({data.generated_at}).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={`/api/final-plan/export/weekly${sidQuery}`}
            className="inline-flex items-center px-3 py-1.5 text-xs font-medium rounded-[8px] bg-white text-[#1F302C] border border-[#DCE5E2] hover:bg-[#F4F7F6]"
          >
            Download Weekly CSV
          </a>
          <a
            href={`/api/final-plan/export/centres${sidQuery}`}
            className="inline-flex items-center px-3 py-1.5 text-xs font-medium rounded-[8px] bg-white text-[#1F302C] border border-[#DCE5E2] hover:bg-[#F4F7F6]"
          >
            Download Centre Allocation CSV
          </a>
          <a
            href={`/api/final-plan/export/shortages${sidQuery}`}
            className="inline-flex items-center px-3 py-1.5 text-xs font-medium rounded-[8px] bg-white text-[#1F302C] border border-[#DCE5E2] hover:bg-[#F4F7F6]"
          >
            Download Shortages CSV
          </a>
          <Button size="sm" onClick={() => window.print()}>
            Print / PDF Summary
          </Button>
        </div>
      </Card>

      {/* Explanations Panel */}
      <Card>
        <h2 className="text-base font-semibold text-[#1B433B] mb-3">Decision Rationale &amp; Engine Explanations</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {explanations.map((ex, idx) => (
            <div key={idx} className="rounded-[8px] border border-[#DCE5E2] bg-[#F4F7F6] p-3 text-xs">
              <div className="font-semibold text-[#1B433B]">{ex.topic}</div>
              <p className="mt-1 text-[#1F302C] leading-relaxed">{ex.summary}</p>
            </div>
          ))}
        </div>
      </Card>

      {/* Schedule & Centre-wise Tables */}
      <Card className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 print:hidden">
          <div className="flex flex-wrap gap-2">
            {[
              ["weekly", "Week-wise Dispatch Schedule (W0–W15)"],
              ["centres", `Centre-wise Allocation (${data.centre_allocations.length})`],
              ["shortages", `Shortage & Leftover Log (${data.shortage_rows.length})`],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTableTab(id)}
                className={`px-3 py-1.5 rounded-[8px] text-xs font-medium cursor-pointer ${
                  tableTab === id
                    ? "bg-[#1B433B] text-white"
                    : "bg-[#F4F7F6] text-[#1F302C] hover:bg-[#DCE5E2]/70"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tableTab === "centres" ? (
            <div className="flex flex-wrap gap-2">
              <input
                type="search"
                value={centreSearch}
                onChange={(e) => setCentreSearch(e.target.value)}
                placeholder="Search centre..."
                className="h-8 rounded-[8px] border border-[#DCE5E2] px-2.5 text-xs w-40"
              />
              <select
                value={circleFilter}
                onChange={(e) => setCircleFilter(e.target.value)}
                className="h-8 rounded-[8px] border border-[#DCE5E2] bg-white px-2 text-xs"
              >
                <option value="all">All circles</option>
                {circles.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        {tableTab === "weekly" ? (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-8 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                  <tr>
                    <th className="py-2 px-2.5 font-semibold">Week</th>
                    <th className="py-2 px-2.5 font-semibold">Date Range</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Cap. (MT)</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Rice / Atta</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Kero / Fod / Med</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Total (MT)</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Transport Cost</th>
                    <th className="py-2 px-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5E2]">
                  {weekly.map((w) => (
                    <tr
                      key={w.week}
                      onClick={() => setSelectedWeek(w.week)}
                      className={`cursor-pointer ${
                        selectedWeek === w.week ? "bg-[#1B433B]/8 font-medium" : "hover:bg-[#F4F7F6]"
                      }`}
                    >
                      <td className="py-2 px-2.5">W{w.week}</td>
                      <td className="py-2 px-2.5 whitespace-nowrap">{w.date_range}</td>
                      <td className="py-2 px-2.5 text-right">{fmtNum(w.capacity_mt, 1)}</td>
                      <td className="py-2 px-2.5 text-right whitespace-nowrap">
                        {fmtNum(w.commodities.rice, 1)} / {fmtNum(w.commodities.atta, 1)}
                      </td>
                      <td className="py-2 px-2.5 text-right whitespace-nowrap">
                        {fmtNum(w.commodities.kerosene, 1)} / {fmtNum(w.commodities.fodder, 1)} / {fmtNum(w.commodities.medicine, 2)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-semibold">{fmtNum(w.dispatched_mt, 1)}</td>
                      <td className="py-2 px-2.5 text-right">{fmtCompactCost(w.transport_cost)}</td>
                      <td className="py-2 px-2.5">
                        {w.closure_status === "closed" ? (
                          <StatusBadge tone="danger" label="Closed" />
                        ) : w.closure_status === "no_dispatch" ? (
                          <StatusBadge tone="info" label="No dispatch" />
                        ) : w.closure_status === "stranded" ? (
                          <StatusBadge tone="warning" label="Stranded" />
                        ) : (
                          <StatusBadge tone="ok" label="Dispatched" />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="xl:col-span-4 rounded-[10px] border border-[#DCE5E2] bg-[#F4F7F6] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-[#1B433B]">
                  Week {activeWeekObj.week} Centre Allocations ({activeWeekObj.date_range})
                </h3>
                <span className="text-[11px] text-[#5B6D68] tabular-nums">{activeWeekObj.centre_loads.length} centres</span>
              </div>
              {activeWeekObj.closure_status === "no_dispatch" ? (
                <div className="text-xs text-[#5B6D68] py-6 text-center">No dispatch (weekly fraction = 0).</div>
              ) : activeWeekObj.closure_status === "closed" ? (
                <div className="text-xs text-[#8F5F2B] py-6 text-center">Road closed from {winter.closure_start}.</div>
              ) : (
                <div className="overflow-y-auto max-h-[340px] bg-white rounded-[8px] border border-[#DCE5E2]">
                  <table className="w-full text-left border-collapse text-[11px] tabular-nums">
                    <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                      <tr>
                        <th className="py-1.5 px-2 font-semibold">Centre</th>
                        <th className="py-1.5 px-2 font-semibold text-right">MT</th>
                        <th className="py-1.5 px-2 font-semibold text-right">Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE5E2]">
                      {activeWeekObj.centre_loads.map((cl) => (
                        <tr key={cl.centre_id}>
                          <td className="py-1.5 px-2">
                            <div className="font-medium text-[#1B433B]">{cl.name}</div>
                            <div className="text-[10px] text-[#5B6D68]">
                              R:{cl.commodities.rice} A:{cl.commodities.atta} K:{cl.commodities.kerosene} F:{cl.commodities.fodder} M:{cl.commodities.medicine}
                            </div>
                          </td>
                          <td className="py-1.5 px-2 text-right font-semibold">{fmtNum(cl.total_mt, 2)}</td>
                          <td className="py-1.5 px-2 text-right">{fmtCompactCost(cl.transport_cost)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {tableTab === "centres" ? (
          <div className="overflow-x-auto max-h-[460px]">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                <tr>
                  <th className="py-2 px-2.5 font-semibold">Centre</th>
                  <th className="py-2 px-2.5 font-semibold">Circle / Depot</th>
                  <th className="py-2 px-2.5 font-semibold">Access (Wt)</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Pop.</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Target (MT)</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Rice / Atta</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Kero / Fod / Med</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Delivered (MT)</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Shortage Days</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Leftover (MT)</th>
                  <th className="py-2 px-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5E2]">
                {filteredCentres.map((c) => (
                  <tr key={c.centre_id} className="hover:bg-[#F4F7F6]/70">
                    <td className="py-2 px-2.5 font-medium text-[#1B433B] whitespace-nowrap">
                      <div>{c.name}</div>
                      <div className="text-[10px] text-[#5B6D68] font-normal">{c.centre_id}</div>
                    </td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <div>{c.circle}</div>
                      <div className="text-[10px] text-[#5B6D68]">{c.depot}</div>
                    </td>
                    <td className="py-2 px-2.5 capitalize whitespace-nowrap">
                      {c.access_class.replace("_", "-")} ({fmtNum(c.access_weight, 2)})
                    </td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.population)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.target_mt, 1)}</td>
                    <td className="py-2 px-2.5 text-right whitespace-nowrap">
                      {fmtNum(c.allocated_by_commodity.rice, 1)} / {fmtNum(c.allocated_by_commodity.atta, 1)}
                    </td>
                    <td className="py-2 px-2.5 text-right whitespace-nowrap">
                      {fmtNum(c.allocated_by_commodity.kerosene, 1)} / {fmtNum(c.allocated_by_commodity.fodder, 1)} / {fmtNum(c.allocated_by_commodity.medicine, 2)}
                    </td>
                    <td className="py-2 px-2.5 text-right font-semibold">{fmtNum(c.delivered_mt, 1)}</td>
                    <td className="py-2 px-2.5 text-right font-medium text-[#B54747]">{fmtNum(c.shortage_days, 1)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.leftover_mt, 2)}</td>
                    <td className="py-2 px-2.5">
                      <StatusBadge tone={c.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {tableTab === "shortages" ? (
          data.shortage_rows.length === 0 ? (
            <StateNotice type="success" title="Zero shortages or excess" message="All centres met demand with zero leftover." />
          ) : (
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                  <tr>
                    <th className="py-2 px-2.5 font-semibold">Centre</th>
                    <th className="py-2 px-2.5 font-semibold">Circle</th>
                    <th className="py-2 px-2.5 font-semibold">Access</th>
                    <th className="py-2 px-2.5 font-semibold">Commodity</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Shortage Days</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Max Shortage (MT)</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Leftover (MT)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5E2]">
                  {data.shortage_rows.map((s, idx) => (
                    <tr key={`${s.centre_id}-${s.commodity}-${idx}`}>
                      <td className="py-2 px-2.5 font-medium text-[#1B433B]">{s.name}</td>
                      <td className="py-2 px-2.5">{s.circle}</td>
                      <td className="py-2 px-2.5 capitalize">{s.access_class.replace("_", "-")}</td>
                      <td className="py-2 px-2.5 capitalize">{s.commodity}</td>
                      <td className="py-2 px-2.5 text-right font-medium text-[#B54747]">{fmtNum(s.shortage_days, 2)}</td>
                      <td className="py-2 px-2.5 text-right">{fmtNum(s.max_shortage_mt, 3)}</td>
                      <td className="py-2 px-2.5 text-right">{fmtNum(s.leftover_mt, 3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </Card>
    </div>
  );
}
