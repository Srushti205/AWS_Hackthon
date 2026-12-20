import { AlertTriangle, CalendarClock, CheckCircle2, Eye, GitCompare, MapPin, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import { GroupedBarChart } from "../components/Charts";
import { RightDetailDrawer } from "../components/RightDetailDrawer";
import {
  Button,
  Card,
  PageHeader,
  StateNotice,
  StatusBadge,
  fmtCompactCost,
  fmtCost,
  fmtNum,
} from "../components/UiPrimitives";

function CompliancePill({ passed, label }) {
  return (
    <div
      className={`flex items-center justify-between gap-2 rounded-[8px] border px-2.5 py-1.5 text-xs ${
        passed
          ? "border-[#648A75]/40 bg-[#648A75]/12 text-[#2F5740]"
          : "border-[#B76D59]/40 bg-[#B76D59]/10 text-[#7F3926]"
      }`}
    >
      <span className="font-medium">{label}</span>
      <span className="inline-flex items-center gap-1 font-bold">
        {passed ? (
          <>
            <CheckCircle2 className="w-3.5 h-3.5 text-[#648A75]" />
            Passed
          </>
        ) : (
          <>
            <XCircle className="w-3.5 h-3.5 text-[#B76D59]" />
            Failed
          </>
        )}
      </span>
    </div>
  );
}

export function SimulationResultsScreen({ initialResults, onSelectActivePlan, onNavigate }) {
  const [results, setResults] = useState(initialResults || null);
  const [loading, setLoading] = useState(!initialResults);
  const [error, setError] = useState("");
  const [activatingName, setActivatingName] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [drawerPlan, setDrawerPlan] = useState(null);

  useEffect(() => {
    if (initialResults) {
      setResults(initialResults);
      setLoading(false);
      return;
    }
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const opt = await api.optimizeInventory({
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
        if (active) setResults(opt);
      } catch (err) {
        if (active) setError(err.message || "Failed to load simulation results.");
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [initialResults]);

  async function handleActivatePlan(planCard, targetRoute = null) {
    setActivatingName(planCard.name);
    setError("");
    setStatusMsg("");
    try {
      await api.selectActivePlan(planCard.plan);
      const updatedDash = await api.getDashboard();
      onSelectActivePlan?.(updatedDash);
      setStatusMsg(`Activated "${planCard.name}" as the current working plan.`);
      if (targetRoute) onNavigate(targetRoute);
    } catch (err) {
      setError(err.message || "Could not activate candidate plan.");
    } finally {
      setActivatingName("");
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader title="Simulation Results" description="Evaluating candidate plans across winter scenarios..." />
        <StateNotice type="loading" title="Evaluating candidate plans" message="Computing average costs, CVaR 10%, and policy compliance across 20 winters." />
      </div>
    );
  }

  if (error && !results) {
    return (
      <div className="space-y-4">
        <PageHeader title="Simulation Results" />
        <StateNotice
          type="error"
          title="Unable to load Simulation Results"
          message={error}
          action={<Button onClick={() => onNavigate("stocking-plans")}>Configure Stocking Plan</Button>}
        />
      </div>
    );
  }

  const threePlans = results.three_plans || [];
  const policySummary = results.policy_summary || { any_fully_compliant: false, compliant_count: 0, total_evaluated: 0 };
  const sensitivity = results.sensitivity || {};
  const bestInThree = threePlans.reduce(
    (best, curr) => (!best || curr.mean_score < best.mean_score ? curr : best),
    null
  );

  const anyFoodPass = threePlans.some((p) => p.policy_compliance?.no_food_shortage);
  const anyMedPass = threePlans.some((p) => p.policy_compliance?.no_medicine_shortage);
  const anyZeroShortPass = threePlans.some((p) => p.policy_compliance?.no_shortage_at_all);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Simulation Results"
        description={`Evaluated ${results.config?.candidates_evaluated} legal plans across ${results.config?.n_winters} winter scenarios (${results.winters_summary?.earliest_closure} to ${results.winters_summary?.latest_closure}).`}
        badge={
          <StatusBadge
            tone={policySummary.any_fully_compliant ? "ok" : "critical"}
            label={
              policySummary.any_fully_compliant
                ? `${policySummary.compliant_count} fully compliant plan(s)`
                : "No fully compliant plan found"
            }
          />
        }
        right={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => onNavigate("compare-plans")}>
              <GitCompare className="w-3.5 h-3.5" />
              Compare plans
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("village-allocation")}>
              <MapPin className="w-3.5 h-3.5" />
              View village allocation
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("dispatch-schedule")}>
              <CalendarClock className="w-3.5 h-3.5" />
              View dispatch schedule
            </Button>
          </div>
        }
      />

      {error ? <StateNotice type="error" title="Action failed" message={error} /> : null}
      {statusMsg ? <StateNotice type="success" title="Plan updated" message={statusMsg} /> : null}

      {/* A. Policy Compliance */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">Policy Compliance Floors</h2>
            <p className="text-xs text-[#173C48]/75">
              Mandatory checks evaluated across all {results.config?.n_winters} simulated winters.
            </p>
          </div>
          <StatusBadge
            tone={policySummary.any_fully_compliant ? "ok" : "critical"}
            label={policySummary.any_fully_compliant ? "Compliant plan available" : "Policy floors unmet"}
          />
        </div>

        {!policySummary.any_fully_compliant ? (
          <div className="rounded-[10px] border border-[#B76D59]/45 bg-[#B76D59]/10 p-3.5 flex items-start gap-3 text-xs text-[#7F3926]">
            <AlertTriangle className="w-4 h-4 text-[#B76D59] shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">No fully compliant plan was found.</div>
              <p className="mt-0.5">
                None of the {policySummary.total_evaluated} evaluated plans satisfied all three policy floors across every simulated winter. Nearest-miss plans still exhibit shortages in severe closures and are not marked safe or approved.
              </p>
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <CompliancePill passed={anyFoodPass} label="1. No village goes short of food (rice/atta)" />
          <CompliancePill passed={anyMedPass} label="2. No village goes without medicine" />
          <CompliancePill passed={anyZeroShortPass} label="3. Nobody is left short at all" />
        </div>
      </Card>

      {/* B. Three Candidate Plan Comparison Cards */}
      <div className="space-y-3">
        <div>
          <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">
            Candidate Plans Comparison (Top 3)
          </h2>
          <p className="text-xs text-[#173C48]/75">
            Each card shows average scenario cost alongside tail-risk CVaR 10% and strict compliance checks.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {threePlans.map((card, idx) => {
            const pc = card.policy_compliance || {};
            const isLowestCost = bestInThree?.name === card.name;
            const activeWeeks = (card.plan.weekly_fractions || []).filter((f) => Number(f) > 0).length;

            return (
              <Card
                key={card.name + idx}
                className={`flex flex-col justify-between space-y-4 ${
                  isLowestCost ? "border-[#B89560] ring-1 ring-[#B89560]/40" : ""
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#B89560]">
                        Candidate #{idx + 1} {isLowestCost ? "· Lowest Cost" : ""}
                      </div>
                      <h3 className="font-[Manrope] text-sm font-bold text-[#0C2230] mt-0.5 break-words">
                        {card.name}
                      </h3>
                    </div>
                    <StatusBadge
                      tone={pc.fully_compliant ? "ok" : "warning"}
                      label={pc.fully_compliant ? "Compliant" : "Non-compliant"}
                    />
                  </div>

                  {/* Configuration summary */}
                  <div className="rounded-[8px] bg-[#F4F1E9]/70 border border-[#0C2230]/10 p-2.5 text-[11px] text-[#173C48] space-y-1 tabular-nums">
                    <div>
                      Safety: <strong>{card.plan.safety_multiplier}×</strong> · Access priority:{" "}
                      <strong>{card.plan.access_priority}</strong> · Active: <strong>{activeWeeks} wks</strong>
                    </div>
                    <div className="capitalize truncate" title={card.plan.commodity_order.join(" → ")}>
                      Order: <strong>{card.plan.commodity_order.join(" → ")}</strong>
                    </div>
                  </div>

                  {/* Key Metrics */}
                  <dl className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
                    <div className="rounded-[8px] border border-[#0C2230]/12 p-2.5">
                      <dt className="text-[11px] text-[#173C48]/75">Average scenario cost</dt>
                      <dd className="font-bold text-sm text-[#0C2230] mt-0.5">
                        {fmtCompactCost(card.mean_score)}
                      </dd>
                    </div>
                    <div className="rounded-[8px] border border-[#0C2230]/12 p-2.5">
                      <dt className="text-[11px] text-[#173C48]/75">CVaR 10% (worst 10%)</dt>
                      <dd className="font-bold text-sm text-[#B76D59] mt-0.5">
                        {fmtCompactCost(card.cvar_10_score)}
                      </dd>
                    </div>
                    <div className="rounded-[8px] border border-[#0C2230]/12 p-2.5">
                      <dt className="text-[11px] text-[#173C48]/75">Leftover stock</dt>
                      <dd className="font-semibold text-[#0C2230] mt-0.5">
                        {fmtNum(card.mean_excess_mt, 1)} MT
                      </dd>
                    </div>
                    <div className="rounded-[8px] border border-[#0C2230]/12 p-2.5">
                      <dt className="text-[11px] text-[#173C48]/75">Transport cost</dt>
                      <dd className="font-semibold text-[#0C2230] mt-0.5">
                        {fmtCompactCost(card.mean_transport_cost)}
                      </dd>
                    </div>
                  </dl>

                  {/* Policy compliance breakdown */}
                  <div className="space-y-1.5 text-[11px]">
                    <CompliancePill
                      passed={pc.no_food_shortage}
                      label={`Food floor (${pc.food_short_winters}/${pc.total_winters} short)`}
                    />
                    <CompliancePill
                      passed={pc.no_medicine_shortage}
                      label={`Medicine floor (${pc.medicine_short_winters}/${pc.total_winters} short)`}
                    />
                    <CompliancePill
                      passed={pc.no_shortage_at_all}
                      label={`Zero shortage (${pc.any_short_winters}/${pc.total_winters} short)`}
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-[#0C2230]/10 flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    className="flex-1"
                    onClick={() => setDrawerPlan(card)}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    View details
                  </Button>
                  <Button
                    size="sm"
                    className="flex-1"
                    disabled={activatingName === card.name}
                    onClick={() => handleActivatePlan(card)}
                  >
                    {activatingName === card.name ? "Activating..." : "Use plan"}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      </div>

      {/* C. Average vs Worst-case (CVaR 10%) Chart + D. Plan Sensitivity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7 space-y-2">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">
              Average Cost vs Worst-Case Risk (CVaR 10%)
            </h2>
            <p className="text-xs text-[#173C48]/75">
              <strong>CVaR 10%</strong> represents the average cost of the worst 10% of winters (cost units; lower is better).
            </p>
          </div>
          <GroupedBarChart
            data={threePlans.map((p, idx) => ({
              label: `#${idx + 1} ${p.name.split("·")[0].trim()}`,
              mean_score: p.mean_score,
              cvar_10_score: p.cvar_10_score,
            }))}
            unit="cost units"
            height={230}
            series={[
              { key: "mean_score", label: "Average scenario cost", color: "#173C48" },
              { key: "cvar_10_score", label: "CVaR 10% (worst 10% winters)", color: "#B76D59" },
            ]}
          />
        </Card>

        <Card className="lg:col-span-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">Plan Sensitivity</h2>
                <p className="text-xs text-[#173C48]/75">Spread across the three compared plans</p>
              </div>
              <StatusBadge
                tone={sensitivity.within_one_pct ? "info" : "warning"}
                label={sensitivity.within_one_pct ? "Within 1%" : `${fmtNum(sensitivity.spread_pct, 1)}% spread`}
              />
            </div>

            <dl className="space-y-2 text-xs tabular-nums">
              <div className="flex justify-between py-1.5 border-b border-[#0C2230]/10">
                <dt className="text-[#173C48]/75">Average cost range</dt>
                <dd className="font-semibold text-[#0C2230]">
                  {fmtCompactCost(sensitivity.min_mean_score)} – {fmtCompactCost(sensitivity.max_mean_score)}
                </dd>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#0C2230]/10">
                <dt className="text-[#173C48]/75">CVaR 10% range</dt>
                <dd className="font-semibold text-[#0C2230]">
                  {fmtCompactCost(sensitivity.min_cvar_10)} – {fmtCompactCost(sensitivity.max_cvar_10)}
                </dd>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#0C2230]/10">
                <dt className="text-[#173C48]/75">Outcomes within 1%?</dt>
                <dd className="font-semibold text-[#0C2230]">
                  {sensitivity.within_one_pct ? "Yes (≤ 1.0%)" : `No (${fmtNum(sensitivity.spread_pct, 2)}% spread)`}
                </dd>
              </div>
              <div className="pt-1">
                <dt className="text-[#173C48]/75 mb-1">Settings that vary across these 3 plans</dt>
                <dd className="flex flex-wrap gap-1.5">
                  {(sensitivity.varying_settings || []).length === 0 ? (
                    <span className="text-[#173C48]/70">None (identical settings)</span>
                  ) : (
                    sensitivity.varying_settings.map((s) => (
                      <span
                        key={s}
                        className="px-2 py-0.5 rounded bg-[#F4F1E9] border border-[#0C2230]/15 font-medium text-[#0C2230]"
                      >
                        {s}
                      </span>
                    ))
                  )}
                </dd>
              </div>
            </dl>
          </div>

          <div className="pt-3 border-t border-[#0C2230]/10 flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" className="flex-1" onClick={() => onNavigate("village-allocation")}>
              Village allocation
            </Button>
            <Button variant="secondary" size="sm" className="flex-1" onClick={() => onNavigate("dispatch-schedule")}>
              Dispatch schedule
            </Button>
          </div>
        </Card>
      </div>

      {/* Right Detail Drawer for Inspecting a Candidate Plan */}
      <RightDetailDrawer
        open={Boolean(drawerPlan)}
        onClose={() => setDrawerPlan(null)}
        title={drawerPlan?.name || ""}
        subtitle="Candidate plan full metrics & 16-week dispatch profile"
        badge={
          drawerPlan?.policy_compliance?.fully_compliant ? (
            <StatusBadge tone="ok" label="Compliant" />
          ) : (
            <StatusBadge tone="warning" label="Policy floor unmet" />
          )
        }
      >
        {drawerPlan ? (
          <>
            <div className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5 text-xs space-y-2 tabular-nums">
              <div className="font-bold text-[#0C2230]">Expected Performance ({results.config?.n_winters} Winters)</div>
              <div className="flex justify-between"><span>Average score</span><strong>{fmtCost(drawerPlan.mean_score)}</strong></div>
              <div className="flex justify-between"><span>Median score</span><strong>{fmtCost(drawerPlan.median_score)}</strong></div>
              <div className="flex justify-between"><span>CVaR 10% (worst {drawerPlan.cvar_tail_count})</span><strong className="text-[#B76D59]">{fmtCost(drawerPlan.cvar_10_score)}</strong></div>
              <div className="flex justify-between"><span>Worst winter</span><strong>{fmtCost(drawerPlan.worst_case_score)}</strong></div>
              <div className="flex justify-between"><span>Expected delivered %</span><strong>{fmtNum(drawerPlan.mean_delivered_pct, 1)}%</strong></div>
              <div className="flex justify-between"><span>Expected leftover stock</span><strong>{fmtNum(drawerPlan.mean_excess_mt, 2)} MT</strong></div>
              <div className="flex justify-between"><span>Expected transport cost</span><strong>{fmtCost(drawerPlan.mean_transport_cost)}</strong></div>
            </div>

            <div className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5 text-xs space-y-2">
              <div className="font-bold text-[#0C2230]">16-Week Dispatch Shares</div>
              <div className="grid grid-cols-4 gap-1.5 tabular-nums text-[11px]">
                {drawerPlan.plan.weekly_fractions.map((f, idx) => (
                  <div key={idx} className="rounded border border-[#0C2230]/12 bg-[#F4F1E9]/60 px-2 py-1 flex justify-between">
                    <span className="text-[#173C48]/75">W{idx}</span>
                    <span className="font-semibold text-[#0C2230]">{(Number(f) * 100).toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex gap-2">
              <Button
                className="flex-1"
                disabled={activatingName === drawerPlan.name}
                onClick={() => {
                  const chosen = drawerPlan;
                  setDrawerPlan(null);
                  handleActivatePlan(chosen, "village-allocation");
                }}
              >
                Use Plan &amp; View Allocations
              </Button>
            </div>
          </>
        ) : null}
      </RightDetailDrawer>
    </div>
  );
}
