import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { CentreMap } from "../components/CentreMap";
import { AccessDonutChart, GroupedBarChart, SimpleBarChart } from "../components/Charts";
import {
  IconAlert,
  IconClock,
  IconDemand,
  IconDispatch,
  IconInventory,
  IconPlan,
  IconPlay,
  IconScenario,
} from "../components/Icons";
import {
  Button,
  Card,
  KpiCard,
  PageHeader,
  StateNotice,
  StatusBadge,
  fmtCompactCost,
  fmtCost,
  fmtDateTime,
  fmtNum,
} from "../components/UiPrimitives";

export function DashboardScreen({ onNavigate }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [winters, setWinters] = useState([]);
  const [selectedScenarioId, setSelectedScenarioId] = useState("");
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [sortBy, setSortBy] = useState("score_impact");
  const [statusFilter, setStatusFilter] = useState("all");

  async function loadInitial() {
    setLoading(true);
    setError("");
    try {
      const [dash, scen] = await Promise.all([api.getDashboard(), api.getScenarios()]);
      setData(dash);
      setWinters(scen.winters || []);
      setSelectedScenarioId(String(dash.active_winter?.scenario_id ?? ""));
    } catch (err) {
      setError(err.message || "Failed to load dashboard.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadInitial();
  }, []);

  async function handleRunSimulation(nextScenarioId = selectedScenarioId) {
    setRunning(true);
    setError("");
    setSuccessMsg("");
    try {
      const payload = nextScenarioId !== "" ? { scenario_id: Number(nextScenarioId) } : {};
      const dash = await api.runDashboard(payload);
      setData(dash);
      setSelectedScenarioId(String(dash.active_winter?.scenario_id ?? ""));
      setSuccessMsg(
        `${t("common.scenario")} #${dash.active_winter?.scenario_id} (${dash.active_winter?.closure_start}, ${dash.active_winter?.duration_days} ${t("common.days")})`
      );
    } catch (err) {
      setError(err.message || "Simulation failed.");
    } finally {
      setRunning(false);
    }
  }

  const sortedCentres = useMemo(() => {
    if (!data?.centre_rows) return [];
    const filtered = data.centre_rows.filter((r) => {
      if (statusFilter === "all") return true;
      if (statusFilter === "at_risk") return r.status === "critical" || r.status === "warning";
      return r.status === statusFilter;
    });
    return [...filtered].sort((a, b) => {
      if (sortBy === "score_impact") return b.score_impact - a.score_impact;
      if (sortBy === "shortage_days") return b.shortage_days - a.shortage_days;
      if (sortBy === "delivered_mt") return b.delivered_mt - a.delivered_mt;
      if (sortBy === "name") return a.name.localeCompare(b.name);
      return 0;
    });
  }, [data, sortBy, statusFilter]);

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("dashboard.title")} />
        <StateNotice type="loading" title={t("dashboard.loading")} message={t("dashboard.loadingSub")} />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("dashboard.title")} />
        <StateNotice
          type="error"
          title={t("dashboard.errorTitle")}
          message={error}
          action={<Button onClick={loadInitial}>{t("common.retry")}</Button>}
        />
      </div>
    );
  }

  const { kpis, breakdown, alerts, charts, active_winter: activeWinter, active_plan: activePlan } = data;
  const readinessTone =
    kpis.centres_short === 0 ? "ok" : kpis.delivery_rate_pct >= 75 ? "warning" : "critical";

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("dashboard.title")}
        right={
          <>
            <label className="flex items-center gap-2 text-xs text-[#5B6D68]">
              <span className="sr-only">{t("common.scenario")}</span>
              <select
                value={selectedScenarioId}
                onChange={(e) => setSelectedScenarioId(e.target.value)}
                className="h-9 rounded-[8px] border border-[#DCE5E2] bg-white px-2.5 text-xs text-[#1F302C] focus:outline-none focus:ring-2 focus:ring-[#2E6659]/40"
              >
                {winters.map((w) => (
                  <option key={w.scenario_id} value={w.scenario_id}>
                    {t("common.scenario")} #{w.scenario_id} · {w.closure_start} ({w.duration_days}d)
                  </option>
                ))}
              </select>
            </label>
            <span className="inline-flex items-center gap-1.5 text-xs text-[#5B6D68] tabular-nums">
              <IconClock className="w-3.5 h-3.5" />
              {t("dashboard.lastRun")}: {fmtDateTime(data.last_run_at)}
            </span>
            <Button onClick={() => handleRunSimulation()} disabled={running}>
              <IconPlay className="w-3.5 h-3.5" />
              {running ? t("dashboard.running") : t("dashboard.runSimulation")}
            </Button>
          </>
        }
      />

      {error ? <StateNotice type="error" title={t("dashboard.errorTitle")} message={error} /> : null}
      {successMsg ? <StateNotice type="success" title={t("dashboard.runSimulation")} message={successMsg} /> : null}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <KpiCard
          label={t("dashboard.kpi.target")}
          unit={t("common.mt")}
          value={fmtNum(kpis.total_target_mt, 1)}
          subtext={`3 mo × ${activePlan?.safety_multiplier}×`}
        />
        <KpiCard
          label={t("dashboard.kpi.delivered")}
          unit={t("common.mt")}
          value={fmtNum(kpis.delivered_mt, 1)}
          tone="success"
          subtext={activeWinter?.closure_start}
        />
        <KpiCard
          label={t("dashboard.kpi.undelivered")}
          unit={t("common.mt")}
          value={fmtNum(kpis.undelivered_mt, 1)}
          tone={kpis.undelivered_mt > 0 ? "warning" : "default"}
          subtext={t("dashboard.kpi.undeliveredSub")}
        />
        <KpiCard
          label={t("dashboard.kpi.rate")}
          unit="%"
          value={`${fmtNum(kpis.delivery_rate_pct, 1)}%`}
          tone={kpis.delivery_rate_pct >= 90 ? "success" : "warning"}
          subtext={t("dashboard.kpi.rateSub")}
        />
        <KpiCard
          label={t("dashboard.kpi.centresShort")}
          unit="count"
          value={`${kpis.centres_short} / ${kpis.total_centres}`}
          tone={kpis.centres_short > 0 ? "danger" : "success"}
          subtext={t("dashboard.kpi.centresShortSub")}
        />
        <KpiCard
          label={t("dashboard.kpi.shortageDays")}
          unit={t("common.days")}
          value={fmtNum(kpis.total_shortage_days, 1)}
          tone={kpis.total_shortage_days > 0 ? "danger" : "success"}
          subtext={t("dashboard.kpi.shortageDaysSub")}
        />
      </div>

      {/* Score Breakdown & Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-4 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#1B433B]">{t("dashboard.scoreTitle")}</h2>
                <p className="text-xs text-[#5B6D68] mt-0.5">{t("dashboard.scoreSub")}</p>
              </div>
              <StatusBadge tone="info" label={t("dashboard.engineScore")} />
            </div>

            <div className="mt-4 flex items-baseline gap-2">
              <span className="text-3xl font-bold text-[#1B433B] tabular-nums" title={fmtCost(kpis.score_total)}>
                {fmtCompactCost(kpis.score_total)}
              </span>
              <span className="text-xs text-[#5B6D68]">
                {t("common.costUnits")} ({fmtNum(kpis.score_total, 0)})
              </span>
            </div>

            <dl className="mt-4 space-y-2.5 border-t border-[#DCE5E2] pt-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-2 text-[#5B6D68]">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#B54747]" />
                  {t("dashboard.shortageCost")}
                </dt>
                <dd className="font-semibold text-[#1F302C] tabular-nums">
                  {fmtNum(breakdown.shortage_cost, 0)} {t("common.costUnits")}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-2 text-[#5B6D68]">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#C18B52]" />
                  {t("dashboard.excessCost")}
                </dt>
                <dd className="font-semibold text-[#1F302C] tabular-nums">
                  {fmtNum(breakdown.excess_cost, 0)} {t("common.costUnits")}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-2 text-[#5B6D68]">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#3E6F64]" />
                  {t("dashboard.transportCost")}
                </dt>
                <dd className="font-semibold text-[#1F302C] tabular-nums">
                  {fmtNum(breakdown.transport_cost, 0)} {t("common.costUnits")}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-2 text-[#5B6D68]">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#287A58]" />
                  {t("dashboard.excessMt")}
                </dt>
                <dd className="font-semibold text-[#1F302C] tabular-nums">
                  {fmtNum(breakdown.excess_mt, 2)} {t("common.mt")}
                </dd>
              </div>
            </dl>
          </div>

          <div className="mt-4 pt-3 border-t border-[#DCE5E2] flex items-center justify-between text-[11px] text-[#5B6D68] tabular-nums">
            <span>{t("dashboard.weightedShortDays")}: {fmtNum(breakdown.weighted_shortage_days, 1)}</span>
            <span>{t("dashboard.closureWeek")}: {kpis.closure_week}</span>
          </div>
        </Card>

        <Card className="lg:col-span-4">
          <h2 className="text-base font-semibold text-[#1B433B]">{t("dashboard.chart.commodityTitle")}</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">{t("dashboard.chart.commoditySub")}</p>
          <GroupedBarChart
            data={charts.by_commodity.map((c) => ({
              label: c.commodity.charAt(0).toUpperCase() + c.commodity.slice(1),
              target_mt: c.target_mt,
              delivered_mt: c.delivered_mt,
              undelivered_mt: c.undelivered_mt,
            }))}
            unit="MT"
            series={[
              { key: "target_mt", label: "Target", color: "#1B433B" },
              { key: "delivered_mt", label: "Delivered", color: "#3E6F64" },
              { key: "undelivered_mt", label: "Undelivered", color: "#C18B52" },
            ]}
          />
        </Card>

        <div className="lg:col-span-4 grid grid-cols-1 gap-4">
          <Card>
            <h2 className="text-base font-semibold text-[#1B433B]">{t("dashboard.chart.circleTitle")}</h2>
            <p className="text-xs text-[#5B6D68] mt-0.5 mb-2">{t("dashboard.chart.circleSub")}</p>
            <SimpleBarChart
              data={charts.shortage_by_circle.map((c) => ({
                label: c.circle,
                value: c.shortage_days,
                color: c.shortage_days > 0 ? "#1B433B" : "#9BBDB3",
              }))}
              unit={t("common.days")}
              height={150}
            />
          </Card>

          <Card>
            <h2 className="text-base font-semibold text-[#1B433B]">{t("dashboard.chart.accessTitle")}</h2>
            <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">{t("dashboard.chart.accessSub")}</p>
            <AccessDonutChart items={charts.access_mix} />
          </Card>
        </div>
      </div>

      {/* Distribution Network Map & Alerts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <Card className="xl:col-span-8">
          <div className="mb-3">
            <h2 className="text-base font-semibold text-[#1B433B]">{t("dashboard.mapTitle")}</h2>
            <p className="text-xs text-[#5B6D68]">{t("dashboard.mapSubtitle")}</p>
          </div>
          <CentreMap centres={data.centre_rows} />
        </Card>

        <Card className="xl:col-span-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-base font-semibold text-[#1B433B] flex items-center gap-2">
                <IconAlert className="w-4 h-4 text-[#C18B52]" />
                {t("dashboard.alertsTitle")}
              </h2>
              <span className="text-xs text-[#5B6D68]">{alerts.length} {t("dashboard.alertsActive")}</span>
            </div>

            {alerts.length === 0 ? (
              <StateNotice
                type="success"
                title={t("dashboard.noAlertsTitle")}
                message={t("dashboard.noAlertsSub")}
              />
            ) : (
              <ul className="space-y-3">
                {alerts.map((alert, idx) => (
                  <li
                    key={idx}
                    className={`rounded-[8px] border p-3 text-xs ${
                      alert.severity === "danger"
                        ? "border-l-4 border-[#B54747]/30 border-l-[#B54747] bg-[#B54747]/5"
                        : "border-l-4 border-[#C18B52]/30 border-l-[#C18B52] bg-[#C18B52]/5"
                    }`}
                  >
                    <div className="font-semibold text-[#1B433B]">{alert.title}</div>
                    <p className="mt-1 text-[#5B6D68] leading-relaxed">{alert.detail}</p>
                    {alert.centres?.length ? (
                      <div className="mt-1.5 text-[11px] text-[#1F302C]">
                        {alert.centres.join(", ")}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-[#DCE5E2]">
            <Button variant="secondary" size="sm" className="w-full" onClick={() => onNavigate("scenario")}>
              {t("dashboard.inspectTimeline")}
            </Button>
          </div>
        </Card>
      </div>

      {/* Risk Table */}
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-[#1B433B]">{t("dashboard.riskTableTitle")}</h2>
            <p className="text-xs text-[#5B6D68]">
              {sortedCentres.length} / {data.centre_rows.length}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter centres by status"
              className="h-8 rounded-[8px] border border-[#DCE5E2] bg-white px-2.5 text-xs text-[#1F302C]"
            >
              <option value="all">{t("dashboard.filterAll")}</option>
              <option value="at_risk">{t("dashboard.filterAtRisk")}</option>
              <option value="critical">{t("dashboard.filterCritical")}</option>
              <option value="warning">{t("dashboard.filterWarning")}</option>
              <option value="ok">{t("dashboard.filterOk")}</option>
            </select>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Sort centres"
              className="h-8 rounded-[8px] border border-[#DCE5E2] bg-white px-2.5 text-xs text-[#1F302C]"
            >
              <option value="score_impact">{t("dashboard.sortImpact")}</option>
              <option value="shortage_days">{t("dashboard.sortShortage")}</option>
              <option value="delivered_mt">{t("dashboard.sortDelivered")}</option>
              <option value="name">{t("dashboard.sortName")}</option>
            </select>
          </div>
        </div>

        {sortedCentres.length === 0 ? (
          <StateNotice type="empty" title={t("dashboard.filterAll")} message="0" />
        ) : (
          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] text-xs border-b border-[#DCE5E2]">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">{t("dashboard.col.centre")}</th>
                  <th className="py-2.5 px-3 font-semibold">{t("dashboard.col.circle")}</th>
                  <th className="py-2.5 px-3 font-semibold">{t("dashboard.col.access")}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{t("dashboard.col.weight")}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{t("dashboard.col.pop")}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{t("dashboard.col.storage")}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{t("dashboard.col.target")}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{t("dashboard.col.delivered")}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{t("dashboard.col.shortageDays")}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{t("dashboard.col.worstShort")}</th>
                  <th className="py-2.5 px-3 font-semibold">{t("dashboard.col.status")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5E2] tabular-nums">
                {sortedCentres.map((r) => (
                  <tr key={r.centre_id} className="hover:bg-[#F4F7F6]/70">
                    <td className="py-2.5 px-3 font-medium text-[#1B433B] whitespace-nowrap">
                      <div>{r.name}</div>
                      <div className="text-[11px] text-[#5B6D68] font-normal">{r.centre_id}</div>
                    </td>
                    <td className="py-2.5 px-3 text-[#1F302C] whitespace-nowrap">{r.circle}</td>
                    <td className="py-2.5 px-3 text-[#1F302C] whitespace-nowrap capitalize">
                      {r.access_class.replace("_", "-")}
                    </td>
                    <td className="py-2.5 px-3 text-right">{fmtNum(r.access_weight, 2)}</td>
                    <td className="py-2.5 px-3 text-right">{fmtNum(r.population)}</td>
                    <td className="py-2.5 px-3 text-right">{fmtNum(r.storage_capacity_mt, 1)}</td>
                    <td className="py-2.5 px-3 text-right">{fmtNum(r.planned_target_mt, 1)}</td>
                    <td className="py-2.5 px-3 text-right font-medium">{fmtNum(r.delivered_mt, 1)}</td>
                    <td className="py-2.5 px-3 text-right font-medium">{fmtNum(r.shortage_days, 1)}</td>
                    <td className="py-2.5 px-3 text-right">{fmtNum(r.max_shortage_mt, 2)}</td>
                    <td className="py-2.5 px-3">
                      <StatusBadge tone={r.status} label={t(`common.status.${r.status}`)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Quick Links & Readiness Banner */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-7">
          <h2 className="text-sm font-semibold text-[#1B433B] mb-3">{t("dashboard.quickLinks")}</h2>
          <div className="flex flex-wrap gap-2.5">
            <Button variant="secondary" size="sm" onClick={() => onNavigate("demand")}>
              <IconDemand className="w-3.5 h-3.5" />
              {t("nav.demand")}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("scenario")}>
              <IconScenario className="w-3.5 h-3.5" />
              {t("nav.scenario")}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("inventory")}>
              <IconInventory className="w-3.5 h-3.5" />
              {t("nav.inventory")}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("dispatch")}>
              <IconDispatch className="w-3.5 h-3.5" />
              {t("nav.dispatch")}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("final-plan")}>
              <IconPlan className="w-3.5 h-3.5" />
              {t("nav.finalPlan")}
            </Button>
          </div>
        </Card>

        <Card
          className={`lg:col-span-5 ${
            readinessTone === "ok"
              ? "bg-[#287A58]/5 border-[#287A58]/25"
              : readinessTone === "warning"
              ? "bg-[#C18B52]/5 border-[#C18B52]/30"
              : "bg-[#B54747]/5 border-[#B54747]/25"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#1B433B]">
                {readinessTone === "ok"
                  ? t("dashboard.readiness.onTrack")
                  : readinessTone === "warning"
                  ? t("dashboard.readiness.attention")
                  : t("dashboard.readiness.highRisk")}
              </h2>
              <p className="mt-1 text-xs text-[#1F302C]">
                {fmtNum(kpis.delivery_rate_pct, 1)}% · {kpis.centres_short} / {kpis.total_centres} · {kpis.weeks_isolated} wks
              </p>
            </div>
            <StatusBadge tone={readinessTone} label={t(`common.status.${readinessTone}`)} />
          </div>
        </Card>
      </div>
    </div>
  );
}
