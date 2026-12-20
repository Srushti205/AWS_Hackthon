import { AlertTriangle, ArrowRight, GitCompare, History, PlusCircle, Warehouse } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CentreMap } from "../components/CentreMap";
import { RightDetailDrawer } from "../components/RightDetailDrawer";
import {
  Button,
  Card,
  MetricCard,
  PageHeader,
  StateNotice,
  StatusBadge,
  fmtDateTime,
  fmtNum,
} from "../components/UiPrimitives";

const ALERT_TARGET_MAP = [
  { match: "shortage", target: "village-allocation", label: "Inspect village allocations" },
  { match: "stranded", target: "dispatch-schedule", label: "Review dispatch cut-offs" },
  { match: "storage", target: "storage-analysis", label: "View storage analysis" },
  { match: "remote", target: "stocking-plans", label: "Adjust access priority" },
];

function resolveAlertLink(alert) {
  const txt = `${alert.title} ${alert.detail}`.toLowerCase();
  return (
    ALERT_TARGET_MAP.find((m) => txt.includes(m.match)) || {
      target: "village-allocation",
      label: "Inspect details",
    }
  );
}

function translateAlert(alert, t) {
  const title = String(alert.title || "");
  const detail = String(alert.detail || "");

  let m = title.match(/^(\d+)\s+of\s+(\d+)\s+centres have shortage days/i);
  if (m) {
    const dm = detail.match(/is\s+([\d.]+)\s+commodity-days\s+\(([^)]+)\)/i);
    return {
      title: t("alerts.shortageTitle", { count: m[1], total: m[2] }),
      detail: dm
        ? t("alerts.shortageDetail", { days: dm[1], name: dm[2] })
        : detail,
      target: "village-allocation",
      linkLabel: t("alerts.inspectVillages"),
    };
  }

  m = title.match(/^Storage capacity constrains target at\s+(\d+)\s+centres/i);
  if (m) {
    return {
      title: t("alerts.storageTitle", { count: m[1] }),
      detail: t("alerts.storageDetail"),
      target: "storage-analysis",
      linkLabel: t("alerts.viewStorage"),
    };
  }

  m = title.match(/^High-priority remote centres short\s*\((\d+)\s+centres/i);
  if (m) {
    return {
      title: t("alerts.remoteTitle", { count: m[1] }),
      detail: t("alerts.remoteDetail"),
      target: "village-allocation",
      linkLabel: t("alerts.inspectVillages"),
    };
  }

  m = `${title} ${detail}`.match(/([\d.]+)\s*MT.*stranded|stranded.*([\d.]+)\s*MT/i);
  if (title.toLowerCase().includes("stranded")) {
    return {
      title: t("alerts.strandedTitle", { mt: m ? m[1] || m[2] : "0" }),
      detail: t("alerts.strandedDetail"),
      target: "dispatch-schedule",
      linkLabel: t("alerts.reviewDispatch"),
    };
  }

  const fallback = resolveAlertLink(alert);
  return {
    title,
    detail,
    target: fallback.target,
    linkLabel:
      fallback.target === "storage-analysis"
        ? t("alerts.viewStorage")
        : fallback.target === "dispatch-schedule"
        ? t("alerts.reviewDispatch")
        : fallback.target === "stocking-plans"
        ? t("alerts.adjustPriority")
        : t("alerts.inspectVillages"),
  };
}

