import { ArrowDown, ArrowUp, GripVertical, Play, RotateCcw, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import {
  Button,
  Card,
  PageHeader,
  StateNotice,
  StatusBadge,
} from "../components/UiPrimitives";

const DRAFT_KEY = "sanchay_stocking_plan_draft_v1";

function weekStartLabel(weekIndex) {
  const base = new Date(Date.UTC(2026, 8, 1)); // Sep 1
  base.setUTCDate(base.getUTCDate() + weekIndex * 7);
  return base.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}

function toPercentages(fractions) {
  const raw = (fractions || []).map((f) => Number((Number(f || 0) * 100).toFixed(2)));
  const sum = raw.reduce((a, b) => a + b, 0);
  if (raw.length === 16 && Math.abs(sum - 100) > 0.001 && sum > 0) {
    raw[15] = Number((raw[15] + (100 - sum)).toFixed(2));
  }
  return raw;
}

export function StockingPlansScreen({
  selectedSeasonId,
  onStartSimulation,
}) {
  const [backendDefault, setBackendDefault] = useState(null);
  const [winters, setWinters] = useState([]);
  const [planName, setPlanName] = useState("");
  const [weeklyPcts, setWeeklyPcts] = useState(Array(16).fill(6.25));
  const [safetyMult, setSafetyMult] = useState(1.5);
  const [accessPriorityUi, setAccessPriorityUi] = useState(0); // 0 to 2 scale
  const [commodityOrder, setCommodityOrder] = useState([]);
  const [dragIdx, setDragIdx] = useState(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const res = await api.getScenarios();
        if (!active) return;
        const activePlan = res.active_plan || res.preset_plans?.[0];
        setBackendDefault(activePlan);
        setWinters(res.winters || []);

        const draftRaw = window.localStorage.getItem(DRAFT_KEY);
        if (draftRaw) {
          try {
            const draft = JSON.parse(draftRaw);
            if (draft?.weeklyPcts?.length === 16 && draft?.commodityOrder?.length === 5) {
              setPlanName(draft.planName || activePlan.name);
              setWeeklyPcts(draft.weeklyPcts);
              setSafetyMult(Number(draft.safetyMult ?? activePlan.safety_multiplier));
              setAccessPriorityUi(Number(draft.accessPriorityUi ?? activePlan.access_priority * 2));
              setCommodityOrder(draft.commodityOrder);
              setStatusMsg("Loaded saved draft configuration.");
              setLoading(false);
              return;
            }
          } catch {
            // ignore corrupted draft
          }
        }

        if (activePlan) {
          setPlanName(activePlan.name || "Winter Stocking Plan");
          setWeeklyPcts(toPercentages(activePlan.weekly_fractions));
          setSafetyMult(Number(activePlan.safety_multiplier));
          setAccessPriorityUi(Number((activePlan.access_priority * 2).toFixed(2)));
          setCommodityOrder([...activePlan.commodity_order]);
        }
      } catch (err) {
        if (active) setError(err.message || "Failed to load stocking plan defaults.");
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  const totalPct = useMemo(
    () => Number(weeklyPcts.reduce((acc, v) => acc + Number(v || 0), 0).toFixed(2)),
    [weeklyPcts]
  );

  const selectedWinter = useMemo(
    () => winters.find((w) => String(w.scenario_id) === String(selectedSeasonId)) || winters[0],
    [winters, selectedSeasonId]
  );

  const validationErrors = useMemo(() => {
    const errs = [];
    if (!planName.trim()) errs.push("Plan name is required.");
    if (weeklyPcts.some((v) => !Number.isFinite(Number(v)) || Number(v) < 0)) {
      errs.push("All weekly percentages must be 0% or higher.");
    }
    if (Math.abs(totalPct - 100) > 0.05) {
      errs.push(`Total weekly dispatch is ${totalPct.toFixed(2)}% — it must equal 100%.`);
    }
    if (safetyMult < 0.5 || safetyMult > 3.0) {
      errs.push("Safety multiplier must stay within legal engine range 0.5× to 3.0×.");
    }
    if (accessPriorityUi < 0 || accessPriorityUi > 2) {
      errs.push("Access priority must be between 0 and 2.");
    }
    if (commodityOrder.length !== 5 || new Set(commodityOrder).size !== 5) {
      errs.push("Commodity load order must contain all 5 unique commodities.");
    }
    return errs;
  }, [planName, weeklyPcts, totalPct, safetyMult, accessPriorityUi, commodityOrder]);

  const accessDescription = useMemo(() => {
    if (accessPriorityUi < 0.5) return "Prioritises outstanding demand need across centres.";
    if (accessPriorityUi < 1.5) return "Balances outstanding demand need with village access difficulty.";
    return "Strongly prioritises harder-to-reach track and walk-in villages.";
  }, [accessPriorityUi]);

  const isSafetyModified = backendDefault
    ? Math.abs(safetyMult - Number(backendDefault.safety_multiplier)) > 0.01
    : false;

  function handleResetToDefault() {
    if (!backendDefault) return;
    window.localStorage.removeItem(DRAFT_KEY);
    setPlanName(backendDefault.name || "Winter Stocking Plan");
    setWeeklyPcts(toPercentages(backendDefault.weekly_fractions));
    setSafetyMult(Number(backendDefault.safety_multiplier));
    setAccessPriorityUi(Number((backendDefault.access_priority * 2).toFixed(2)));
    setCommodityOrder([...backendDefault.commodity_order]);
    setStatusMsg("Reset configuration to backend engine defaults.");
    setError("");
  }

  function handleSaveDraft() {
    window.localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        planName,
        weeklyPcts,
        safetyMult,
        accessPriorityUi,
        commodityOrder,
      })
    );
    setStatusMsg("Draft saved locally. Click RUN WINTER SIMULATION to evaluate on the backend.");
  }

  function moveCommodity(idx, delta) {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= commodityOrder.length) return;
    const copy = [...commodityOrder];
    [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
    setCommodityOrder(copy);
  }

  function handleDrop(targetIdx) {
    if (dragIdx === null || dragIdx === targetIdx) {
      setDragIdx(null);
      return;
    }
    const copy = [...commodityOrder];
    const [moved] = copy.splice(dragIdx, 1);
    copy.splice(targetIdx, 0, moved);
    setCommodityOrder(copy);
    setDragIdx(null);
  }

  function handleRunSimulation() {
    if (validationErrors.length > 0) {
      setError(validationErrors[0]);
      return;
    }
    setError("");
    const fractions = weeklyPcts.map((p) => Number(p) / 100);
    const fracSum = fractions.reduce((a, b) => a + b, 0);
    const normalizedFractions = fracSum > 1.0 ? fractions.map((f) => f / fracSum) : fractions;

    const planPayload = {
      name: planName.trim(),
      weekly_fractions: normalizedFractions,
      access_priority: Number((accessPriorityUi / 2).toFixed(4)), // Map 0-2 UI scale to engine's legal [0, 1]
      safety_multiplier: Number(safetyMult),
      commodity_order: commodityOrder,
    };

    onStartSimulation?.({
      scenario_id: selectedWinter?.scenario_id,
      plan: planPayload,
    });
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader title="Stocking Plans" description="Configure the four stocking parameters and run the winter simulation." />
        <StateNotice type="loading" title="Loading engine plan configuration..." />
      </div>
    );
  }

  const maxWeekPct = Math.max(10, ...weeklyPcts);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Stocking Plans"
        description="Configure weekly dispatch shares, safety buffer, access priority, and commodity load order."
        badge={
          selectedWinter ? (
            <StatusBadge
              tone="info"
              label={`Season 2026–27 · Scenario #${selectedWinter.scenario_id} (${selectedWinter.closure_start})`}
            />
          ) : null
        }
        right={
          <>
            <Button variant="secondary" size="sm" onClick={handleResetToDefault}>
              <RotateCcw className="w-3.5 h-3.5" />
              Reset configuration
            </Button>
            <Button variant="secondary" size="sm" onClick={handleSaveDraft}>
              <Save className="w-3.5 h-3.5" />
              Save draft
            </Button>
            <Button variant="gold" onClick={handleRunSimulation} disabled={validationErrors.length > 0}>
              <Play className="w-4 h-4" />
              RUN WINTER SIMULATION
            </Button>
          </>
        }
      />

      {error ? <StateNotice type="error" title="Validation or simulation error" message={error} /> : null}
      {statusMsg ? <StateNotice type="success" title="Status" message={statusMsg} /> : null}

      {/* Two-Column Layout: Left Configuration, Right Live Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Configuration */}
        <div className="xl:col-span-8 space-y-5">
          {/* Plan Metadata */}
          <Card>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <label className="flex flex-col gap-1.5">
                <span className="font-semibold text-[#0C2230]">Plan name</span>
                <input
                  type="text"
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  placeholder="Enter stocking plan name..."
                  className="h-9 rounded-[8px] border border-[#0C2230]/20 bg-white px-3 text-sm text-[#0C2230] focus:outline-none focus:ring-2 focus:ring-[#173C48]/35"
                />
              </label>
              <div className="flex flex-col gap-1.5">
                <span className="font-semibold text-[#0C2230]">Selected winter season</span>
                <div className="h-9 rounded-[8px] border border-[#0C2230]/15 bg-[#F4F1E9]/60 px-3 flex items-center text-xs text-[#173C48] font-medium tabular-nums">
                  {selectedWinter
                    ? `2026–27 · Scenario #${selectedWinter.scenario_id} (Closure ${selectedWinter.closure_start}, ${selectedWinter.duration_days}d)`
                    : "2026–27"}
                </div>
              </div>
            </div>
          </Card>

          {/* Setting 1: 16-week Dispatch Distribution */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">
                  1. Weekly Dispatch Distribution (16 Weeks from 1 Sep)
                </h2>
                <p className="text-xs text-[#173C48]/75">
                  Edit the share (%) of target stock dispatched each week. Total must equal 100%.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge
                  tone={Math.abs(totalPct - 100) <= 0.05 ? "ok" : "critical"}
                  label={`Total: ${totalPct.toFixed(2)}%`}
                />
                <Button variant="secondary" size="sm" onClick={handleResetToDefault}>
                  Reset to default
                </Button>
              </div>
            </div>

            {/* Graphical 16-week Timeline Bars */}
            <div className="rounded-[10px] border border-[#0C2230]/12 bg-[#F4F1E9]/50 p-3">
              <div className="grid grid-cols-16 gap-1.5 items-end h-28">
                {weeklyPcts.map((pct, idx) => {
                  const barH = Math.max(4, Math.min(100, (Number(pct || 0) / maxWeekPct) * 100));
                  const isClosed = selectedWinter && idx >= selectedWinter.closure_week;
                  return (
                    <div key={idx} className="flex flex-col items-center justify-end h-full gap-1">
                      <span className="text-[9px] text-[#173C48] tabular-nums">{Number(pct).toFixed(0)}%</span>
                      <div
                        className={`w-full rounded-t-[3px] transition-all ${
                          isClosed ? "bg-[#B76D59]/75" : "bg-[#173C48]"
                        }`}
                        style={{ height: `${barH}%` }}
                        title={`Week ${idx} (${weekStartLabel(idx)}): ${pct}%${isClosed ? " — road closed" : ""}`}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="grid grid-cols-16 gap-1.5 mt-1.5 text-center text-[9px] text-[#173C48]/80 tabular-nums">
                {weeklyPcts.map((_, idx) => (
                  <span key={idx}>W{idx}</span>
                ))}
              </div>
            </div>

            {/* 16-week Numeric Percentage Inputs */}
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
              {weeklyPcts.map((pct, idx) => {
                const isClosed = selectedWinter && idx >= selectedWinter.closure_week;
                return (
                  <label
                    key={idx}
                    className={`flex flex-col gap-1 rounded-[8px] border p-2 text-xs ${
                      isClosed ? "border-[#B76D59]/35 bg-[#B76D59]/6" : "border-[#0C2230]/15 bg-white"
                    }`}
                  >
                    <span className="text-[10px] text-[#173C48]/75 flex justify-between">
                      <span className="font-semibold text-[#0C2230]">W{idx}</span>
                      <span>{weekStartLabel(idx)}</span>
                    </span>
                    <div className="flex items-center gap-0.5">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.25"
                        value={pct}
                        onChange={(e) => {
                          const next = [...weeklyPcts];
                          next[idx] = Number(e.target.value);
                          setWeeklyPcts(next);
                        }}
                        className="w-full font-semibold text-[#0C2230] tabular-nums focus:outline-none"
                      />
                      <span className="text-[10px] text-[#173C48]/70">%</span>
                    </div>
                  </label>
                );
              })}
            </div>
          </Card>

          {/* Setting 2 & 3: Safety Multiplier + Access Priority */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <Card className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">2. Safety Multiplier</h2>
                  <p className="text-xs text-[#173C48]/75 mt-0.5">
                    Controls the stocking buffer above the 3-month legal minimum requirement.
                  </p>
                </div>
                <StatusBadge
                  tone={isSafetyModified ? "warning" : "ok"}
                  label={isSafetyModified ? "Manual override" : "Engine default"}
                />
              </div>

              <div className="flex items-center gap-3 pt-1">
                <input
                  type="range"
                  min="0.5"
                  max="3.0"
                  step="0.1"
                  value={safetyMult}
                  onChange={(e) => setSafetyMult(Number(e.target.value))}
                  aria-label="Safety multiplier"
                  className="flex-1 accent-[#0C2230]"
                />
                <span className="w-14 text-right font-bold text-lg text-[#0C2230] tabular-nums">
                  {Number(safetyMult).toFixed(1)}×
                </span>
              </div>

              <div className="rounded-[8px] bg-[#F4F1E9]/70 border border-[#0C2230]/12 p-2.5 text-[11px] text-[#173C48] space-y-1">
                <div>
                  Engine-derived default: <strong>{backendDefault ? `${backendDefault.safety_multiplier}×` : "1.5×"}</strong>
                </div>
                <div>
                  Current setting: <strong>{Number(safetyMult).toFixed(1)}×</strong> ({isSafetyModified ? "manually adjusted" : "matches engine default"}).
                </div>
              </div>
            </Card>

            <Card className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">3. Access Priority</h2>
                  <p className="text-xs text-[#173C48]/75 mt-0.5">
                    Balances outstanding demand against route isolation difficulty (0 to 2).
                  </p>
                </div>
                <span className="text-lg font-bold text-[#0C2230] tabular-nums">
                  {Number(accessPriorityUi).toFixed(1)}
                </span>
              </div>

              <input
                type="range"
                min="0"
                max="2"
                step="0.1"
                value={accessPriorityUi}
                onChange={(e) => setAccessPriorityUi(Number(e.target.value))}
                aria-label="Access priority"
                className="w-full accent-[#0C2230]"
              />

              <div className="flex justify-between text-[10px] text-[#173C48]/75">
                <span>0 · Outstanding need</span>
                <span>1 · Balanced</span>
                <span>2 · Remote villages</span>
              </div>

              <div className="rounded-[8px] bg-[#F4F1E9]/70 border border-[#0C2230]/12 p-2.5 text-[11px] text-[#173C48]">
                <div className="font-semibold text-[#0C2230]">{accessDescription}</div>
                <div className="mt-0.5 text-[#173C48]/75 tabular-nums">
                  Submitted engine weight: {(accessPriorityUi / 2).toFixed(2)} (on engine.plan [0.00–1.00] scale).
                </div>
              </div>
            </Card>
          </div>

          {/* Setting 4: Drag-and-Drop Commodity Load Order */}
          <Card className="space-y-3">
            <div>
              <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">4. Commodity Load Order</h2>
              <p className="text-xs text-[#173C48]/75">
                Drag and drop rows (or use arrows) to set the order in which each centre&apos;s weekly MT grant is filled.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
              {commodityOrder.map((comm, idx) => (
                <div
                  key={comm}
                  draggable
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDrop(idx)}
                  className={`rounded-[10px] border p-3 flex flex-col justify-between gap-2 bg-[#F4F1E9]/50 cursor-grab active:cursor-grabbing ${
                    dragIdx === idx ? "border-[#B89560] bg-[#B89560]/12" : "border-[#0C2230]/15"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0C2230] capitalize">
                      <GripVertical className="w-3.5 h-3.5 text-[#173C48]/60" />
                      {idx + 1}. {comm}
                    </span>
                  </div>
                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveCommodity(idx, -1)}
                      aria-label={`Move ${comm} earlier`}
                      className="p-1 rounded border border-[#0C2230]/15 bg-white disabled:opacity-40 cursor-pointer"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === commodityOrder.length - 1}
                      onClick={() => moveCommodity(idx, 1)}
                      aria-label={`Move ${comm} later`}
                      className="p-1 rounded border border-[#0C2230]/15 bg-white disabled:opacity-40 cursor-pointer"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* Right: Live Configuration Summary */}
        <div className="xl:col-span-4 space-y-4 xl:sticky xl:top-18">
          <Card className="space-y-4">
            <div className="flex items-center justify-between border-b border-[#0C2230]/12 pb-3">
              <div>
                <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">Live Configuration Summary</h2>
                <p className="text-xs text-[#173C48]/70">Ready to submit to Python engine</p>
              </div>
              <StatusBadge
                tone={validationErrors.length === 0 ? "ok" : "critical"}
                label={validationErrors.length === 0 ? "Valid" : "Check inputs"}
              />
            </div>

            <dl className="space-y-2.5 text-xs tabular-nums">
              <div className="flex justify-between gap-2">
                <dt className="text-[#173C48]/75">Plan name</dt>
                <dd className="font-semibold text-[#0C2230] text-right">{planName || "—"}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#173C48]/75">Total dispatch share</dt>
                <dd className={`font-bold ${Math.abs(totalPct - 100) <= 0.05 ? "text-[#648A75]" : "text-[#B76D59]"}`}>
                  {totalPct.toFixed(2)}%
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#173C48]/75">Active dispatch weeks</dt>
                <dd className="font-semibold text-[#0C2230]">
                  {weeklyPcts.filter((p) => Number(p) > 0).length} / 16 weeks
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#173C48]/75">Safety multiplier</dt>
                <dd className="font-semibold text-[#0C2230]">{Number(safetyMult).toFixed(1)}×</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#173C48]/75">Access priority</dt>
                <dd className="font-semibold text-[#0C2230]">
                  {Number(accessPriorityUi).toFixed(1)} / 2.0 (engine {(accessPriorityUi / 2).toFixed(2)})
                </dd>
              </div>
              <div className="pt-2 border-t border-[#0C2230]/10">
                <dt className="text-[#173C48]/75 mb-1">Load sequence</dt>
                <dd className="font-semibold text-[#0C2230] capitalize">
                  {commodityOrder.join(" → ")}
                </dd>
              </div>
            </dl>

            {validationErrors.length > 0 ? (
              <div className="rounded-[8px] border border-[#B76D59]/40 bg-[#B76D59]/10 p-3 text-xs text-[#7F3926] space-y-1">
                {validationErrors.map((err, i) => (
                  <div key={i}>• {err}</div>
                ))}
              </div>
            ) : null}

            <Button
              variant="gold"
              className="w-full"
              onClick={handleRunSimulation}
              disabled={validationErrors.length > 0}
            >
              <Play className="w-4 h-4" />
              RUN WINTER SIMULATION
            </Button>
          </Card>
        </div>
      </div>
    </div>
  );
}
