import { Download, FileText, Printer, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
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

const ALL_SECTIONS = [
  "winter-readiness",
  "plan-comparison",
  "village-allocation",
  "dispatch-schedule",
  "storage-analysis",
  "historical-validation",
  "replanning",
];

function CsvLink({ reportType, scenarioId, label = "CSV" }) {
  const href = `/api/reports/export/${encodeURIComponent(reportType)}${
    scenarioId !== "" && scenarioId !== undefined
      ? `?scenario_id=${encodeURIComponent(scenarioId)}`
      : ""
  }`;
  return (
    <a
      href={href}
      className="print:hidden inline-flex items-center gap-1 rounded-[6px] border border-[#0C2230]/18 bg-white px-2.5 py-1 text-[11px] font-medium text-[#0C2230] hover:bg-[#F4F1E9]"
    >
      <Download className="w-3 h-3" />
      {label}
    </a>
  );
}

export function ReportsScreen({ selectedSeasonId = "" }) {
  const { t } = useTranslation();
  const [sections, setSections] = useState({});
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadFullDocument(sid = selectedSeasonId) {
    setLoading(true);
    setError("");
    try {
      const results = await Promise.all(
        ALL_SECTIONS.map((rt) => api.getReportSummary(rt, sid))
      );
      const map = {};
      results.forEach((res, idx) => {
        map[ALL_SECTIONS[idx]] = res?.data || {};
      });
      setSections(map);
      setMeta({
        season_id: results[0]?.season_id ?? sid,
        plan_name: results[0]?.plan_name || "Active Plan",
        generated_at: results[0]?.generated_at || new Date().toISOString(),
      });
    } catch (err) {
      setError(err.message || "Failed to compile full simulation report.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadFullDocument(selectedSeasonId);
  }, [selectedSeasonId]);

  const readiness = sections["winter-readiness"] || {};
  const readinessKpis = readiness.kpis || {};
  const comparison = sections["plan-comparison"] || {};
  const comparisonPlans = comparison.three_plans || comparison.candidates?.slice(0, 3) || [];
  const allocation = sections["village-allocation"] || {};
  const allocSummary = allocation.summary || {};
  const allocRows = (allocation.villages || []).slice(0, 20);
  const dispatch = sections["dispatch-schedule"] || {};
  const dispatchSummary = dispatch.summary || {};
  const dispatchRows = (dispatch.consignments || []).slice(0, 15);
  const storage = sections["storage-analysis"] || {};
  const storageSummary = storage.summary || {};
  const storageRows = (storage.villages || []).filter((v) => v.affected).slice(0, 15);
  const historical = sections["historical-validation"] || {};
  const histSummary = historical.summary || {};
  const histWinters = historical.winters || [];
  const replanning = sections["replanning"] || {};

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("rep.title")}
        description={t("rep.desc")}
        badge={
          meta ? (
            <StatusBadge
              tone="info"
              label={`Scenario #${meta.season_id} · ${meta.plan_name}`}
            />
          ) : null
        }
        right={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => loadFullDocument(selectedSeasonId)}
              disabled={loading}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              {t("common.refresh")}
            </Button>
            <Button variant="primary" size="sm" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5" />
              {t("common.printPdf")}
            </Button>
          </div>
        }
      />

      {loading && !meta ? (
        <StateNotice
          type="loading"
          title="Compiling full simulation report document"
          message="Gathering readiness, plan comparison, village allocation, dispatch, storage, historical validation, and replanning sections..."
        />
      ) : error ? (
        <StateNotice
          type="error"
          title="Unable to generate report document"
          message={error}
          action={<Button onClick={() => loadFullDocument(selectedSeasonId)}>{t("common.retry")}</Button>}
        />
      ) : (
        <article className="bg-white border border-[#0C2230]/15 rounded-[12px] p-6 lg:p-8 space-y-8 shadow-xs print:border-0 print:shadow-none print:p-0">
          {/* Document Cover / Title Block */}
          <header className="border-b-2 border-[#1E5649] pb-5 flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-[10px] bg-[#1E5649] text-[#E5C992] flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-widest text-[#1E5649]">
                  Sanchay — UT Ladakh Winter Supply Planning Report
                </div>
                <h2 className="font-[Manrope] text-2xl font-extrabold text-[#0C2230] mt-0.5">
                  Comprehensive Simulation &amp; Resilience Dossier
                </h2>
                <p className="text-xs text-[#173C48]/80 mt-1">
                  Automatically generated from the currently selected simulation scenario without manual section filtering.
                </p>
              </div>
            </div>
            <div className="text-xs text-[#173C48] space-y-1 text-right tabular-nums">
              <div><strong>Scenario:</strong> #{meta?.season_id}</div>
              <div><strong>Active Plan:</strong> {meta?.plan_name}</div>
              <div><strong>Generated:</strong> {meta?.generated_at ? fmtDateTime(meta.generated_at) : "—"}</div>
            </div>
          </header>

          {/* Section 1: Winter Readiness Summary */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[#0C2230]/12 pb-2">
              <h3 className="font-[Manrope] text-lg font-bold text-[#0C2230]">
                1. Winter Readiness Summary
              </h3>
              <CsvLink reportType="winter-readiness" scenarioId={selectedSeasonId} label="Export CSV" />
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <MetricCard label="Storable Target" unit="MT" value={fmtNum(readinessKpis.total_target_mt, 1)} />
              <MetricCard label="Projected Delivered" unit="MT" value={fmtNum(readinessKpis.delivered_mt, 1)} tone="success" />
              <MetricCard
                label="Centres Short"
                value={`${readinessKpis.centres_short ?? 0} / ${readinessKpis.total_centres ?? 404}`}
                tone={(readinessKpis.centres_short ?? 0) > 0 ? "danger" : "success"}
              />
              <MetricCard label="Score Total" unit="cost units" value={fmtCompactCost(readinessKpis.score_total)} />
            </div>
            <p className="text-xs text-[#173C48]/85 leading-relaxed">
              Storage-limited excess demand: <strong>{fmtNum(readiness.storage_limited_mt ?? readinessKpis.total_storage_gap_mt, 2)} MT</strong> ·
              Delivery rate: <strong>{fmtNum(readinessKpis.delivery_rate_pct, 1)}%</strong> ·
              Total commodity-shortage days: <strong>{fmtNum(readinessKpis.total_shortage_days, 1)}</strong> ·
              Active priority alerts: <strong>{(readiness.alerts || []).length}</strong>.
            </p>
          </section>

          {/* Section 2: Plan Comparison */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[#0C2230]/12 pb-2">
              <h3 className="font-[Manrope] text-lg font-bold text-[#0C2230]">
                2. Plan Comparison (Average Cost vs CVaR 10%)
              </h3>
              <CsvLink reportType="plan-comparison" scenarioId={selectedSeasonId} label="Export CSV" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#0C2230]/15 bg-[#F4F1E9]/60 text-[11px] uppercase tracking-wider text-[#173C48]">
                    <th className="py-2 px-3 font-semibold">Candidate Plan</th>
                    <th className="py-2 px-2 font-semibold text-right">Mean Cost</th>
                    <th className="py-2 px-2 font-semibold text-right">CVaR 10%</th>
                    <th className="py-2 px-2 font-semibold text-right">Shortage Days</th>
                    <th className="py-2 px-2 font-semibold text-right">Leftover (MT)</th>
                    <th className="py-2 px-3 font-semibold">Policy Check</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0C2230]/10">
                  {comparisonPlans.map((p, idx) => (
                    <tr key={idx}>
                      <td className="py-2 px-3 font-semibold text-[#0C2230]">{p.name}</td>
                      <td className="py-2 px-2 text-right">{fmtCompactCost(p.mean_score)}</td>
                      <td className="py-2 px-2 text-right">{fmtCompactCost(p.cvar_10_score)}</td>
                      <td className="py-2 px-2 text-right">{fmtNum(p.mean_shortage_days, 1)}</td>
                      <td className="py-2 px-2 text-right">{fmtNum(p.mean_excess_mt, 1)}</td>
                      <td className="py-2 px-3">
                        <StatusBadge
                          tone={p.policy_compliance?.fully_compliant ? "ok" : "critical"}
                          label={p.policy_compliance?.fully_compliant ? "Passed" : "Failed"}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 3: Village Allocation */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[#0C2230]/12 pb-2">
              <h3 className="font-[Manrope] text-lg font-bold text-[#0C2230]">
                3. Village Allocation Summary ({allocSummary.total_villages ?? 404} Shops)
              </h3>
              <CsvLink reportType="village-allocation" scenarioId={selectedSeasonId} label="Export Full CSV" />
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <MetricCard label="Villages" value={fmtNum(allocSummary.total_villages ?? 404)} />
              <MetricCard label="Storable Target" unit="MT" value={fmtNum(allocSummary.total_target_mt, 1)} />
              <MetricCard label="Allocated / Delivered" unit="MT" value={fmtNum(allocSummary.total_delivered_mt, 1)} tone="success" />
              <MetricCard label="Storage-Limited" unit="MT" value={fmtNum(allocSummary.storage_limited_mt, 1)} tone="warning" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#0C2230]/15 bg-[#F4F1E9]/60 text-[11px] uppercase tracking-wider text-[#173C48]">
                    <th className="py-2 px-3 font-semibold">Village (Top 20)</th>
                    <th className="py-2 px-2 font-semibold">Circle / Region</th>
                    <th className="py-2 px-2 font-semibold text-right">Target (MT)</th>
                    <th className="py-2 px-2 font-semibold text-right">Delivered (MT)</th>
                    <th className="py-2 px-2 font-semibold text-right">Alloc %</th>
                    <th className="py-2 px-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0C2230]/8">
                  {allocRows.map((v) => (
                    <tr key={v.centre_id}>
                      <td className="py-1.5 px-3 font-medium text-[#0C2230]">{v.name}</td>
                      <td className="py-1.5 px-2">{v.circle} · {v.region}</td>
                      <td className="py-1.5 px-2 text-right">{fmtNum(v.target_mt, 2)}</td>
                      <td className="py-1.5 px-2 text-right">{fmtNum(v.delivered_mt, 2)}</td>
                      <td className="py-1.5 px-2 text-right">{v.allocation_pct}%</td>
                      <td className="py-1.5 px-3 capitalize">{v.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 4: Dispatch Schedule */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[#0C2230]/12 pb-2">
              <h3 className="font-[Manrope] text-lg font-bold text-[#0C2230]">
                4. Dispatch Schedule (Planned Manifest)
              </h3>
              <CsvLink reportType="dispatch-schedule" scenarioId={selectedSeasonId} label="Export Full CSV" />
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <MetricCard label="Planned Consignments" value={fmtNum(dispatchSummary.total_consignments)} />
              <MetricCard label="Planned Tonnage" unit="MT" value={fmtNum(dispatchSummary.total_dispatched_mt, 1)} />
              <MetricCard
                label="Stranded Tonnage"
                unit="MT"
                value={fmtNum(dispatchSummary.total_stranded_mt, 1)}
                tone={(dispatchSummary.total_stranded_mt ?? 0) > 0 ? "danger" : "success"}
              />
              <MetricCard label="Open Dispatch Weeks" value={dispatchSummary.open_weeks ?? "—"} />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#0C2230]/15 bg-[#F4F1E9]/60 text-[11px] uppercase tracking-wider text-[#173C48]">
                    <th className="py-2 px-3 font-semibold">Consignment ID (Sample 15)</th>
                    <th className="py-2 px-2 font-semibold">Dispatch</th>
                    <th className="py-2 px-2 font-semibold">Village</th>
                    <th className="py-2 px-2 font-semibold">Commodity</th>
                    <th className="py-2 px-3 font-semibold text-right">MT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0C2230]/8">
                  {dispatchRows.map((c) => (
                    <tr key={c.consignment_id}>
                      <td className="py-1.5 px-3 font-medium text-[#0C2230]">{c.consignment_id}</td>
                      <td className="py-1.5 px-2">{c.dispatch_date}</td>
                      <td className="py-1.5 px-2">{c.village}</td>
                      <td className="py-1.5 px-2 capitalize">{c.commodity}</td>
                      <td className="py-1.5 px-3 text-right">{fmtNum(c.tonnage_mt, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 5: Storage Analysis */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[#0C2230]/12 pb-2">
              <h3 className="font-[Manrope] text-lg font-bold text-[#0C2230]">
                5. Storage Analysis &amp; Capacity Constraints
              </h3>
              <CsvLink reportType="storage-analysis" scenarioId={selectedSeasonId} label="Export Full CSV" />
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <MetricCard label="Total Storage Capacity" unit="MT" value={fmtNum(storageSummary.total_storage_mt, 1)} />
              <MetricCard label="Required Storage" unit="MT" value={fmtNum(storageSummary.total_required_mt, 1)} />
              <MetricCard label="Storage Gap" unit="MT" value={fmtNum(storageSummary.total_storage_gap_mt, 1)} tone="warning" />
              <MetricCard label="Constrained Villages" value={`${storageSummary.affected_villages ?? 0} / ${storageSummary.total_villages ?? 404}`} />
            </div>
            <p className="text-xs text-[#173C48]/85 rounded-[8px] bg-[#B89560]/10 border border-[#B89560]/35 px-3 py-2">
              <strong>Documented Finding:</strong> {storage.project_finding?.description}
            </p>
            {storageRows.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-[#0C2230]/15 bg-[#F4F1E9]/60 text-[11px] uppercase tracking-wider text-[#173C48]">
                      <th className="py-2 px-3 font-semibold">Constrained Village (Top 15)</th>
                      <th className="py-2 px-2 font-semibold">Circle</th>
                      <th className="py-2 px-2 font-semibold text-right">Available (MT)</th>
                      <th className="py-2 px-2 font-semibold text-right">Required (MT)</th>
                      <th className="py-2 px-3 font-semibold text-right">Gap (MT)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#0C2230]/8">
                    {storageRows.map((v) => (
                      <tr key={v.centre_id}>
                        <td className="py-1.5 px-3 font-medium text-[#0C2230]">{v.name}</td>
                        <td className="py-1.5 px-2">{v.circle}</td>
                        <td className="py-1.5 px-2 text-right">{fmtNum(v.available_capacity_mt, 1)}</td>
                        <td className="py-1.5 px-2 text-right">{fmtNum(v.required_capacity_mt, 1)}</td>
                        <td className="py-1.5 px-3 text-right font-semibold text-[#B76D59]">{fmtNum(v.additional_space_required_mt, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>

          {/* Section 6: Historical Validation */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[#0C2230]/12 pb-2">
              <h3 className="font-[Manrope] text-lg font-bold text-[#0C2230]">
                6. Historical Validation (2017–18 to 2024–25)
              </h3>
              <CsvLink reportType="historical-validation" scenarioId={selectedSeasonId} label="Export CSV" />
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <MetricCard label="Winters Validated" value={historical.winters_count ?? 8} />
              <MetricCard label="Proposed Compliant" value={`${histSummary.proposed_compliant_winters ?? 0} / ${historical.winters_count ?? 8}`} tone="warning" />
              <MetricCard label="Proposed Mean Cost" value={fmtCompactCost(histSummary.proposed_mean_cost)} />
              <MetricCard label="Cost Delta vs Calendar" unit="%" value={`${histSummary.cost_reduction_pct ?? 0}%`} tone="success" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#0C2230]/15 bg-[#F4F1E9]/60 text-[11px] uppercase tracking-wider text-[#173C48]">
                    <th className="py-2 px-3 font-semibold">Winter</th>
                    <th className="py-2 px-2 font-semibold">Closure Window</th>
                    <th className="py-2 px-2 font-semibold text-right">Days</th>
                    <th className="py-2 px-2 font-semibold text-right">Shortage Days</th>
                    <th className="py-2 px-3 font-semibold">Policy Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0C2230]/8">
                  {histWinters.map((w) => (
                    <tr key={w.winter} className={w.is_extreme_failure_case ? "bg-[#B76D59]/8" : ""}>
                      <td className="py-1.5 px-3 font-semibold text-[#0C2230]">{w.winter}</td>
                      <td className="py-1.5 px-2">{w.closed_date} → {w.opened_date}</td>
                      <td className="py-1.5 px-2 text-right">{w.duration_days}d</td>
                      <td className="py-1.5 px-2 text-right">{fmtNum(w.proposed_plan?.shortage_days, 1)}</td>
                      <td className="py-1.5 px-3">
                        <StatusBadge
                          tone={w.proposed_plan?.policy?.all_passed ? "ok" : "critical"}
                          label={w.proposed_plan?.policy?.all_passed ? "Passed" : "Failed"}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 7: Mid-season Replanning Report */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[#0C2230]/12 pb-2">
              <h3 className="font-[Manrope] text-lg font-bold text-[#0C2230]">
                7. Mid-season Replanning Status
              </h3>
              <CsvLink reportType="replanning" scenarioId={selectedSeasonId} label="Export CSV" />
            </div>
            {replanning.before && replanning.after ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <MetricCard label="At-Risk Consignments" value={`${replanning.before.at_risk_consignments} → ${replanning.after.at_risk_consignments}`} />
                <MetricCard label="Recoverable Tonnage" unit="MT" value={fmtNum(replanning.deltas?.recoverable_tonnage_mt, 1)} tone="success" />
                <MetricCard label="Shortage Days Saved" unit="days" value={fmtNum(replanning.deltas?.shortage_days_saved, 1)} />
                <MetricCard label="CVaR 10% Improvement" unit="%" value={`${replanning.deltas?.cvar_improvement_pct}%`} tone="success" />
              </div>
            ) : (
              <p className="text-xs text-[#173C48]/85 rounded-[8px] bg-[#F4F1E9]/65 border border-[#0C2230]/12 px-3 py-2.5">
                Live early-closure preview: <strong>{replanning.summary?.at_risk_consignments ?? 0}</strong> at-risk consignments
                ({fmtNum(replanning.summary?.tonnage_at_risk_mt, 1)} MT across{" "}
                <strong>{replanning.summary?.affected_villages_count ?? 0}</strong> villages). Run <strong>REPLAN</strong> on the
                Mid-season Replanning screen to append a full Before vs After comparison here.
              </p>
            )}
          </section>

          <footer className="pt-4 border-t border-[#0C2230]/12 text-[11px] text-[#173C48]/70 flex flex-wrap justify-between gap-2">
            <span>Data Source: Sanchay Curated Ladakh 404-Shop Baseline &amp; Deterministic Python Engine</span>
            <span>End of Report · Scenario #{meta?.season_id}</span>
          </footer>
        </article>
      )}
    </div>
  );
}