export function OverviewScreen({ dashboard, loading, error, onRetry, onNavigate }) {
  const { t } = useTranslation();
  const [selectedVillage, setSelectedVillage] = useState(null);

  if (loading && !dashboard) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("overview.title")} description={t("overview.loadingMsg")} />
        <StateNotice type="loading" title={t("overview.loadingTitle")} message={t("overview.loadingMsg")} />
      </div>
    );
  }

  if (error && !dashboard) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("overview.title")} />
        <StateNotice
          type="error"
          title={t("overview.errorTitle")}
          message={error}
          action={<Button onClick={onRetry}>{t("common.retry")}</Button>}
        />
      </div>
    );
  }

  const { kpis, active_winter: winter, active_plan: plan, alerts = [], centre_rows: centres = [] } = dashboard;
  const topAlerts = alerts.slice(0, 3);
  const rawPlanName = String(plan?.name || "Even Spread").replace(/\s*\(\d+\s*weeks?\)\s*$/i, "").trim();
  const displayPlanName = rawPlanName === "Even spread" ? "Even Spread" : rawPlanName;
  const stockingWeeks = Array.isArray(plan?.weekly_fractions) && plan.weekly_fractions.length > 0
    ? plan.weekly_fractions.length
    : 16;
  const closureDays = winter?.duration_days ?? null;

  return (
    <div className="space-y-5">
      {/* A. Page Heading */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-[Manrope] text-2xl font-bold tracking-tight text-[#0C2230]">
              {t("overview.title")}
            </h1>
            <StatusBadge
              tone={kpis.centres_short === 0 ? "ok" : kpis.delivery_rate_pct >= 75 ? "warning" : "critical"}
              label={dashboard.last_run_at ? `${t("overview.simulated")} ${fmtDateTime(dashboard.last_run_at)}` : t("overview.ready")}
            />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs text-[#173C48]/80">
            <span>
              {t("overview.activePlan")}:{" "}
              <strong className="font-semibold text-[#0C2230]">{displayPlanName}</strong>
            </span>
            <span>
              {t("overview.stockingHorizon")}:{" "}
              <strong className="font-semibold text-[#0C2230] tabular-nums">{stockingWeeks} {t("overview.weeks")}</strong>
            </span>
            <span>
              {t("overview.closureDuration")}:{" "}
              <strong className="font-semibold text-[#0C2230] tabular-nums">
                {closureDays !== null ? `${closureDays} ${t("common.days")}` : "—"}
              </strong>
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="gold" onClick={() => onNavigate("stocking-plans")}>
            <PlusCircle className="w-4 h-4" />
            {t("overview.createPlan")}
          </Button>
        </div>
      </div>

      {/* B. Four KPI Cards (from actual backend data) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label={t("overview.kpi.villages")}
          unit={t("overview.kpi.villagesUnit")}
          value={fmtNum(kpis.total_centres)}
          subtext={`${fmtNum(kpis.weeks_isolated)} ${t("overview.kpi.isolatedWks")}`}
          tooltip="Count of distribution centres/villages evaluated in the active backend simulation."
        />
        <MetricCard
          label={t("overview.kpi.target")}
          unit="MT"
          value={fmtNum(kpis.total_target_mt, 1)}
          subtext={`${t("overview.kpi.delivered")}: ${fmtNum(kpis.delivered_mt, 1)} MT (${fmtNum(kpis.delivery_rate_pct, 1)}%)`}
          tooltip="3-month requirement multiplied by the active safety multiplier across all 5 commodities."
        />
        <MetricCard
          label={t("overview.kpi.shortage")}
          unit={t("overview.kpi.shortageUnit")}
          value={`${kpis.centres_short} ${t("overview.kpi.short")}`}
          tone={kpis.centres_short > 0 ? "danger" : "success"}
          subtext={`${fmtNum(kpis.total_shortage_days, 1)} ${t("overview.kpi.shortageDays")}`}
          tooltip="Centres with shortage_days > 0 and summed shortage days across centre-commodity pairs."
        />
        <MetricCard
          label={t("overview.kpi.storageGap")}
          unit="MT"
          value={fmtNum(kpis.total_storage_gap_mt, 1)}
          tone={kpis.storage_constrained_count > 0 ? "warning" : "success"}
          subtext={`${kpis.storage_constrained_count} ${t("overview.kpi.constrainedCentres")}`}
          tooltip="Total target tonnage exceeding local depot storage capacity across constrained centres."
        />
      </div>

      {/* C. Interactive Ladakh Map + D. Top 3 Priority Alerts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <Card className="xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">
                {t("overview.map.title")}
              </h2>
              <p className="text-xs text-[#173C48]/75">
                {t("overview.map.subtitle")}
              </p>
            </div>
          </div>
          <CentreMap centres={centres} onSelectVillage={setSelectedVillage} />
        </Card>

        <div className="xl:col-span-4 flex flex-col gap-5">
          {/* D. Priority Alerts (max 3) */}
          <Card className="flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="font-[Manrope] text-base font-bold text-[#0C2230] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#C49A5A]" />
                  {t("overview.alerts.title")}
                </h2>
                <span className="text-xs text-[#173C48]/70">{t("overview.alerts.top")} {topAlerts.length}</span>
              </div>

              {topAlerts.length === 0 ? (
                <StateNotice
                  type="success"
                  title={t("overview.alerts.noneTitle")}
                  message={t("overview.alerts.noneMsg")}
                />
              ) : (
                <ul className="space-y-3">
                  {topAlerts.map((alert, idx) => {
                    const localized = translateAlert(alert, t);
                    const isDanger = alert.severity === "danger";
                    return (
                      <li
                        key={idx}
                        className={`rounded-[10px] border p-3 text-xs ${
                          isDanger
                            ? "border-[#B76D59]/35 border-l-4 border-l-[#B76D59] bg-[#B76D59]/8"
                            : "border-[#C49A5A]/40 border-l-4 border-l-[#C49A5A] bg-[#C49A5A]/10"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0C2230]">{localized.title}</span>
                          <StatusBadge
                            tone={isDanger ? "critical" : "warning"}
                            label={isDanger ? t("common.status.critical") : t("common.status.warning")}
                          />
                        </div>
                        <p className="mt-1 text-[#173C48]/85 line-clamp-2">{localized.detail}</p>
                        <button
                          type="button"
                          onClick={() => onNavigate(localized.target)}
                          className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0C2230] hover:text-[#173C48] hover:underline cursor-pointer"
                        >
                          {localized.linkLabel}
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </Card>

          {/* E. Quick Actions */}
          <Card>
            <h2 className="font-[Manrope] text-sm font-bold text-[#0C2230] mb-3">{t("overview.quick.title")}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-2">
              <Button variant="secondary" size="sm" className="justify-between" onClick={() => onNavigate("stocking-plans")}>
                <span className="inline-flex items-center gap-2">
                  <PlusCircle className="w-3.5 h-3.5 text-[#B89560]" />
                  {t("overview.quick.create")}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-[#173C48]/60" />
              </Button>
              <Button variant="secondary" size="sm" className="justify-between" onClick={() => onNavigate("compare-plans")}>
                <span className="inline-flex items-center gap-2">
                  <GitCompare className="w-3.5 h-3.5 text-[#173C48]" />
                  {t("overview.quick.compare")}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-[#173C48]/60" />
              </Button>
              <Button variant="secondary" size="sm" className="justify-between" onClick={() => onNavigate("storage-analysis")}>
                <span className="inline-flex items-center gap-2">
                  <Warehouse className="w-3.5 h-3.5 text-[#C49A5A]" />
                  {t("overview.quick.storage")}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-[#173C48]/60" />
              </Button>
              <Button variant="secondary" size="sm" className="justify-between" onClick={() => onNavigate("historical-validation")}>
                <span className="inline-flex items-center gap-2">
                  <History className="w-3.5 h-3.5 text-[#648A75]" />
                  {t("overview.quick.history")}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-[#173C48]/60" />
              </Button>
            </div>
          </Card>
        </div>
      </div>

      {/* Village Detail Right Drawer (triggered on map marker click) */}
      <RightDetailDrawer
        open={Boolean(selectedVillage)}
        onClose={() => setSelectedVillage(null)}
        title={selectedVillage?.name || ""}
        subtitle={
          selectedVillage
            ? `${selectedVillage.centre_id} · ${selectedVillage.circle} (${selectedVillage.region})`
            : ""
        }
        badge={selectedVillage ? <StatusBadge tone={selectedVillage.status} /> : null}
      >
        {selectedVillage ? (
          <>
            <div className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
              <div className="rounded-[8px] bg-white border border-[#0C2230]/12 p-3">
                <div className="text-[#173C48]/70">Population / Households</div>
                <div className="font-bold text-[#0C2230] mt-0.5">
                  {fmtNum(selectedVillage.population)} / {fmtNum(selectedVillage.households)}
                </div>
              </div>
              <div className="rounded-[8px] bg-white border border-[#0C2230]/12 p-3">
                <div className="text-[#173C48]/70">Access &amp; Weight</div>
                <div className="font-bold text-[#0C2230] mt-0.5 capitalize">
                  {selectedVillage.access_class.replace("_", "-")} ({selectedVillage.access_weight}×)
                </div>
              </div>
              <div className="rounded-[8px] bg-white border border-[#0C2230]/12 p-3">
                <div className="text-[#173C48]/70">Allocated / Target</div>
                <div className="font-bold text-[#0C2230] mt-0.5">
                  {fmtNum(selectedVillage.delivered_mt, 1)} / {fmtNum(selectedVillage.planned_target_mt, 1)} MT
                </div>
              </div>
              <div className="rounded-[8px] bg-white border border-[#0C2230]/12 p-3">
                <div className="text-[#173C48]/70">Depot Storage / Gap</div>
                <div className="font-bold text-[#0C2230] mt-0.5">
                  {fmtNum(selectedVillage.storage_capacity_mt, 1)} MT
                  {selectedVillage.storage_gap_mt > 0 ? (
                    <span className="text-[#B76D59]"> (+{fmtNum(selectedVillage.storage_gap_mt, 1)} over)</span>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5 space-y-2">
              <div className="text-xs font-bold text-[#0C2230]">Commodity Breakdown</div>
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="text-[#173C48]/75 border-b border-[#0C2230]/12">
                  <tr>
                    <th className="py-1.5 font-semibold">Commodity</th>
                    <th className="py-1.5 font-semibold text-right">Target</th>
                    <th className="py-1.5 font-semibold text-right">Delivered</th>
                    <th className="py-1.5 font-semibold text-right">Short Days</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0C2230]/10">
                  {Object.entries(selectedVillage.commodities || {}).map(([comm, vals]) => (
                    <tr key={comm}>
                      <td className="py-1.5 capitalize font-medium text-[#0C2230]">{comm}</td>
                      <td className="py-1.5 text-right">{fmtNum(vals.target_mt, 2)} MT</td>
                      <td className="py-1.5 text-right">{fmtNum(vals.delivered_mt, 2)} MT</td>
                      <td className={`py-1.5 text-right font-semibold ${vals.shortage_days > 0 ? "text-[#B76D59]" : "text-[#648A75]"}`}>
                        {fmtNum(vals.shortage_days, 1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5 text-xs space-y-1.5">
              <div className="font-bold text-[#0C2230]">Constraint Summary</div>
              <p className="text-[#173C48]/85">
                Travel lead time: <strong>{selectedVillage.travel_weeks} week(s)</strong> (last safe dispatch: Week {selectedVillage.last_safe_dispatch_week}).{" "}
                {selectedVillage.storage_constrained
                  ? "Local storage capacity limits full 3-month target delivery at once."
                  : "Local storage capacity accommodates full target."}
              </p>
              {selectedVillage.stranded_mt > 0 ? (
                <p className="text-[#B76D59] font-medium">
                  Stranded in transit: {fmtNum(selectedVillage.stranded_mt, 2)} MT.
                </p>
              ) : null}
            </div>

            <Button
              size="sm"
              className="w-full"
              onClick={() => {
                setSelectedVillage(null);
                onNavigate("village-allocation");
              }}
            >
              Open Full Village Allocation View
            </Button>
          </>
        ) : null}
      </RightDetailDrawer>
    </div>
  );
}
