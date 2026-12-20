import L from "leaflet";
import { ChevronLeft, ChevronRight, Info, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from "react-leaflet";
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

function FitStorageBounds({ points }) {
  const map = useMap();
  useEffect(() => {
    if (!points.length) return;
    map.fitBounds(
      L.latLngBounds(points.map((p) => [p.lat, p.lon])),
      { padding: [28, 28], maxZoom: 10 }
    );
  }, [map, points]);
  return null;
}

export function StorageAnalysisScreen() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [onlyAffected, setOnlyAffected] = useState(true);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("additional_space_required_mt");
  const [sortDir, setSortDir] = useState("desc");
  const [page, setPage] = useState(1);

  async function loadStorage() {
    setLoading(true);
    setError("");
    try {
      const res = await api.getStorageAnalysis();
      setData(res);
    } catch (err) {
      setError(err.message || "Failed to load storage analysis.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStorage();
  }, []);

  const filtered = useMemo(() => {
    if (!data?.villages) return [];
    const q = search.trim().toLowerCase();
    return data.villages.filter((v) => {
      if (onlyAffected && !v.affected) return false;
      if (q && !v.name.toLowerCase().includes(q) && !v.circle.toLowerCase().includes(q) && !v.centre_id.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data, onlyAffected, search]);

  const sorted = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name) * dir;
      return (Number(a[sortBy] ?? 0) - Number(b[sortBy] ?? 0)) * dir;
    });
  }, [filtered, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => sorted.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [sorted, currentPage]
  );

  function toggleSort(col) {
    if (sortBy === col) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortBy(col);
      setSortDir(col === "name" ? "asc" : "desc");
    }
    setPage(1);
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Storage Analysis" description="Depot storage utilization, capacity gaps, and displaced commodities." />
        <StateNotice type="loading" title="Analyzing depot storage capacities" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Storage Analysis" />
        <StateNotice type="error" title="Unable to load Storage Analysis" message={error} action={<Button onClick={loadStorage}>Retry</Button>} />
      </div>
    );
  }

  const { summary, project_finding: finding, villages = [] } = data;
  const topChartRows = villages.slice(0, 14);
  const maxUtil = Math.max(120, ...topChartRows.map((v) => v.utilization_pct));
  const mapPoints = (onlyAffected ? villages.filter((v) => v.affected) : villages).filter((v) => v.lat && v.lon);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Storage Analysis"
        description="Compare required pre-closure stocking volume against available village shed capacity and inspect displaced commodities."
        badge={<StatusBadge tone={summary.affected_villages > 0 ? "warning" : "ok"} label={`${summary.affected_villages} affected villages`} />}
      />

      {/* Top 4 KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Total storage capacity"
          unit="MT"
          value={fmtNum(summary.total_storage_mt, 1)}
          subtext={`Across ${summary.total_villages} villages`}
        />
        <MetricCard
          label="Required storage"
          unit="MT"
          value={fmtNum(summary.total_required_mt, 1)}
          subtext={`Overall utilization: ${fmtNum(summary.overall_utilization_pct, 1)}%`}
        />
        <MetricCard
          label="Storage gap"
          unit="MT"
          value={fmtNum(summary.total_storage_gap_mt, 1)}
          tone={summary.total_storage_gap_mt > 0 ? "warning" : "success"}
          subtext="Additional space required at constrained sheds"
        />
        <MetricCard
          label="Affected villages"
          unit="count"
          value={`${summary.affected_villages} / ${summary.total_villages}`}
          tone={summary.affected_villages > 0 ? "danger" : "success"}
          subtext={`Changthang affected in dataset: ${summary.changthang_affected_in_dataset}`}
        />
      </div>

      {/* Documented Project Finding Banner (kept distinct from live metric) */}
      <Card className="border-[#B89560]/50 bg-[#B89560]/8">
        <div className="flex items-start gap-3 text-xs">
          <Info className="w-4 h-4 text-[#B89560] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-[Manrope] text-sm font-bold text-[#0C2230]">{finding.title}</span>
              <StatusBadge tone="warning" label={`Documented finding: ${finding.changthang_storerooms_count} storerooms · ~${finding.approx_additional_capacity_mt} MT`} />
            </div>
            <p className="text-[#173C48]/90 leading-relaxed">{finding.description}</p>
          </div>
        </div>
      </Card>

      {/* Horizontal Bar Chart + Map Highlighting Affected Storage Locations */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <Card className="xl:col-span-7 space-y-3">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">
              Storage Utilization by Village (Top {topChartRows.length})
            </h2>
            <p className="text-xs text-[#173C48]/75">
              Units: % of available shed capacity required (100% = shed full; Changthang centres highlighted).
            </p>
          </div>

          <div className="space-y-2">
            {topChartRows.map((v) => {
              const barPct = Math.min(100, (v.utilization_pct / maxUtil) * 100);
              const thresholdPct = Math.min(100, (100 / maxUtil) * 100);
              return (
                <div key={v.centre_id} className="space-y-0.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#0C2230] truncate">
                      {v.name}{" "}
                      <span className="text-[11px] text-[#173C48]/70">
                        ({v.circle}{v.is_changthang ? " · Changthang" : ""})
                      </span>
                    </span>
                    <span className="tabular-nums text-[11px] font-semibold text-[#0C2230] shrink-0">
                      {fmtNum(v.utilization_pct, 1)}% ({fmtNum(v.required_capacity_mt, 1)} / {fmtNum(v.available_capacity_mt, 1)} MT)
                    </span>
                  </div>
                  <div className="relative h-3.5 w-full rounded-[4px] bg-[#F4F1E9] border border-[#0C2230]/12 overflow-hidden">
                    <div
                      className={`h-full rounded-[3px] ${
                        v.is_changthang ? "bg-[#B89560]" : v.affected ? "bg-[#B76D59]" : "bg-[#648A75]"
                      }`}
                      style={{ width: `${barPct}%` }}
                    />
                    <div
                      title="100% capacity threshold"
                      className="absolute top-0 bottom-0 w-0.5 bg-[#0C2230]/60"
                      style={{ left: `${thresholdPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="xl:col-span-5 space-y-3">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">Affected Storage Locations Map</h2>
            <p className="text-xs text-[#173C48]/75">
              Highlighting {mapPoints.length} storage location(s) across Ladakh.
            </p>
          </div>
          <div className="relative z-0 h-[360px] w-full rounded-[10px] overflow-hidden border border-[#0C2230]/15">
            <MapContainer center={[34.0, 77.3]} zoom={7} preferCanvas={true} className="h-full w-full">
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <FitStorageBounds points={mapPoints} />
              {mapPoints.map((v) => (
                <CircleMarker
                  key={v.centre_id}
                  center={[v.lat, v.lon]}
                  radius={v.affected ? 7.5 : 4.5}
                  pathOptions={{
                    color: v.is_changthang ? "#8A662E" : v.affected ? "#7E3C2B" : "#3E5F4C",
                    fillColor: v.is_changthang ? "#B89560" : v.affected ? "#B76D59" : "#648A75",
                    fillOpacity: 0.85,
                    weight: 1.5,
                  }}
                >
                  <Tooltip direction="top">
                    <div className="text-xs">
                      <strong>{v.name}</strong> ({v.circle})<br />
                      Cap: {v.available_capacity_mt} MT · Req: {v.required_capacity_mt} MT · Gap: {v.additional_space_required_mt} MT
                    </div>
                  </Tooltip>
                </CircleMarker>
              ))}
            </MapContainer>
          </div>
        </Card>
      </div>

      {/* Sortable Table */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#173C48]/60 absolute left-2.5 top-2.5" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search village or circle..."
              className="w-full h-8.5 pl-8 pr-2.5 rounded-[8px] border border-[#0C2230]/18 bg-white text-xs"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#0C2230] cursor-pointer">
            <input
              type="checkbox"
              checked={onlyAffected}
              onChange={(e) => {
                setOnlyAffected(e.target.checked);
                setPage(1);
              }}
              className="accent-[#0C2230]"
            />
            <span>Show storage-constrained villages only ({summary.affected_villages})</span>
          </label>
        </div>

        {pageRows.length === 0 ? (
          <StateNotice type="empty" title="No villages match this filter" message="Uncheck the constrained-only filter or clear search." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-[#F4F1E9] text-[#173C48] border-b border-[#0C2230]/15">
                <tr>
                  {[
                    ["name", "Village"],
                    ["available_capacity_mt", "Available capacity (MT)"],
                    ["required_capacity_mt", "Required capacity (MT)"],
                    ["additional_space_required_mt", "Additional space required (MT)"],
                    ["utilization_pct", "Utilization %"],
                    ["displaced", "Commodities displaced by storage limits"],
                  ].map(([col, label]) => (
                    <th
                      key={col}
                      onClick={() => col !== "displaced" && toggleSort(col)}
                      className={`py-2.5 px-3 font-semibold whitespace-nowrap ${
                        col !== "displaced" ? "cursor-pointer hover:text-[#0C2230]" : ""
                      } ${["available_capacity_mt", "required_capacity_mt", "additional_space_required_mt", "utilization_pct"].includes(col) ? "text-right" : ""}`}
                    >
                      {label} {sortBy === col ? (sortDir === "asc" ? "↑" : "↓") : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0C2230]/10">
                {pageRows.map((v) => (
                  <tr key={v.centre_id} className={v.is_changthang ? "bg-[#B89560]/8" : "hover:bg-[#F4F1E9]/60"}>
                    <td className="py-2.5 px-3 font-medium text-[#0C2230] whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span>{v.name}</span>
                        {v.is_changthang ? <StatusBadge tone="warning" label="Changthang" /> : null}
                      </div>
                      <div className="text-[11px] text-[#173C48]/70 font-normal">{v.centre_id} · {v.circle}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right">{fmtNum(v.available_capacity_mt, 1)}</td>
                    <td className="py-2.5 px-3 text-right">{fmtNum(v.required_capacity_mt, 1)}</td>
                    <td className={`py-2.5 px-3 text-right font-bold ${v.additional_space_required_mt > 0 ? "text-[#B76D59]" : "text-[#648A75]"}`}>
                      {fmtNum(v.additional_space_required_mt, 1)}
                    </td>
                    <td className="py-2.5 px-3 text-right">{fmtNum(v.utilization_pct, 1)}%</td>
                    <td className="py-2.5 px-3 capitalize">
                      {v.displaced_commodities.length === 0 ? (
                        <span className="text-[#648A75]">None</span>
                      ) : (
                        v.displaced_commodities.join(", ")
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
            Showing {sorted.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, sorted.length)} of {sorted.length} villages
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
