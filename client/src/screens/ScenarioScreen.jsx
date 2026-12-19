import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { IconPlay } from "../components/Icons";
import {
  Button,
  Card,
  KpiCard,
  PageHeader,
  StateNotice,
  StatusBadge,
  fmtCompactCost,
  fmtCost,
  fmtNum,
} from "../components/UiPrimitives";

const ALL_COMMODITIES = ["rice", "atta", "kerosene", "fodder", "medicine"];

function computePlanningStart(closureStartStr) {
  if (!closureStartStr) return "";
  const [yStr, mStr] = closureStartStr.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return "";
  const seasonYear = m < 9 ? y - 1 : y;
  return `${seasonYear}-09-01`;
}

function addDaysIso(dateStr, days) {
  if (!dateStr) return "";
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "";
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}

function diffDays(aStr, bStr) {
  if (!aStr || !bStr) return 0;
  const a = new Date(`${aStr}T00:00:00Z`);
  const b = new Date(`${bStr}T00:00:00Z`);
  return Math.floor((a.getTime() - b.getTime()) / 86400000);
}

function validatePlanClient(plan) {
  if (!plan) return "No plan loaded.";
  const fracs = plan.weekly_fractions || [];
  if (fracs.length !== 16) return "Weekly fractions must contain exactly 16 entries.";
  for (let i = 0; i < fracs.length; i++) {
    const v = Number(fracs[i]);
    if (!Number.isFinite(v) || v < 0) return `Week ${i} fraction must be >= 0.`;
  }
  const sum = fracs.reduce((acc, x) => acc + Number(x || 0), 0);
  if (sum > 1.0 + 1e-9) return `Sum of weekly fractions is ${sum.toFixed(4)} (must be <= 1.0).`;
  if (plan.access_priority < 0 || plan.access_priority > 1) return "Access priority must be between 0 and 1.";
  if (plan.safety_multiplier < 0.5 || plan.safety_multiplier > 3.0) return "Safety multiplier must be between 0.5 and 3.0.";
  const order = plan.commodity_order || [];
  if (order.length !== 5 || new Set(order).size !== 5) return "Commodity order must list all 5 unique commodities.";
  return null;
}

