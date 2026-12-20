import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import { getChatbotConfig, handleChatMessage, resetChatbotSession } from "./chatbot/index.js";
import { engineClient } from "./engineClient.js";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 5000;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "http://localhost:5173";

app.use(cors({ origin: CLIENT_ORIGIN }));
app.use(express.json({ limit: "2mb" }));

function asyncRoute(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (err) {
      next(err);
    }
  };
}

app.get("/api/health", asyncRoute(async (_req, res) => {
  const engine = await engineClient.call("health");
  res.json({
    status: "ok",
    service: "sanchay-server",
    nodeVersion: process.version,
    engine,
    timestamp: new Date().toISOString(),
  });
}));

// Screen 1: Dashboard
app.get("/api/dashboard", asyncRoute(async (_req, res) => {
  const data = await engineClient.call("get_dashboard");
  res.json(data);
}));

app.post("/api/dashboard/run", asyncRoute(async (req, res) => {
  const data = await engineClient.call("run_dashboard", req.body || {});
  res.json(data);
}));

// Screen 2: Data & Demand Planning
app.get("/api/demand", asyncRoute(async (_req, res) => {
  const data = await engineClient.call("get_demand");
  res.json(data);
}));

app.put("/api/demand/assumptions", asyncRoute(async (req, res) => {
  const data = await engineClient.call("update_assumptions", req.body || {});
  res.json(data);
}));

app.put("/api/centres", asyncRoute(async (req, res) => {
  const data = await engineClient.call("update_centre", { centre: req.body });
  res.json(data);
}));

app.post("/api/centres/import", asyncRoute(async (req, res) => {
  const data = await engineClient.call("import_centres_csv", req.body || {});
  res.json(data);
}));

app.get("/api/centres/export", asyncRoute(async (_req, res) => {
  const { csv } = await engineClient.call("export_centres_csv");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="sanchay-centres.csv"');
  res.send(csv);
}));

app.post("/api/centres/reset", asyncRoute(async (_req, res) => {
  const data = await engineClient.call("reset_centres");
  res.json(data);
}));

// Screen 3: Winter Scenario & Simulation
app.get("/api/scenarios", asyncRoute(async (_req, res) => {
  const data = await engineClient.call("get_scenarios");
  res.json(data);
}));

app.post("/api/scenarios", asyncRoute(async (req, res) => {
  const data = await engineClient.call("upsert_winter", { winter: req.body });
  res.json(data);
}));

app.post("/api/scenarios/reset", asyncRoute(async (_req, res) => {
  const data = await engineClient.call("reset_winters");
  res.json(data);
}));

app.post("/api/simulate", asyncRoute(async (req, res) => {
  const data = await engineClient.call("simulate_scenario", req.body || {});
  res.json(data);
}));

app.post("/api/simulate/compare", asyncRoute(async (req, res) => {
  const data = await engineClient.call("compare_plans", req.body || {});
  res.json(data);
}));

// Screen 4: Inventory Optimization & Risk Analysis
app.post("/api/inventory/optimize", asyncRoute(async (req, res) => {
  const data = await engineClient.call("optimize_inventory", req.body || {});
  res.json(data);
}));

app.post("/api/inventory/select-plan", asyncRoute(async (req, res) => {
  const data = await engineClient.call("select_plan", req.body || {});
  res.json(data);
}));

// Screen 5: Dispatch Optimization
app.get("/api/dispatch", asyncRoute(async (_req, res) => {
  const data = await engineClient.call("get_dispatch");
  res.json(data);
}));

app.post("/api/dispatch/plan", asyncRoute(async (req, res) => {
  const data = await engineClient.call("run_dispatch", req.body || {});
  res.json(data);
}));

app.post("/api/dispatch/confirm", asyncRoute(async (req, res) => {
  const data = await engineClient.call("confirm_dispatch", req.body || {});
  res.json(data);
}));

app.get("/api/dispatch/export", asyncRoute(async (req, res) => {
  const scenarioId = req.query.scenario_id !== undefined ? Number(req.query.scenario_id) : undefined;
  const { csv } = await engineClient.call("export_consignments_csv", scenarioId !== undefined ? { scenario_id: scenarioId } : {});
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="sanchay-dispatch-consignments.csv"');
  res.send(csv);
}));

