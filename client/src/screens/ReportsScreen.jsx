import {
  Download,
  FileBarChart2,
  Printer,
  RefreshCw,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import {
  Button,
  Card,
  MetricCard,
  PageHeader,
  StateNotice,
  StatusBadge,
  fmtCompactCost,
  fmtDateTime,
  fmtNum,
} from "../components/UiPrimitives";

const REPORT_TYPES = [
  {
    id: "winter-readiness",
    title: "Winter Readiness Summary",
    description: "Top-level seasonal readiness KPIs, cost breakdown, active constraints, and alert digest.",
  },
  {
    id: "plan-comparison",
    title: "Plan Comparison",
    description: "Average cost, CVaR 10%, leftover stock, transport cost, and policy compliance across candidate plans.",
  },
  {
    id: "village-allocation",
    title: "Village Allocation",
    description: "Centre-level storable targets, delivered tonnage, storage caps, and shortage days across 404 shops.",
  },
  {
    id: "dispatch-schedule",
    title: "Dispatch Schedule",
    description: "16-week planned consignment manifest with dispatch dates, expected arrivals, and stranded flags.",
  },
  {
    id: "storage-analysis",
    title: "Storage Analysis",
    description: "Depot shed utilization, capacity shortfalls, displaced commodities, and the Changthang finding.",
  },
  {
    id: "historical-validation",
    title: "Historical Validation",
    description: "Deterministic validation across 8 reconstructed winters (2017–18 to 2024–25) including failure cases.",
  },
  {
    id: "replanning",
    title: "Mid-season Replanning Report",
    description: "Latest mid-season replanning comparison or live early-closure at-risk preview.",
  },
];

export function ReportsScreen({ seasons = [], selectedSeasonId = "" }) {
  const [reportType, setReportType] = useState("winter-readiness");
  const [seasonId, setSeasonId] = useState(selectedSeasonId);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (selectedSeasonId !== "" && seasonId === "") {
      setSeasonId(selectedSeasonId);
    }
  }, [selectedSeasonId]);

  async function loadReport(type = reportType, sid = seasonId) {
    setLoading(true);
    setError("");
    try {
      const payload = await api.getReportSummary(type, sid);
      setReport(payload);
    } catch (err) {
      setError(err.message || "Failed to generate report preview.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReport(reportType, seasonId);
  }, [reportType, seasonId]);

  const activeMeta = REPORT_TYPES.find((r) => r.id === reportType) || REPORT_TYPES[0];
  const exportUrl = `/api/reports/export/${encodeURIComponent(reportType)}${
    seasonId !== "" ? `?scenario_id=${encodeURIComponent(seasonId)}` : ""
  }`;

  function renderPreviewContent() {
    if (!report?.data) return null;
    const d = report.data;

    if (reportType === "winter-readiness") {
      const k = d.kpis || {};
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard label="Storable Target" unit="MT" value={fmtNum(k.total_target_mt, 1)} />
            <MetricCard label="Projected Delivered" unit="MT" value={fmtNum(k.delivered_mt, 1)} tone="success" />
            <MetricCard label="Centres Short" value={`${k.centres_short ?? 0} / ${d.centres_count ?? 404}`} tone={k.centres_short > 0 ? "danger" : "success"} />
            <MetricCard label="Score Total" unit="cost units" value={fmtCompactCost(k.score_total)} />
          </div>
          <p className="text-xs text-[#173C48]">
            Storage-limited excess demand: <strong>{fmtNum(d.storage_limited_mt, 2)} MT</strong> · Active alerts: <strong>{(d.alerts || []).length}</strong>
          </p>
        </div>
      );
    }

    if (reportType === "plan-comparison") {
      const plans = d.three_plans || d.candidates?.slice(0, 3) || [];
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#0C2230]/15 text-[11px] uppercase tracking-wider text-[#173C48]">
                <th className="py-2 pr-3 font-semibold">Plan</th>
                <th className="py-2 px-2 font-semibold text-right">Mean Cost</th>
                <th className="py-2 px-2 font-semibold text-right">CVaR 10%</th>
                <th className="py-2 px-2 font-semibold text-right">Shortage Days</th>
                <th className="py-2 px-2 font-semibold text-right">Leftover (MT)</th>
                <th className="py-2 pl-2 font-semibold">Compliant</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#0C2230]/8">
              {plans.map((p, idx) => (
                <tr key={idx}>
                  <td className="py-2 pr-3 font-medium text-[#0C2230]">{p.name}</td>
                  <td className="py-2 px-2 text-right">{fmtCompactCost(p.mean_score)}</td>
                  <td className="py-2 px-2 text-right">{fmtCompactCost(p.cvar_10_score)}</td>
                  <td className="py-2 px-2 text-right">{fmtNum(p.mean_shortage_days, 1)}</td>
                  <td className="py-2 px-2 text-right">{fmtNum(p.mean_excess_mt, 1)}</td>
                  <td className="py-2 pl-2">
                    <StatusBadge tone={p.policy_compliance?.fully_compliant ? "ok" : "critical"} label={p.policy_compliance?.fully_compliant ? "Passed" : "Failed"} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if (reportType === "village-allocation") {
      const s = d.summary || {};
      const rows = (d.villages || []).slice(0, 10);
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <MetricCard label="Villages" value={s.total_villages} />
            <MetricCard label="Storable Target" unit="MT" value={fmtNum(s.total_target_mt, 1)} />
            <MetricCard label="Allocated" unit="MT" value={fmtNum(s.total_delivered_mt, 1)} tone="success" />
            <MetricCard label="Storage-Limited" unit="MT" value={fmtNum(s.storage_limited_mt, 1)} tone="warning" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#0C2230]/15 text-[11px] uppercase tracking-wider text-[#173C48]">
                  <th className="py-2 pr-3 font-semibold">Village (Top 10 preview)</th>
                  <th className="py-2 px-2 font-semibold">Circle</th>
                  <th className="py-2 px-2 font-semibold text-right">Target MT</th>
                  <th className="py-2 px-2 font-semibold text-right">Allocated MT</th>
                  <th className="py-2 pl-2 font-semibold text-right">%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0C2230]/8">
                {rows.map((v) => (
                  <tr key={v.centre_id}>
                    <td className="py-1.5 pr-3 font-medium text-[#0C2230]">{v.name}</td>
                    <td className="py-1.5 px-2">{v.circle}</td>
                    <td className="py-1.5 px-2 text-right">{fmtNum(v.target_mt, 2)}</td>
                    <td className="py-1.5 px-2 text-right">{fmtNum(v.delivered_mt, 2)}</td>
                    <td className="py-1.5 pl-2 text-right">{v.allocation_pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (reportType === "dispatch-schedule") {
      const s = d.summary || {};
      const rows = (d.consignments || []).slice(0, 10);
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <MetricCard label="Planned Consignments" value={fmtNum(s.total_consignments)} />
            <MetricCard label="Planned Tonnage" unit="MT" value={fmtNum(s.total_dispatched_mt, 1)} />
            <MetricCard label="Stranded Tonnage" unit="MT" value={fmtNum(s.total_stranded_mt, 1)} tone={s.total_stranded_mt > 0 ? "danger" : "success"} />
            <MetricCard label="Open Weeks" value={s.open_weeks} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#0C2230]/15 text-[11px] uppercase tracking-wider text-[#173C48]">
                  <th className="py-2 pr-3 font-semibold">Consignment (Sample 10)</th>
                  <th className="py-2 px-2 font-semibold">Dispatch</th>
                  <th className="py-2 px-2 font-semibold">Village</th>
                  <th className="py-2 px-2 font-semibold">Commodity</th>
                  <th className="py-2 pl-2 font-semibold text-right">MT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0C2230]/8">
                {rows.map((c) => (
                  <tr key={c.consignment_id}>
                    <td className="py-1.5 pr-3 font-medium">{c.consignment_id}</td>
                    <td className="py-1.5 px-2">{c.dispatch_date}</td>
                    <td className="py-1.5 px-2">{c.village}</td>
                    <td className="py-1.5 px-2 capitalize">{c.commodity}</td>
                    <td className="py-1.5 pl-2 text-right">{fmtNum(c.tonnage_mt, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (reportType === "storage-analysis") {
      const s = d.summary || {};
      return (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <MetricCard label="Total Storage" unit="MT" value={fmtNum(s.total_storage_mt, 1)} />
            <MetricCard label="Required Storage" unit="MT" value={fmtNum(s.total_required_mt, 1)} />
            <MetricCard label="Storage Gap" unit="MT" value={fmtNum(s.total_storage_gap_mt, 1)} tone="warning" />
            <MetricCard label="Affected Villages" value={`${s.affected_villages} / ${s.total_villages}`} />
          </div>
          <p className="text-xs text-[#173C48]">
            Documented finding: {d.project_finding?.description}
          </p>
        </div>
      );
    }

    if (reportType === "historical-validation") {
      const s = d.summary || {};
      return (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <MetricCard label="Winters Validated" value={d.winters_count} />
            <MetricCard label="Proposed Compliant" value={`${s.proposed_compliant_winters} / ${d.winters_count}`} tone="warning" />
            <MetricCard label="Proposed Mean Cost" value={fmtCompactCost(s.proposed_mean_cost)} />
            <MetricCard label="Cost Delta vs Calendar" unit="%" value={`${s.cost_reduction_pct}%`} tone="success" />
          </div>
          <p className="text-xs text-[#173C48]">
            Worst shortage winters remain 2017–18 (117d) and 2018–19 (164d) due to multi-month closure lengths exceeding shed capacity.
          </p>
        </div>
      );
    }

    if (reportType === "replanning") {
      if (d.before && d.after) {
        return (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <MetricCard label="At-Risk Consignments" value={`${d.before.at_risk_consignments} → ${d.after.at_risk_consignments}`} />
            <MetricCard label="Recoverable Tonnage" unit="MT" value={fmtNum(d.deltas?.recoverable_tonnage_mt, 1)} tone="success" />
            <MetricCard label="Shortage Days Saved" unit="days" value={fmtNum(d.deltas?.shortage_days_saved, 1)} />
            <MetricCard label="CVaR 10% Improvement" unit="%" value={`${d.deltas?.cvar_improvement_pct}%`} tone="success" />
          </div>
        );
      }
      const ps = d.summary || {};
      return (
        <StateNotice
          type="info"
          title="Live Early-Closure Preview (no emergency REPLAN committed yet)"
          message={`At-risk consignments currently detected: ${ps.at_risk_consignments ?? 0} (${fmtNum(ps.tonnage_at_risk_mt, 1)} MT across ${ps.affected_villages_count ?? 0} villages). Run REPLAN on the Mid-season Replanning screen to generate a full Before vs After comparison report.`}
        />
      );
    }

    return null;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports & Export Centre"
        description="Generate audit-ready CSV tables and printable PDF summaries grounded in live Sanchay simulation state."
        badge={report ? <StatusBadge tone="info" label={`Active Plan: ${report.plan_name}`} /> : null}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={exportUrl}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-[8px] bg-[#0C2230] text-white hover:bg-[#173C48]"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </a>
            <Button variant="secondary" size="sm" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </Button>
          </div>
        }
      />

      {/* Selection Controls */}
      <Card className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <label className="space-y-1">
          <span className="font-semibold text-[#173C48]">Report Type</span>
          <select
            value={reportType}
            onChange={(e) => setReportType(e.target.value)}
            className="w-full rounded-[8px] border border-[#0C2230]/20 bg-white px-3 py-2 text-xs text-[#0C2230]"
          >
            {REPORT_TYPES.map((rt) => (
              <option key={rt.id} value={rt.id}>{rt.title}</option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className="font-semibold text-[#173C48]">Winter Scenario / Season</span>
          <select
            value={seasonId}
            onChange={(e) => setSeasonId(e.target.value)}
            className="w-full rounded-[8px] border border-[#0C2230]/20 bg-white px-3 py-2 text-xs text-[#0C2230]"
          >
            {seasons.map((w) => (
              <option key={w.scenario_id} value={String(w.scenario_id)}>
                Scenario #{w.scenario_id} · Closure {w.closure_start} ({w.duration_days}d)
              </option>
            ))}
          </select>
        </label>

        <div className="flex items-end justify-between gap-2">
          <div className="text-[11px] text-[#173C48]/80">
            <div><strong>Active Plan:</strong> {report?.plan_name || "Loading..."}</div>
            <div><strong>Generated:</strong> {report?.generated_at ? fmtDateTime(report.generated_at) : "—"}</div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => loadReport()} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </Card>

      {/* Printable Preview Card */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#0C2230]/12 pb-3">
          <div className="flex items-center gap-2">
            <FileBarChart2 className="w-4 h-4 text-[#B89560]" />
            <div>
              <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">{activeMeta.title}</h2>
              <p className="text-xs text-[#173C48]/75">{activeMeta.description}</p>
            </div>
          </div>
          <StatusBadge tone="ok" label={`Scenario #${report?.season_id ?? seasonId}`} />
        </div>

        {loading && !report ? (
          <StateNotice type="loading" title="Building report preview" />
        ) : error ? (
          <StateNotice type="error" title="Report generation error" message={error} action={<Button onClick={() => loadReport()}>Retry</Button>} />
        ) : (
          renderPreviewContent()
        )}

        <div className="pt-3 border-t border-[#0C2230]/10 text-[11px] text-[#173C48]/70 flex flex-wrap justify-between gap-2">
          <span>Data source: Sanchay Curated Ladakh 404-Shop Baseline &amp; Deterministic Python Engine</span>
          <span>PDF export uses your browser&apos;s Print to PDF dialog; full tabular datasets export directly to CSV.</span>
        </div>
      </Card>
    </div>
  );
}