export function ScenarioScreen({ onMetaChange }) {
  const { t } = useTranslation();
  const [winters, setWinters] = useState([]);
  const [presets, setPresets] = useState([]);
  const [isDemoWinters, setIsDemoWinters] = useState(true);

  const [scenarioForm, setScenarioForm] = useState({
    scenario_id: 0,
    closure_start: "2026-12-15",
    duration_days: 69,
    weight: 0.05,
  });

  const [planForm, setPlanForm] = useState({
    name: "Even spread (16 weeks)",
    weekly_fractions: Array(16).fill(1 / 16),
    access_priority: 0.0,
    safety_multiplier: 1.5,
    commodity_order: [...ALL_COMMODITIES],
    week_capacity_mt: "",
  });

  const [comparePlanKey, setComparePlanKey] = useState("Flat 8-week baseline (2.0x)");
  const [simResult, setSimResult] = useState(null);
  const [compareResult, setCompareResult] = useState(null);
  const [resultTab, setResultTab] = useState("timeline");

  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  async function loadInitial() {
    setLoading(true);
    setError("");
    try {
      const res = await api.getScenarios();
      setWinters(res.winters || []);
      setPresets(res.preset_plans || []);
      setIsDemoWinters(Boolean(res.is_demo));

      const activeW =
        (res.winters || []).find((w) => w.scenario_id === res.active_winter_id) ||
        res.winters?.[0];
      if (activeW) {
        setScenarioForm({
          scenario_id: activeW.scenario_id,
          closure_start: activeW.closure_start,
          duration_days: activeW.duration_days,
          weight: activeW.weight,
        });
      }

      const activeP = res.active_plan || res.preset_plans?.[0];
      if (activeP) {
        setPlanForm({
          name: activeP.name || "Active plan",
          weekly_fractions: activeP.weekly_fractions,
          access_priority: activeP.access_priority,
          safety_multiplier: activeP.safety_multiplier,
          commodity_order: activeP.commodity_order,
          week_capacity_mt: activeP.week_capacity_mt ?? "",
        });
      }

      if (activeW && activeP) {
        const sim = await api.simulate({
          winter: {
            scenario_id: activeW.scenario_id,
            closure_start: activeW.closure_start,
            duration_days: activeW.duration_days,
            weight: activeW.weight,
          },
          plan: activeP,
        });
        setSimResult(sim);
      }
    } catch (err) {
      setError(err.message || "Failed to load winter scenarios.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadInitial();
  }, []);

  const derived = useMemo(() => {
    const pStart = computePlanningStart(scenarioForm.closure_start);
    const cEnd = addDaysIso(scenarioForm.closure_start, scenarioForm.duration_days);
    const cWeek = Math.max(0, Math.floor(diffDays(scenarioForm.closure_start, pStart) / 7));
    const weeksIso = Math.max(1, Math.round(Number(scenarioForm.duration_days || 0) / 7));
    return { pStart, cEnd, cWeek, weeksIso };
  }, [scenarioForm]);

  const planLegalError = useMemo(() => validatePlanClient(planForm), [planForm]);
  const fractionSum = useMemo(
    () => (planForm.weekly_fractions || []).reduce((acc, v) => acc + Number(v || 0), 0),
    [planForm.weekly_fractions]
  );

  function buildCleanPlanPayload(p = planForm) {
    return {
      name: p.name,
      weekly_fractions: p.weekly_fractions.map((x) => Number(x || 0)),
      access_priority: Number(p.access_priority),
      safety_multiplier: Number(p.safety_multiplier),
      commodity_order: p.commodity_order,
      week_capacity_mt: p.week_capacity_mt === "" || p.week_capacity_mt === null ? null : Number(p.week_capacity_mt),
    };
  }

  async function handleRunSimulation(saveAsActive = false) {
    if (planLegalError) {
      setError(planLegalError);
      return;
    }
    setRunning(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await api.simulate({
        winter: {
          scenario_id: Number(scenarioForm.scenario_id),
          closure_start: scenarioForm.closure_start,
          duration_days: Number(scenarioForm.duration_days),
          weight: Number(scenarioForm.weight),
        },
        plan: buildCleanPlanPayload(),
        save_as_active: saveAsActive,
      });
      setSimResult(res);
      setCompareResult(null);
      if (saveAsActive) {
        onMetaChange?.({ isDemo: isDemoWinters, seasonLabel: isDemoWinters ? "2026–27" : "2026–27 (custom)" });
        setSuccessMsg("Simulation saved as active Dashboard plan and scenario.");
      } else {
        setSuccessMsg(`Simulated Scenario #${scenarioForm.scenario_id} (${derived.weeksIso} isolated weeks).`);
      }
    } catch (err) {
      setError(err.message || "Simulation failed.");
    } finally {
      setRunning(false);
    }
  }

  async function handleComparePlans() {
    if (planLegalError) {
      setError(planLegalError);
      return;
    }
    const baseline = presets.find((p) => p.name === comparePlanKey) || presets[0];
    if (!baseline) return;

    setRunning(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await api.comparePlans({
        winter: {
          scenario_id: Number(scenarioForm.scenario_id),
          closure_start: scenarioForm.closure_start,
          duration_days: Number(scenarioForm.duration_days),
          weight: Number(scenarioForm.weight),
        },
        plan_a: buildCleanPlanPayload(),
        plan_b: baseline,
      });
      setCompareResult(res);
      setSuccessMsg(`Compared "${planForm.name}" side-by-side against "${baseline.name}".`);
    } catch (err) {
      setError(err.message || "Plan comparison failed.");
    } finally {
      setRunning(false);
    }
  }

  async function handleSaveWinterScenario() {
    setRunning(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await api.upsertWinter({
        scenario_id: scenarioForm.scenario_id,
        closure_start: scenarioForm.closure_start,
        duration_days: Number(scenarioForm.duration_days),
        weight: Number(scenarioForm.weight),
      });
      setWinters(res.winters || []);
      setIsDemoWinters(false);
      setSuccessMsg(`Saved scenario #${res.winter.scenario_id} to scenario list.`);
    } catch (err) {
      setError(err.message || "Could not save scenario.");
    } finally {
      setRunning(false);
    }
  }

  async function handleResetWinters() {
    setRunning(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await api.resetWinters();
      setWinters(res.winters || []);
      setIsDemoWinters(true);
      if (res.winters?.[0]) {
        const w = res.winters[0];
        setScenarioForm({
          scenario_id: w.scenario_id,
          closure_start: w.closure_start,
          duration_days: w.duration_days,
          weight: w.weight,
        });
      }
      setSuccessMsg("Restored 20 baseline winter scenarios (seed=7).");
    } catch (err) {
      setError(err.message || "Failed to reset winters.");
    } finally {
      setRunning(false);
    }
  }

  function applyPresetPlan(preset) {
    setPlanForm({
      name: preset.name,
      weekly_fractions: [...preset.weekly_fractions],
      access_priority: preset.access_priority,
      safety_multiplier: preset.safety_multiplier,
      commodity_order: [...preset.commodity_order],
      week_capacity_mt: preset.week_capacity_mt ?? "",
    });
  }

  function moveCommodity(idx, dir) {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= planForm.commodity_order.length) return;
    const next = [...planForm.commodity_order];
    [next[idx], next[nextIdx]] = [next[nextIdx], next[idx]];
    setPlanForm((p) => ({ ...p, commodity_order: next }));
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("screens.scenario.title")} description="Define winter closure dates, test dispatch plans, and inspect weekly stock movement." />
        <StateNotice type="loading" title="Loading scenarios and simulator..." />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("screens.scenario.title")}
        description="Define a closure scenario and dispatch plan to trace weekly dispatches, arrival cut-offs, shortages, and policy score."
        badge={<StatusBadge tone="info" label={isDemoWinters ? "20 winter scenarios" : "Custom scenarios"} />}
        right={
          <>
            <Button variant="secondary" size="sm" onClick={handleComparePlans} disabled={running || Boolean(planLegalError)}>
              Compare vs {comparePlanKey.split(" ")[0]}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => handleRunSimulation(true)} disabled={running || Boolean(planLegalError)}>
              Save to Dashboard
            </Button>
            <Button size="sm" onClick={() => handleRunSimulation(false)} disabled={running || Boolean(planLegalError)}>
              <IconPlay className="w-3.5 h-3.5" />
              {running ? "Running..." : "Run scenario"}
            </Button>
          </>
        }
      />

      {error ? <StateNotice type="error" title="Validation or simulation error" message={error} /> : null}
      {successMsg ? <StateNotice type="success" title="Simulation ready" message={successMsg} /> : null}

      {/* Scenario Form & Preset Winters */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-[#1B433B]">Winter Scenario Parameters</h2>
              <p className="text-xs text-[#5B6D68]">Note: duration affects isolation shortages only, not dispatch.</p>
            </div>
            <Button variant="secondary" size="sm" onClick={handleSaveWinterScenario} disabled={running}>
              Save scenario
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="flex flex-col gap-1">
              <span className="font-medium text-[#5B6D68]">Scenario ID</span>
              <input
                type="number"
                value={scenarioForm.scenario_id}
                onChange={(e) => setScenarioForm((p) => ({ ...p, scenario_id: Number(e.target.value) }))}
                className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-[#5B6D68]">Weight (0–1)</span>
              <input
                type="number"
                step="0.01"
                min="0"
                max="1"
                value={scenarioForm.weight}
                onChange={(e) => setScenarioForm((p) => ({ ...p, weight: Number(e.target.value) }))}
                className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-[#5B6D68]">Closure start date</span>
              <input
                type="date"
                value={scenarioForm.closure_start}
                onChange={(e) => setScenarioForm((p) => ({ ...p, closure_start: e.target.value }))}
                className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-[#5B6D68]">Duration (days, 20–150)</span>
              <input
                type="number"
                min="1"
                max="365"
                value={scenarioForm.duration_days}
                onChange={(e) => setScenarioForm((p) => ({ ...p, duration_days: Number(e.target.value) }))}
                className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
              />
            </label>
          </div>

          <div className="rounded-[8px] bg-[#F4F7F6] border border-[#DCE5E2] p-3 grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="text-[#5B6D68]">Planning start:</span>{" "}
              <span className="font-semibold text-[#1B433B] tabular-nums">{derived.pStart}</span>
            </div>
            <div>
              <span className="text-[#5B6D68]">Closure end:</span>{" "}
              <span className="font-semibold text-[#1B433B] tabular-nums">{derived.cEnd}</span>
            </div>
            <div>
              <span className="text-[#5B6D68]">Closure week:</span>{" "}
              <span className="font-semibold text-[#1B433B] tabular-nums">Week {derived.cWeek}</span>
            </div>
            <div>
              <span className="text-[#5B6D68]">Weeks isolated:</span>{" "}
              <span className="font-semibold text-[#1B433B] tabular-nums">{derived.weeksIso} wks</span>
            </div>
          </div>
        </Card>

        <Card className="lg:col-span-7">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-base font-semibold text-[#1B433B]">Preset Scenarios ({winters.length})</h2>
              <p className="text-xs text-[#5B6D68]">Click any row to load its closure date and duration into the simulator.</p>
            </div>
            <Button variant="secondary" size="sm" onClick={handleResetWinters} disabled={running}>
              Reset winters
            </Button>
          </div>

          <div className="overflow-x-auto max-h-[240px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                <tr>
                  <th className="py-2 px-2.5 font-semibold">ID</th>
                  <th className="py-2 px-2.5 font-semibold">Closure Start</th>
                  <th className="py-2 px-2.5 font-semibold">Closure End</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Duration</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Closure Wk</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Weight</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5E2] tabular-nums">
                {winters.map((w) => {
                  const selected = Number(scenarioForm.scenario_id) === w.scenario_id;
                  return (
                    <tr
                      key={w.scenario_id}
                      onClick={() =>
                        setScenarioForm({
                          scenario_id: w.scenario_id,
                          closure_start: w.closure_start,
                          duration_days: w.duration_days,
                          weight: w.weight,
                        })
                      }
                      className={`cursor-pointer ${
                        selected ? "bg-[#1B433B]/8 font-medium" : "hover:bg-[#F4F7F6]"
                      }`}
                    >
                      <td className="py-1.5 px-2.5">#{w.scenario_id}</td>
                      <td className="py-1.5 px-2.5">{w.closure_start}</td>
                      <td className="py-1.5 px-2.5">{w.closure_end}</td>
                      <td className="py-1.5 px-2.5 text-right">{w.duration_days} d</td>
                      <td className="py-1.5 px-2.5 text-right">Wk {w.closure_week}</td>
                      <td className="py-1.5 px-2.5 text-right">{fmtNum(w.weight, 3)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Plan Configuration */}
      <Card className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#1B433B]">Stocking &amp; Dispatch Plan Input</h2>
            <p className="text-xs text-[#5B6D68]">
              16 weekly fractions (sum ≤ 1.0), access priority, safety multiplier, and commodity fill order.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {presets.map((preset) => (
              <Button key={preset.name} variant="secondary" size="sm" onClick={() => applyPresetPlan(preset)}>
                Load: {preset.name}
              </Button>
            ))}
            <select
              value={comparePlanKey}
              onChange={(e) => setComparePlanKey(e.target.value)}
              aria-label="Baseline plan for comparison"
              className="h-8 rounded-[8px] border border-[#DCE5E2] bg-white px-2 text-xs"
            >
              {presets.map((p) => (
                <option key={p.name} value={p.name}>
                  Compare baseline: {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
          <div className="lg:col-span-8 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-medium text-[#1B433B]">
                Weekly Dispatch Fractions (Weeks 0–15) · Sum:{" "}
                <span className={`tabular-nums ${fractionSum > 1 + 1e-9 ? "text-[#B54747]" : "text-[#287A58]"}`}>
                  {fractionSum.toFixed(4)}
                </span>
              </span>
              <span className="text-[#5B6D68]">
                {planLegalError ? (
                  <StatusBadge tone="danger" label="Illegal plan" />
                ) : (
                  <StatusBadge tone="ok" label="engine.plan.is_legal = True" />
                )}
              </span>
            </div>

            <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
              {planForm.weekly_fractions.map((val, idx) => (
                <label
                  key={idx}
                  className={`flex flex-col gap-1 rounded-[8px] border p-1.5 ${
                    idx >= derived.cWeek ? "bg-[#C18B52]/8 border-[#C18B52]/30" : "border-[#DCE5E2] bg-white"
                  }`}
                >
                  <span className="text-[10px] text-[#5B6D68] flex justify-between">
                    <span>W{idx}</span>
                    {idx >= derived.cWeek ? <span className="text-[#8F5F2B]">closed</span> : null}
                  </span>
                  <input
                    type="number"
                    min="0"
                    max="1"
                    step="0.01"
                    value={val}
                    onChange={(e) => {
                      const next = [...planForm.weekly_fractions];
                      next[idx] = Number(e.target.value);
                      setPlanForm((p) => ({ ...p, name: "Custom plan", weekly_fractions: next }));
                    }}
                    className="w-full text-xs font-medium tabular-nums focus:outline-none"
                  />
                </label>
              ))}
            </div>

            {planLegalError ? (
              <div className="text-xs text-[#B54747] font-medium">{planLegalError}</div>
            ) : null}
          </div>

          <div className="lg:col-span-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="font-medium text-[#5B6D68]">
                  Access priority ({Number(planForm.access_priority).toFixed(2)})
                </span>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={planForm.access_priority}
                  onChange={(e) =>
                    setPlanForm((p) => ({ ...p, name: "Custom plan", access_priority: Number(e.target.value) }))
                  }
                  className="accent-[#1B433B]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-medium text-[#5B6D68]">
                  Safety mult ({Number(planForm.safety_multiplier).toFixed(1)}×)
                </span>
                <input
                  type="range"
                  min="0.5"
                  max="3.0"
                  step="0.1"
                  value={planForm.safety_multiplier}
                  onChange={(e) =>
                    setPlanForm((p) => ({ ...p, name: "Custom plan", safety_multiplier: Number(e.target.value) }))
                  }
                  className="accent-[#1B433B]"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-[#5B6D68]">Optional week capacity (MT; blank = target / 4)</span>
              <input
                type="number"
                min="1"
                step="1"
                placeholder="Auto (total target / 4)"
                value={planForm.week_capacity_mt}
                onChange={(e) => setPlanForm((p) => ({ ...p, week_capacity_mt: e.target.value }))}
                className="h-8 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
              />
            </label>

            <div>
              <div className="font-medium text-[#5B6D68] mb-1.5">Commodity Fill Order (1 = highest priority)</div>
              <div className="space-y-1">
                {planForm.commodity_order.map((c, idx) => (
                  <div
                    key={c}
                    className="flex items-center justify-between px-2.5 py-1 rounded-[6px] border border-[#DCE5E2] bg-[#F4F7F6]"
                  >
                    <span className="capitalize font-medium text-[#1B433B]">
                      {idx + 1}. {c}
                    </span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveCommodity(idx, -1)}
                        className="px-1.5 py-0.5 rounded border border-[#DCE5E2] bg-white disabled:opacity-40 cursor-pointer"
                        aria-label={`Move ${c} up`}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={idx === planForm.commodity_order.length - 1}
                        onClick={() => moveCommodity(idx, 1)}
                        className="px-1.5 py-0.5 rounded border border-[#DCE5E2] bg-white disabled:opacity-40 cursor-pointer"
                        aria-label={`Move ${c} down`}
                      >
                        ↓
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* Side-by-side comparison if active */}
      {compareResult ? (
        <Card>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-[#1B433B]">Side-by-side Plan Comparison</h2>
            <Button variant="secondary" size="sm" onClick={() => setCompareResult(null)}>
              Close comparison
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                <tr>
                  <th className="py-2 px-3 font-semibold">Metric</th>
                  <th className="py-2 px-3 font-semibold text-right">{compareResult.plan_a.plan.name}</th>
                  <th className="py-2 px-3 font-semibold text-right">{compareResult.plan_b.plan.name}</th>
                  <th className="py-2 px-3 font-semibold text-right">Delta (A − B)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5E2]">
                {[
                  ["Score total (cost units)", compareResult.plan_a.kpis.score_total, compareResult.plan_b.kpis.score_total, 0],
                  ["Target (MT)", compareResult.plan_a.kpis.total_target_mt, compareResult.plan_b.kpis.total_target_mt, 2],
                  ["Delivered (MT)", compareResult.plan_a.kpis.delivered_mt, compareResult.plan_b.kpis.delivered_mt, 2],
                  ["Undelivered (MT)", compareResult.plan_a.kpis.undelivered_mt, compareResult.plan_b.kpis.undelivered_mt, 2],
                  ["Centres short", compareResult.plan_a.kpis.centres_short, compareResult.plan_b.kpis.centres_short, 0],
                  ["Total shortage days", compareResult.plan_a.kpis.total_shortage_days, compareResult.plan_b.kpis.total_shortage_days, 1],
                  ["Transport cost (cost units)", compareResult.plan_a.kpis.transport_cost, compareResult.plan_b.kpis.transport_cost, 0],
                ].map(([label, a, b, dec]) => {
                  const delta = Number(a) - Number(b);
                  return (
                    <tr key={label}>
                      <td className="py-2 px-3 font-medium text-[#1B433B]">{label}</td>
                      <td className="py-2 px-3 text-right">{fmtNum(a, dec)}</td>
                      <td className="py-2 px-3 text-right">{fmtNum(b, dec)}</td>
                      <td className="py-2 px-3 text-right font-medium">
                        {delta > 0 ? `+${fmtNum(delta, dec)}` : fmtNum(delta, dec)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {/* Simulation Results */}
      {simResult ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
            <KpiCard label="Target" unit="MT" value={fmtNum(simResult.kpis.total_target_mt, 1)} />
            <KpiCard label="Delivered" unit="MT" value={fmtNum(simResult.kpis.delivered_mt, 1)} tone="success" />
            <KpiCard label="Undelivered" unit="MT" value={fmtNum(simResult.kpis.undelivered_mt, 1)} tone={simResult.kpis.undelivered_mt > 0 ? "warning" : "default"} />
            <KpiCard label="Transport cost" unit="cost units" value={fmtCompactCost(simResult.kpis.transport_cost)} />
            <KpiCard label="Score" unit="cost units" value={fmtCompactCost(simResult.kpis.score_total)} />
            <KpiCard label="Centres short" unit="count" value={`${simResult.kpis.centres_short} / ${simResult.kpis.total_centres}`} tone={simResult.kpis.centres_short > 0 ? "danger" : "success"} />
            <KpiCard label="Shortage days" unit="pair-days" value={fmtNum(simResult.kpis.total_shortage_days, 1)} tone={simResult.kpis.total_shortage_days > 0 ? "danger" : "success"} />
            <KpiCard label="Isolated" unit="weeks" value={simResult.kpis.weeks_isolated} subtext={`${simResult.winter.duration_days} days`} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <Card className="xl:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div className="flex flex-wrap gap-2">
                  {[
                    ["timeline", "Weekly Timeline (W0–W15)"],
                    ["routes", `Route & Closure Cut-offs (${simResult.centre_rows.length})`],
                    ["shortages", `Shortages & Leftover (${simResult.shortage_details.length})`],
                  ].map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setResultTab(id)}
                      className={`px-3 py-1.5 rounded-[8px] text-xs font-medium cursor-pointer ${
                        resultTab === id
                          ? "bg-[#1B433B] text-white"
                          : "bg-[#F4F7F6] text-[#1F302C] hover:bg-[#DCE5E2]/70"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {resultTab === "timeline" ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs tabular-nums">
                    <thead className="bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                      <tr>
                        <th className="py-2 px-2.5 font-semibold">Week</th>
                        <th className="py-2 px-2.5 font-semibold">Week Start</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Fraction</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Budget (MT)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Dispatched (MT)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Arrivals (MT)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Stranded (MT)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Cum. Delivered</th>
                        <th className="py-2 px-2.5 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE5E2]">
                      {simResult.weekly_timeline.map((row) => (
                        <tr key={row.week} className={row.status === "closed" ? "bg-[#C18B52]/5" : ""}>
                          <td className="py-2 px-2.5 font-medium">W{row.week}</td>
                          <td className="py-2 px-2.5">{row.week_start}</td>
                          <td className="py-2 px-2.5 text-right">{fmtNum(row.fraction, 4)}</td>
                          <td className="py-2 px-2.5 text-right">{fmtNum(row.budget_mt, 2)}</td>
                          <td className="py-2 px-2.5 text-right font-medium">{fmtNum(row.dispatched_mt, 2)}</td>
                          <td className="py-2 px-2.5 text-right">{fmtNum(row.arrivals_mt, 2)}</td>
                          <td className="py-2 px-2.5 text-right text-[#8F5F2B]">{fmtNum(row.stranded_mt, 2)}</td>
                          <td className="py-2 px-2.5 text-right font-medium">{fmtNum(row.cumulative_delivered_mt, 2)}</td>
                          <td className="py-2 px-2.5">
                            {row.status === "closed" ? (
                              <StatusBadge tone="danger" label="Road closed" />
                            ) : row.status === "arrival_stranded" ? (
                              <StatusBadge tone="warning" label="Arrivals stranded" />
                            ) : row.status === "no_dispatch" ? (
                              <StatusBadge tone="info" label="Zero budget" />
                            ) : (
                              <StatusBadge tone="ok" label="Dispatched" />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {resultTab === "routes" ? (
                <div className="overflow-x-auto max-h-[420px]">
                  <table className="w-full text-left border-collapse text-xs tabular-nums">
                    <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                      <tr>
                        <th className="py-2 px-2.5 font-semibold">Centre</th>
                        <th className="py-2 px-2.5 font-semibold">Access</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Travel Wks</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Last Safe Dispatch</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Delivered (MT)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Stranded (MT)</th>
                        <th className="py-2 px-2.5 font-semibold">Route Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE5E2]">
                      {simResult.centre_rows.map((r) => (
                        <tr key={r.centre_id}>
                          <td className="py-2 px-2.5 font-medium text-[#1B433B]">{r.name}</td>
                          <td className="py-2 px-2.5 capitalize">{r.access_class.replace("_", "-")}</td>
                          <td className="py-2 px-2.5 text-right">{r.travel_weeks} wk</td>
                          <td className="py-2 px-2.5 text-right">
                            {r.last_safe_dispatch_week >= 0 ? `Week ${r.last_safe_dispatch_week}` : "None (closed)"}
                          </td>
                          <td className="py-2 px-2.5 text-right">{fmtNum(r.delivered_mt, 2)}</td>
                          <td className="py-2 px-2.5 text-right">{fmtNum(r.stranded_mt, 2)}</td>
                          <td className="py-2 px-2.5">
                            {r.stranded_mt > 0 ? (
                              <StatusBadge tone="warning" label="Stranded cargo" />
                            ) : (
                              <StatusBadge tone="ok" label="Clear" />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {resultTab === "shortages" ? (
                simResult.shortage_details.length === 0 ? (
                  <StateNotice type="success" title="No shortages or excess stock" message="Every centre met demand exactly." />
                ) : (
                  <div className="overflow-x-auto max-h-[420px]">
                    <table className="w-full text-left border-collapse text-xs tabular-nums">
                      <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
                        <tr>
                          <th className="py-2 px-2.5 font-semibold">Centre</th>
                          <th className="py-2 px-2.5 font-semibold">Circle</th>
                          <th className="py-2 px-2.5 font-semibold">Commodity</th>
                          <th className="py-2 px-2.5 font-semibold text-right">Shortage Days</th>
                          <th className="py-2 px-2.5 font-semibold text-right">Max Shortage (MT)</th>
                          <th className="py-2 px-2.5 font-semibold text-right">Leftover (MT)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DCE5E2]">
                        {simResult.shortage_details.map((s, idx) => (
                          <tr key={`${s.centre_id}-${s.commodity}-${idx}`}>
                            <td className="py-2 px-2.5 font-medium text-[#1B433B]">{s.centre_name}</td>
                            <td className="py-2 px-2.5">{s.circle}</td>
                            <td className="py-2 px-2.5 capitalize">{s.commodity}</td>
                            <td className="py-2 px-2.5 text-right font-medium text-[#B54747]">
                              {fmtNum(s.shortage_days, 2)}
                            </td>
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

            {/* Score breakdown panel */}
            <Card className="xl:col-span-4">
              <h2 className="text-base font-semibold text-[#1B433B]">Score Breakdown (cost units)</h2>
              <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Direct output of engine.breakdown(outcome)</p>
              <dl className="space-y-2.5 text-xs tabular-nums">
                {[
                  ["Weighted shortage days", fmtNum(simResult.breakdown.weighted_shortage_days, 2)],
                  ["Shortage cost", fmtCost(simResult.breakdown.shortage_cost)],
                  ["Excess MT", `${fmtNum(simResult.breakdown.excess_mt, 2)} MT`],
                  ["Excess cost", fmtCost(simResult.breakdown.excess_cost)],
                  ["Transport cost", fmtCost(simResult.breakdown.transport_cost)],
                  ["Delivered MT", `${fmtNum(simResult.breakdown.delivered_mt, 2)} MT`],
                  ["Undelivered MT", `${fmtNum(simResult.breakdown.undelivered_mt, 2)} MT`],
                  ["Centres short", `${fmtNum(simResult.breakdown.centres_short, 0)}`],
                ].map(([label, val]) => (
                  <div key={label} className="flex justify-between py-1.5 border-b border-[#DCE5E2]">
                    <dt className="text-[#5B6D68]">{label}</dt>
                    <dd className="font-semibold text-[#1B433B]">{val}</dd>
                  </div>
                ))}
                <div className="flex justify-between pt-2 text-sm">
                  <dt className="font-bold text-[#1B433B]">Total score</dt>
                  <dd className="font-bold text-[#1B433B]">{fmtCost(simResult.breakdown.total)}</dd>
                </div>
              </dl>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
