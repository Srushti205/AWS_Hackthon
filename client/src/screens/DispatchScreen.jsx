import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { GroupedBarChart, SimpleBarChart } from "../components/Charts";
import { IconAlert, IconCheck, IconPlay } from "../components/Icons";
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

export function DispatchScreen({ onNavigate, onMetaChange }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [selectedScenarioId, setSelectedScenarioId] = useState("");
  const [fleetForm, setFleetForm] = useState(null);
  const [selectedWeek, setSelectedWeek] = useState(0);
  const [viewTab, setViewTab] = useState("weekly");

  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  async function loadDispatch() {
    setLoading(true);
    setError("");
    try {
      const res = await api.getDispatch();
      setData(res);
      setFleetForm(res.fleet);
      setSelectedScenarioId(String(res.winter?.scenario_id ?? ""));
      onMetaChange?.({ isDemo: res.is_demo });
    } catch (err) {
      setError(err.message || "Failed to load dispatch optimization.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDispatch();
  }, []);

  async function handleRecalculate(nextScenarioId = selectedScenarioId) {
    setRunning(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await api.runDispatch({
        scenario_id: nextScenarioId !== "" ? Number(nextScenarioId) : undefined,
        fleet: fleetForm,
      });
      setData(res);
      setFleetForm(res.fleet);
      setSelectedScenarioId(String(res.winter?.scenario_id ?? ""));
      setSuccessMsg(`Dispatch & fleet schedule updated for Scenario #${res.winter?.scenario_id}.`);
    } catch (err) {
      setError(err.message || "Dispatch calculation failed.");
    } finally {
      setRunning(false);
    }
  }

  async function handleConfirmDispatch() {
    setConfirming(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await api.confirmDispatch({
        scenario_id: selectedScenarioId !== "" ? Number(selectedScenarioId) : undefined,
      });
      setData((prev) => (prev ? { ...prev, confirmed: res.confirmed, confirmed_at: res.confirmed_at } : prev));
      setSuccessMsg("Dispatch plan confirmed and ready for Final Action Plan.");
    } catch (err) {
      setError(err.message || "Failed to confirm dispatch.");
    } finally {
      setConfirming(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("screens.dispatch.title")} description="Fleet sizing, weekly allocation passes, road cut-offs, and depot routes." />
        <StateNotice type="loading" title="Building weekly dispatch & route plan..." />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("screens.dispatch.title")} description="Fleet sizing, weekly allocation passes, road cut-offs, and depot routes." />
        <StateNotice type="error" title="Dispatch load failed" message={error} action={<Button onClick={loadDispatch}>Retry</Button>} />
      </div>
    );
  }

  const { plan, winter, summary, weekly_dispatch: weekly, centre_deliveries: deliveries, routes, warnings, charts } = data;
  const activeWeekRow = weekly.find((w) => w.week === selectedWeek) || weekly[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("screens.dispatch.title")}
        description={`Plan: ${plan.name} · Commodity order: ${plan.commodity_order.join(" → ")} · Closure: ${winter.closure_start} (Week ${winter.closure_week}).`}
        badge={
          data.confirmed ? (
            <StatusBadge tone="success" label={`Confirmed (${fmtDateTime(data.confirmed_at)})`} />
          ) : (
            <StatusBadge tone="info" label="Draft dispatch" />
          )
        }
        right={
          <>
            <select
              value={selectedScenarioId}
              onChange={(e) => setSelectedScenarioId(e.target.value)}
              aria-label="Select winter scenario"
              className="h-9 rounded-[8px] border border-[#DCE5E2] bg-white px-2.5 text-xs"
            >
              {(data.winters || []).map((w) => (
                <option key={w.scenario_id} value={w.scenario_id}>
                  Scenario #{w.scenario_id} · {w.closure_start} ({w.duration_days}d)
                </option>
              ))}
            </select>
            <Button variant="secondary" size="sm" onClick={() => handleRecalculate()} disabled={running}>
              <IconPlay className="w-3.5 h-3.5" />
              {running ? "Updating..." : "Recalculate fleet & routes"}
            </Button>
            <Button size="sm" onClick={handleConfirmDispatch} disabled={confirming}>
              <IconCheck className="w-3.5 h-3.5" />
              {confirming ? "Confirming..." : "Confirm dispatch"}
            </Button>
            {data.confirmed ? (
              <Button variant="secondary" size="sm" onClick={() => onNavigate("final-plan")}>
                Open Final Plan →
              </Button>
            ) : null}
          </>
        }
      />

      {error ? <StateNotice type="error" title="Error" message={error} /> : null}
      {successMsg ? <StateNotice type="success" title="Dispatch updated" message={successMsg} /> : null}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        <KpiCard label="Target" unit="MT" value={fmtNum(summary.total_target_mt, 1)} />
        <KpiCard label="Dispatched" unit="MT" value={fmtNum(summary.total_dispatched_mt, 1)} tone="success" />
        <KpiCard label="Delivered" unit="MT" value={fmtNum(summary.total_delivered_mt, 1)} tone="success" />
        <KpiCard label="Stranded" unit="MT" value={fmtNum(summary.total_stranded_mt, 1)} tone={summary.total_stranded_mt > 0 ? "danger" : "default"} />
        <KpiCard label="Unspent budget" unit="MT" value={fmtNum(summary.total_unspent_mt, 1)} tone={summary.total_unspent_mt > 0 ? "warning" : "default"} />
        <KpiCard label="Total trips" unit="trips" value={fmtNum(summary.total_trips)} subtext={`${summary.open_weeks} open weeks`} />
        <KpiCard label="Transport cost" unit="cost units" value={fmtCompactCost(summary.total_transport_cost)} subtext={fmtCost(summary.total_transport_cost)} />
      </div>

      {/* Fleet Sizing + Constraint Warnings */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#1B433B]">Vehicle Allocation &amp; Fleet Capacity</h2>
              <p className="text-xs text-[#5B6D68]">
                Kerosene (kL) counts 1:1 as MT for vehicle capacity. Transport rates: 12 / MT·km + 900 / MT·hr walking.
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => handleRecalculate()} disabled={running}>
              Apply fleet
            </Button>
          </div>

          {fleetForm ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              {["road", "track", "walk_in"].map((ac) => (
                <div key={ac} className="rounded-[8px] border border-[#DCE5E2] bg-[#F4F7F6] p-3 space-y-2">
                  <div className="font-semibold text-[#1B433B] capitalize">
                    {ac.replace("_", "-")} · {fleetForm[ac].vehicle_type}
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#5B6D68]">Vehicle capacity (MT)</span>
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      value={fleetForm[ac].capacity_mt}
                      onChange={(e) =>
                        setFleetForm((prev) => ({
                          ...prev,
                          [ac]: { ...prev[ac], capacity_mt: Number(e.target.value) },
                        }))
                      }
                      className="h-8 rounded-[6px] border border-[#DCE5E2] bg-white px-2 tabular-nums"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#5B6D68]">Available vehicles / wk</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={fleetForm[ac].available_vehicles}
                      onChange={(e) =>
                        setFleetForm((prev) => ({
                          ...prev,
                          [ac]: { ...prev[ac], available_vehicles: Number(e.target.value) },
                        }))
                      }
                      className="h-8 rounded-[6px] border border-[#DCE5E2] bg-white px-2 tabular-nums"
                    />
                  </label>
                </div>
              ))}
            </div>
          ) : null}
        </Card>

        <Card className="lg:col-span-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-[#1B433B] flex items-center gap-2">
              <IconAlert className="w-4 h-4 text-[#C18B52]" />
              Constraint Warnings
            </h2>
            <span className="text-xs text-[#5B6D68]">{warnings.length} flagged</span>
          </div>
          {warnings.length === 0 ? (
            <StateNotice type="success" title="No constraint violations" message="All shipments clear road cut-offs and fleet limits." />
          ) : (
            <ul className="space-y-2 text-xs">
              {warnings.map((w, idx) => (
                <li
                  key={idx}
                  className={`rounded-[8px] border p-2.5 ${
                    w.severity === "danger"
                      ? "border-l-4 border-[#B54747]/30 border-l-[#B54747] bg-[#B54747]/5"
                      : w.severity === "warning"
                      ? "border-l-4 border-[#C18B52]/30 border-l-[#C18B52] bg-[#C18B52]/5"
                      : "border-l-4 border-[#2E6659]/30 border-l-[#2E6659] bg-[#2E6659]/5"
                  }`}
                >
                  <div className="font-semibold text-[#1B433B] uppercase text-[10px] tracking-wider">{w.code.replace("_", " ")}</div>
                  <div className="mt-0.5 text-[#1F302C]">{w.message}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card>
          <h2 className="text-base font-semibold text-[#1B433B]">Weekly Dispatched vs Unspent</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Dispatched MT and unspent remainder after 3 passes</p>
          <GroupedBarChart
            data={charts.weekly_dispatched}
            labelKey="week"
            unit="MT"
            series={[
              { key: "dispatched_mt", label: "Dispatched", color: "#1B433B" },
              { key: "unspent_mt", label: "Unspent", color: "#C18B52" },
            ]}
          />
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-[#1B433B]">Trips per Week</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Combined truck, van, and pack-animal trips</p>
          <SimpleBarChart
            data={charts.weekly_dispatched.map((w) => ({ label: w.week, value: w.trips, color: "#3E6F64" }))}
            unit="trips"
          />
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-[#1B433B]">Transport Cost by Centre (Top 10)</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Includes walk-in premium (900 / MT·hr)</p>
          <SimpleBarChart
            data={charts.top_centre_costs.map((c) => ({ label: c.name, value: c.cost, color: "#1B433B" }))}
            unit="cost units"
          />
        </Card>
      </div>

      {/* Sub-navigation for Dispatch Tables */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {[
            ["weekly", `Weekly Dispatch & Fleet (${weekly.length} wks)`],
            ["centres", `Centre Delivery List (${deliveries.length})`],
            ["routes", `Route Plan by Depot & Circle (${routes.length})`],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setViewTab(id)}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-medium cursor-pointer ${
                viewTab === id
                  ? "bg-[#1B433B] text-white"
                  : "bg-[#F4F7F6] text-[#1F302C] hover:bg-[#DCE5E2]/70"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {viewTab === "weekly" ? (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-7 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                  <tr>
                    <th className="py-2 px-2.5 font-semibold">Week</th>
                    <th className="py-2 px-2.5 font-semibold">Start</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Budget (MT)</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Dispatched</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Unspent</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Trips</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Cost</th>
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
                      <td className="py-2 px-2.5">{w.week_start}</td>
                      <td className="py-2 px-2.5 text-right">{fmtNum(w.budget_mt, 1)}</td>
                      <td className="py-2 px-2.5 text-right">{fmtNum(w.dispatched_mt, 1)}</td>
                      <td className="py-2 px-2.5 text-right">{fmtNum(w.unspent_mt, 1)}</td>
                      <td className="py-2 px-2.5 text-right">{w.trips_total}</td>
                      <td className="py-2 px-2.5 text-right">{fmtCompactCost(w.transport_cost)}</td>
                      <td className="py-2 px-2.5">
                        {w.status === "closed" ? (
                          <StatusBadge tone="danger" label="Closed" />
                        ) : w.status === "stranded" ? (
                          <StatusBadge tone="danger" label="Stranded" />
                        ) : w.status === "fleet_tight" ? (
                          <StatusBadge tone="warning" label="Fleet tight" />
                        ) : w.status === "zero_budget" ? (
                          <StatusBadge tone="info" label="Zero budget" />
                        ) : (
                          <StatusBadge tone="ok" label="OK" />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Selected week detail */}
            <div className="xl:col-span-5 rounded-[10px] border border-[#DCE5E2] bg-[#F4F7F6] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#1B433B]">
                  Week {activeWeekRow.week} Fleet &amp; Load Breakdown ({activeWeekRow.week_start})
                </h3>
                <span className="text-xs text-[#5B6D68] tabular-nums">{activeWeekRow.active_centres} centres</span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                {["road", "track", "walk_in"].map((ac) => {
                  const info = activeWeekRow.by_access[ac];
                  return (
                    <div
                      key={ac}
                      className={`rounded-[8px] border p-2 bg-white ${
                        info.over ? "border-[#C18B52]" : "border-[#DCE5E2]"
                      }`}
                    >
                      <div className="font-semibold text-[#1B433B] capitalize">{ac.replace("_", "-")}</div>
                      <div className="text-[#5B6D68]">{fmtNum(info.load_mt, 1)} MT</div>
                      <div className={`font-medium ${info.over ? "text-[#8F5F2B]" : "text-[#287A58]"}`}>
                        {info.trips} / {info.available} trips
                      </div>
                    </div>
                  );
                })}
              </div>

              {activeWeekRow.centre_loads.length === 0 ? (
                <div className="text-xs text-[#5B6D68] py-6 text-center">
                  No dispatches scheduled in Week {activeWeekRow.week}.
                </div>
              ) : (
                <div className="overflow-y-auto max-h-[280px] bg-white rounded-[8px] border border-[#DCE5E2]">
                  <table className="w-full text-left border-collapse text-xs tabular-nums">
                    <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                      <tr>
                        <th className="py-1.5 px-2 font-semibold">Centre</th>
                        <th className="py-1.5 px-2 font-semibold text-right">Total MT</th>
                        <th className="py-1.5 px-2 font-semibold text-right">Trips</th>
                        <th className="py-1.5 px-2 font-semibold text-right">Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE5E2]">
                      {activeWeekRow.centre_loads.map((cl) => (
                        <tr key={cl.centre_id}>
                          <td className="py-1.5 px-2 font-medium text-[#1B433B]">
                            <div>{cl.name}</div>
                            <div className="text-[10px] text-[#5B6D68] font-normal">
                              R:{cl.commodities.rice} A:{cl.commodities.atta} K:{cl.commodities.kerosene} F:{cl.commodities.fodder} M:{cl.commodities.medicine}
                            </div>
                          </td>
                          <td className="py-1.5 px-2 text-right">{fmtNum(cl.total_mt, 2)}</td>
                          <td className="py-1.5 px-2 text-right">{cl.trips}</td>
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

        {viewTab === "centres" ? (
          <div className="overflow-x-auto max-h-[460px]">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                <tr>
                  <th className="py-2 px-2.5 font-semibold">Centre</th>
                  <th className="py-2 px-2.5 font-semibold">Depot / Circle</th>
                  <th className="py-2 px-2.5 font-semibold">Access</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Dist / Walk</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Last Safe Wk</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Rice / Atta</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Kero / Fod / Med</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Allocated / Storage</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Trips</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Transport Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5E2]">
                {deliveries.map((d) => (
                  <tr key={d.centre_id} className="hover:bg-[#F4F7F6]/70">
                    <td className="py-2 px-2.5 font-medium text-[#1B433B] whitespace-nowrap">
                      <div>{d.name}</div>
                      <div className="text-[10px] text-[#5B6D68] font-normal">{d.centre_id}</div>
                    </td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <div>{d.depot}</div>
                      <div className="text-[10px] text-[#5B6D68]">{d.circle}</div>
                    </td>
                    <td className="py-2 px-2.5 capitalize whitespace-nowrap">
                      {d.access_class.replace("_", "-")} ({d.travel_weeks}w)
                    </td>
                    <td className="py-2 px-2.5 text-right whitespace-nowrap">
                      {d.road_distance_km} km / {d.walk_hours} h
                    </td>
                    <td className="py-2 px-2.5 text-right">
                      {d.last_safe_dispatch_week >= 0 ? `W${d.last_safe_dispatch_week}` : "Closed"}
                    </td>
                    <td className="py-2 px-2.5 text-right whitespace-nowrap">
                      {fmtNum(d.by_commodity.rice, 1)} / {fmtNum(d.by_commodity.atta, 1)}
                    </td>
                    <td className="py-2 px-2.5 text-right whitespace-nowrap">
                      {fmtNum(d.by_commodity.kerosene, 1)} / {fmtNum(d.by_commodity.fodder, 1)} / {fmtNum(d.by_commodity.medicine, 2)}
                    </td>
                    <td className="py-2 px-2.5 text-right whitespace-nowrap">
                      <span className="font-semibold">{fmtNum(d.allocated_mt, 1)}</span> / {fmtNum(d.storage_capacity_mt, 1)} MT
                    </td>
                    <td className="py-2 px-2.5 text-right">{d.trips_needed}</td>
                    <td className="py-2 px-2.5 text-right font-medium">{fmtNum(d.transport_cost, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {viewTab === "routes" ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {routes.map((route) => (
              <div key={route.route_id} className="rounded-[10px] border border-[#DCE5E2] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#1B433B]">{route.route_id}</h3>
                    <div className="text-xs text-[#5B6D68] tabular-nums">
                      {route.stop_count} stops · {fmtNum(route.total_allocated_mt, 1)} MT · {route.total_trips} trips · {fmtNum(route.total_round_trip_km, 0)} round-trip km
                    </div>
                  </div>
                  <StatusBadge tone="info" label={fmtCompactCost(route.estimated_cost)} />
                </div>

                <div className="overflow-x-auto max-h-[220px]">
                  <table className="w-full text-left border-collapse text-xs tabular-nums">
                    <thead className="bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                      <tr>
                        <th className="py-1.5 px-2 font-semibold">#</th>
                        <th className="py-1.5 px-2 font-semibold">Stop</th>
                        <th className="py-1.5 px-2 font-semibold">Access</th>
                        <th className="py-1.5 px-2 font-semibold text-right">Dist / Walk</th>
                        <th className="py-1.5 px-2 font-semibold text-right">Load (MT)</th>
                        <th className="py-1.5 px-2 font-semibold text-right">Trips</th>
                        <th className="py-1.5 px-2 font-semibold text-right">Safe Wk</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE5E2]">
                      {route.stops.map((st) => (
                        <tr key={st.centre_id}>
                          <td className="py-1.5 px-2 text-[#5B6D68]">{st.stop_order}</td>
                          <td className="py-1.5 px-2 font-medium text-[#1B433B]">{st.name}</td>
                          <td className="py-1.5 px-2 capitalize">{st.access_class.replace("_", "-")}</td>
                          <td className="py-1.5 px-2 text-right">{st.road_distance_km} km / {st.walk_hours}h</td>
                          <td className="py-1.5 px-2 text-right">{fmtNum(st.allocated_mt, 1)}</td>
                          <td className="py-1.5 px-2 text-right">{st.trips}</td>
                          <td className="py-1.5 px-2 text-right">W{st.last_safe_dispatch_week}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
