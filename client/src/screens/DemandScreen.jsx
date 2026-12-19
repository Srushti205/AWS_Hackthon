import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { GroupedBarChart, SimpleBarChart } from "../components/Charts";
import {
  Button,
  Card,
  KpiCard,
  PageHeader,
  StateNotice,
  StatusBadge,
  fmtNum,
} from "../components/UiPrimitives";

const EMPTY_CENTRE = {
  centre_id: "",
  name: "",
  district: "Leh",
  circle: "Zanskar",
  lat: 34.0,
  lon: 77.0,
  altitude_m: 3500,
  souls_phh: 100,
  cards_aay: 0,
  souls_npnh: 0,
  households: 20,
  road_distance_km: 50,
  walk_hours: 0,
  access_class: "road",
  storage_capacity_mt: 50,
  depot: "Central depot",
};

export function DemandScreen({ onMetaChange }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Filters
  const [search, setSearch] = useState("");
  const [circleFilter, setCircleFilter] = useState("all");
  const [accessFilter, setAccessFilter] = useState("all");
  const [districtFilter, setDistrictFilter] = useState("all");

  // Active sub-tab for tables (Centres master vs Monthly demand & Target vs Storage)
  const [tableTab, setTableTab] = useState("centres");

  // Assumptions form state
  const [assumptionsForm, setAssumptionsForm] = useState(null);

  // Edit/Add centre modal
  const [editingCentre, setEditingCentre] = useState(null);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [csvText, setCsvText] = useState("");

  async function loadDemand() {
    setLoading(true);
    setError("");
    try {
      const payload = await api.getDemand();
      setData(payload);
      setAssumptionsForm(payload.assumptions);
      onMetaChange?.({ isDemo: payload.is_demo, seasonLabel: payload.season_label });
    } catch (err) {
      setError(err.message || "Failed to load demand planning data.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDemand();
  }, []);

  const filterOptions = useMemo(() => {
    if (!data?.centres) return { circles: [], districts: [] };
    return {
      circles: [...new Set(data.centres.map((c) => c.circle))].sort(),
      districts: [...new Set(data.centres.map((c) => c.district))].sort(),
    };
  }, [data]);

  const filteredCentres = useMemo(() => {
    if (!data?.centres) return [];
    const q = search.trim().toLowerCase();
    return data.centres.filter((c) => {
      if (circleFilter !== "all" && c.circle !== circleFilter) return false;
      if (accessFilter !== "all" && c.access_class !== accessFilter) return false;
      if (districtFilter !== "all" && c.district !== districtFilter) return false;
      if (q && !c.name.toLowerCase().includes(q) && !c.centre_id.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data, search, circleFilter, accessFilter, districtFilter]);

  async function handleApplyAssumptions(nextForm = assumptionsForm) {
    setSaving(true);
    setError("");
    setSuccessMsg("");
    try {
      const payload = await api.updateAssumptions(nextForm);
      setData(payload);
      setAssumptionsForm(payload.assumptions);
      onMetaChange?.({ isDemo: payload.is_demo, seasonLabel: payload.season_label });
      setSuccessMsg("Assumptions applied and demand targets rebuilt.");
    } catch (err) {
      setError(err.message || "Failed to update assumptions.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveCentre(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setSuccessMsg("");
    try {
      const payload = await api.updateCentre(editingCentre);
      setData(payload);
      onMetaChange?.({ isDemo: payload.is_demo, seasonLabel: payload.season_label });
      setSuccessMsg(`Saved centre ${editingCentre.centre_id}. Dataset marked as custom.`);
      setEditingCentre(null);
    } catch (err) {
      setError(err.message || "Failed to save centre.");
    } finally {
      setSaving(false);
    }
  }

  async function handleImportCsv(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setSuccessMsg("");
    try {
      const payload = await api.importCentresCsv(csvText, false);
      setData(payload);
      onMetaChange?.({ isDemo: payload.is_demo, seasonLabel: payload.season_label });
      setShowCsvImport(false);
      setCsvText("");
      setSuccessMsg(`Imported ${payload.centres.length} centres from CSV.`);
    } catch (err) {
      setError(err.message || "CSV import failed.");
    } finally {
      setSaving(false);
    }
  }

  async function handleResetDemo() {
    setSaving(true);
    setError("");
    setSuccessMsg("");
    try {
      const payload = await api.resetCentres();
      setData(payload);
      setAssumptionsForm(payload.assumptions);
      onMetaChange?.({ isDemo: payload.is_demo, seasonLabel: payload.season_label });
      setSuccessMsg("Restored baseline centres and default engine assumptions.");
    } catch (err) {
      setError(err.message || "Reset failed.");
    } finally {
      setSaving(false);
    }
  }

  function handleCsvFilePick(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setCsvText(String(reader.result || ""));
    reader.readAsText(file);
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("screens.demand.title")} description="Centres, statutory entitlements, assumptions, and monthly demand." />
        <StateNotice type="loading" title="Loading centres and demand tables..." />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("screens.demand.title")} description="Centres, statutory entitlements, assumptions, and monthly demand." />
        <StateNotice type="error" title="Unable to load demand planning" message={error} action={<Button onClick={loadDemand}>Retry</Button>} />
      </div>
    );
  }

  const { summary, fixed_entitlements: fixed, charts, validation } = data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("screens.demand.title")}
        description="Inspect and edit distribution centres, statutory entitlements, fodder/medicine assumptions, and 3-month planning targets."
        badge={<StatusBadge tone="info" label={data.is_demo ? "2026–27 dataset" : "Custom dataset"} />}
        right={
          <>
            <a
              href="/api/centres/export"
              className="inline-flex items-center justify-center px-3 py-1.5 text-xs font-medium rounded-[8px] bg-white text-[#1F302C] border border-[#DCE5E2] hover:bg-[#F4F7F6]"
            >
              Export CSV
            </a>
            <Button variant="secondary" size="sm" onClick={() => setShowCsvImport((v) => !v)}>
              Import CSV
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setEditingCentre({ ...EMPTY_CENTRE })}>
              Add centre
            </Button>
            <Button variant="secondary" size="sm" onClick={handleResetDemo} disabled={saving}>
              Reset baseline data
            </Button>
          </>
        }
      />

      {error ? <StateNotice type="error" title="Error" message={error} /> : null}
      {successMsg ? <StateNotice type="success" title="Updated" message={successMsg} /> : null}

      {/* Validation Messages */}
      {validation?.length > 0 ? (
        <Card className="border-[#C18B52]/40 bg-[#C18B52]/5">
          <div className="text-sm font-semibold text-[#1B433B] mb-1.5">Data Validation Messages ({validation.length})</div>
          <ul className="space-y-1 text-xs text-[#1F302C]">
            {validation.map((v, i) => (
              <li key={i} className="flex items-center gap-2">
                <StatusBadge tone={v.severity === "error" ? "danger" : "warning"} label={v.code} />
                <span>{v.message}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <KpiCard label="Centres" unit="count" value={fmtNum(summary.total_centres)} subtext={`${fmtNum(summary.total_households)} households`} />
        <KpiCard label="Estimated population" unit="souls" value={fmtNum(summary.total_population)} subtext="PHH + NPNH + 5 × AAY cards" />
        <KpiCard label="Monthly demand" unit="MT" value={fmtNum(summary.total_monthly_mt, 2)} subtext="All 5 commodities combined" />
        <KpiCard
          label="Planning target"
          unit="MT"
          value={fmtNum(summary.total_target_mt, 1)}
          subtext={`${assumptionsForm?.planning_months ?? 3} mo × ${assumptionsForm?.safety_multiplier ?? 1.5}×`}
        />
        <KpiCard
          label="Storage constrained"
          unit="centres"
          value={`${summary.storage_constrained_count} / ${summary.total_centres}`}
          tone={summary.storage_constrained_count > 0 ? "warning" : "success"}
          subtext={`Total storage: ${fmtNum(summary.total_storage_mt, 1)} MT`}
        />
      </div>

      {/* CSV Import Drawer */}
      {showCsvImport ? (
        <Card>
          <form onSubmit={handleImportCsv} className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#1B433B]">Import Centres CSV</h2>
                <p className="text-xs text-[#5B6D68]">
                  Required columns: centre_id, name, district, circle, souls_phh, cards_aay, souls_npnh, households, road_distance_km, walk_hours, access_class, storage_capacity_mt, depot.
                </p>
              </div>
              <input type="file" accept=".csv,text/csv" onChange={handleCsvFilePick} className="text-xs" />
            </div>
            <textarea
              rows={5}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Paste CSV content here or choose a .csv file above..."
              className="w-full rounded-[8px] border border-[#DCE5E2] p-2.5 text-xs font-mono text-[#1F302C]"
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setShowCsvImport(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving || !csvText.trim()}>
                Validate &amp; Import
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {/* Edit / Add Centre Form */}
      {editingCentre ? (
        <Card>
          <form onSubmit={handleSaveCentre} className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#1B433B]">
                {data.centres.some((c) => c.centre_id === editingCentre.centre_id)
                  ? `Edit Centre: ${editingCentre.centre_id}`
                  : "Add Distribution Centre"}
              </h2>
              <Button variant="secondary" size="sm" onClick={() => setEditingCentre(null)}>
                Close
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {[
                ["centre_id", "Centre ID", "text"],
                ["name", "Name", "text"],
                ["district", "District", "text"],
                ["circle", "Circle", "text"],
                ["depot", "Depot", "text"],
                ["souls_phh", "PHH souls", "number"],
                ["cards_aay", "AAY cards", "number"],
                ["souls_npnh", "NPNH souls", "number"],
                ["households", "Households", "number"],
                ["road_distance_km", "Road distance (km)", "number"],
                ["walk_hours", "Walk hours", "number"],
                ["storage_capacity_mt", "Storage capacity (MT)", "number"],
                ["altitude_m", "Altitude (m)", "number"],
                ["lat", "Latitude", "number"],
                ["lon", "Longitude", "number"],
              ].map(([field, label, type]) => (
                <label key={field} className="flex flex-col gap-1">
                  <span className="font-medium text-[#5B6D68]">{label}</span>
                  <input
                    type={type}
                    step="any"
                    required={field === "centre_id" || field === "name" || field === "circle"}
                    value={editingCentre[field] ?? ""}
                    onChange={(e) =>
                      setEditingCentre((prev) => ({
                        ...prev,
                        [field]: type === "number" ? e.target.value : e.target.value,
                      }))
                    }
                    className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 text-[#1F302C]"
                  />
                </label>
              ))}
              <label className="flex flex-col gap-1">
                <span className="font-medium text-[#5B6D68]">Access class</span>
                <select
                  value={editingCentre.access_class}
                  onChange={(e) =>
                    setEditingCentre((prev) => ({ ...prev, access_class: e.target.value }))
                  }
                  className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 text-[#1F302C] bg-white"
                >
                  <option value="road">road (weight 1.0)</option>
                  <option value="track">track (weight 3.0)</option>
                  <option value="walk_in">walk_in (1 + 0.25 × hrs)</option>
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setEditingCentre(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? "Saving..." : "Save centre"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {/* Assumptions & Planning Target Calculator */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-4">
          <h2 className="text-base font-semibold text-[#1B433B]">Fixed Statutory Entitlements</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Read-only constants from engine/demand.py</p>
          <dl className="space-y-2 text-xs">
            <div className="flex justify-between py-1.5 border-b border-[#DCE5E2]">
              <dt className="text-[#5B6D68]">PHH grain</dt>
              <dd className="font-semibold tabular-nums">{fixed.kg_per_soul_phh_month} kg / soul / mo</dd>
            </div>
            <div className="flex justify-between py-1.5 border-b border-[#DCE5E2]">
              <dt className="text-[#5B6D68]">AAY grain</dt>
              <dd className="font-semibold tabular-nums">{fixed.kg_per_card_aay_month} kg / card / mo</dd>
            </div>
            <div className="flex justify-between py-1.5 border-b border-[#DCE5E2]">
              <dt className="text-[#5B6D68]">NPNH grain</dt>
              <dd className="font-semibold tabular-nums">{fixed.kg_per_soul_npnh_month} kg / soul / mo</dd>
            </div>
            <div className="flex justify-between py-1.5 border-b border-[#DCE5E2]">
              <dt className="text-[#5B6D68]">Kerosene</dt>
              <dd className="font-semibold tabular-nums">{fixed.litres_kerosene_per_household_month} L / household / mo</dd>
            </div>
            <div className="flex justify-between py-1.5 border-b border-[#DCE5E2]">
              <dt className="text-[#5B6D68]">Rice / Atta split</dt>
              <dd className="font-semibold tabular-nums">
                {Math.round(fixed.rice_share * 100)}% rice / {Math.round(fixed.atta_share * 100)}% atta
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-[11px] text-[#5B6D68]">
            Unit note: Kerosene is tracked in kilolitres (kL) and counts 1:1 against MT storage and vehicle capacity.
          </p>
        </Card>

        <Card className="lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-base font-semibold text-[#1B433B]">Editable Modelling Assumptions &amp; Target Calculator</h2>
              <p className="text-xs text-[#5B6D68]">Changes rebuild monthly demand, planning targets, and storage flags.</p>
            </div>
            <Button size="sm" onClick={() => handleApplyAssumptions()} disabled={saving}>
              {saving ? "Applying..." : "Apply & rebuild demand"}
            </Button>
          </div>

          {assumptionsForm ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-[#5B6D68]">Fodder (kg / household / mo)</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={assumptionsForm.kg_fodder_per_household_month}
                    onChange={(e) =>
                      setAssumptionsForm((p) => ({ ...p, kg_fodder_per_household_month: Number(e.target.value) }))
                    }
                    className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-[#5B6D68]">Medicine (kg / 1000 pop / mo)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={assumptionsForm.kg_medicine_per_1000_pop_month}
                    onChange={(e) =>
                      setAssumptionsForm((p) => ({ ...p, kg_medicine_per_1000_pop_month: Number(e.target.value) }))
                    }
                    className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-[#5B6D68]">Planning months</span>
                  <input
                    type="number"
                    min="1"
                    max="12"
                    step="0.5"
                    value={assumptionsForm.planning_months}
                    onChange={(e) =>
                      setAssumptionsForm((p) => ({ ...p, planning_months: Number(e.target.value) }))
                    }
                    className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-[#5B6D68]">Days per month</span>
                  <input
                    type="number"
                    min="1"
                    max="31"
                    step="1"
                    value={assumptionsForm.days_per_month}
                    onChange={(e) =>
                      setAssumptionsForm((p) => ({ ...p, days_per_month: Number(e.target.value) }))
                    }
                    className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-[#5B6D68]">Planning weeks</span>
                  <input
                    type="number"
                    min="1"
                    max="52"
                    step="1"
                    value={assumptionsForm.planning_weeks}
                    onChange={(e) =>
                      setAssumptionsForm((p) => ({ ...p, planning_weeks: Number(e.target.value) }))
                    }
                    className="h-9 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-[#5B6D68]">
                    Safety multiplier ({assumptionsForm.min_safety_multiplier}–{assumptionsForm.max_safety_multiplier})
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={assumptionsForm.min_safety_multiplier}
                      max={assumptionsForm.max_safety_multiplier}
                      step="0.1"
                      value={assumptionsForm.safety_multiplier}
                      onChange={(e) =>
                        setAssumptionsForm((p) => ({ ...p, safety_multiplier: Number(e.target.value) }))
                      }
                      className="flex-1 accent-[#1B433B]"
                    />
                    <span className="w-12 text-right font-semibold tabular-nums text-[#1B433B]">
                      {Number(assumptionsForm.safety_multiplier).toFixed(1)}×
                    </span>
                  </div>
                </label>
              </div>

              <div>
                <div className="text-xs font-medium text-[#5B6D68] mb-2">
                  Fodder Circle Multipliers (other circles default to {assumptionsForm.default_fodder_circle_multiplier}×)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  {Object.entries(assumptionsForm.fodder_circle_multiplier).map(([circle, mult]) => (
                    <label key={circle} className="flex flex-col gap-1">
                      <span className="text-[#1F302C] font-medium">{circle}</span>
                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        value={mult}
                        onChange={(e) =>
                          setAssumptionsForm((p) => ({
                            ...p,
                            fodder_circle_multiplier: {
                              ...p.fodder_circle_multiplier,
                              [circle]: Number(e.target.value),
                            },
                          }))
                        }
                        className="h-8 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
                      />
                    </label>
                  ))}
                  <label className="flex flex-col gap-1">
                    <span className="text-[#5B6D68]">Other circles</span>
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      value={assumptionsForm.default_fodder_circle_multiplier}
                      onChange={(e) =>
                        setAssumptionsForm((p) => ({
                          ...p,
                          default_fodder_circle_multiplier: Number(e.target.value),
                        }))
                      }
                      className="h-8 rounded-[8px] border border-[#DCE5E2] px-2.5 tabular-nums"
                    />
                  </label>
                </div>
              </div>
            </div>
          ) : null}
        </Card>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card>
          <h2 className="text-base font-semibold text-[#1B433B]">Demand by Commodity</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Monthly requirement vs planning target (MT)</p>
          <GroupedBarChart
            data={charts.by_commodity.map((c) => ({
              label: c.commodity.charAt(0).toUpperCase() + c.commodity.slice(1),
              monthly_mt: c.monthly_mt,
              target_mt: c.target_mt,
            }))}
            unit="MT"
            series={[
              { key: "monthly_mt", label: "Monthly", color: "#3E6F64" },
              { key: "target_mt", label: "Target", color: "#1B433B" },
            ]}
          />
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-[#1B433B]">Demand by Circle</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Planning target MT by administrative circle</p>
          <SimpleBarChart
            data={charts.by_circle.map((c) => ({
              label: c.circle,
              value: c.target_mt,
            }))}
            unit="MT"
          />
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-[#1B433B]">Target vs Storage (Top 15 Centres)</h2>
          <p className="text-xs text-[#5B6D68] mt-0.5 mb-3">Flags where target exceeds depot storage</p>
          <GroupedBarChart
            data={charts.target_vs_storage.slice(0, 8).map((c) => ({
              label: c.centre_id.replace("centre-", "#"),
              target_mt: c.target_mt,
              storage_mt: c.storage_mt,
            }))}
            unit="MT"
            series={[
              { key: "target_mt", label: "Target", color: "#C18B52" },
              { key: "storage_mt", label: "Storage", color: "#1B433B" },
            ]}
          />
        </Card>
      </div>

      {/* Filters + Data Tables */}
      <Card>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 mb-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTableTab("centres")}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-medium cursor-pointer ${
                tableTab === "centres"
                  ? "bg-[#1B433B] text-white"
                  : "bg-[#F4F7F6] text-[#1F302C] hover:bg-[#DCE5E2]/70"
              }`}
            >
              Centres Master ({filteredCentres.length})
            </button>
            <button
              type="button"
              onClick={() => setTableTab("demand")}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-medium cursor-pointer ${
                tableTab === "demand"
                  ? "bg-[#1B433B] text-white"
                  : "bg-[#F4F7F6] text-[#1F302C] hover:bg-[#DCE5E2]/70"
              }`}
            >
              Monthly Demand &amp; Target vs Storage ({filteredCentres.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or ID..."
              className="h-8 rounded-[8px] border border-[#DCE5E2] px-2.5 text-xs text-[#1F302C] w-44"
            />
            <select
              value={circleFilter}
              onChange={(e) => setCircleFilter(e.target.value)}
              className="h-8 rounded-[8px] border border-[#DCE5E2] bg-white px-2 text-xs"
            >
              <option value="all">All circles</option>
              {filterOptions.circles.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              value={accessFilter}
              onChange={(e) => setAccessFilter(e.target.value)}
              className="h-8 rounded-[8px] border border-[#DCE5E2] bg-white px-2 text-xs"
            >
              <option value="all">All access classes</option>
              <option value="road">Road</option>
              <option value="track">Track</option>
              <option value="walk_in">Walk-in</option>
            </select>
            <select
              value={districtFilter}
              onChange={(e) => setDistrictFilter(e.target.value)}
              className="h-8 rounded-[8px] border border-[#DCE5E2] bg-white px-2 text-xs"
            >
              <option value="all">All districts</option>
              {filterOptions.districts.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>
        </div>

        {filteredCentres.length === 0 ? (
          <StateNotice type="empty" title="No centres match filters" message="Clear search or filter selections." />
        ) : tableTab === "centres" ? (
          <div className="overflow-x-auto max-h-[460px]">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] text-xs border-b border-[#DCE5E2]">
                <tr>
                  <th className="py-2.5 px-2.5 font-semibold">ID</th>
                  <th className="py-2.5 px-2.5 font-semibold">Name</th>
                  <th className="py-2.5 px-2.5 font-semibold">District / Circle</th>
                  <th className="py-2.5 px-2.5 font-semibold">Depot</th>
                  <th className="py-2.5 px-2.5 font-semibold text-right">Lat / Lon</th>
                  <th className="py-2.5 px-2.5 font-semibold text-right">Alt (m)</th>
                  <th className="py-2.5 px-2.5 font-semibold text-right">PHH</th>
                  <th className="py-2.5 px-2.5 font-semibold text-right">AAY</th>
                  <th className="py-2.5 px-2.5 font-semibold text-right">NPNH</th>
                  <th className="py-2.5 px-2.5 font-semibold text-right">HH</th>
                  <th className="py-2.5 px-2.5 font-semibold text-right">Pop.</th>
                  <th className="py-2.5 px-2.5 font-semibold text-right">Dist (km)</th>
                  <th className="py-2.5 px-2.5 font-semibold text-right">Walk (h)</th>
                  <th className="py-2.5 px-2.5 font-semibold">Access (Wt)</th>
                  <th className="py-2.5 px-2.5 font-semibold text-right">Storage (MT)</th>
                  <th className="py-2.5 px-2.5 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5E2] tabular-nums">
                {filteredCentres.map((c) => (
                  <tr key={c.centre_id} className="hover:bg-[#F4F7F6]/70">
                    <td className="py-2 px-2.5 font-mono text-xs text-[#5B6D68] whitespace-nowrap">{c.centre_id}</td>
                    <td className="py-2 px-2.5 font-medium text-[#1B433B] whitespace-nowrap">{c.name}</td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <div>{c.circle}</div>
                      <div className="text-[11px] text-[#5B6D68]">{c.district}</div>
                    </td>
                    <td className="py-2 px-2.5 text-xs text-[#5B6D68] whitespace-nowrap">{c.depot}</td>
                    <td className="py-2 px-2.5 text-right text-xs whitespace-nowrap">{c.lat}, {c.lon}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.altitude_m)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.souls_phh)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.cards_aay)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.souls_npnh)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.households)}</td>
                    <td className="py-2 px-2.5 text-right font-medium">{fmtNum(c.population)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.road_distance_km, 1)}</td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.walk_hours, 1)}</td>
                    <td className="py-2 px-2.5 whitespace-nowrap capitalize">
                      {c.access_class.replace("_", "-")} ({fmtNum(c.access_weight, 2)})
                    </td>
                    <td className="py-2 px-2.5 text-right">{fmtNum(c.storage_capacity_mt, 1)}</td>
                    <td className="py-2 px-2.5">
                      <Button variant="secondary" size="sm" onClick={() => setEditingCentre({ ...c })}>
                        Edit
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[460px]">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead className="sticky top-0 bg-[#F4F7F6] text-[#5B6D68] text-xs border-b border-[#DCE5E2]">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Centre</th>
                  <th className="py-2.5 px-3 font-semibold">Circle</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Rice (MT/mo)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Atta (MT/mo)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Kerosene (kL/mo)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Fodder (MT/mo)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Medicine (MT/mo)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Monthly Total</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Target (MT)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Storage (MT)</th>
                  <th className="py-2.5 px-3 font-semibold">Capacity Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5E2] tabular-nums">
                {filteredCentres.map((c) => (
                  <tr key={c.centre_id} className="hover:bg-[#F4F7F6]/70">
                    <td className="py-2 px-3 font-medium text-[#1B433B] whitespace-nowrap">
                      {c.name} <span className="text-[11px] text-[#5B6D68] font-normal">({c.centre_id})</span>
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">{c.circle}</td>
                    <td className="py-2 px-3 text-right">{fmtNum(c.monthly.rice, 3)}</td>
                    <td className="py-2 px-3 text-right">{fmtNum(c.monthly.atta, 3)}</td>
                    <td className="py-2 px-3 text-right">{fmtNum(c.monthly.kerosene, 3)}</td>
                    <td className="py-2 px-3 text-right">{fmtNum(c.monthly.fodder, 3)}</td>
                    <td className="py-2 px-3 text-right">{fmtNum(c.monthly.medicine, 4)}</td>
                    <td className="py-2 px-3 text-right font-medium">{fmtNum(c.monthly_total_mt, 2)}</td>
                    <td className="py-2 px-3 text-right font-semibold text-[#1B433B]">{fmtNum(c.target_total_mt, 2)}</td>
                    <td className="py-2 px-3 text-right">{fmtNum(c.storage_capacity_mt, 1)}</td>
                    <td className="py-2 px-3">
                      {c.exceeds_storage ? (
                        <StatusBadge tone="warning" label={`+${fmtNum(c.storage_gap_mt, 1)} MT over`} />
                      ) : (
                        <StatusBadge tone="ok" label="Fits storage" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
