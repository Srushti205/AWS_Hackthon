import { ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import {
  Button,
  Card,
  MetricCard,
  PageHeader,
  StateNotice,
  StatusBadge,
  fmtNum,
} from "../components/UiPrimitives";

const PAGE_SIZE = 20;

export function DispatchScheduleScreen({ selectedSeasonId }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Filters
  const [weekFilter, setWeekFilter] = useState("all");
  const [villageSearch, setVillageSearch] = useState("");
  const [commodityFilter, setCommodityFilter] = useState("all");
  const [depotFilter, setDepotFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);

  async function loadSchedule(sid = selectedSeasonId) {
    setLoading(true);
    setError("");
    try {
      const res =
        sid !== undefined && sid !== ""
          ? await api.runDispatch({ scenario_id: Number(sid) })
          : await api.getDispatch();
      setData(res);
    } catch (err) {
      setError(err.message || "Failed to load dispatch schedule.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSchedule(selectedSeasonId);
  }, [selectedSeasonId]);

  const depots = useMemo(() => {
    if (!data?.consignments) return [];
    return [...new Set(data.consignments.map((c) => c.depot).filter(Boolean))].sort();
  }, [data]);

  const filteredConsignments = useMemo(() => {
    if (!data?.consignments) return [];
    const q = villageSearch.trim().toLowerCase();
    return data.consignments.filter((c) => {
      if (weekFilter !== "all" && String(c.week) !== String(weekFilter)) return false;
      if (commodityFilter !== "all" && c.commodity !== commodityFilter) return false;
      if (depotFilter !== "all" && c.depot !== depotFilter) return false;
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (q && !c.village.toLowerCase().includes(q) && !c.centre_id.toLowerCase().includes(q) && !c.consignment_id.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data, weekFilter, commodityFilter, depotFilter, statusFilter, villageSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredConsignments.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => filteredConsignments.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [filteredConsignments, currentPage]
  );

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Dispatch Schedule" description="16-week planned dispatch schedule and consignment manifest." />
        <StateNotice type="loading" title="Building planned dispatch schedule" message="Tracing consignments across weeks 0–15 from the active plan." />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Dispatch Schedule" />
        <StateNotice type="error" title="Unable to load Dispatch Schedule" message={error} action={<Button onClick={() => loadSchedule()}>Retry</Button>} />
      </div>
    );
  }

  const { summary, plan, winter, weekly_dispatch: weekly = [] } = data;
  const maxWeekMt = Math.max(1, ...weekly.map((w) => Number(w.dispatched_mt || 0)));

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("ds.title")}
        description={`Planned schedule for "${plan.name}" · Scenario #${winter.scenario_id} (closure ${winter.closure_start}, Week ${winter.closure_week}). Consignments shown are planned schedules, not completed field deliveries.`}
        badge={<StatusBadge tone="info" label={t("ds.badge")} />}
        right={
          <a
            href={`/api/dispatch/export?scenario_id=${encodeURIComponent(winter.scenario_id)}`}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-[8px] bg-[#0C2230] text-white hover:bg-[#173C48]"
          >
            <Download className="w-3.5 h-3.5" />
            {t("ds.exportBtn")}
          </a>
        }
      />

      {/* Top 4 KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Total planned consignments"
          unit="count"
          value={fmtNum(summary.total_consignments)}
          subtext={`Across ${summary.open_weeks} open dispatch weeks`}
        />
        <MetricCard
          label="Total planned tonnage"
          unit="MT"
          value={fmtNum(summary.total_dispatched_mt, 1)}
          tone="success"
          subtext={`Storable target: ${fmtNum(summary.total_target_mt, 1)} MT`}
        />
        <MetricCard
          label="Dispatch period"
          unit="weeks"
          value={`W0 – W${Math.max(0, summary.open_weeks - 1)}`}
          subtext={`${winter.planning_start} to ${winter.closure_start}`}
        />
        <MetricCard
          label="Stranded tonnage"
          unit="MT"
          value={fmtNum(summary.total_stranded_mt, 2)}
          tone={summary.total_stranded_mt > 0 ? "danger" : "success"}
          subtext="Planned arrivals landing on/after closure"
        />
      </div>

      {/* 16-Week Dispatch Timeline */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">16-Week Planned Dispatch Timeline</h2>
            <p className="text-xs text-[#173C48]/75">
              Click any week bar to filter the consignment table below. Red bars denote closed pass weeks.
            </p>
          </div>
          {weekFilter !== "all" ? (
            <Button variant="secondary" size="sm" onClick={() => { setWeekFilter("all"); setPage(1); }}>
              Show all 16 weeks
            </Button>
          ) : null}
        </div>

        <div className="grid grid-cols-4 sm:grid-cols-8 lg:grid-cols-16 gap-2">
          {weekly.map((w) => {
            const barPct = w.dispatched_mt > 0 ? Math.max(10, (w.dispatched_mt / maxWeekMt) * 100) : 0;
            const selected = String(weekFilter) === String(w.week);
            const isClosed = w.status === "closed";
            return (
              <button
                key={w.week}
                type="button"
                onClick={() => {
                  setWeekFilter(selected ? "all" : String(w.week));
                  setPage(1);
                }}
                className={`rounded-[8px] border p-2 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                  selected
                    ? "border-[#B89560] bg-[#B89560]/12 ring-1 ring-[#B89560]"
                    : isClosed
                    ? "border-[#B76D59]/30 bg-[#B76D59]/6"
                    : "border-[#0C2230]/12 bg-[#F4F1E9]/45 hover:bg-[#F4F1E9]"
                }`}
              >
                <div className="flex items-center justify-between text-[10px] font-bold text-[#0C2230]">
                  <span>W{w.week}</span>
                  {isClosed ? <span className="text-[#B76D59]">Shut</span> : null}
                </div>
                <div className="h-14 flex items-end my-1.5">
                  <div
                    className={`w-full rounded-t-[3px] ${
                      w.stranded_mt > 0 ? "bg-[#C49A5A]" : isClosed ? "bg-[#B76D59]/40" : "bg-[#173C48]"
                    }`}
                    style={{ height: `${barPct}%` }}
                  />
                </div>
                <div className="text-[10px] text-[#173C48] tabular-nums">
                  <div className="font-semibold">{fmtNum(w.dispatched_mt, 0)} MT</div>
                  <div className="text-[9px] text-[#173C48]/70">{w.week_start.slice(5)}</div>
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Consignment Table */}
      <Card className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="lg:col-span-2 relative">
            <Search className="w-3.5 h-3.5 text-[#173C48]/60 absolute left-2.5 top-2.5" />
            <input
              type="search"
              value={villageSearch}
              onChange={(e) => {
                setVillageSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search consignment ID or village..."
              className="w-full h-8.5 pl-8 pr-2.5 rounded-[8px] border border-[#0C2230]/18 bg-white text-[#0C2230]"
            />
          </div>

          <select
            value={weekFilter}
            onChange={(e) => {
              setWeekFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by week"
            className="h-8.5 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5"
          >
            <option value="all">Week: All (0–15)</option>
            {weekly.map((w) => (
              <option key={w.week} value={w.week}>
                Week {w.week} ({w.week_start})
              </option>
            ))}
          </select>

          <select
            value={commodityFilter}
            onChange={(e) => {
              setCommodityFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by commodity"
            className="h-8.5 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5"
          >
            <option value="all">Commodity: All</option>
            <option value="medicine">Medicine</option>
            <option value="rice">Rice</option>
            <option value="atta">Atta</option>
            <option value="kerosene">Kerosene</option>
            <option value="fodder">Fodder</option>
          </select>

          <select
            value={depotFilter}
            onChange={(e) => {
              setDepotFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by depot"
            className="h-8.5 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5"
          >
            <option value="all">Depot: All</option>
            {depots.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by arrival status"
            className="h-8.5 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5"
          >
            <option value="all">Status: All</option>
            <option value="planned_on_time">Planned (On time)</option>
            <option value="stranded_risk">Stranded risk</option>
          </select>
        </div>

        {pageRows.length === 0 ? (
          <StateNotice type="empty" title="No planned consignments match these filters" message="Select another week or clear filters." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-[#F4F1E9] text-[#173C48] border-b border-[#0C2230]/15">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Consignment ID</th>
                  <th className="py-2.5 px-3 font-semibold">Dispatch date</th>
                  <th className="py-2.5 px-3 font-semibold">Village</th>
                  <th className="py-2.5 px-3 font-semibold">Depot</th>
                  <th className="py-2.5 px-3 font-semibold">Commodity</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Tonnage (MT)</th>
                  <th className="py-2.5 px-3 font-semibold">Expected arrival</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0C2230]/10">
                {pageRows.map((c) => (
                  <tr key={c.consignment_id} className="hover:bg-[#F4F1E9]/60">
                    <td className="py-2 px-3 font-mono text-[11px] text-[#0C2230] whitespace-nowrap">{c.consignment_id}</td>
                    <td className="py-2 px-3 whitespace-nowrap">{c.dispatch_date} (W{c.week})</td>
                    <td className="py-2 px-3 font-medium text-[#0C2230] whitespace-nowrap">
                      {c.village} <span className="text-[11px] text-[#173C48]/70 font-normal">({c.centre_id})</span>
                    </td>
                    <td className="py-2 px-3 text-[#173C48] whitespace-nowrap">{c.depot}</td>
                    <td className="py-2 px-3 capitalize whitespace-nowrap">{c.commodity}</td>
                    <td className="py-2 px-3 text-right font-semibold">{fmtNum(c.tonnage_mt, c.commodity === "medicine" ? 3 : 2)}</td>
                    <td className="py-2 px-3 whitespace-nowrap">{c.expected_arrival}</td>
                    <td className="py-2 px-3">
                      {c.status === "planned_on_time" ? (
                        <StatusBadge tone="info" label="Planned (On time)" />
                      ) : (
                        <StatusBadge tone="critical" label="Stranded risk" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#0C2230]/10 text-xs text-[#173C48]">
          <span className="tabular-nums">
            Showing {filteredConsignments.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredConsignments.length)} of {filteredConsignments.length} consignments
          </span>
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" disabled={currentPage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </Button>
            <span className="px-2 font-medium tabular-nums">Page {currentPage} of {totalPages}</span>
            <Button variant="secondary" size="sm" disabled={currentPage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