// Screen 5: Village Allocation
app.get("/api/village-allocation", asyncRoute(async (req, res) => {
  const scenarioId = req.query.scenario_id !== undefined ? Number(req.query.scenario_id) : undefined;
  const data = await engineClient.call("get_village_allocation", scenarioId !== undefined ? { scenario_id: scenarioId } : {});
  res.json(data);
}));

// Screen 8: Storage Analysis
app.get("/api/storage-analysis", asyncRoute(async (_req, res) => {
  const data = await engineClient.call("get_storage_analysis");
  res.json(data);
}));

// Screen 7: Mid-season Replanning
app.get("/api/replanning", asyncRoute(async (req, res) => {
  const payload = {
    ...(req.query.scenario_id !== undefined ? { scenario_id: Number(req.query.scenario_id) } : {}),
    ...(req.query.as_of_week !== undefined ? { as_of_week: Number(req.query.as_of_week) } : {}),
    ...(req.query.revised_closure_date ? { revised_closure_date: String(req.query.revised_closure_date) } : {}),
    ...(req.query.revised_duration_days !== undefined ? { revised_duration_days: Number(req.query.revised_duration_days) } : {}),
  };
  const data = await engineClient.call("get_replan_preview", payload);
  res.json(data);
}));

app.post("/api/replanning/run", asyncRoute(async (req, res) => {
  const data = await engineClient.call("run_midseason_replan", req.body || {});
  res.json(data);
}));

// Screen 9: Historical Validation
app.get("/api/historical-validation", asyncRoute(async (_req, res) => {
  const data = await engineClient.call("get_historical_validation");
  res.json(data);
}));

// Screen 10: Data & Assumptions
app.get("/api/data-assumptions", asyncRoute(async (_req, res) => {
  const data = await engineClient.call("get_data_assumptions");
  res.json(data);
}));

// Screen 11: Reports
app.get("/api/reports/summary", asyncRoute(async (req, res) => {
  const payload = {
    report_type: String(req.query.report_type || "winter-readiness"),
    ...(req.query.scenario_id !== undefined ? { scenario_id: Number(req.query.scenario_id) } : {}),
  };
  const data = await engineClient.call("get_report_data", payload);
  res.json(data);
}));

app.get("/api/reports/export/:reportType", asyncRoute(async (req, res) => {
  const reportType = req.params.reportType;
  const payload = {
    report_type: reportType,
    ...(req.query.scenario_id !== undefined ? { scenario_id: Number(req.query.scenario_id) } : {}),
  };
  const { csv } = await engineClient.call("export_report_csv", payload);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="sanchay-${reportType}.csv"`);
  res.send(csv);
}));

// Screen 6: Final Action Plan
app.get("/api/final-plan", asyncRoute(async (req, res) => {
  const scenarioId = req.query.scenario_id !== undefined ? Number(req.query.scenario_id) : undefined;
  const data = await engineClient.call("get_final_plan", scenarioId !== undefined ? { scenario_id: scenarioId } : {});
  res.json(data);
}));

app.get("/api/final-plan/export/:kind", asyncRoute(async (req, res) => {
  const kind = req.params.kind;
  const scenarioId = req.query.scenario_id !== undefined ? Number(req.query.scenario_id) : undefined;
  const { csv } = await engineClient.call("export_final_plan_csv", {
    kind,
    ...(scenarioId !== undefined ? { scenario_id: scenarioId } : {}),
  });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="sanchay-final-plan-${kind}.csv"`);
  res.send(csv);
}));

// Chatbot: The Winter Guardian
app.get("/api/chat/config", (req, res) => {
  const lang = String(req.query.lang || "en");
  res.json(getChatbotConfig(lang));
});

app.post("/api/chat", asyncRoute(async (req, res) => {
  const { message, language, sessionId } = req.body || {};
  const result = await handleChatMessage({ message, language, sessionId });
  res.json(result);
}));

app.post("/api/chat/reset", (req, res) => {
  const { sessionId } = req.body || {};
  res.json(resetChatbotSession(sessionId));
});

app.use((err, _req, res, _next) => {
  const status = Number(err.status) || 500;
  res.status(status).json({ error: err.message || "Internal server error" });
});

app.listen(PORT, "127.0.0.1", () => {
  console.log(`Sanchay server listening on http://127.0.0.1:${PORT}`);
});
