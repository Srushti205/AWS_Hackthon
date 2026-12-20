import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Play,
  RotateCcw,
  Save,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import {
  Button,
  Card,
  PageHeader,
  StateNotice,
  StatusBadge,
  fmtNum,
} from "../components/UiPrimitives";

const DRAFT_KEY = "sanchay_stocking_plan_draft_v1";

function weekDateRange(weekIndex) {
  const start = new Date(Date.UTC(2026, 8, 1)); // Sep 1
  start.setUTCDate(start.getUTCDate() + weekIndex * 7);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  const fmt = (d) =>
    d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
  return { start: fmt(start), end: fmt(end) };
}

function phaseDateRange(startWeek, endWeek) {
  const a = weekDateRange(startWeek).start;
  const b = weekDateRange(endWeek).end;
  return `${a} – ${b}`;
}

function toPercentages(fractions) {
  const raw = (fractions || []).map((f) => Number((Number(f || 0) * 100).toFixed(2)));
  const sum = raw.reduce((a, b) => a + b, 0);
  if (raw.length === 16 && Math.abs(sum - 100) > 0.001 && sum > 0) {
    raw[15] = Number((raw[15] + (100 - sum)).toFixed(2));
  }
  return raw;
}

const PHASES = [
  { id: 0, label: "Phase 1", rangeLabel: "Weeks 0–3", start: 0, end: 3 },
  { id: 1, label: "Phase 2", rangeLabel: "Weeks 4–7", start: 4, end: 7 },
  { id: 2, label: "Phase 3", rangeLabel: "Weeks 8–11", start: 8, end: 11 },
  { id: 3, label: "Phase 4", rangeLabel: "Weeks 12–15", start: 12, end: 15 },
];

