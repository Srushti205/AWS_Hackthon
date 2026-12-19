import { engineClient } from "../engineClient.js";

/**
 * Retrieves live system state from the Python engine via engineClient.
 * Never hardcodes metrics or duplicates simulation calculations.
 */
export async function getLiveSnapshot() {
  const [dashboard, demand, scenarios, dispatch, finalPlan] = await Promise.all([
    engineClient.call("get_dashboard"),
    engineClient.call("get_demand"),
    engineClient.call("get_scenarios"),
    engineClient.call("get_dispatch"),
    engineClient.call("get_final_plan"),
  ]);

  return {
    dashboard,
    demand,
    scenarios,
    dispatch,
    finalPlan,
    centres: demand.centres || [],
  };
}

export async function runHypotheticalSimulation(params) {
  return engineClient.call("what_if_simulate", params);
}

export async function compareBaselinePlans(scenarioId) {
  const scen = await engineClient.call("get_scenarios");
  const presets = scen.preset_plans || [];
  if (presets.length < 2) {
    throw new Error("Preset plans unavailable for comparison.");
  }
  return engineClient.call("compare_plans", {
    scenario_id: scenarioId,
    plan_a: scen.active_plan || presets[0],
    plan_b: presets[1],
  });
}
