import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { SimpleBarChart, StackedCostChart } from "../components/Charts";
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

const ALL_PATTERNS = [
  { id: "flat_8_weeks", label: "Flat 8 weeks" },
  { id: "even_16_weeks", label: "Even 16 weeks" },
  { id: "front_loaded", label: "Front-loaded" },
  { id: "back_loaded", label: "Back-loaded" },
];

export function InventoryScreen({ onNavigate, onMetaChange }) {
  const { t } = useTranslation();
  const [searchMode, setSearchMode] = useState("grid");
  const [patterns, setPatterns] = useState(["flat_8_weeks", "even_16_weeks", "front_loaded", "back_loaded"]);
  const [safetyPreset, setSafetyPreset] = useState("standard");
  const [priorityPreset, setPriorityPreset] = useState("all");
  const [orderMode, setOrderMode] = useState("criticality");
  const [nWinters, setNWinters] = useState(20);
  const [winterSeed, setWinterSeed] = useState(7);
  const [rankingRule, setRankingRule] = useState("lowest_mean");
  const [shortageCap, setShortageCap] = useState(4000);

  const [sortCol, setSortCol] = useState("mean_score");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [activating, setActivating] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  function buildConfig() {
    const safetyMap = {
      standard: [1.0, 1.5, 2.0, 2.5],
      conservative: [1.5, 2.0, 2.5, 3.0],
      lean: [0.5, 1.0, 1.5],
    };
    const priorityMap = {
      all: [0.0, 0.5, 1.0],
      remote: [0.5, 0.75, 1.0],
      demand: [0.0, 0.25],
    };
    return {
      n_winters: Number(nWinters),
      winter_seed: Number(winterSeed),
      search_mode: searchMode,
      patterns,
      safety_values: safetyMap[safetyPreset] || [1.0, 1.5, 2.0],
      priority_values: priorityMap[priorityPreset] || [0.0, 0.5, 1.0],
      order_mode: orderMode,
      ranking_rule: rankingRule,
      shortage_cap: rankingRule === "min_mean_under_shortage_cap" ? Number(shortageCap) : null,
      random_samples: 24,
    };
  }

  async function runOptimization(initial = false) {
    if (patterns.length === 0) {
      setError("Select at least one dispatch pattern.");
      return;
    }
    if (initial) setLoading(true);
    else setRunning(true);
    setError("");
    if (!initial) setSuccessMsg("");
    try {
      const res = await api.optimizeInventory(buildConfig());
      setData(res);
      onMetaChange?.({ isDemo: res.is_demo });
      if (!initial) {
        setSuccessMsg(
          `Evaluated ${res.config.candidates_evaluated} legal plans across ${res.config.n_winters} winters (seed=${res.config.winter_seed}).`
        );
      }
    } catch (err) {
      setError(err.message || "Optimization failed.");
    } finally {
      setLoading(false);
      setRunning(false);
    }
  }

  useEffect(() => {
    runOptimization(true);
  }, []);

  async function handleUsePlan(planObj, goToDispatch = false) {
    setActivating(true);
    setError("");
    setSuccessMsg("");
    try {
      await api.selectActivePlan(planObj);
      setSuccessMsg(`Active plan updated to "${planObj.name}". Ready for Dispatch Optimization.`);
      if (goToDispatch) {
        onNavigate("dispatch");
      }
    } catch (err) {
      setError(err.message || "Failed to activate plan.");
    } finally {
      setActivating(false);
    }
  }

  const sortedCandidates = useMemo(() => {
    if (!data?.candidates) return [];
    return [...data.candidates].sort((a, b) => {
      if (sortCol === "worst_case_score") return a.worst_case_score - b.worst_case_score;
      if (sortCol === "mean_shortage_days") return a.mean_shortage_days - b.mean_shortage_days;
      if (sortCol === "mean_delivered_pct") return b.mean_delivered_pct - a.mean_delivered_pct;
      return a.mean_score - b.mean_score;
    });
  }, [data, sortCol]);

  function togglePattern(id) {
    setPatterns((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("screens.inventory.title")} description="Search legal stocking plans and run multi-winter Monte Carlo risk analysis." />
        <StateNotice type="loading" title="Running candidate search & Monte Carlo simulations..." message="Evaluating legal plans across synthetic winter scenarios." />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("screens.inventory.title")} description="Search legal stocking plans and run multi-winter Monte Carlo risk analysis." />
        <StateNotice type="error" title="Optimization failed" message={error} action={<Button onClick={() => runOptimization(true)}>Retry</Button>} />
      </div>
    );
  }

  const { winner, baselines, winters_summary: wSum, config } = data;
  const details = winner.details || {};

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("screens.inventory.title")}
        description={`Multi-winter Monte Carlo search built on engine.simulate (${config.n_winters} winters, seed=${config.winter_seed}, weighted by Winter.weight).`}
        badge={<StatusBadge tone="info" label={`${config.candidates_evaluated} legal candidates`} />}
        right={
          <>
            <Button variant="secondary" size="sm" onClick={() => handleUsePlan(winner.plan, false)} disabled={activating}>
              Use winning plan
            </Button>
            <Button variant="secondary" size="sm" onClick={() => handleUsePlan(winner.plan, true)} disabled={activating}>
              Use plan &amp; go to Dispatch
            </Button>
            <Button size="sm" onClick={() => runOptimization(false)} disabled={running}>
              <IconPlay className="w-3.5 h-3.5" />
              {running ? "Searching..." : "Run search"}
            </Button>
          </>
        }
      />

      {error ? <StateNotice type="error" title="Error" message={error} /> : null}
      {successMsg ? <StateNotice type="success" title="Updated" message={successMsg} /> : null}

      {/* Search & Monte Carlo Controls */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#1B433B]">Candidate Generator &amp; Monte Carlo Controls</h2>
            <p className="text-xs text-[#5B6D68]">
              Every candidate is validated with engine.plan.is_legal ({config.rejected_illegal} rejected). Winters span {wSum.earliest_closure} to {wSum.latest_closure} ({wSum.min_duration}–{wSum.max_duration} days).
            </p>
          </div>
          <StatusBadge tone="ok" label="Demand & access weights reused" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
          <label className="flex flex-col gap-1">
            <span className="font-medium text-[#5B6D68]">Search mode</span>
            <select value={searchMode} onChange={(e) => setSearchMode(e.target.value)} className="h-9 rounded-[8px] border border-[#DCE5E2] bg-white px-2.5">
              <option value="grid">Grid search</option>
              <option value="random">Random search (24)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-medium text-[#5B6D68]">Safety multiplier grid</span>
            <select value={safetyPreset} onChange={(e) => setSafetyPreset(e.target.value)} className="h-9 rounded-[8px] border border-[#DCE5E2] bg-white px-2.5">
              <option value="standard">1.0, 1.5, 2.0, 2.5</option>
              <option value="conservative">1.5, 2.0, 2.5, 3.0</option>
              <option value="lean">0.5, 1.0, 1.5</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-medium text-[#5B6D68]">Access priority grid</span>
            <select value={priorityPreset} onChange={(e) => setPriorityPreset(e.target.value)} className="h-9 rounded-[8px] border border-[#DCE5E2] bg-white px-2.5">
              <option value="all">0.0, 0.5, 1.0</option>
              <option value="remote">0.5, 0.75, 1.0</option>
              <option value="demand">0.0, 0.25</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-medium text-[#5B6D68]">Commodity order</span>
            <select value={orderMode} onChange={(e) => setOrderMode(e.target.value)} className="h-9 rounded-[8px] border border-[#DCE5E2] bg-white px-2.5">
              <option value="criticality">Medicine first (criticality)</option>
              <option value="default">Default (rice first)</option>
              <option value="all">Compare all 3 orders</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-medium text-[#5B6D68]">Monte Carlo winters (n)</span>
            <input
              type="number"
              min="5"
              max="60"
              value={nWinters}
              onChange={(e) => setNWinters(Number(e.target.value))}
              className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-medium text-[#5B6D68]">Winter seed</span>
            <input
              type="number"
              min="1"
              max="9999"
              value={winterSeed}
              onChange={(e) => setWinterSeed(Number(e.target.value))}
              className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#DCE5E2] text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[#5B6D68]">Dispatch patterns:</span>
            {ALL_PATTERNS.map((p) => (
              <label key={p.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] border border-[#DCE5E2] bg-[#F4F7F6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={patterns.includes(p.id)}
                  onChange={() => togglePattern(p.id)}
                  className="accent-[#1B433B]"
                />
                <span>{p.label}</span>
              </label>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[#5B6D68]">Selection rule:</span>
            <select
              value={rankingRule}
              onChange={(e) => setRankingRule(e.target.value)}
              className="h-8 rounded-[8px] border border-[#DCE5E2] bg-white px-2 text-xs"
            >
              <option value="lowest_mean">Lowest weighted mean score</option>
              <option value="lowest_worst_case">Lowest worst-case score</option>
              <option value="min_mean_under_shortage_cap">Lowest mean under shortage cap</option>
            </select>
            {rankingRule === "min_mean_under_shortage_cap" ? (
              <input
                type="number"
                min="0"
                step="100"
                value={shortageCap}
                onChange={(e) => setShortageCap(Number(e.target.value))}
                aria-label="Shortage days cap"
                className="h-8 w-24 rounded-[8px] border border-[#DCE5E2] px-2 text-xs tabular-nums"
              />
            ) : null}
          </div>
        </div>
      </Card>

      {/* Resilience Selection & Monte Carlo KPIs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-5 bg-[#1B433B]/4 border-[#1B433B]/25 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-[#3E6F64]">Most Resilient Plan</div>
                <h2 className="text-lg font-bold text-[#1B433B] mt-0.5">{winner.name}</h2>
              </div>
              <StatusBadge tone="success" label="Winner" />
            </div>
            <p className="mt-2 text-xs text-[#1F302C] leading-relaxed">{data.why_it_won}</p>

            <dl className="mt-4 grid grid-cols-2 gap-2 text-xs tabular-nums">
              <div className="rounded-[8px] bg-white border border-[#DCE5E2] p-2.5">
                <dt className="text-[#5B6D68]">Safety multiplier</dt>
                <dd className="font-bold text-[#1B433B] mt-0.5">{winner.plan.safety_multiplier}×</dd>
              </div>
              <div className="rounded-[8px] bg-white border border-[#DCE5E2] p-2.5">
                <dt className="text-[#5B6D68]">Access priority</dt>
                <dd className="font-bold text-[#1B433B] mt-0.5">{winner.plan.access_priority}</dd>
              </div>
              <div className="rounded-[8px] bg-white border border-[#DCE5E2] p-2.5 col-span-2">
                <dt className="text-[#5B6D68]">Commodity order</dt>
                <dd className="font-semibold text-[#1B433B] mt-0.5 capitalize">
                  {winner.plan.commodity_order.join(" → ")}
                </dd>
              </div>
            </dl>
          </div>

          <div className="mt-4 pt-3 border-t border-[#DCE5E2] flex gap-2">
            <Button size="sm" className="flex-1" onClick={() => handleUsePlan(winner.plan, true)} disabled={activating}>
              Use this plan in Dispatch
            </Button>
          </div>
        </Card>

        <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <KpiCard label="Mean score" unit="cost units" value={fmtCompactCost(winner.mean_score)} subtext={fmtCost(winner.mean_score)} />
          <KpiCard label="Median score" unit="cost units" value={fmtCompactCost(winner.median_score)} />
          <KpiCard label="90th percentile" unit="cost units" value={fmtCompactCost(winner.p90_score)} tone="warning" />
          <KpiCard
            label="Worst winter"
            unit="cost units"
            value={fmtCompactCost(winner.worst_case_score)}
            tone="danger"
            subtext={winner.worst_winter ? `#${winner.worst_winter.scenario_id} (${winner.worst_winter.duration_days}d)` : ""}
          />
          <KpiCard
            label="Shortage prob."
            unit="% winters"
            value={`${fmtNum(winner.prob_any_shortage_pct, 1)}%`}
            tone={winner.prob_any_shortage_pct > 50 ? "danger" : "warning"}
          />
          <KpiCard label="Exp. shortage cost" unit="cost units" value={fmtCompactCost(winner.expected_shortage_cost)} />
          <KpiCard label="Exp. excess cost" unit="cost units" value={fmtCompactCost(winner.expected_excess_cost)} />
          <KpiCard label="Exp. transport cost" unit="cost units" value={fmtCompactCost(winner.expected_transport_cost)} />
        </div>
      </div>

      {/* Risk Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <h2 className="text-base font-semibold text-[#1B433B]">Cost Breakdown Comparison (Stacked)</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Winning plan vs baseline plans (expected cost units)</p>
          <StackedCostChart
            rows={[
              {
                label: `Winner: ${winner.name}`,
                shortage_cost: winner.expected_shortage_cost,
                excess_cost: winner.expected_excess_cost,
                transport_cost: winner.expected_transport_cost,
              },
              {
                label: baselines.flat_six_month.name,
                shortage_cost: baselines.flat_six_month.expected_shortage_cost,
                excess_cost: baselines.flat_six_month.expected_excess_cost,
                transport_cost: baselines.flat_six_month.expected_transport_cost,
              },
              {
                label: baselines.even_spread.name,
                shortage_cost: baselines.even_spread.expected_shortage_cost,
                excess_cost: baselines.even_spread.expected_excess_cost,
                transport_cost: baselines.even_spread.expected_transport_cost,
              },
            ]}
            segments={[
              { key: "shortage_cost", label: "Shortage cost", color: "#B54747" },
              { key: "excess_cost", label: "Excess cost", color: "#C18B52" },
              { key: "transport_cost", label: "Transport cost", color: "#3E6F64" },
            ]}
          />
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-[#1B433B]">Monte Carlo Score Distribution</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Number of winters per score bucket (cost units)</p>
          <SimpleBarChart
            data={(details.score_histogram || []).map((b) => ({
              label: fmtCompactCost(b.bin_start),
              value: b.count,
            }))}
            unit="winters"
            height={180}
          />
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-[#1B433B]">Shortage Days Distribution &amp; Access Class Risk</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Expected shortage days by access class across {config.n_winters} winters</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <SimpleBarChart
              data={(details.shortage_days_histogram || []).map((b) => ({
                label: b.label,
                value: b.count,
                color: "#3E6F64",
              }))}
              unit="winters"
              height={165}
            />
            <SimpleBarChart
              data={(details.shortage_by_access_class || []).map((a) => ({
                label: a.access_class.replace("_", "-"),
                value: a.expected_shortage_days,
                color: a.access_class === "walk_in" ? "#C18B52" : "#1B433B",
              }))}
              unit="exp. days"
              height={165}
            />
          </div>
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-[#1B433B]">Shortage Frequency (Top Centres &amp; Commodities)</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Weighted probability of shortage across simulated winters</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <div className="font-semibold text-[#1B433B] mb-1.5">By Commodity</div>
              <div className="space-y-1.5 tabular-nums">
                {(details.commodity_shortage_freq || []).map((c) => (
                  <div key={c.commodity} className="flex items-center justify-between py-1 border-b border-[#DCE5E2]">
                    <span className="capitalize">{c.commodity}</span>
                    <span className="font-semibold">{fmtNum(c.shortage_prob_pct, 1)}%</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="font-semibold text-[#1B433B] mb-1.5">Highest-Risk Centres</div>
              <div className="space-y-1.5 tabular-nums max-h-[160px] overflow-y-auto">
                {(details.centre_shortage_risk || []).slice(0, 6).map((c) => (
                  <div key={c.centre_id} className="flex items-center justify-between py-1 border-b border-[#DCE5E2]">
                    <span className="truncate pr-2">{c.name}</span>
                    <span className="font-semibold whitespace-nowrap">
                      {fmtNum(c.expected_shortage_days, 1)}d ({fmtNum(c.shortage_prob_pct, 0)}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Candidate Plans Table */}
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-[#1B433B]">Candidate Stocking Plans ({sortedCandidates.length})</h2>
            <p className="text-xs text-[#5B6D68]">All candidates passed engine.plan.is_legal. Click "Use" to activate a plan.</p>
          </div>
          <select
            value={sortCol}
            onChange={(e) => setSortCol(e.target.value)}
            aria-label="Sort candidate plans"
            className="h-8 rounded-[8px] border border-[#DCE5E2] bg-white px-2.5 text-xs"
          >
            <option value="mean_score">Sort: Weighted mean score</option>
            <option value="worst_case_score">Sort: Worst-case score</option>
            <option value="mean_shortage_days">Sort: Shortage days</option>
            <option value="mean_delivered_pct">Sort: Delivered %</option>
          </select>
        </div>

        <div className="overflow-x-auto max-h-[420px]">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] border-b border-[#DCE5E2]">
              <tr>
                <th className="py-2.5 px-2.5 font-semibold">Plan / Parameters</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Mean Score</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Worst-Case</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Shortage Days</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Centres Short</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Delivered %</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Undelivered (MT)</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Transport Cost</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Excess (MT)</th>
                <th className="py-2.5 px-2.5 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5E2]">
              {sortedCandidates.map((c) => {
                const isWinner = c.name === winner.name;
                return (
                  <tr key={c.name} className={isWinner ? "bg-[#287A58]/5 font-medium" : "hover:bg-[#F4F7F6]/70"}>
                    <td className="py-2 px-2.5 text-[#1B433B]">
                      <div className="flex items-center gap-1.5">
                        <span>{c.name}</span>
                        {isWinner ? <StatusBadge tone="success" label="Best" /> : null}
                      </div>
                      <div className="text-[11px] text-[#5B6D68] font-normal capitalize">
                        Order: {c.plan.commodity_order.join(", ")}
                      </div>
                    </td>
                    <td className="py-2 px-2.5 text-right">{fmtCompactCost(c.mean_score)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtCompactCost(c.worst_case_score)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.mean_shortage_days, 1)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.mean_centres_short, 1)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.mean_delivered_pct, 1)}%</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.mean_undelivered_mt, 1)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtCompactCost(c.mean_transport_cost)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.mean_excess_mt, 1)}</td>
                    <td className="py-2 px-2.5">
                      <Button variant="secondary" size="sm" onClick={() => handleUsePlan(c.plan, false)} disabled={activating}>
                        Use
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
