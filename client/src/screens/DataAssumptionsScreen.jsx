import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FileSpreadsheet,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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

const PAGE_SIZE = 15;

export function DataAssumptionsScreen() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [assumptionsForm, setAssumptionsForm] = useState(null);
  const [search, setSearch] = useState("");
  const [districtFilter, setDistrictFilter] = useState("all");
  const [accessFilter, setAccessFilter] = useState("all");
  const [page, setPage] = useState(1);

  async function loadAll() {
    setLoading(true);
    setError("");
    try {
      const payload = await api.getDataAssumptions();
      setData(payload);
      setAssumptionsForm(payload.assumptions);
    } catch (err) {
      setError(err.message || "Failed to load data and assumptions.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleSaveAssumptions() {
    if (!assumptionsForm) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await api.updateAssumptions(assumptionsForm);
      await loadAll();
      setNotice("Updated assumptions and rebuilt seasonal demand baseline across all centres.");
    } catch (err) {
      setError(err.message || "Failed to update assumptions.");
    } finally {
      setSaving(false);
    }
  }

  async function handleResetDataset() {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await api.resetCentres();
      await loadAll();
      setNotice("Restored baseline centres dataset.");
    } catch (err) {
      setError(err.message || "Failed to reset centres.");
    } finally {
      setSaving(false);
    }
  }

  const filteredCentres = useMemo(() => {
    const rows = data?.centres || [];
    const q = search.trim().toLowerCase();
    return rows.filter((c) => {
      if (districtFilter !== "all" && c.district !== districtFilter) return false;
      if (accessFilter !== "all" && c.access_class !== accessFilter) return false;
      if (q && !c.name.toLowerCase().includes(q) && !c.centre_id.toLowerCase().includes(q) && !c.circle.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data, search, districtFilter, accessFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredCentres.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => filteredCentres.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [filteredCentres, currentPage]
  );

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Data & Assumptions" description="Transparency ledger of statutory entitlements, synthesised shed capacities, provenance, and transport assumptions." />
        <StateNotice type="loading" title="Loading dataset metadata and assumptions" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Data & Assumptions" />
        <StateNotice type="error" title="Unable to load Data & Assumptions" message={error} action={<Button onClick={loadAll}>Retry</Button>} />
      </div>
    );
  }

  const {
    major_assumptions = [],
    curated_metadata = {},
    provenance_counts = {},
    transport_assumptions = {},
    fixed_entitlements = {},
    centres = [],
    summary = {},
  } = data;

  const sourced = curated_metadata.sourced || {};
  const synthesisedList = curated_metadata.synthesised || [];
  const discrepancies = curated_metadata.known_discrepancies || [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Data & Assumptions"
        description="Model transparency, statutory consumption rules, data provenance across 404 Ladakh fair-price shops, and editable demand multipliers."
        badge={<StatusBadge tone="info" label={data.is_demo ? "Demo fixtures" : `Curated baseline · ${centres.length} centres`} />}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/centres/export"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-[8px] border border-[#0C2230]/20 bg-white text-[#0C2230] hover:bg-[#F4F1E9]"
            >
              <Download className="w-3.5 h-3.5" />
              Export Centres CSV
            </a>
            <Button variant="secondary" size="sm" onClick={handleResetDataset} disabled={saving}>
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Baseline
            </Button>
          </div>
        }
      />

      {error ? <StateNotice type="error" title="Update failed" message={error} /> : null}
      {notice ? <StateNotice type="success" title="Saved" message={notice} /> : null}

      {/* Top KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Villages & Shops"
          value={fmtNum(centres.length)}
          subtext={`Leh: ${sourced.leh_centres ?? "—"} · Kargil: ${sourced.kargil_centres ?? "—"}`}
        />
        <MetricCard
          label="Total population covered"
          unit="people"
          value={fmtNum(summary.total_population)}
          subtext="PHH + NPNH + 5 × AAY cards"
        />
        <MetricCard
          label="Monthly baseline demand"
          unit="MT / mo"
          value={fmtNum(summary.total_monthly_demand_mt, 1)}
          subtext={`Target buffer (${assumptionsForm?.safety_multiplier ?? 1.5}×): ${fmtNum(summary.total_target_mt, 1)} MT`}
        />
        <MetricCard
          label="Storage shortfall flags"
          unit="centres"
          value={fmtNum(summary.centres_over_storage)}
          tone={summary.centres_over_storage > 0 ? "warning" : "success"}
          subtext={`Total storage: ${fmtNum(summary.total_storage_mt, 1)} MT`}
        />
      </div>

      {/* Four Major Documented Assumptions */}
      <div className="space-y-3">
        <div>
          <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">Four Major Modelling Assumptions &amp; Provenance</h2>
          <p className="text-xs text-[#173C48]/75">Explicit disclosure of where curated government data ends and modelled estimates begin.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {major_assumptions.map((item) => (
            <Card key={item.id} className="space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="font-[Manrope] text-sm font-bold text-[#0C2230]">{item.title}</h3>
                <StatusBadge tone={item.status_tone || "info"} label={item.verification_status} />
              </div>
              <div className="space-y-1.5 text-xs text-[#0C2230]/85 leading-relaxed">
                <p><strong className="text-[#173C48]">What it means:</strong> {item.what_it_means}</p>
                <p><strong className="text-[#173C48]">Why it matters:</strong> {item.why_it_matters}</p>
                <p><strong className="text-[#648A75]">What actual data would improve it:</strong> {item.what_improves_it}</p>
              </div>
            </Card>
          ))}
        </div>
      </div>

      {/* Expandable Technical Methodology & Statutory Rules (Progressive Disclosure) */}
      <div className="space-y-3">
        <details className="rounded-[12px] bg-white border border-[#0C2230]/12 p-4" open>
          <summary className="font-[Manrope] text-sm font-bold text-[#0C2230] cursor-pointer flex items-center justify-between">
            <span>Legal Entitlement Rules &amp; Editable Operational Parameters</span>
            <ChevronDown className="w-4 h-4 text-[#173C48]" />
          </summary>
          <div className="mt-4 pt-4 border-t border-[#0C2230]/10 grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
            <div className="space-y-2">
              <div className="font-bold text-[#173C48]">Statutory Entitlement Rules (Fixed)</div>
              <div className="grid grid-cols-2 gap-2 rounded-[8px] bg-[#F4F1E9]/70 p-3 tabular-nums">
                <div>PHH foodgrain: <strong>{fixed_entitlements.phh_kg_per_soul_month ?? 5} kg/soul/mo</strong></div>
                <div>AAY foodgrain: <strong>{fixed_entitlements.aay_kg_per_card_month ?? 35} kg/card/mo</strong></div>
                <div>NPNH foodgrain: <strong>{fixed_entitlements.npnh_kg_per_soul_month ?? 5} kg/soul/mo</strong></div>
                <div>Kerosene norm: <strong>{fixed_entitlements.kerosene_l_per_hh_month ?? 5} L/hh/mo</strong></div>
                <div>Grain split: <strong>{Math.round((fixed_entitlements.rice_share ?? 0.84) * 100)}% rice / {Math.round((fixed_entitlements.atta_share ?? 0.16) * 100)}% atta</strong></div>
                <div>Kerosene density note: <strong>1 KL = 1 MT storage</strong></div>
              </div>
            </div>

            {assumptionsForm ? (
              <div className="space-y-3">
                <div className="font-bold text-[#173C48]">Editable Planning Parameters</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[#173C48]">Fodder (kg/hh/mo)</span>
                    <input
                      type="number"
                      min={0}
                      value={assumptionsForm.fodder_kg_per_hh_month}
                      onChange={(e) => setAssumptionsForm((p) => ({ ...p, fodder_kg_per_hh_month: Number(e.target.value) }))}
                      className="w-full rounded-[8px] border border-[#0C2230]/20 px-2.5 py-1.5 text-xs tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[#173C48]">Medicine (kg/1k/mo)</span>
                    <input
                      type="number"
                      min={0}
                      value={assumptionsForm.medicine_kg_per_1000_month}
                      onChange={(e) => setAssumptionsForm((p) => ({ ...p, medicine_kg_per_1000_month: Number(e.target.value) }))}
                      className="w-full rounded-[8px] border border-[#0C2230]/20 px-2.5 py-1.5 text-xs tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[#173C48]">Safety multiplier</span>
                    <input
                      type="number"
                      min={0.5}
                      max={3.0}
                      step={0.05}
                      value={assumptionsForm.safety_multiplier}
                      onChange={(e) => setAssumptionsForm((p) => ({ ...p, safety_multiplier: Number(e.target.value) }))}
                      className="w-full rounded-[8px] border border-[#0C2230]/20 px-2.5 py-1.5 text-xs tabular-nums"
                    />
                  </label>
                </div>
                <div className="flex justify-end">
                  <Button size="sm" onClick={handleSaveAssumptions} disabled={saving}>
                    <Save className="w-3.5 h-3.5" />
                    {saving ? "Saving..." : "Apply & Recalculate Demand"}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </details>

        <details className="rounded-[12px] bg-white border border-[#0C2230]/12 p-4">
          <summary className="font-[Manrope] text-sm font-bold text-[#0C2230] cursor-pointer flex items-center justify-between">
            <span>Village Population, Ration-Card Provenance, Storage &amp; Access Parameters (Methodology)</span>
            <ChevronDown className="w-4 h-4 text-[#173C48]" />
          </summary>
          <div className="mt-4 pt-4 border-t border-[#0C2230]/10 grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs text-[#173C48]">
            <div className="space-y-1.5">
              <div className="font-bold text-[#0C2230] flex items-center gap-1.5"><Database className="w-3.5 h-3.5" /> Curated Sources &amp; Provenance</div>
              <div>Sourced rows: <strong>{curated_metadata.rows ?? centres.length}</strong> (Seed: {curated_metadata.seed ?? "2026"})</div>
              <div>Snowbound centres: Leh <strong>{sourced.snowbound_centres?.Leh ?? 9}</strong> · Kargil <strong>{sourced.snowbound_centres?.Kargil ?? 25}</strong></div>
              <div>Pony sale outlets: <strong>{sourced.pony_sale_outlets ?? 26}</strong> · High-reach named: <strong>{sourced.named_high_reach_centres ?? 31}</strong></div>
              <div className="pt-1">
                {Object.entries(provenance_counts).map(([k, v]) => (
                  <div key={k} className="text-[11px]">{k}: <strong>{v}</strong> centres</div>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-bold text-[#0C2230] flex items-center gap-1.5"><FileSpreadsheet className="w-3.5 h-3.5" /> Synthesised Attributes</div>
              <ul className="list-disc pl-4 space-y-1 text-[11px]">
                {synthesisedList.map((s, idx) => <li key={idx}>{s}</li>)}
              </ul>
              <div className="font-bold text-[#0C2230] pt-2">Transport &amp; Access Rules</div>
              <div className="text-[11px] tabular-nums">
                Access weights: road = <strong>1×</strong>, track = <strong>3×</strong>, walk-in = <strong>1 + 0.25×hours</strong><br />
                Travel weeks: road = <strong>{transport_assumptions.travel_weeks?.road ?? 1}w</strong>, track = <strong>{transport_assumptions.travel_weeks?.track ?? 1}w</strong>, walk-in = <strong>{transport_assumptions.travel_weeks?.walk_in ?? 2}w</strong><br />
                Rates: <strong>{transport_assumptions.cost_per_mt_km ?? 12} units/MT·km</strong> · Walk premium: <strong>{transport_assumptions.walk_in_premium_per_mt_hour ?? 900} units/MT·h</strong>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-bold text-[#0C2230] flex items-center gap-1.5"><ShieldAlert className="w-3.5 h-3.5 text-[#C49A5A]" /> Known Data Discrepancies</div>
              <ul className="list-disc pl-4 space-y-1 text-[11px]">
                {discrepancies.map((d, idx) => <li key={idx}>{d}</li>)}
              </ul>
            </div>
          </div>
        </details>
      </div>

      {/* Paginated Village Master & Entitlement Table */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-[Manrope] text-base font-bold text-[#0C2230]">Centre Registry, Demand &amp; Shed Capacities ({filteredCentres.length})</h2>
            <p className="text-xs text-[#173C48]/75">Search or filter across the 404 Ladakh fair-price shops.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-52">
              <Search className="w-3.5 h-3.5 text-[#173C48]/60 absolute left-2.5 top-2" />
              <input
                type="text"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search name, ID, circle..."
                className="w-full rounded-[8px] border border-[#0C2230]/20 bg-white pl-8 pr-2.5 py-1.5 text-xs text-[#0C2230]"
              />
            </div>
            <select
              value={districtFilter}
              onChange={(e) => { setDistrictFilter(e.target.value); setPage(1); }}
              className="rounded-[8px] border border-[#0C2230]/20 bg-white px-2.5 py-1.5 text-xs text-[#0C2230]"
            >
              <option value="all">All Districts</option>
              <option value="Leh">Leh</option>
              <option value="Kargil">Kargil</option>
            </select>
            <select
              value={accessFilter}
              onChange={(e) => { setAccessFilter(e.target.value); setPage(1); }}
              className="rounded-[8px] border border-[#0C2230]/20 bg-white px-2.5 py-1.5 text-xs text-[#0C2230]"
            >
              <option value="all">All Access</option>
              <option value="road">Road</option>
              <option value="track">Track</option>
              <option value="walk_in">Walk-in</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#0C2230]/15 text-[11px] uppercase tracking-wider text-[#173C48]">
                <th className="py-2 pr-3 font-semibold">Centre</th>
                <th className="py-2 px-2 font-semibold">District / Circle</th>
                <th className="py-2 px-2 font-semibold">Access</th>
                <th className="py-2 px-2 font-semibold text-right">Pop</th>
                <th className="py-2 px-2 font-semibold text-right">Cards (PHH/AAY)</th>
                <th className="py-2 px-2 font-semibold text-right">Monthly (MT)</th>
                <th className="py-2 px-2 font-semibold text-right">Target (MT)</th>
                <th className="py-2 px-2 font-semibold text-right">Storage (MT)</th>
                <th className="py-2 pl-2 font-semibold">Headroom</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#0C2230]/8">
              {pageRows.map((c) => {
                const over = c.target_gt_storage;
                return (
                  <tr key={c.centre_id} className="hover:bg-[#F4F1E9]/50">
                    <td className="py-2 pr-3 font-medium text-[#0C2230]">
                      {c.name} <span className="text-[11px] text-[#173C48]/60">({c.centre_id})</span>
                    </td>
                    <td className="py-2 px-2 text-[#173C48]">{c.district} · {c.circle}</td>
                    <td className="py-2 px-2 capitalize">{c.access_class.replace("_", "-")} ({fmtNum(c.access_weight, 1)}×)</td>
                    <td className="py-2 px-2 text-right">{fmtNum(c.population)}</td>
                    <td className="py-2 px-2 text-right">{c.souls_phh}/{c.cards_aay}</td>
                    <td className="py-2 px-2 text-right">{fmtNum(c.monthly_total_mt, 2)}</td>
                    <td className="py-2 px-2 text-right font-semibold">{fmtNum(c.planning_target_total_mt, 2)}</td>
                    <td className="py-2 px-2 text-right">{fmtNum(c.storage_capacity_mt, 1)}</td>
                    <td className="py-2 pl-2">
                      <StatusBadge tone={over ? "warning" : "ok"} label={over ? "Target > Cap" : "Fits shed"} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between text-xs text-[#173C48] pt-2 border-t border-[#0C2230]/10">
          <span>
            Showing {filteredCentres.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredCentres.length)} of {filteredCentres.length} centres
          </span>
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" disabled={currentPage <= 1} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </Button>
            <span className="px-2 font-medium">Page {currentPage} of {totalPages}</span>
            <Button variant="secondary" size="sm" disabled={currentPage >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
