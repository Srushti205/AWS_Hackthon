import { Component, useEffect, useState } from "react";
import { api } from "./api";
import { Shell } from "./components/Shell";
import { Button, Card, StateNotice } from "./components/UiPrimitives";
import { WinterGuardianChat } from "./components/WinterGuardianChat";
import { DataAssumptionsScreen } from "./screens/DataAssumptionsScreen";
import { DispatchScheduleScreen } from "./screens/DispatchScheduleScreen";
import { HistoricalValidationScreen } from "./screens/HistoricalValidationScreen";
import { MidSeasonReplanningScreen } from "./screens/MidSeasonReplanningScreen";
import { OverviewScreen } from "./screens/OverviewScreen";
import { ReportsScreen } from "./screens/ReportsScreen";
import { SimulationProcessingScreen } from "./screens/SimulationProcessingScreen";
import { SimulationResultsScreen } from "./screens/SimulationResultsScreen";
import { StockingPlansScreen } from "./screens/StockingPlansScreen";
import { StorageAnalysisScreen } from "./screens/StorageAnalysisScreen";
import { VillageAllocationScreen } from "./screens/VillageAllocationScreen";

class AppErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen bg-[#F4F1E9] flex items-center justify-center p-6">
          <Card className="max-w-lg w-full">
            <StateNotice
              type="error"
              title="Something went wrong rendering this screen"
              message={this.state.error.message || "Unexpected UI error"}
              action={
                <Button size="sm" onClick={() => this.setState({ error: null })}>
                  Reload view
                </Button>
              }
            />
          </Card>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState("overview");
  const [dashboard, setDashboard] = useState(null);
  const [seasons, setSeasons] = useState([]);
  const [selectedSeasonId, setSelectedSeasonId] = useState("");
  const [dashLoading, setDashLoading] = useState(true);
  const [dashError, setDashError] = useState("");

  const [pendingRunConfig, setPendingRunConfig] = useState(null);
  const [simResults, setSimResults] = useState(null);

  async function loadSharedState() {
    setDashLoading(true);
    setDashError("");
    try {
      const [dash, scen] = await Promise.all([api.getDashboard(), api.getScenarios()]);
      setDashboard(dash);
      setSeasons(scen.winters || []);
      setSelectedSeasonId(String(dash.active_winter?.scenario_id ?? ""));
    } catch (err) {
      setDashError(err.message || "Failed to load backend simulation.");
    } finally {
      setDashLoading(false);
    }
  }

  useEffect(() => {
    loadSharedState();
  }, []);

  async function handleSeasonChange(nextSid) {
    setSelectedSeasonId(nextSid);
    if (nextSid === "") return;
    setDashLoading(true);
    setDashError("");
    try {
      const dash = await api.runDashboard({ scenario_id: Number(nextSid) });
      setDashboard(dash);
    } catch (err) {
      setDashError(err.message || "Failed to switch winter scenario.");
    } finally {
      setDashLoading(false);
    }
  }

  return (
    <AppErrorBoundary>
      <Shell
        activeTab={activeTab}
        onNavigate={setActiveTab}
        seasons={seasons}
        selectedSeasonId={selectedSeasonId}
        onSeasonChange={handleSeasonChange}
        lastRunAt={dashboard?.last_run_at}
        alerts={dashboard?.alerts || []}
      >
        {activeTab === "overview" ? (
          <OverviewScreen
            dashboard={dashboard}
            loading={dashLoading}
            error={dashError}
            onRetry={loadSharedState}
            onNavigate={setActiveTab}
          />
        ) : activeTab === "stocking-plans" ? (
          <StockingPlansScreen
            selectedSeasonId={selectedSeasonId}
            onStartSimulation={(cfg) => {
              setPendingRunConfig(cfg);
              setActiveTab("simulation-processing");
            }}
          />
        ) : activeTab === "simulation-processing" ? (
          <SimulationProcessingScreen
            pendingRunConfig={pendingRunConfig}
            onComplete={({ dashboard: nextDash, results }) => {
              if (nextDash) setDashboard(nextDash);
              if (results) setSimResults(results);
            }}
            onBackToPlans={() => setActiveTab("stocking-plans")}
            onGoToResults={() => setActiveTab("compare-plans")}
          />
        ) : activeTab === "compare-plans" ? (
          <SimulationResultsScreen
            initialResults={simResults}
            onSelectActivePlan={(nextDash) => {
              if (nextDash) setDashboard(nextDash);
            }}
            onNavigate={setActiveTab}
          />
        ) : activeTab === "village-allocation" ? (
          <VillageAllocationScreen selectedSeasonId={selectedSeasonId} />
        ) : activeTab === "dispatch-schedule" ? (
          <DispatchScheduleScreen selectedSeasonId={selectedSeasonId} />
        ) : activeTab === "storage-analysis" ? (
          <StorageAnalysisScreen />
        ) : activeTab === "replanning" ? (
          <MidSeasonReplanningScreen selectedSeasonId={selectedSeasonId} />
        ) : activeTab === "historical-validation" ? (
          <HistoricalValidationScreen />
        ) : activeTab === "data-assumptions" ? (
          <DataAssumptionsScreen />
        ) : activeTab === "reports" ? (
          <ReportsScreen seasons={seasons} selectedSeasonId={selectedSeasonId} />
        ) : (
          <OverviewScreen
            dashboard={dashboard}
            loading={dashLoading}
            error={dashError}
            onRetry={loadSharedState}
            onNavigate={setActiveTab}
          />
        )}
      </Shell>
      <WinterGuardianChat />
    </AppErrorBoundary>
  );
}