export function StockingPlansScreen({
  selectedSeasonId,
  totalTargetMt = 0,
  onStartSimulation,
}) {
  const { t } = useTranslation();
  const [backendDefault, setBackendDefault] = useState(null);
  const [winters, setWinters] = useState([]);
  const [planName, setPlanName] = useState("");
  const [weeklyPcts, setWeeklyPcts] = useState(Array(16).fill(6.25));
  const [selectedWeek, setSelectedWeek] = useState(0);
  const [expandedPhases, setExpandedPhases] = useState({ 0: true, 1: false, 2: false, 3: false });
  const [safetyMult, setSafetyMult] = useState(1.5);
  const [accessPriorityUi, setAccessPriorityUi] = useState(0);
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

  const remainingPct = useMemo(() => Number((100 - totalPct).toFixed(2)), [totalPct]);

  const effectiveTargetMt = Number(totalTargetMt || 0);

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

  function weekMt(pct) {
    return effectiveTargetMt > 0 ? (Number(pct || 0) / 100) * effectiveTargetMt : 0;
  }

  function isWeekClosed(idx) {
    return Boolean(selectedWinter && idx >= selectedWinter.closure_week);
  }

  function weekNeedsAttention(idx) {
    const val = Number(weeklyPcts[idx] || 0);
    return !Number.isFinite(val) || val < 0 || (isWeekClosed(idx) && val > 0);
  }

  function handleSelectWeek(idx) {
    setSelectedWeek(idx);
    const phaseId = Math.floor(idx / 4);
    setExpandedPhases((prev) => ({ ...prev, [phaseId]: true }));
  }

  function togglePhase(phaseId) {
    setExpandedPhases((prev) => ({ ...prev, [phaseId]: !prev[phaseId] }));
  }

  function handleResetEqualDistribution() {
    setWeeklyPcts(Array(16).fill(6.25));
    setStatusMsg("Reset all 16 weeks to equal distribution (6.25% each, 100.00% total).");
    setError("");
  }

  function handleDistributeRemaining() {
    const diff = Number((100 - totalPct).toFixed(2));
    if (Math.abs(diff) <= 0.001) {
      setStatusMsg("Total allocation is already 100.00%.");
      return;
    }
    // Prefer open weeks (before closure), otherwise all 16 weeks
    const openIndices = [];
    for (let i = 0; i < 16; i += 1) {
      if (!isWeekClosed(i)) openIndices.push(i);
    }
    const targets = openIndices.length > 0 ? openIndices : Array.from({ length: 16 }, (_, i) => i);
    const next = [...weeklyPcts];

    if (diff > 0) {
      const share = Math.floor((diff / targets.length) * 100) / 100;
      let leftover = Number((diff - share * targets.length).toFixed(2));
      for (let tIdx = 0; tIdx < targets.length; tIdx += 1) {
        const i = targets[tIdx];
        const add = tIdx === 0 ? share + leftover : share;
        next[i] = Number((Number(next[i] || 0) + add).toFixed(2));
      }
      setStatusMsg(`Distributed remaining ${diff.toFixed(2)}% across ${targets.length} open week(s).`);
    } else {
      // Scale down proportionally to hit 100%
      const sum = next.reduce((a, b) => a + Math.max(0, Number(b || 0)), 0) || 1;
      const scaled = next.map((v) => Number(((Math.max(0, Number(v || 0)) / sum) * 100).toFixed(2)));
      const newSum = scaled.reduce((a, b) => a + b, 0);
      scaled[targets[0]] = Number((scaled[targets[0]] + (100 - newSum)).toFixed(2));
      setWeeklyPcts(scaled);
      setStatusMsg("Scaled weekly shares proportionally to equal 100.00%.");
      return;
    }
    setWeeklyPcts(next);
  }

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

    onStartSimulation?.({
      scenario_id: selectedWinter?.scenario_id,
      plan: {
        name: planName.trim(),
        weekly_fractions: normalizedFractions,
        access_priority: Number((accessPriorityUi / 2).toFixed(4)),
        safety_multiplier: Number(safetyMult),
        commodity_order: commodityOrder,
      },
    });
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("plans.title")} description={t("plans.desc")} />
        <StateNotice type="loading" title={t("common.loading")} />
      </div>
    );
  }

  const maxWeekPct = Math.max(10, ...weeklyPcts.map((v) => Math.max(0, Number(v || 0))));
  const isTotalValid = Math.abs(totalPct - 100) <= 0.05;
  const selPct = Number(weeklyPcts[selectedWeek] || 0);
  const selRange = weekDateRange(selectedWeek);
  const selClosed = isWeekClosed(selectedWeek);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("plans.title")}
        description={t("plans.desc")}
        badge={
          selectedWinter ? (
            <StatusBadge
              tone="info"
              label={`Scenario #${selectedWinter.scenario_id} (${selectedWinter.closure_start})`}
            />
          ) : null
        }
        right={
          <>
            <Button variant="secondary" size="sm" onClick={handleResetToDefault}>
              <RotateCcw className="w-3.5 h-3.5" />
              {t("plans.resetConfig")}
            </Button>
            <Button variant="secondary" size="sm" onClick={handleSaveDraft}>
              <Save className="w-3.5 h-3.5" />
              {t("plans.saveDraft")}
            </Button>
            <Button variant="gold" onClick={handleRunSimulation} disabled={validationErrors.length > 0}>
              <Play className="w-4 h-4" />
              {t("plans.runCta")}
            </Button>
          </>
        }
      />

      {error ? <StateNotice type="error" title="Validation error" message={error} /> : null}
      {statusMsg ? <StateNotice type="success" title="Status" message={statusMsg} /> : null}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Plan Metadata + 16-week Dispatch Timeline */}
        <div className="xl:col-span-7 space-y-5">
          {/* Plan Metadata */}
          <Card>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <label className="flex flex-col gap-1.5">
                <span className="font-semibold text-[#0C2230]">{t("plans.planName")}</span>
                <input
                  type="text"
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  placeholder="Enter stocking plan name..."
                  className="h-9 rounded-[8px] border border-[#0C2230]/20 bg-white px-3 text-sm text-[#0C2230] focus:outline-none focus:ring-2 focus:ring-[#173C48]/35"
                />
              </label>
              <div className="flex flex-col gap-1.5">
                <span className="font-semibold text-[#0C2230]">{t("plans.season")}</span>
                <div className="h-9 rounded-[8px] border border-[#0C2230]/15 bg-[#F4F1E9]/60 px-3 flex items-center text-xs text-[#173C48] font-medium tabular-nums">
                  {selectedWinter
                    ? `Scenario #${selectedWinter.scenario_id} (Closure ${selectedWinter.closure_start}, ${selectedWinter.duration_days}d)`
                    : "2026–27"}
                </div>
              </div>
            </div>
          </Card>

          {/* Setting 1: Horizontal 16-Week Dispatch Timeline + 4 Expandable Phases + Compact Editor */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">
                  {t("plans.weeklyTitle")}
                </h2>
                <p className="text-xs text-[#173C48]/75">
                  Click any bar or week row to adjust its dispatch share (%) and planned quantity (MT).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onClick={handleResetEqualDistribution}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset to Equal Distribution
                </Button>
                <Button variant="secondary" size="sm" onClick={handleDistributeRemaining}>
                  <Sparkles className="w-3.5 h-3.5 text-[#B89560]" />
                  Distribute Remaining Share
                </Button>
              </div>
            </div>

            {/* Prominent Total Allocation Indicator */}
            <div
              className={`rounded-[10px] border p-3.5 flex flex-wrap items-center justify-between gap-3 ${
                isTotalValid
                  ? "border-[#648A75]/45 bg-[#648A75]/10"
                  : "border-[#B76D59]/50 bg-[#B76D59]/10"
              }`}
            >
              <div className="space-y-0.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#173C48]">
                  Total Allocation
                </div>
                <div className="flex items-baseline gap-2.5 tabular-nums">
                  <span
                    className={`font-[Manrope] text-2xl font-extrabold ${
                      isTotalValid ? "text-[#2F5740]" : "text-[#7F3926]"
                    }`}
                  >
                    {totalPct.toFixed(2)}%
                  </span>
                  {effectiveTargetMt > 0 ? (
                    <span className="text-xs font-medium text-[#173C48]">
                      ({fmtNum(weekMt(totalPct), 1)} / {fmtNum(effectiveTargetMt, 1)} MT)
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {isTotalValid ? (
                  <StatusBadge tone="ok" label="Valid: Equals 100%" />
                ) : (
                  <StatusBadge
                    tone="critical"
                    label={
                      remainingPct > 0
                        ? `${remainingPct.toFixed(2)}% remaining`
                        : `${Math.abs(remainingPct).toFixed(2)}% over 100%`
                    }
                  />
                )}
              </div>
            </div>

            {/* Horizontal 16-week Bar Timeline */}
            <div className="rounded-[10px] border border-[#0C2230]/12 bg-[#F4F1E9]/50 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#173C48]/80">
                <span>16-week horizontal dispatch timeline (click a week to edit)</span>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-[#1E5649]" /> Configured
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-[#B76D59]" /> Needs attention
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-[#CBD5E1]" /> Empty (0%)
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-16 gap-1.5 items-end h-32 pt-2">
                {weeklyPcts.map((pct, idx) => {
                  const val = Number(pct || 0);
                  const barH = val > 0 ? Math.max(8, Math.min(100, (val / maxWeekPct) * 100)) : 4;
                  const attention = weekNeedsAttention(idx);
                  const selected = idx === selectedWeek;
                  const barColor = attention
                    ? "bg-[#B76D59]"
                    : val > 0
                    ? "bg-[#1E5649]"
                    : "bg-[#CBD5E1]";

                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleSelectWeek(idx)}
                      title={`Week ${idx} (${weekDateRange(idx).start}–${weekDateRange(idx).end}): ${val.toFixed(2)}%${
                        effectiveTargetMt > 0 ? ` · ${fmtNum(weekMt(val), 1)} MT` : ""
                      }${attention ? " — Needs attention" : ""}`}
                      className={`group flex flex-col items-center justify-end h-full gap-1 rounded-[6px] px-0.5 py-1 transition-all cursor-pointer ${
                        selected ? "bg-[#B89560]/20 ring-1 ring-[#B89560]" : "hover:bg-white/70"
                      }`}
                    >
                      <span className="text-[9px] font-semibold text-[#0C2230] tabular-nums">
                        {val.toFixed(0)}%
                      </span>
                      <div
                        className={`w-full rounded-t-[3px] transition-all ${barColor}`}
                        style={{ height: `${barH}%` }}
                      />
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-16 gap-1.5 text-center text-[9px] font-medium text-[#173C48]/80 tabular-nums">
                {weeklyPcts.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelectWeek(idx)}
                    className={`rounded cursor-pointer ${
                      idx === selectedWeek ? "font-bold text-[#0C2230] underline" : ""
                    }`}
                  >
                    W{idx}
                  </button>
                ))}
              </div>
            </div>

            {/* Compact Week Editor Panel */}
            <div className="rounded-[10px] border border-[#B89560]/45 bg-[#FFFDF8] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-[Manrope] text-sm font-bold text-[#0C2230]">
                    Editing Week {selectedWeek}
                  </span>
                  <span className="text-xs text-[#173C48]/80">
                    ({selRange.start} – {selRange.end})
                  </span>
                  {selClosed ? (
                    <StatusBadge tone="critical" label="Road closed / attention" />
                  ) : selPct > 0 ? (
                    <StatusBadge tone="ok" label="Configured" />
                  ) : (
                    <StatusBadge tone="neutral" label="No dispatch" />
                  )}
                </div>
                <div className="text-xs font-semibold text-[#0C2230] tabular-nums">
                  {selPct.toFixed(2)}%
                  {effectiveTargetMt > 0 ? ` · ${fmtNum(weekMt(selPct), 1)} MT` : ""}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="range"
                  min="0"
                  max="50"
                  step="0.25"
                  value={Math.max(0, Math.min(50, selPct))}
                  onChange={(e) => {
                    const next = [...weeklyPcts];
                    next[selectedWeek] = Number(e.target.value);
                    setWeeklyPcts(next);
                  }}
                  aria-label={`Week ${selectedWeek} dispatch share`}
                  className="flex-1 min-w-[160px] accent-[#1E5649]"
                />
                <div className="flex items-center gap-1 rounded-[8px] border border-[#0C2230]/20 bg-white px-2.5 py-1.5 text-xs">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.25"
                    value={weeklyPcts[selectedWeek]}
                    onChange={(e) => {
                      const next = [...weeklyPcts];
                      next[selectedWeek] = Number(e.target.value);
                      setWeeklyPcts(next);
                    }}
                    className="w-16 font-semibold text-right text-[#0C2230] tabular-nums focus:outline-none"
                  />
                  <span className="text-[#173C48]/70">%</span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const next = [...weeklyPcts];
                    next[selectedWeek] = 0;
                    setWeeklyPcts(next);
                  }}
                >
                  Clear (0%)
                </Button>
              </div>
            </div>

            {/* 4 Expandable Phases (4 weeks each) */}
            <div className="space-y-2">
              {PHASES.map((phase) => {
                const isOpen = Boolean(expandedPhases[phase.id]);
                const indices = [phase.start, phase.start + 1, phase.start + 2, phase.start + 3];
                const phaseSum = Number(
                  indices.reduce((acc, i) => acc + Number(weeklyPcts[i] || 0), 0).toFixed(2)
                );
                const phaseAttention = indices.some((i) => weekNeedsAttention(i));

                return (
                  <div
                    key={phase.id}
                    className={`rounded-[10px] border overflow-hidden ${
                      phaseAttention ? "border-[#B76D59]/45" : "border-[#0C2230]/14"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => togglePhase(phase.id)}
                      className="w-full flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-white hover:bg-[#F4F1E9]/60 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        {isOpen ? (
                          <ChevronDown className="w-4 h-4 text-[#173C48]" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-[#173C48]" />
                        )}
                        <span className="font-[Manrope] text-xs font-bold text-[#0C2230]">
                          {phase.label} ({phase.rangeLabel})
                        </span>
                        <span className="text-[11px] text-[#173C48]/75">
                          {phaseDateRange(phase.start, phase.end)}
                        </span>
                        {phaseAttention ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#B76D59]">
                            <AlertTriangle className="w-3 h-3" /> Attention
                          </span>
                        ) : null}
                      </div>
                      <div className="text-xs font-semibold text-[#0C2230] tabular-nums">
                        {phaseSum.toFixed(2)}%
                        {effectiveTargetMt > 0 ? ` · ${fmtNum(weekMt(phaseSum), 1)} MT` : ""}
                      </div>
                    </button>

                    {isOpen ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 p-3 bg-[#F4F1E9]/40 border-t border-[#0C2230]/10">
                        {indices.map((idx) => {
                          const val = Number(weeklyPcts[idx] || 0);
                          const range = weekDateRange(idx);
                          const attention = weekNeedsAttention(idx);
                          const selected = idx === selectedWeek;
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setSelectedWeek(idx)}
                              className={`text-left rounded-[8px] border p-2.5 text-xs transition-all cursor-pointer ${
                                selected
                                  ? "border-[#B89560] bg-[#FFFDF8] ring-1 ring-[#B89560]/40"
                                  : attention
                                  ? "border-[#B76D59]/45 bg-[#B76D59]/8"
                                  : "border-[#0C2230]/12 bg-white hover:bg-[#F4F1E9]/50"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-bold text-[#0C2230]">Week {idx}</span>
                                <span className="text-[10px] text-[#173C48]/70">
                                  {range.start}–{range.end}
                                </span>
                              </div>
                              <div className="mt-1.5 flex items-baseline justify-between tabular-nums">
                                <span className={`font-bold ${attention ? "text-[#B76D59]" : "text-[#1E5649]"}`}>
                                  {val.toFixed(2)}%
                                </span>
                                {effectiveTargetMt > 0 ? (
                                  <span className="text-[11px] text-[#173C48]/80">
                                    {fmtNum(weekMt(val), 1)} MT
                                  </span>
                                ) : null}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </Card>
        </div>

        {/* Right: Live Configuration Summary + Safety, Access & Commodity Order (balanced height) */}
        <div className="xl:col-span-5 space-y-5">
          <Card className="space-y-4">
            <div className="flex items-center justify-between border-b border-[#0C2230]/12 pb-3">
              <div>
                <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">{t("plans.summaryTitle")}</h2>
                <p className="text-xs text-[#173C48]/70">Ready for Python engine</p>
              </div>
              <StatusBadge
                tone={validationErrors.length === 0 ? "ok" : "critical"}
                label={validationErrors.length === 0 ? "Valid" : "Check inputs"}
              />
            </div>

            <dl className="space-y-2.5 text-xs tabular-nums">
              <div className="flex justify-between gap-2">
                <dt className="text-[#173C48]/75">{t("plans.planName")}</dt>
                <dd className="font-semibold text-[#0C2230] text-right">{planName || "—"}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#173C48]/75">Total allocation</dt>
                <dd className={`font-bold ${isTotalValid ? "text-[#2F5740]" : "text-[#B76D59]"}`}>
                  {totalPct.toFixed(2)}%
                  {effectiveTargetMt > 0 ? ` (${fmtNum(weekMt(totalPct), 1)} MT)` : ""}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#173C48]/75">Configured weeks</dt>
                <dd className="font-semibold text-[#0C2230]">
                  {weeklyPcts.filter((p) => Number(p) > 0).length} / 16
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#173C48]/75">{t("plans.safetyTitle")}</dt>
                <dd className="font-semibold text-[#0C2230]">{Number(safetyMult).toFixed(1)}×</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#173C48]/75">{t("plans.accessTitle")}</dt>
                <dd className="font-semibold text-[#0C2230]">{Number(accessPriorityUi).toFixed(1)} / 2.0</dd>
              </div>
              <div className="pt-2 border-t border-[#0C2230]/10">
                <dt className="text-[#173C48]/75 mb-1">{t("plans.orderTitle")}</dt>
                <dd className="font-semibold text-[#0C2230] capitalize">
                  {commodityOrder.map((c) => t(`common.comm.${c}`, { defaultValue: c })).join(" → ")}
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
              {t("plans.runCta")}
            </Button>
          </Card>

          {/* Setting 2: Safety Multiplier */}
          <Card className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">{t("plans.safetyTitle")}</h2>
                <p className="text-xs text-[#173C48]/75 mt-0.5">{t("plans.safetyDesc")}</p>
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
                className="flex-1 accent-[#1E5649]"
              />
              <span className="w-14 text-right font-bold text-lg text-[#0C2230] tabular-nums">
                {Number(safetyMult).toFixed(1)}×
              </span>
            </div>
            <div className="rounded-[8px] bg-[#F4F1E9]/70 border border-[#0C2230]/12 p-2.5 text-[11px] text-[#173C48]">
              Default: <strong>{backendDefault ? `${backendDefault.safety_multiplier}×` : "1.5×"}</strong> · Current: <strong>{Number(safetyMult).toFixed(1)}×</strong>
            </div>
          </Card>

          {/* Setting 3: Access Priority */}
          <Card className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">{t("plans.accessTitle")}</h2>
                <p className="text-xs text-[#173C48]/75 mt-0.5">{t("plans.accessDesc")}</p>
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
              className="w-full accent-[#1E5649]"
            />
            <div className="flex justify-between text-[10px] text-[#173C48]/75">
              <span>0 · Need</span>
              <span>1 · Balanced</span>
              <span>2 · Remote</span>
            </div>
            <div className="rounded-[8px] bg-[#F4F1E9]/70 border border-[#0C2230]/12 p-2.5 text-[11px] text-[#173C48]">
              <div className="font-semibold text-[#0C2230]">{accessDescription}</div>
            </div>
          </Card>

          {/* Setting 4: Commodity Load Order */}
          <Card className="space-y-3">
            <div>
              <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">{t("plans.orderTitle")}</h2>
              <p className="text-xs text-[#173C48]/75">{t("plans.orderDesc")}</p>
            </div>
            <div className="space-y-2">
              {commodityOrder.map((comm, idx) => (
                <div
                  key={comm}
                  draggable
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDrop(idx)}
                  className={`rounded-[10px] border px-3 py-2 flex items-center justify-between gap-2 bg-[#F4F1E9]/50 cursor-grab active:cursor-grabbing ${
                    dragIdx === idx ? "border-[#B89560] bg-[#B89560]/12" : "border-[#0C2230]/15"
                  }`}
                >
                  <span className="inline-flex items-center gap-2 text-xs font-bold text-[#0C2230] capitalize">
                    <GripVertical className="w-3.5 h-3.5 text-[#173C48]/60" />
                    {idx + 1}. {t(`common.comm.${comm}`, { defaultValue: comm })}
                  </span>
                  <div className="flex items-center gap-1">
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
      </div>
    </div>
  );
}
