async function request(path, options = {}) {
  const res = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.error) message = errBody.error;
    } catch {
      // keep HTTP status fallback
    }
    throw new Error(message);
  }
  return res.json();
}

export const api = {
  getDashboard: () => request("/api/dashboard"),
  runDashboard: (body = {}) =>
    request("/api/dashboard/run", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getDemand: () => request("/api/demand"),
  updateAssumptions: (body) =>
    request("/api/demand/assumptions", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  updateCentre: (centre) =>
    request("/api/centres", {
      method: "PUT",
      body: JSON.stringify(centre),
    }),
  importCentresCsv: (csv, isDemo = false) =>
    request("/api/centres/import", {
      method: "POST",
      body: JSON.stringify({ csv, is_demo: isDemo }),
    }),
  resetCentres: () =>
    request("/api/centres/reset", { method: "POST" }),
  getScenarios: () => request("/api/scenarios"),
  upsertWinter: (winter) =>
    request("/api/scenarios", {
      method: "POST",
      body: JSON.stringify(winter),
    }),
  resetWinters: () =>
    request("/api/scenarios/reset", { method: "POST" }),
  simulate: (body) =>
    request("/api/simulate", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  comparePlans: (body) =>
    request("/api/simulate/compare", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  optimizeInventory: (body) =>
    request("/api/inventory/optimize", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  selectActivePlan: (plan) =>
    request("/api/inventory/select-plan", {
      method: "POST",
      body: JSON.stringify({ plan }),
    }),
  getDispatch: () => request("/api/dispatch"),
  runDispatch: (body) =>
    request("/api/dispatch/plan", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  confirmDispatch: (body = {}) =>
    request("/api/dispatch/confirm", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getVillageAllocation: (scenarioId) =>
    request(
      scenarioId !== undefined && scenarioId !== ""
        ? `/api/village-allocation?scenario_id=${encodeURIComponent(scenarioId)}`
        : "/api/village-allocation"
    ),
  getStorageAnalysis: () => request("/api/storage-analysis"),
  getReplanningPreview: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.scenarioId !== undefined && params.scenarioId !== "") qs.set("scenario_id", params.scenarioId);
    if (params.asOfWeek !== undefined) qs.set("as_of_week", params.asOfWeek);
    if (params.revisedClosureDate) qs.set("revised_closure_date", params.revisedClosureDate);
    if (params.revisedDurationDays !== undefined) qs.set("revised_duration_days", params.revisedDurationDays);
    const q = qs.toString();
    return request(q ? `/api/replanning?${q}` : "/api/replanning");
  },
  runMidseasonReplan: (body = {}) =>
    request("/api/replanning/run", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getHistoricalValidation: () => request("/api/historical-validation"),
  getDataAssumptions: () => request("/api/data-assumptions"),
  getReportSummary: (reportType, scenarioId) => {
    const qs = new URLSearchParams({ report_type: reportType });
    if (scenarioId !== undefined && scenarioId !== "") qs.set("scenario_id", scenarioId);
    return request(`/api/reports/summary?${qs.toString()}`);
  },
  getFinalPlan: (scenarioId) =>
    request(
      scenarioId !== undefined && scenarioId !== ""
        ? `/api/final-plan?scenario_id=${encodeURIComponent(scenarioId)}`
        : "/api/final-plan"
    ),
  getChatConfig: (lang = "en") =>
    request(`/api/chat/config?lang=${encodeURIComponent(lang)}`),
  sendChatMessage: (body) =>
    request("/api/chat", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  resetChatSession: (sessionId) =>
    request("/api/chat/reset", {
      method: "POST",
      body: JSON.stringify({ sessionId }),
    }),
};
