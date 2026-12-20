import { CheckCircle2, Circle, Loader2, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import {
  Button,
  Card,
  PageHeader,
  StateNotice,
  StatusBadge,
} from "../components/UiPrimitives";

const STAGES = [
  { id: 1, label: "Calculating village requirements" },
  { id: 2, label: "Applying storage constraints" },
  { id: 3, label: "Simulating weekly dispatch" },
  { id: 4, label: "Evaluating winter closures" },
  { id: 5, label: "Calculating shortage, waste and transport costs" },
  { id: 6, label: "Searching alternative plans" },
  { id: 7, label: "Verifying selected plans against unseen scenarios" },
];

export function SimulationProcessingScreen({
  pendingRunConfig,
  onComplete,
  onBackToPlans,
  onGoToResults,
}) {
  const [currentStageIdx, setCurrentStageIdx] = useState(0); // 0..6 active, 7 = complete
  const [scenarioCount, setScenarioCount] = useState(null);
  const [candidatesCount, setCandidatesCount] = useState(null);
  const [status, setStatus] = useState("running"); // running | completed | error
  const [error, setError] = useState("");
  const startedRef = useRef(false);

  async function executePipeline() {
    setStatus("running");
    setError("");
    setCurrentStageIdx(0);

    try {
      // Phase A: Demand & storage constraints from Python engine
      setCurrentStageIdx(1);
      const demandRes = await api.getDemand();
      setCurrentStageIdx(2);

      // Phase B: Submit active/edited stocking plan to deterministic single-winter simulator
      const dashPayload = pendingRunConfig?.plan
        ? { scenario_id: pendingRunConfig.scenario_id, plan: pendingRunConfig.plan }
        : pendingRunConfig?.scenario_id !== undefined
        ? { scenario_id: pendingRunConfig.scenario_id }
        : {};

      const dashRes = await api.runDashboard(dashPayload);
      setCurrentStageIdx(4);

      // Phase C: Search candidate plans & verify across 20 winter scenarios (CVaR + compliance)
      setCurrentStageIdx(5);
      const optRes = await api.optimizeInventory({
        n_winters: 20,
        winter_seed: 7,
        search_mode: "grid",
        patterns: ["flat_8_weeks", "even_16_weeks", "front_loaded"],
        safety_values: [1.5, 2.0],
        priority_values: [0.0, 0.5, 1.0],
        order_mode: "criticality",
        ranking_rule: "lowest_mean",
        include_active_plan: true,
      });

      setScenarioCount(optRes.config?.n_winters ?? null);
      setCandidatesCount(optRes.config?.candidates_evaluated ?? null);
      setCurrentStageIdx(6);

      // Final stage confirmation
      await new Promise((r) => setTimeout(r, 150));
      setCurrentStageIdx(7);
      setStatus("completed");
      onComplete?.({ dashboard: dashRes, demand: demandRes, results: optRes });
    } catch (err) {
      setStatus("error");
      setError(err.message || "Simulation pipeline failed.");
    }
  }

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    executePipeline();
  }, []);

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      <PageHeader
        title="Simulation Processing"
        description={
          pendingRunConfig?.plan?.name
            ? `Evaluating "${pendingRunConfig.plan.name}" and candidate alternatives across Ladakh winter scenarios.`
            : "Evaluating the active stocking configuration and candidate alternatives across winter scenarios."
        }
        badge={
          <StatusBadge
            tone={status === "completed" ? "ok" : status === "error" ? "critical" : "warning"}
            label={
              status === "completed"
                ? "Completed"
                : status === "error"
                ? "Failed"
                : "Running backend engine"
            }
          />
        }
      />

      {error ? (
        <StateNotice
          type="error"
          title="Simulation execution failed"
          message={error}
          action={
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={onBackToPlans}>
                Back to Stocking Plans
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  startedRef.current = false;
                  executePipeline();
                }}
              >
                Retry simulation
              </Button>
            </div>
          }
        />
      ) : null}

      <Card className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0C2230]/12 pb-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-[#173C48]/75">
              Current Stage
            </div>
            <div className="font-[Manrope] text-base font-bold text-[#0C2230] mt-0.5">
              {status === "completed"
                ? "All 7 simulation stages completed"
                : status === "error"
                ? `Stopped at stage ${Math.min(7, currentStageIdx + 1)}`
                : STAGES[Math.min(currentStageIdx, STAGES.length - 1)]?.label}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
            <div className="rounded-[8px] border border-[#0C2230]/15 bg-[#F4F1E9]/70 px-3 py-1.5">
              <span className="text-[#173C48]/75">Stages: </span>
              <span className="font-bold text-[#0C2230]">
                {Math.min(7, currentStageIdx)} / {STAGES.length}
              </span>
            </div>
            {scenarioCount !== null ? (
              <div className="rounded-[8px] border border-[#0C2230]/15 bg-[#F4F1E9]/70 px-3 py-1.5">
                <span className="text-[#173C48]/75">Scenarios: </span>
                <span className="font-bold text-[#0C2230]">
                  {scenarioCount} winters × {candidatesCount ?? "—"} plans
                </span>
              </div>
            ) : null}
          </div>
        </div>

        <ol className="space-y-2.5">
          {STAGES.map((stage, idx) => {
            const done = idx < currentStageIdx;
            const active = status === "running" && idx === currentStageIdx;
            const failed = status === "error" && idx === currentStageIdx;

            return (
              <li
                key={stage.id}
                className={`flex items-center justify-between gap-3 rounded-[10px] border px-3.5 py-2.5 text-sm transition-colors ${
                  done
                    ? "border-[#648A75]/35 bg-[#648A75]/8 text-[#0C2230]"
                    : active
                    ? "border-[#B89560] bg-[#B89560]/10 text-[#0C2230] font-semibold"
                    : failed
                    ? "border-[#B76D59]/45 bg-[#B76D59]/10 text-[#7F3926]"
                    : "border-[#0C2230]/10 bg-white text-[#173C48]/65"
                }`}
              >
                <div className="flex items-center gap-3">
                  {done ? (
                    <CheckCircle2 className="w-4 h-4 text-[#648A75] shrink-0" />
                  ) : active ? (
                    <Loader2 className="w-4 h-4 text-[#B89560] animate-spin shrink-0" />
                  ) : failed ? (
                    <XCircle className="w-4 h-4 text-[#B76D59] shrink-0" />
                  ) : (
                    <Circle className="w-4 h-4 text-[#0C2230]/25 shrink-0" />
                  )}
                  <span>
                    {stage.id}. {stage.label}
                  </span>
                </div>
                <span className="text-xs font-medium">
                  {done ? "Completed" : active ? "Running..." : failed ? "Failed" : "Queued"}
                </span>
              </li>
            );
          })}
        </ol>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#0C2230]/12">
          <Button variant="secondary" size="sm" onClick={onBackToPlans}>
            Back to Stocking Plans
          </Button>
          {status === "completed" ? (
            <Button variant="gold" onClick={onGoToResults}>
              View Simulation Results →
            </Button>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
