import L from "leaflet";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  RefreshCw,
  Search,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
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

const COMMODITIES = ["medicine", "rice", "atta", "kerosene", "fodder"];
const INV_PAGE_SIZE = 8;
const RISK_PAGE_SIZE = 8;

function FitRiskBounds({ points }) {
  const map = useMap();
  useEffect(() => {
    if (!points || points.length === 0) return;
    const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lon]));
    map.fitBounds(bounds, { padding: [24, 24], maxZoom: 9 });
  }, [map, points]);
  return null;
}

export function MidSeasonReplanningScreen({ selectedSeasonId }) {
  const { t } = useTranslation();
  const [asOfWeek, setAsOfWeek] = useState(8);
  const [revisedClosureDate, setRevisedClosureDate] = useState("2026-11-25");
  const [revisedDurationDays, setRevisedDurationDays] = useState(110);
  const [objective, setObjective] = useState("cvar");

  const [preview, setPreview] = useState(null);
  const [replanResult, setReplanResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [replanning, setReplanning] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Section B: Actual inventory overrides & CSV upload
  const [invSearch, setInvSearch] = useState("");
  const [invPage, setInvPage] = useState(1);
  const [editedInventory, setEditedInventory] = useState({});
  const [csvText, setCsvText] = useState("");
  const [csvFileName, setCsvFileName] = useState("");
  const [invValidationError, setInvValidationError] = useState("");

  // Section C table pagination
  const [riskSearch, setRiskSearch] = useState("");
  const [riskPage, setRiskPage] = useState(1);

  async function loadPreview(weekVal = asOfWeek, dateVal = revisedClosureDate, durVal = revisedDurationDays) {
    setLoading(true);
    setError("");
    try {
      const payload = await api.getReplanningPreview({
        scenarioId: selectedSeasonId,
        asOfWeek: weekVal,
        revisedClosureDate: dateVal,
        revisedDurationDays: durVal,
      });
      setPreview(payload);
    } catch (err) {
      setError(err.message || "Failed to load mid-season replanning preview.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPreview(asOfWeek, revisedClosureDate, revisedDurationDays);
  }, [selectedSeasonId]);

  function handleFieldRefresh() {
    setReplanResult(null);
    setNotice("");
    loadPreview(asOfWeek, revisedClosureDate, revisedDurationDays);
  }

  function handleInventoryCellChange(centreId, commodity, rawValue) {
    setInvValidationError("");
    if (rawValue === "") {
      setEditedInventory((prev) => {
        const next = { ...prev };
        if (next[centreId]) {
          const copy = { ...next[centreId] };
          delete copy[commodity];
          if (Object.keys(copy).length === 0) delete next[centreId];
          else next[centreId] = copy;
        }
        return next;
      });
      return;
    }
    const num = Number(rawValue);
    if (!Number.isFinite(num) || num < 0) {
      setInvValidationError(`Invalid ${commodity} value for ${centreId}: must be >= 0.`);
    }
    setEditedInventory((prev) => ({
      ...prev,
      [centreId]: {
        ...(prev[centreId] || {}),
        [commodity]: rawValue,
      },
    }));
  }

  function handleCsvFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    setInvValidationError("");
    const reader = new FileReader();
    reader.onload = () => {
      const txt = String(reader.result || "");
      if (!txt.toLowerCase().includes("centre_id")) {
        setInvValidationError("Uploaded CSV must contain a 'centre_id' header column.");
      }
      setCsvText(txt);
    };
    reader.readAsText(file);
  }

  function downloadCsvTemplate() {
    if (!preview?.village_inventory) return;
    const header = "centre_id,medicine,rice,atta,kerosene,fodder";
    const lines = preview.village_inventory.slice(0, 15).map((v) =>
      [
        v.centre_id,
        v.on_hand.medicine,
        v.on_hand.rice,
        v.on_hand.atta,
        v.on_hand.kerosene,
        v.on_hand.fodder,
      ].join(",")
    );
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sanchay-actual-inventory-sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleRunReplan() {
    setInvValidationError("");
    const overrides = [];
    for (const [cid, fields] of Object.entries(editedInventory)) {
      const row = { centre_id: cid };
      for (const [comm, raw] of Object.entries(fields)) {
        const val = Number(raw);
        if (!Number.isFinite(val) || val < 0) {
          setInvValidationError(`Invalid quantity for ${cid} (${comm}): ${raw}`);
          return;
        }
        row[comm] = val;
      }
      overrides.push(row);
    }

    setReplanning(true);
    setError("");
    setNotice("");
    try {
      const res = await api.runMidseasonReplan({
        scenario_id: selectedSeasonId !== "" ? Number(selectedSeasonId) : undefined,
        as_of_week: asOfWeek,
        revised_closure_date: revisedClosureDate,
        revised_duration_days: Number(revisedDurationDays),
        objective,
        inventory_overrides: overrides,
        csv_text: csvText || undefined,
      });
      setReplanResult(res);
      setNotice(
        res.kept_original
          ? "Replan completed: original schedule remained best across tested remaining-season options."
          : `Emergency replan generated across ${res.candidates_evaluated} remaining-season policies (CVaR 10% delta: ${res.deltas.cvar_improvement_pct}%).`
      );
    } catch (err) {
      setError(err.message || "Failed to generate revised plan.");
    } finally {
      setReplanning(false);
    }
  }

  async function handleAdoptRevisedPlan() {
    if (!replanResult?.revised_plan) return;
    setAdopting(true);
    setError("");
    try {
      await api.selectActivePlan(replanResult.revised_plan);
      setNotice(`Adopted "${replanResult.revised_plan.name}" as the active system plan.`);
    } catch (err) {
      setError(err.message || "Failed to adopt revised plan.");
    } finally {
      setAdopting(false);
    }
  }

  const filteredInv = useMemo(() => {
    const rows = preview?.village_inventory || [];
    const q = invSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.centre_id.toLowerCase().includes(q) ||
        r.circle.toLowerCase().includes(q)
    );
  }, [preview, invSearch]);

  const invTotalPages = Math.max(1, Math.ceil(filteredInv.length / INV_PAGE_SIZE));
  const invCurrPage = Math.min(invPage, invTotalPages);
  const invPageRows = useMemo(
    () => filteredInv.slice((invCurrPage - 1) * INV_PAGE_SIZE, invCurrPage * INV_PAGE_SIZE),
    [filteredInv, invCurrPage]
  );

  const filteredRisks = useMemo(() => {
    const rows = preview?.at_risk_consignments || [];
    const q = riskSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.centre_name.toLowerCase().includes(q) ||
        r.centre_id.toLowerCase().includes(q) ||
        r.commodity.toLowerCase().includes(q)
    );
  }, [preview, riskSearch]);

  const riskTotalPages = Math.max(1, Math.ceil(filteredRisks.length / RISK_PAGE_SIZE));
  const riskCurrPage = Math.min(riskPage, riskTotalPages);
  const riskPageRows = useMemo(
    () => filteredRisks.slice((riskCurrPage - 1) * RISK_PAGE_SIZE, riskCurrPage * RISK_PAGE_SIZE),
    [filteredRisks, riskCurrPage]
  );

  if (loading && !preview) {
    return (
      <div className="space-y-4">
        <PageHeader title="Mid-season Replanning" description="Emergency workflow for early winter closures and ground-truth village inventory." />
        <StateNotice type="loading" title="Evaluating mid-season pass conditions" message="Scanning remaining dispatches against revised closure dates." />
      </div>
    );
  }

  if (error && !preview) {
    return (
      <div className="space-y-4">
        <PageHeader title="Mid-season Replanning" />
        <StateNotice type="error" title="Unable to load Mid-season Replanning" message={error} action={<Button onClick={() => loadPreview()}>Retry</Button>} />
      </div>
    );
  }

  const { conditions, original_plan, summary, affected_villages = [] } = preview;
  const mapPoints = affected_villages.filter((v) => v.lat && v.lon);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("rp.title")}
        description={t("rp.desc")}
        badge={<StatusBadge tone="warning" label={`Week ${conditions.as_of_week} · ${conditions.weeks_remaining} weeks remaining`} />}
      />

      {error ? <StateNotice type="error" title="Replanning error" message={error} /> : null}
      {invValidationError ? <StateNotice type="warning" title="Inventory validation" message={invValidationError} /> : null}
      {notice ? <StateNotice type="success" title="Replan status" message={notice} /> : null}

      {/* Section A: Current Conditions */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">A. Current Conditions &amp; Early Closure Trigger</h2>
            <p className="text-xs text-[#173C48]/75">
              Season opened {conditions.planning_start}. Simulated current date: <strong>{conditions.current_date}</strong> (Stocking Week {conditions.as_of_week}).
            </p>
          </div>
          <StatusBadge tone="info" label={`Original plan: ${original_plan.name}`} />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-3 text-xs">
          <label className="space-y-1">
            <span className="font-semibold text-[#173C48]">Current stocking week (0–15)</span>
            <select
              value={asOfWeek}
              onChange={(e) => setAsOfWeek(Number(e.target.value))}
              className="w-full rounded-[8px] border border-[#0C2230]/20 bg-white px-2.5 py-2 text-xs text-[#0C2230]"
            >
              {Array.from({ length: 16 }, (_, w) => (
                <option key={w} value={w}>Week {w} ({16 - w} wks left)</option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-[#173C48]">Revised early closure date</span>
            <input
              type="date"
              value={revisedClosureDate}
              onChange={(e) => setRevisedClosureDate(e.target.value)}
              className="w-full rounded-[8px] border border-[#0C2230]/20 bg-white px-2.5 py-2 text-xs text-[#0C2230]"
            />
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-[#173C48]">Expected closure duration (days)</span>
            <input
              type="number"
              min={14}
              max={220}
              value={revisedDurationDays}
              onChange={(e) => setRevisedDurationDays(Number(e.target.value))}
              className="w-full rounded-[8px] border border-[#0C2230]/20 bg-white px-2.5 py-2 text-xs text-[#0C2230]"
            />
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-[#173C48]">Optimization objective</span>
            <select
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              className="w-full rounded-[8px] border border-[#0C2230]/20 bg-white px-2.5 py-2 text-xs text-[#0C2230]"
            >
              <option value="cvar">Minimise CVaR 10% (worst tail)</option>
              <option value="mean">Minimise mean cost</option>
              <option value="people">Minimise worst shortage days</option>
            </select>
          </label>

          <div className="flex items-end">
            <Button variant="secondary" className="w-full" onClick={handleFieldRefresh} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Assess At-Risk Stock
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#0C2230]/10 text-xs">
          <div><span className="text-[#173C48]/70">Original closure:</span> <strong>{conditions.original_closure_start} ({conditions.original_duration_days}d)</strong></div>
          <div><span className="text-[#173C48]/70">Revised closure:</span> <strong className="text-[#B76D59]">{conditions.revised_closure_date} (Week {conditions.revised_closure_week})</strong></div>
          <div><span className="text-[#173C48]/70">Original safety / priority:</span> <strong>{original_plan.safety_multiplier}× / {original_plan.access_priority}</strong></div>
          <div><span className="text-[#173C48]/70">Delivered before Week {conditions.as_of_week}:</span> <strong className="text-[#648A75]">{fmtNum(summary.delivered_to_date_mt, 1)} MT</strong></div>
        </div>
      </Card>

      {/* Section C: At-risk Consignments KPIs & Map */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="At-risk consignments"
          unit="count"
          value={fmtNum(summary.at_risk_consignments)}
          tone={summary.at_risk_consignments > 0 ? "danger" : "success"}
          subtext={`Unsent dispatches arriving on/after ${conditions.revised_closure_date}`}
        />
        <MetricCard
          label="Tonnage at risk"
          unit="MT"
          value={fmtNum(summary.tonnage_at_risk_mt, 2)}
          tone={summary.tonnage_at_risk_mt > 0 ? "warning" : "success"}
          subtext={`Out of ${fmtNum(summary.remaining_scheduled_mt, 1)} MT remaining scheduled`}
        />
        <MetricCard
          label="Affected villages"
          unit="centres"
          value={fmtNum(summary.affected_villages_count)}
          tone={summary.affected_villages_count > 0 ? "danger" : "success"}
          subtext="Centres losing scheduled arrivals"
        />
        <MetricCard
          label="Affected commodities"
          unit="types"
          value={summary.affected_commodities.length}
          subtext={
            summary.affected_commodities.length
              ? summary.affected_commodities.map((c) => `${c.commodity}: ${c.tonnage_mt} MT`).join(", ")
              : "None"
          }
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <Card className="xl:col-span-5 space-y-3">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">C. Affected Villages Map</h2>
            <p className="text-xs text-[#173C48]/75">
              Highlighting {mapPoints.length} village(s) with planned dispatches arriving on or after {conditions.revised_closure_date}.
            </p>
          </div>
          {mapPoints.length === 0 ? (
            <StateNotice type="success" title="No consignments at risk" message="Under the revised closure date, all remaining planned dispatches arrive before pass closure." />
          ) : (
            <div className="relative z-0 h-[330px] w-full rounded-[10px] overflow-hidden border border-[#0C2230]/15">
              <MapContainer center={[34.1, 77.4]} zoom={7} preferCanvas={true} attributionControl={false} className="h-full w-full">
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                <FitRiskBounds points={mapPoints} />
                {mapPoints.map((v) => (
                  <CircleMarker
                    key={v.centre_id}
                    center={[v.lat, v.lon]}
                    radius={v.max_days_late >= 14 ? 7 : 5}
                    pathOptions={{
                      color: v.max_days_late >= 14 ? "#7E3C2B" : "#8A662E",
                      fillColor: v.max_days_late >= 14 ? "#B76D59" : "#C49A5A",
                      fillOpacity: 0.85,
                      weight: 1.5,
                    }}
                  >
                    <Tooltip direction="top">
                      <div className="text-xs">
                        <strong>{v.name}</strong> ({v.circle})<br />
                        At risk: {v.at_risk_mt} MT ({v.at_risk_count} dispatches)<br />
                        Max late: {v.max_days_late}d · {v.commodities.join(", ")}
                      </div>
                    </Tooltip>
                  </CircleMarker>
                ))}
              </MapContainer>
            </div>
          )}
        </Card>

        <Card className="xl:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">At-Risk Consignments Queue</h2>
              <p className="text-xs text-[#173C48]/75">Sorted by days late behind revised closure date ({conditions.revised_closure_date}).</p>
            </div>
            <div className="relative w-52">
              <Search className="w-3.5 h-3.5 text-[#173C48]/60 absolute left-2.5 top-2" />
              <input
                type="text"
                value={riskSearch}
                onChange={(e) => { setRiskSearch(e.target.value); setRiskPage(1); }}
                placeholder="Filter village / commodity..."
                className="w-full rounded-[8px] border border-[#0C2230]/20 bg-white pl-8 pr-2.5 py-1.5 text-xs text-[#0C2230]"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#0C2230]/15 text-[11px] uppercase tracking-wider text-[#173C48]">
                  <th className="py-2 pr-3 font-semibold">Village</th>
                  <th className="py-2 px-2 font-semibold">Commodity</th>
                  <th className="py-2 px-2 font-semibold text-right">MT</th>
                  <th className="py-2 px-2 font-semibold">Dispatch</th>
                  <th className="py-2 px-2 font-semibold">Would Arrive</th>
                  <th className="py-2 pl-2 font-semibold text-right">Late</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0C2230]/8 tabular-nums">
                {riskPageRows.map((r, idx) => (
                  <tr key={`${r.centre_id}-${r.commodity}-${r.dispatch_date}-${idx}`}>
                    <td className="py-2 pr-3 font-medium text-[#0C2230]">{r.centre_name} <span className="text-[11px] text-[#173C48]/65">({r.centre_id})</span></td>
                    <td className="py-2 px-2 capitalize">{r.commodity}</td>
                    <td className="py-2 px-2 text-right font-semibold">{fmtNum(r.mt, 2)}</td>
                    <td className="py-2 px-2 text-[#173C48]/80">{r.dispatch_date}</td>
                    <td className="py-2 px-2 text-[#B76D59] font-medium">{r.would_arrive}</td>
                    <td className="py-2 pl-2 text-right font-semibold text-[#B76D59]">{r.days_late}d</td>
                  </tr>
                ))}
                {riskPageRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[#173C48]/70">No at-risk consignments match your filter.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-xs text-[#173C48] pt-2 border-t border-[#0C2230]/10">
            <span>Showing {riskPageRows.length} of {filteredRisks.length} rows</span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" disabled={riskCurrPage <= 1} onClick={() => setRiskPage((p) => p - 1)}>Prev</Button>
              <span>Page {riskCurrPage} / {riskTotalPages}</span>
              <Button variant="secondary" size="sm" disabled={riskCurrPage >= riskTotalPages} onClick={() => setRiskPage((p) => p + 1)}>Next</Button>
            </div>
          </div>
        </Card>
      </div>

      {/* Section B: Actual Ground-Truth Inventory (CSV upload & Manual Entry) */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">B. Actual Village Inventory (Ground Truth)</h2>
            <p className="text-xs text-[#173C48]/75">
              Enter actual stock on hand per village (MT) or upload a CSV to override the engine&apos;s simulated Week {conditions.as_of_week} baseline before replanning.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={downloadCsvTemplate}>
              <Download className="w-3.5 h-3.5" />
              Sample CSV
            </Button>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[8px] border border-[#0C2230]/20 bg-white text-[#0C2230] hover:bg-[#F4F1E9] cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {csvFileName ? `Uploaded: ${csvFileName}` : "Upload Inventory CSV"}
              <input type="file" accept=".csv,.txt" onChange={handleCsvFileUpload} className="hidden" />
            </label>
            {Object.keys(editedInventory).length > 0 || csvText ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => { setEditedInventory({}); setCsvText(""); setCsvFileName(""); setInvValidationError(""); }}
              >
                Clear overrides ({Object.keys(editedInventory).length})
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-[#173C48]/60 absolute left-2.5 top-2" />
            <input
              type="text"
              value={invSearch}
              onChange={(e) => { setInvSearch(e.target.value); setInvPage(1); }}
              placeholder="Search village or centre ID..."
              className="w-full rounded-[8px] border border-[#0C2230]/20 bg-white pl-8 pr-2.5 py-1.5 text-xs text-[#0C2230]"
            />
          </div>
          <span className="text-xs text-[#173C48]/75">
            {Object.keys(editedInventory).length} manual village override(s) staged
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#0C2230]/15 text-[11px] uppercase tracking-wider text-[#173C48]">
                <th className="py-2 pr-3 font-semibold">Village</th>
                <th className="py-2 px-2 font-semibold">Cap (MT)</th>
                {COMMODITIES.map((k) => (
                  <th key={k} className="py-2 px-2 font-semibold capitalize">{k} (MT)</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#0C2230]/8 tabular-nums">
              {invPageRows.map((v) => {
                const edits = editedInventory[v.centre_id] || {};
                return (
                  <tr key={v.centre_id}>
                    <td className="py-2 pr-3 font-medium text-[#0C2230]">
                      {v.name} <span className="text-[11px] text-[#173C48]/60">({v.centre_id})</span>
                    </td>
                    <td className="py-2 px-2 text-[#173C48]/80">{fmtNum(v.storage_capacity_mt, 1)}</td>
                    {COMMODITIES.map((k) => (
                      <td key={k} className="py-1.5 px-2">
                        <input
                          type="number"
                          min={0}
                          step="0.1"
                          placeholder={String(v.on_hand[k])}
                          value={edits[k] ?? ""}
                          onChange={(e) => handleInventoryCellChange(v.centre_id, k, e.target.value)}
                          className={`w-20 rounded-[6px] border px-2 py-1 text-xs text-right tabular-nums ${
                            edits[k] !== undefined
                              ? "border-[#B89560] bg-[#B89560]/10 font-semibold text-[#0C2230]"
                              : "border-[#0C2230]/20 bg-white text-[#0C2230]"
                          }`}
                        />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between text-xs text-[#173C48] pt-2 border-t border-[#0C2230]/10">
          <span>Showing {invPageRows.length} of {filteredInv.length} centres</span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={invCurrPage <= 1} onClick={() => setInvPage((p) => p - 1)}>Prev</Button>
            <span>Page {invCurrPage} / {invTotalPages}</span>
            <Button variant="secondary" size="sm" disabled={invCurrPage >= invTotalPages} onClick={() => setInvPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      </Card>

      {/* Section D: Prominent REPLAN Action */}
      <Card className="border-[#1E5649]/25 bg-[#F2F7F5] flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5">
          <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">D. Generate Revised Plan</h2>
          <p className="text-xs text-[#173C48]/85">
            Re-optimises dispatches for remaining open weeks ({conditions.as_of_week}–15) starting from ground-truth inventory against closure {conditions.revised_closure_date}.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRunReplan}
          disabled={replanning}
          className="inline-flex items-center justify-center gap-2 rounded-[10px] bg-[#1E5649] hover:bg-[#2C7262] disabled:opacity-60 text-white border border-[#E5C992]/70 px-6 py-2.5 text-sm font-bold tracking-wide shadow-sm transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 text-[#E5C992] ${replanning ? "animate-spin" : ""}`} />
          {replanning ? "REPLANNING..." : "REPLAN"}
        </button>
      </Card>

      {/* Section E: Before vs After Comparison */}
      {replanResult ? (
        <Card className="space-y-5 border-[#648A75]/40">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">E. Before &amp; After Replanning Comparison</h2>
              <p className="text-xs text-[#173C48]/75">
                Evaluated {replanResult.candidates_evaluated} remaining-window policies · Ground inventory: {fmtNum(replanResult.inventory_check.actual_on_hand_mt, 1)} MT (vs {fmtNum(replanResult.inventory_check.baseline_on_hand_mt, 1)} MT simulated baseline).
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={handleAdoptRevisedPlan} disabled={adopting}>
              <CheckCircle2 className="w-3.5 h-3.5 text-[#648A75]" />
              {adopting ? "Adopting..." : "Adopt Revised Plan"}
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              label="At-risk consignments"
              value={`${replanResult.before.at_risk_consignments} → ${replanResult.after.at_risk_consignments}`}
              tone={replanResult.after.at_risk_consignments < replanResult.before.at_risk_consignments ? "success" : "warning"}
              subtext={`Delta: ${replanResult.deltas.at_risk_consignments} consignments`}
            />
            <MetricCard
              label="Recoverable tonnage"
              unit="MT"
              value={fmtNum(replanResult.deltas.recoverable_tonnage_mt, 2)}
              tone="success"
              subtext={`Tonnage at risk reduced from ${fmtNum(replanResult.before.tonnage_at_risk_mt, 1)} to ${fmtNum(replanResult.after.tonnage_at_risk_mt, 1)} MT`}
            />
            <MetricCard
              label="Projected shortage days"
              unit="days"
              value={`${fmtNum(replanResult.before.projected_shortage_days, 1)} → ${fmtNum(replanResult.after.projected_shortage_days, 1)}`}
              tone={replanResult.deltas.shortage_days_saved > 0 ? "success" : "default"}
              subtext={`${fmtNum(replanResult.deltas.shortage_days_saved, 1)} shortage days saved`}
            />
            <MetricCard
              label="CVaR 10% improvement"
              unit="%"
              value={`${replanResult.deltas.cvar_improvement_pct}%`}
              tone={replanResult.deltas.cvar_improvement_pct > 0 ? "success" : "default"}
              subtext={`CVaR cost ${fmtNum(replanResult.before.cvar_10, 0)} → ${fmtNum(replanResult.after.cvar_10, 0)}`}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="rounded-[10px] border border-[#0C2230]/12 bg-[#F4F1E9]/60 p-4 space-y-2">
              <div className="font-bold text-[#0C2230]">What Changed in the Revised Schedule</div>
              <ul className="space-y-1.5 text-[#173C48]">
                {replanResult.changes.map((chg, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <ArrowRight className="w-3.5 h-3.5 text-[#B89560] shrink-0 mt-0.5" />
                    <span>{chg}</span>
                  </li>
                ))}
              </ul>
              <div className="pt-2 border-t border-[#0C2230]/10 text-[11px] text-[#173C48]/80 tabular-nums">
                Remaining dispatches: <strong>{fmtNum(replanResult.before.remaining_dispatches_mt, 1)} MT</strong> → <strong>{fmtNum(replanResult.after.remaining_dispatches_mt, 1)} MT</strong> · Centres short: <strong>{replanResult.before.centres_short}</strong> → <strong>{replanResult.after.centres_short}</strong>
              </div>
            </div>

            <div className="rounded-[10px] border border-[#0C2230]/12 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-bold text-[#0C2230]">Villages Still Remaining at Risk ({replanResult.remaining_at_risk_villages.length})</div>
                {replanResult.remaining_at_risk_villages.length > 0 ? <AlertTriangle className="w-4 h-4 text-[#B76D59]" /> : null}
              </div>
              {replanResult.remaining_at_risk_villages.length === 0 ? (
                <p className="text-[#648A75] font-medium">No villages remain projected short under the revised schedule and closure duration.</p>
              ) : (
                <div className="max-h-48 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-[11px] tabular-nums">
                    <thead className="border-b border-[#0C2230]/12 text-[#173C48]">
                      <tr>
                        <th className="py-1 font-semibold">Village</th>
                        <th className="py-1 font-semibold">Access</th>
                        <th className="py-1 font-semibold text-right">Shortage</th>
                        <th className="py-1 font-semibold text-right">Max Gap</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#0C2230]/8">
                      {replanResult.remaining_at_risk_villages.slice(0, 20).map((rv) => (
                        <tr key={rv.centre_id}>
                          <td className="py-1 font-medium text-[#0C2230]">{rv.name}</td>
                          <td className="py-1 capitalize">{rv.access_class.replace("_", "-")}</td>
                          <td className="py-1 text-right text-[#B76D59] font-semibold">{rv.shortage_days}d</td>
                          <td className="py-1 text-right">{rv.max_shortage_mt} MT</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
