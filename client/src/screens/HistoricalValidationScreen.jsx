import {
  AlertOctagon,
  Calendar,
  CheckCircle2,
  ExternalLink,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { GroupedBarChart } from "../components/Charts";
import {
  Button,
  Card,
  MetricCard,
  PageHeader,
  StateNotice,
  StatusBadge,
  fmtCompactCost,
  fmtNum,
} from "../components/UiPrimitives";

function PolicyPill({ label, passed }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] text-[11px] font-semibold border ${
        passed
          ? "bg-[#648A75]/12 text-[#2F5B43] border-[#648A75]/30"
          : "bg-[#B76D59]/15 text-[#7E3C2B] border-[#B76D59]/35"
      }`}
    >
      {passed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
      {label}
    </span>
  );
}

export function HistoricalValidationScreen() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedWinterId, setSelectedWinterId] = useState("2018-19");

  async function loadHistorical() {
    setLoading(true);
    setError("");
    try {
      const payload = await api.getHistoricalValidation();
      setData(payload);
      if (payload?.winters?.length) {
        const severe = payload.winters.find((w) => w.winter === "2018-19") || payload.winters[0];
        setSelectedWinterId(severe.winter);
      }
    } catch (err) {
      setError(err.message || "Failed to load historical winter validation.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadHistorical();
  }, []);

  const selectedWinter = useMemo(() => {
    if (!data?.winters?.length) return null;
    return data.winters.find((w) => w.winter === selectedWinterId) || data.winters[0];
  }, [data, selectedWinterId]);

  const failureCases = useMemo(() => {
    if (!data?.winters?.length) return [];
    return data.winters.filter((w) => w.is_extreme_failure_case);
  }, [data]);

  const chartData = useMemo(() => {
    if (!data?.winters?.length) return [];
    return data.winters.map((w) => ({
      label: w.winter,
      cal_shortage: w.calendar_baseline.shortage_days,
      prop_shortage: w.proposed_plan.shortage_days,
      cal_leftover: w.calendar_baseline.leftover_mt,
      prop_leftover: w.proposed_plan.leftover_mt,
      cal_cost_m: Number((w.calendar_baseline.total_cost / 1e6).toFixed(2)),
      prop_cost_m: Number((w.proposed_plan.total_cost / 1e6).toFixed(2)),
    }));
  }, [data]);

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Historical Validation" description="Eight reconstructed Zojila winters (2017–18 to 2024–25) comparing calendar stocking against the proposed plan." />
        <StateNotice type="loading" title="Running deterministic simulation across 8 historical winters" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Historical Validation" />
        <StateNotice type="error" title="Unable to load Historical Validation" message={error} action={<Button onClick={loadHistorical}>Retry</Button>} />
      </div>
    );
  }

  const { summary, winters = [], calendar_plan_name, proposed_plan_name } = data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Historical Validation"
        description={`Evaluated on all eight reconstructed Ladakh winters (${data.period}) from curated Zojila closure logs. Calendar-based stocking vs ${proposed_plan_name}.`}
        badge={<StatusBadge tone="warning" label={`${summary.proposed_compliant_winters} / ${winters.length} winters fully compliant`} />}
      />

      {/* Top KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Winters validated"
          unit="2017–25"
          value={winters.length}
          subtext={`Longest: ${winters.find((w) => w.winter === "2018-19")?.duration_days ?? 164} days (2018–19)`}
        />
        <MetricCard
          label="Policy pass rate (Proposed)"
          value={`${summary.proposed_compliant_winters} / ${winters.length}`}
          tone={summary.proposed_compliant_winters < winters.length ? "warning" : "success"}
          subtext={`Calendar baseline passed ${summary.calendar_compliant_winters} / ${winters.length} winters`}
        />
        <MetricCard
          label="Mean total cost (Proposed)"
          unit="cost units"
          value={fmtCompactCost(summary.proposed_mean_cost)}
          tone="success"
          subtext={`vs ${fmtCompactCost(summary.calendar_mean_cost)} calendar baseline (${summary.cost_reduction_pct}% change)`}
        />
        <MetricCard
          label="Worst-winter shortage (Proposed)"
          unit="centre-days"
          value={fmtNum(summary.proposed_worst_shortage_days, 1)}
          tone={summary.proposed_worst_shortage_days > 0 ? "danger" : "success"}
          subtext={`Calendar worst: ${fmtNum(summary.calendar_worst_shortage_days, 1)} centre-days`}
        />
      </div>

      {/* Explicit Visibility of Historical Failure Cases: 2017-18 and 2018-19 */}
      <Card className="border-[#B76D59]/45 bg-[#B76D59]/8 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertOctagon className="w-5 h-5 text-[#B76D59] shrink-0" />
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">
              Explicit Historical Failure Cases: 2017–18 &amp; 2018–19 Severe Closures
            </h2>
          </div>
          <StatusBadge tone="critical" label="Do not mask tail failures behind averages" />
        </div>
        <p className="text-xs text-[#173C48]/90">
          Even resilient pre-closure schedules failed full zero-shortage policy checks during the exceptionally long 2017–18 (117-day) and 2018–19 (164-day) Zojila closures.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {failureCases.map((fc) => (
            <div
              key={fc.winter}
              onClick={() => setSelectedWinterId(fc.winter)}
              className={`rounded-[10px] border p-4 bg-white space-y-2 cursor-pointer transition-colors ${
                selectedWinterId === fc.winter ? "border-[#B76D59] ring-1 ring-[#B76D59]/30" : "border-[#B76D59]/30 hover:border-[#B76D59]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-[Manrope] text-sm font-bold text-[#0C2230]">
                  Winter {fc.winter} · {fc.duration_days} Days Closed
                </span>
                <StatusBadge tone="critical" label={`${fc.proposed_plan.centres_short} centres short`} />
              </div>
              <div className="grid grid-cols-3 gap-2 text-[11px] tabular-nums bg-[#F4F1E9]/70 rounded-[6px] p-2">
                <div><span className="text-[#173C48]/70">Closed:</span> <strong>{fc.closed_date}</strong></div>
                <div><span className="text-[#173C48]/70">Shortage:</span> <strong className="text-[#B76D59]">{fmtNum(fc.proposed_plan.shortage_days, 1)}d</strong></div>
                <div><span className="text-[#173C48]/70">People affected:</span> <strong>{fmtNum(fc.proposed_plan.people_short)}</strong></div>
              </div>
              <p className="text-xs text-[#0C2230]/85 leading-relaxed">
                <strong>Why proposed plan failed:</strong> {fc.failure_reason || `Duration (${fc.duration_days}d) exceeded shed capacity and seasonal safety stock cover.`}
              </p>
            </div>
          ))}
        </div>
      </Card>

      {/* Selectable 8-Winter Timeline & Selected Winter Detail */}
      <Card className="space-y-4">
        <div>
          <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">Eight Reconstructed Winters Timeline (2017–18 to 2024–25)</h2>
          <p className="text-xs text-[#173C48]/75">Select any winter season to inspect closure dates, compliance checks, cost breakdown, and news/PIB provenance.</p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          {winters.map((w) => {
            const active = w.winter === selectedWinterId;
            const passed = w.proposed_plan.policy.all_passed;
            return (
              <button
                key={w.winter}
                type="button"
                onClick={() => setSelectedWinterId(w.winter)}
                className={`text-left rounded-[10px] border p-2.5 transition-all cursor-pointer ${
                  active
                    ? "bg-[#0C2230] text-white border-[#0C2230]"
                    : w.is_extreme_failure_case
                    ? "bg-[#B76D59]/8 border-[#B76D59]/40 text-[#0C2230] hover:bg-[#B76D59]/15"
                    : "bg-white border-[#0C2230]/15 text-[#0C2230] hover:bg-[#F4F1E9]"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-[Manrope] text-xs font-bold">{w.winter}</span>
                  {passed ? (
                    <CheckCircle2 className={`w-3.5 h-3.5 ${active ? "text-[#648A75]" : "text-[#648A75]"}`} />
                  ) : (
                    <XCircle className={`w-3.5 h-3.5 ${active ? "text-[#E6A391]" : "text-[#B76D59]"}`} />
                  )}
                </div>
                <div className={`text-[11px] tabular-nums mt-1 ${active ? "text-white/85" : "text-[#173C48]"}`}>
                  {w.duration_days}d closed
                </div>
                <div className={`text-[10px] tabular-nums ${active ? "text-[#B89560]" : "text-[#173C48]/70"}`}>
                  {w.closed_date.slice(5)}
                </div>
              </button>
            );
          })}
        </div>

        {selectedWinter ? (
          <div className="rounded-[10px] border border-[#0C2230]/15 bg-[#F4F1E9]/50 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#173C48]" />
                <h3 className="font-[Manrope] text-sm font-bold text-[#0C2230]">
                  Winter {selectedWinter.winter}: Closed {selectedWinter.closed_date} → Reopened {selectedWinter.opened_date} ({selectedWinter.duration_days} days / {selectedWinter.weeks_isolated} isolated weeks)
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <PolicyPill label="No food shortage" passed={selectedWinter.proposed_plan.policy.no_food_shortage} />
                <PolicyPill label="No medicine shortage" passed={selectedWinter.proposed_plan.policy.no_medicine_shortage} />
                <PolicyPill label="Nobody short" passed={selectedWinter.proposed_plan.policy.nobody_left_short} />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs tabular-nums">
              <div className="rounded-[8px] bg-white border border-[#0C2230]/12 p-3 space-y-1.5">
                <div className="font-bold text-[#173C48]">Calendar-Based Stocking ({calendar_plan_name})</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>Total Cost: <strong>{fmtCompactCost(selectedWinter.calendar_baseline.total_cost)}</strong></div>
                  <div>Shortage Days: <strong className={selectedWinter.calendar_baseline.shortage_days > 0 ? "text-[#B76D59]" : "text-[#648A75]"}>{fmtNum(selectedWinter.calendar_baseline.shortage_days, 1)}d</strong></div>
                  <div>Centres Short: <strong>{selectedWinter.calendar_baseline.centres_short} ({fmtNum(selectedWinter.calendar_baseline.people_short)} ppl)</strong></div>
                  <div>Leftover Stock: <strong>{fmtNum(selectedWinter.calendar_baseline.leftover_mt, 1)} MT</strong></div>
                  <div>Delivered: <strong>{fmtNum(selectedWinter.calendar_baseline.delivered_mt, 1)} MT</strong></div>
                  <div>Undelivered: <strong className={selectedWinter.calendar_baseline.undelivered_mt > 0 ? "text-[#C49A5A]" : ""}>{fmtNum(selectedWinter.calendar_baseline.undelivered_mt, 1)} MT</strong></div>
                </div>
              </div>

              <div className="rounded-[8px] bg-white border border-[#648A75]/40 p-3 space-y-1.5">
                <div className="font-bold text-[#0C2230]">Proposed Plan ({proposed_plan_name})</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>Total Cost: <strong>{fmtCompactCost(selectedWinter.proposed_plan.total_cost)}</strong></div>
                  <div>Shortage Days: <strong className={selectedWinter.proposed_plan.shortage_days > 0 ? "text-[#B76D59]" : "text-[#648A75]"}>{fmtNum(selectedWinter.proposed_plan.shortage_days, 1)}d</strong></div>
                  <div>Centres Short: <strong>{selectedWinter.proposed_plan.centres_short} ({fmtNum(selectedWinter.proposed_plan.people_short)} ppl)</strong></div>
                  <div>Leftover Stock: <strong>{fmtNum(selectedWinter.proposed_plan.leftover_mt, 1)} MT</strong></div>
                  <div>Delivered: <strong>{fmtNum(selectedWinter.proposed_plan.delivered_mt, 1)} MT</strong></div>
                  <div>Undelivered: <strong className={selectedWinter.proposed_plan.undelivered_mt > 0 ? "text-[#C49A5A]" : ""}>{fmtNum(selectedWinter.proposed_plan.undelivered_mt, 1)} MT</strong></div>
                </div>
              </div>
            </div>

            {selectedWinter.notes || selectedWinter.source_url ? (
              <div className="text-[11px] text-[#173C48]/85 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#0C2230]/10">
                <span><strong>Historical record note:</strong> {selectedWinter.notes}</span>
                {selectedWinter.source_url ? (
                  <a
                    href={selectedWinter.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-[#173C48] underline hover:text-[#0C2230]"
                  >
                    Source report
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </Card>

      {/* Comparison Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <Card className="space-y-3">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">Shortage Impact Across 8 Historical Winters</h2>
            <p className="text-xs text-[#173C48]/75">Unweighted sum of shortage days across 404 centres × 5 commodities.</p>
          </div>
          <GroupedBarChart
            data={chartData}
            unit="centre-commodity shortage days"
            series={[
              { key: "cal_shortage", label: "Calendar Baseline", color: "#C49A5A" },
              { key: "prop_shortage", label: "Proposed Plan", color: "#B76D59" },
            ]}
          />
        </Card>

        <Card className="space-y-3">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">Leftover Stock After Reopening</h2>
            <p className="text-xs text-[#173C48]/75">Unused end-of-winter stock remaining at village sheds (MT).</p>
          </div>
          <GroupedBarChart
            data={chartData}
            unit="MT leftover"
            series={[
              { key: "cal_leftover", label: "Calendar Baseline", color: "#173C48" },
              { key: "prop_leftover", label: "Proposed Plan", color: "#648A75" },
            ]}
          />
        </Card>

        <Card className="space-y-3">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">Total Policy &amp; Logistics Cost</h2>
            <p className="text-xs text-[#173C48]/75">Composite score in millions of cost units (shortage penalty + carryover + transport).</p>
          </div>
          <GroupedBarChart
            data={chartData}
            unit="million cost units"
            series={[
              { key: "cal_cost_m", label: "Calendar Baseline (M)", color: "#173C48" },
              { key: "prop_cost_m", label: "Proposed Plan (M)", color: "#B89560" },
            ]}
          />
        </Card>

        <Card className="space-y-3">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">Policy Compliance Matrix (2017–2025)</h2>
            <p className="text-xs text-[#173C48]/75">Mandatory policy checks per winter: No food shortage, No medicine shortage, Nobody short.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#0C2230]/15 text-[11px] uppercase tracking-wider text-[#173C48]">
                  <th className="py-2 pr-2 font-semibold">Winter</th>
                  <th className="py-2 px-2 font-semibold text-right">Days</th>
                  <th className="py-2 px-2 font-semibold">Calendar Baseline</th>
                  <th className="py-2 pl-2 font-semibold">Proposed Plan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0C2230]/8">
                {winters.map((w) => (
                  <tr
                    key={w.winter}
                    onClick={() => setSelectedWinterId(w.winter)}
                    className={`cursor-pointer hover:bg-[#F4F1E9]/60 ${selectedWinterId === w.winter ? "bg-[#F4F1E9]" : ""}`}
                  >
                    <td className="py-2 pr-2 font-semibold text-[#0C2230]">{w.winter}</td>
                    <td className="py-2 px-2 text-right">{w.duration_days}d</td>
                    <td className="py-2 px-2">
                      <StatusBadge
                        tone={w.calendar_baseline.policy.all_passed ? "ok" : "critical"}
                        label={w.calendar_baseline.policy.all_passed ? "Passed" : `Failed (${w.calendar_baseline.centres_short} short)`}
                      />
                    </td>
                    <td className="py-2 pl-2">
                      <StatusBadge
                        tone={w.proposed_plan.policy.all_passed ? "ok" : "critical"}
                        label={w.proposed_plan.policy.all_passed ? "Passed" : `Failed (${w.proposed_plan.centres_short} short)`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
