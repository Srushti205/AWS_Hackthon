import { Component, useState } from "react";
import { Shell } from "./components/Shell";
import { Button, Card, StateNotice } from "./components/UiPrimitives";
import { WinterGuardianChat } from "./components/WinterGuardianChat";
import { DashboardScreen } from "./screens/DashboardScreen";
import { DemandScreen } from "./screens/DemandScreen";
import { DispatchScreen } from "./screens/DispatchScreen";
import { FinalPlanScreen } from "./screens/FinalPlanScreen";
import { InventoryScreen } from "./screens/InventoryScreen";
import { ScenarioScreen } from "./screens/ScenarioScreen";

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
        <div className="min-h-screen bg-[#F4F7F6] flex items-center justify-center p-6">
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
  const [activeTab, setActiveTab] = useState("dashboard");

  return (
    <AppErrorBoundary>
      <Shell activeTab={activeTab} onNavigate={setActiveTab}>
        {activeTab === "dashboard" ? (
          <DashboardScreen onNavigate={setActiveTab} />
        ) : activeTab === "demand" ? (
          <DemandScreen />
        ) : activeTab === "scenario" ? (
          <ScenarioScreen />
        ) : activeTab === "inventory" ? (
          <InventoryScreen onNavigate={setActiveTab} />
        ) : activeTab === "dispatch" ? (
          <DispatchScreen onNavigate={setActiveTab} />
        ) : (
          <FinalPlanScreen onNavigate={setActiveTab} />
        )}
      </Shell>
      <WinterGuardianChat />
    </AppErrorBoundary>
  );
}
