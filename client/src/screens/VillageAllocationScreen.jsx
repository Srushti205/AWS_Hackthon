import { ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { RightDetailDrawer } from "../components/RightDetailDrawer";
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

export function VillageAllocationScreen({ selectedSeasonId }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Filters
  const [regionFilter, setRegionFilter] = useState("all");
  const [commodityFilter, setCommodityFilter] = useState("all");
  const [accessFilter, setAccessFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");

  // Sort & pagination
  const [sortBy, setSortBy] = useState("target_mt");
  const [sortDir, setSortDir] = useState("desc");
  const [page, setPage] = useState(1);

  // Detail drawer
  const [selectedVillage, setSelectedVillage] = useState(null);

  async function loadData(sid = selectedSeasonId) {
    setLoading(true);
    setError("");
    try {
      const res = await api.getVillageAllocation(sid);
      setData(res);
    } catch (err) {
      setError(err.message || "Failed to load village allocations.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData(selectedSeasonId);
  }, [selectedSeasonId]);

  const filtered = useMemo(() => {
    if (!data?.villages) return [];
    const q = search.trim().toLowerCase();
    return data.villages.filter((v) => {
      if (regionFilter !== "all" && v.region !== regionFilter) return false;
      if (accessFilter !== "all" && v.access_class !== accessFilter) return false;
      if (statusFilter !== "all" && v.status !== statusFilter) return false;
      if (commodityFilter !== "all") {
        const cInfo = v.commodities?.[commodityFilter];
        if (!cInfo || (cInfo.target_mt <= 0 && cInfo.allocated_mt <= 0)) return false;
      }
      if (q && !v.name.toLowerCase().includes(q) && !v.centre_id.toLowerCase().includes(q) && !v.circle.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data, regionFilter, accessFilter, statusFilter, commodityFilter, search]);

  const sorted = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const getVal = (row) => {
        if (commodityFilter !== "all" && (sortBy === "target_mt" || sortBy === "allocated_mt")) {
          return Number(row.commodities?.[commodityFilter]?.[sortBy] || 0);
        }
        if (sortBy === "name") return row.name;
        return Number(row[sortBy] ?? 0);
      };
      const va = getVal(a);
      const vb = getVal(b);
      if (typeof va === "string") return va.localeCompare(vb) * dir;
      return (va - vb) * dir;
    });
  }, [filtered, sortBy, sortDir, commodityFilter]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => sorted.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [sorted, currentPage]
  );

  function toggleSort(col) {
    if (sortBy === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir(col === "name" ? "asc" : "desc");
    }
    setPage(1);
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Village Allocation" description="Inspect village-level allocations, priorities, and storage/closure explanations." />
        <StateNotice type="loading" title="Loading village allocations" message="Running engine.schedule.build_stocking_schedule across all centres..." />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Village Allocation" />
        <StateNotice type="error" title="Unable to load Village Allocation" message={error} action={<Button onClick={() => loadData()}>Retry</Button>} />
      </div>
    );
  }

  const { summary, plan, winter } = data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Village Allocation"
        description={`Plan: ${plan.name} · Scenario #${winter.scenario_id} (closure ${winter.closure_start}, ${winter.duration_days}d) · Click any village row for full engine explainability.`}
        badge={<StatusBadge tone="info" label={`${summary.total_villages} villages`} />}
      />

      {/* Summary KPIs (keeping stranded consignments separate) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Total storable target"
          unit="MT"
          value={fmtNum(summary.total_target_mt, 1)}
          subtext={`Across ${summary.total_villages} ration centres`}
        />
        <MetricCard
          label="Total allocated (dispatched)"
          unit="MT"
          value={fmtNum(summary.total_allocated_mt, 1)}
          tone="success"
          subtext={`Delivered on time: ${fmtNum(summary.total_delivered_mt, 1)} MT`}
        />
        <MetricCard
          label="Storage-limited demand"
          unit="MT"
          value={fmtNum(summary.storage_limited_mt, 1)}
          tone={summary.storage_limited_villages > 0 ? "warning" : "success"}
          subtext={`${summary.storage_limited_villages} centres capped by shed size`}
        />
        <MetricCard
          label="Stranded consignments"
          unit="MT"
          value={fmtNum(summary.total_stranded_mt, 2)}
          tone={summary.total_stranded_mt > 0 ? "danger" : "success"}
          subtext="Separated from delivered & storage-limited"
        />
      </div>

      {/* Filters */}
      <Card className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="lg:col-span-2 relative">
            <Search className="w-3.5 h-3.5 text-[#173C48]/60 absolute left-2.5 top-2.5" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search village name, ID, or circle..."
              className="w-full h-8.5 pl-8 pr-2.5 rounded-[8px] border border-[#0C2230]/18 bg-white text-[#0C2230] focus:outline-none focus:ring-2 focus:ring-[#173C48]/30"
            />
          </div>

          <select
            value={regionFilter}
            onChange={(e) => {
              setRegionFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by region"
            className="h-8.5 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5"
          >
            <option value="all">Region: Leh &amp; Kargil</option>
            <option value="Leh">Leh</option>
            <option value="Kargil">Kargil</option>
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
            value={accessFilter}
            onChange={(e) => {
              setAccessFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by access type"
            className="h-8.5 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5"
          >
            <option value="all">Access: All types</option>
            <option value="road">Road</option>
            <option value="track">Track</option>
            <option value="walk_in">Walk-in</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by allocation status"
            className="h-8.5 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5"
          >
            <option value="all">Status: All</option>
            <option value="full">Full target met</option>
            <option value="constrained">Constrained / Storage-limited</option>
            <option value="critical">Critical risk</option>
          </select>
        </div>

        {/* Table */}
        {pageRows.length === 0 ? (
          <StateNotice type="empty" title="No villages match your filters" message="Clear one or more filters to view village allocations." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-[#F4F1E9] text-[#173C48] border-b border-[#0C2230]/15">
                <tr>
                  {[
                    ["name", "Village name"],
                    ["centre_id", "Village ID"],
                    ["region", "Region"],
                    ["population", "Population"],
                    ["access_class", "Access type"],
                    ["target_mt", commodityFilter === "all" ? "Target (MT)" : `${commodityFilter} Target`],
                    ["allocated_mt", commodityFilter === "all" ? "Allocated (MT)" : `${commodityFilter} Alloc.`],
                    ["allocation_pct", "Allocation %"],
                    ["status", "Status"],
                  ].map(([col, label]) => (
                    <th
                      key={col}
                      onClick={() => toggleSort(col)}
                      className={`py-2.5 px-3 font-semibold cursor-pointer hover:text-[#0C2230] whitespace-nowrap ${
                        ["population", "target_mt", "allocated_mt", "allocation_pct"].includes(col) ? "text-right" : ""
                      }`}
                    >
                      {label} {sortBy === col ? (sortDir === "asc" ? "↑" : "↓") : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0C2230]/10">
                {pageRows.map((v) => {
                  const commData = commodityFilter !== "all" ? v.commodities?.[commodityFilter] : null;
                  const tMt = commData ? commData.target_mt : v.target_mt;
                  const aMt = commData ? commData.allocated_mt : v.allocated_mt;
                  const pct = tMt > 0 ? Math.min(100, (aMt / tMt) * 100) : 100;
                  const tone = v.status === "full" ? "ok" : v.status === "critical" ? "critical" : "warning";
                  const toneLabel = v.status === "full" ? "Full" : v.status === "critical" ? "Critical" : "Constrained";

                  return (
                    <tr
                      key={v.centre_id}
                      onClick={() => setSelectedVillage(v)}
                      className="hover:bg-[#F4F1E9]/65 cursor-pointer"
                    >
                      <td className="py-2.5 px-3 font-medium text-[#0C2230] whitespace-nowrap">
                        <div>{v.name}</div>
                        <div className="text-[11px] text-[#173C48]/70 font-normal">{v.circle}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#173C48] whitespace-nowrap">{v.centre_id}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">{v.region}</td>
                      <td className="py-2.5 px-3 text-right">{fmtNum(v.population)}</td>
                      <td className="py-2.5 px-3 capitalize whitespace-nowrap">
                        {v.access_class.replace("_", "-")} ({v.access_weight}×)
                      </td>
                      <td className="py-2.5 px-3 text-right">{fmtNum(tMt, commodityFilter === "medicine" ? 3 : 1)}</td>
                      <td className="py-2.5 px-3 text-right font-semibold">{fmtNum(aMt, commodityFilter === "medicine" ? 3 : 1)}</td>
                      <td className="py-2.5 px-3 text-right">{fmtNum(pct, 1)}%</td>
                      <td className="py-2.5 px-3">
                        <StatusBadge tone={tone} label={toneLabel} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#0C2230]/10 text-xs text-[#173C48]">
          <span className="tabular-nums">
            Showing {sorted.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, sorted.length)} of {sorted.length} villages
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </Button>
            <span className="px-2 font-medium tabular-nums">
              Page {currentPage} of {totalPages}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </Card>

      {/* 8-Section Village Detail Drawer */}
      <RightDetailDrawer
        open={Boolean(selectedVillage)}
        onClose={() => setSelectedVillage(null)}
        title={selectedVillage?.name || ""}
        subtitle={
          selectedVillage
            ? `${selectedVillage.centre_id} · ${selectedVillage.circle}, ${selectedVillage.region} · Depot: ${selectedVillage.depot}`
            : ""
        }
        badge={
          selectedVillage ? (
            <StatusBadge
              tone={selectedVillage.status === "full" ? "ok" : selectedVillage.status === "critical" ? "critical" : "warning"}
              label={selectedVillage.status === "full" ? "Full" : selectedVillage.status === "critical" ? "Critical" : "Constrained"}
            />
          ) : null
        }
      >
        {selectedVillage ? (
          <div className="space-y-4 text-xs text-[#0C2230]">
            {/* 1. Village Information */}
            <div className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5 space-y-2">
              <div className="font-bold text-[#0C2230]">1. Village Information</div>
              <div className="grid grid-cols-2 gap-2 tabular-nums">
                <div><span className="text-[#173C48]/70">Population:</span> <strong>{fmtNum(selectedVillage.population)}</strong></div>
                <div><span className="text-[#173C48]/70">Households:</span> <strong>{fmtNum(selectedVillage.households)}</strong></div>
                <div><span className="text-[#173C48]/70">Access:</span> <strong className="capitalize">{selectedVillage.access_class.replace("_", "-")} ({selectedVillage.access_weight}×)</strong></div>
                <div><span className="text-[#173C48]/70">Distance / Walk:</span> <strong>{selectedVillage.road_distance_km} km / {selectedVillage.walk_hours} h</strong></div>
              </div>
            </div>

            {/* 2. Target vs Allocated Quantity */}
            <div className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5 space-y-2 tabular-nums">
              <div className="font-bold text-[#0C2230]">2. Target vs Allocated Quantity</div>
              <div className="grid grid-cols-2 gap-2">
                <div><span className="text-[#173C48]/70">Unclamped demand:</span> <strong>{fmtNum(selectedVillage.raw_target_mt, 2)} MT</strong></div>
                <div><span className="text-[#173C48]/70">Storable target:</span> <strong>{fmtNum(selectedVillage.target_mt, 2)} MT</strong></div>
                <div><span className="text-[#173C48]/70">Allocated / Delivered:</span> <strong className="text-[#648A75]">{fmtNum(selectedVillage.delivered_mt, 2)} MT ({selectedVillage.allocation_pct}%)</strong></div>
                <div><span className="text-[#173C48]/70">Unsent / Shortage days:</span> <strong className={selectedVillage.shortage_days > 0 ? "text-[#B76D59]" : ""}>{fmtNum(selectedVillage.unsent_mt, 2)} MT / {fmtNum(selectedVillage.shortage_days, 1)} d</strong></div>
              </div>
            </div>

            {/* 3. Commodity-wise Allocation */}
            <div className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5 space-y-2">
              <div className="font-bold text-[#0C2230]">3. Commodity-wise Allocation</div>
              <table className="w-full text-left border-collapse text-[11px] tabular-nums">
                <thead className="text-[#173C48]/75 border-b border-[#0C2230]/12">
                  <tr>
                    <th className="py-1 font-semibold">Commodity</th>
                    <th className="py-1 font-semibold text-right">Target</th>
                    <th className="py-1 font-semibold text-right">Delivered</th>
                    <th className="py-1 font-semibold text-right">Short d</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0C2230]/10">
                  {Object.entries(selectedVillage.commodities || {}).map(([k, cRow]) => (
                    <tr key={k}>
                      <td className="py-1 capitalize font-medium">{k}</td>
                      <td className="py-1 text-right">{fmtNum(cRow.target_mt, k === "medicine" ? 3 : 2)} MT</td>
                      <td className="py-1 text-right font-semibold">{fmtNum(cRow.delivered_mt, k === "medicine" ? 3 : 2)} MT</td>
                      <td className={`py-1 text-right ${cRow.shortage_days > 0 ? "text-[#B76D59] font-bold" : "text-[#648A75]"}`}>
                        {fmtNum(cRow.shortage_days, 1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* 4. Why Prioritised */}
            <div className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5 space-y-1.5">
              <div className="font-bold text-[#0C2230]">4. Why This Village Was Prioritised</div>
              {selectedVillage.explanation.why_prioritised.map((line, i) => (
                <p key={i} className="text-[#173C48]/90 leading-relaxed">{line}</p>
              ))}
            </div>

            {/* 5. What Prevented Additional Allocation */}
            <div className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5 space-y-1.5">
              <div className="font-bold text-[#0C2230]">5. What Prevented Additional Allocation</div>
              {selectedVillage.explanation.what_prevented_more.map((line, i) => (
                <p key={i} className="text-[#173C48]/90 leading-relaxed">{line}</p>
              ))}
            </div>

            {/* 6. Storage Constraints */}
            <div className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5 space-y-1.5 tabular-nums">
              <div className="font-bold text-[#0C2230]">6. Storage Constraints</div>
              <div className="flex justify-between">
                <span className="text-[#173C48]/75">Depot capacity:</span>
                <strong>{fmtNum(selectedVillage.storage_capacity_mt, 2)} MT</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-[#173C48]/75">Demand exceeding storage:</span>
                <strong className={selectedVillage.storage_gap_mt > 0 ? "text-[#C49A5A]" : "text-[#648A75]"}>
                  {fmtNum(selectedVillage.storage_gap_mt, 2)} MT
                </strong>
              </div>
            </div>

            {/* 7. Stranded Consignments */}
            <div className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5 space-y-1.5">
              <div className="font-bold text-[#0C2230]">7. Stranded Consignments</div>
              {selectedVillage.explanation.stranded_consignments.length === 0 ? (
                <p className="text-[#648A75] font-medium">0.00 MT stranded — all dispatched consignments arrive before closure.</p>
              ) : (
                <ul className="space-y-1 text-[#B76D59]">
                  {selectedVillage.explanation.stranded_consignments.map((sc) => (
                    <li key={sc.consignment_id}>
                      {sc.consignment_id}: {sc.tonnage_mt} MT {sc.commodity} (dispatched {sc.dispatch_date}, arrives {sc.expected_arrival})
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* 8. Detailed Calculation (Expandable) */}
            <details className="rounded-[10px] bg-white border border-[#0C2230]/12 p-3.5">
              <summary className="font-bold text-[#0C2230] cursor-pointer flex items-center justify-between">
                <span>8. Detailed Calculation &amp; Weekly Grants</span>
                <ChevronDown className="w-4 h-4 text-[#173C48]" />
              </summary>
              <div className="mt-3 space-y-2.5 pt-2.5 border-t border-[#0C2230]/10 text-[11px] tabular-nums">
                <div>Foodgrain/month: <strong>{selectedVillage.explanation.detailed_calc.foodgrain_kg_month} kg</strong> · Horizon: <strong>{selectedVillage.explanation.detailed_calc.planning_months} mo × {selectedVillage.explanation.detailed_calc.safety_multiplier}×</strong> · Isolated: <strong>{selectedVillage.explanation.detailed_calc.weeks_isolated} wks</strong></div>
                <div>
                  Priority score terms: demand share = <strong>{selectedVillage.explanation.priority_components.demand_share}</strong>, access share = <strong>{selectedVillage.explanation.priority_components.access_share}</strong>, initial = <strong>{selectedVillage.explanation.priority_components.initial_priority}</strong>
                </div>
                <div>
                  <div className="font-semibold text-[#0C2230] mb-1">Weekly Dispatches:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedVillage.explanation.weekly_grants.map((wg) => (
                      <span key={wg.week} className="px-2 py-0.5 rounded bg-[#F4F1E9] border border-[#0C2230]/12">
                        W{wg.week}: {wg.allocated_mt} MT
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </details>
          </div>
        ) : null}
      </RightDetailDrawer>
    </div>
  );
}
