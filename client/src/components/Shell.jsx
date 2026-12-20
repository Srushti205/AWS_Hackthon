import {
  Bell,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Database,
  FileBarChart2,
  GitCompare,
  History,
  LayoutDashboard,
  MapPin,
  Menu,
  RefreshCw,
  SlidersHorizontal,
  UserCircle2,
  Warehouse,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { fmtDateTime } from "./UiPrimitives";

export const NAV_GROUPS = [
  {
    group: "WORKSPACE",
    groupKey: "nav.group.workspace",
    items: [
      { id: "overview", label: "Overview", labelKey: "nav.dashboard", icon: LayoutDashboard },
      { id: "stocking-plans", label: "Stocking Plans", labelKey: "nav.stockingPlans", icon: SlidersHorizontal },
      { id: "compare-plans", label: "Compare Plans", labelKey: "nav.comparePlans", icon: GitCompare },
      { id: "village-allocation", label: "Village Allocation", labelKey: "nav.villageAllocation", icon: MapPin },
      { id: "dispatch-schedule", label: "Dispatch Schedule", labelKey: "nav.dispatch", icon: CalendarClock },
    ],
  },
  {
    group: "OPERATIONS",
    groupKey: "nav.group.operations",
    items: [
      { id: "replanning", label: "Mid-season Replanning", labelKey: "nav.replanning", icon: RefreshCw },
      { id: "storage-analysis", label: "Storage Analysis", labelKey: "nav.storageAnalysis", icon: Warehouse },
      { id: "historical-validation", label: "Historical Validation", labelKey: "nav.historicalValidation", icon: History },
    ],
  },
  {
    group: "SYSTEM",
    groupKey: "nav.group.system",
    items: [
      { id: "data-assumptions", label: "Data & Assumptions", labelKey: "nav.demand", icon: Database },
      { id: "reports", label: "Reports", labelKey: "nav.finalPlan", icon: FileBarChart2 },
    ],
  },
];

export function Shell({
  activeTab,
  onNavigate,
  seasons = [],
  selectedSeasonId = "",
  onSeasonChange,
  lastRunAt,
  alerts = [],
  children,
}) {
  const { t } = useTranslation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const sidebarContent = (isCollapsed = false) => (
    <div
      className="relative flex flex-col h-full bg-[#0E4133] text-white select-none overflow-hidden"
      style={{
        backgroundImage: "url('/sidebar-bg.jpg')",
        backgroundSize: "cover",
        backgroundPosition: "center bottom",
        backgroundRepeat: "no-repeat",
      }}
    >
      {/* Brand header */}
      <div className={`relative z-10 px-4 py-4 border-b border-white/15 flex items-center ${isCollapsed ? "justify-center" : "justify-between"} gap-2`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/sanchay-logo.png"
            alt="Sanchay logo"
            className="w-9 h-9 rounded-full bg-white/95 p-0.5 object-contain shrink-0"
          />
          {!isCollapsed ? (
            <span className="font-[Manrope] text-[20px] font-extrabold tracking-tight text-white truncate" style={{ fontWeight: 800 }}>
              {t("app.name")}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="hidden lg:inline-flex p-1.5 rounded-[6px] text-white/75 hover:text-white hover:bg-white/15 cursor-pointer"
        >
          {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>
      </div>

      {/* Navigation */}
      <nav className="relative z-10 flex-1 overflow-y-auto px-2.5 py-3 pb-28 space-y-4" aria-label="Primary navigation">
        {NAV_GROUPS.map((section) => (
          <div key={section.group}>
            {!isCollapsed ? (
              <div className="px-2.5 mb-1.5 text-[10px] font-semibold tracking-widest text-[#E5C992] uppercase">
                {t(section.groupKey, { defaultValue: section.group })}
              </div>
            ) : (
              <div className="border-t border-white/15 my-2" />
            )}
            <div className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const text = item.labelKey ? t(item.labelKey, { defaultValue: item.label }) : item.label;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={isCollapsed ? text : undefined}
                    onClick={() => {
                      onNavigate(item.id);
                      setMobileOpen(false);
                    }}
                    className={`w-full flex items-center ${isCollapsed ? "justify-center px-2" : "px-2.5"} gap-2.5 py-2 rounded-[8px] text-[13px] font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-[#2C7262] text-white border-l-2 border-[#E5C992] shadow-xs"
                        : "text-white/85 hover:bg-white/12 hover:text-white"
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? "text-[#E5C992]" : ""}`} />
                    {!isCollapsed ? <span className="truncate">{text}</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F4F1E9] text-[#0C2230]">
      {/* Desktop sidebar */}
      <aside className={`hidden lg:block shrink-0 border-r border-[#164237] transition-all duration-150 print:hidden ${collapsed ? "w-16" : "w-60"}`}>
        <div className="sticky top-0 h-screen">{sidebarContent(collapsed)}</div>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex print:hidden">
          <div className="w-64 h-full shadow-xl">{sidebarContent(false)}</div>
          <div className="flex-1 bg-black/45" onClick={() => setMobileOpen(false)} aria-hidden="true" />
        </div>
      ) : null}

      {/* Main column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact Top Header */}
        <header className="sticky top-0 z-30 bg-white border-b border-[#0C2230]/12 px-4 lg:px-6 h-13 flex items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-[8px] border border-[#0C2230]/15 text-[#0C2230] hover:bg-[#F4F1E9]"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            <label className="flex items-center gap-2 text-xs">
              <span className="hidden sm:inline font-medium text-[#173C48]/75">{t("header.winterSeason")}:</span>
              <select
                value={selectedSeasonId}
                onChange={(e) => onSeasonChange?.(e.target.value)}
                aria-label="Select winter season scenario"
                className="h-8 rounded-[8px] border border-[#0C2230]/18 bg-[#F4F1E9]/60 px-2.5 text-xs font-medium text-[#0C2230] focus:outline-none focus:ring-2 focus:ring-[#173C48]/30"
              >
                {seasons.length === 0 ? (
                  <option value="">2026–27</option>
                ) : (
                  seasons.slice(0, 3).map((w, idx) => (
                    <option key={w.scenario_id} value={w.scenario_id}>
                      Top #{w.top_rank || idx + 1} · Scenario #{w.scenario_id} ({w.closure_start}, {w.duration_days}d)
                    </option>
                  ))
                )}
              </select>
            </label>

            {lastRunAt ? (
              <span className="hidden md:inline text-xs text-[#173C48]/70 tabular-nums">
                {t("header.lastSim")}: {fmtDateTime(lastRunAt)}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2 relative">
            <LanguageSwitcher />

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setProfileOpen(false);
                }}
                aria-label="Notifications"
                className="relative p-1.5 rounded-[8px] border border-[#0C2230]/15 bg-white hover:bg-[#F4F1E9] text-[#0C2230] cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {alerts.length > 0 ? (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#B76D59] text-white text-[10px] font-bold flex items-center justify-center">
                    {Math.min(9, alerts.length)}
                  </span>
                ) : null}
              </button>
              {notifOpen ? (
                <div className="absolute right-0 mt-2 w-80 rounded-[10px] border border-[#0C2230]/15 bg-white shadow-xl p-3 z-50 space-y-2">
                  <div className="text-xs font-bold text-[#0C2230]">{t("header.priorityAlerts")} ({alerts.length})</div>
                  {alerts.length === 0 ? (
                    <div className="text-xs text-[#173C48]/70">{t("header.noAlerts")}</div>
                  ) : (
                    <ul className="space-y-2 max-h-60 overflow-y-auto">
                      {alerts.slice(0, 3).map((a, i) => (
                        <li key={i} className="text-xs border-l-2 border-[#C49A5A] pl-2">
                          <div className="font-semibold text-[#0C2230]">{a.title}</div>
                          <div className="text-[11px] text-[#173C48]/75">{a.detail}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>

            {/* Profile menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((v) => !v);
                  setNotifOpen(false);
                }}
                aria-label="User profile"
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[8px] border border-[#0C2230]/15 bg-white hover:bg-[#F4F1E9] text-xs font-medium text-[#0C2230] cursor-pointer"
              >
                <UserCircle2 className="w-4 h-4 text-[#173C48]" />
                <span className="hidden sm:inline">{t("header.supplyOfficer")}</span>
              </button>
              {profileOpen ? (
                <div className="absolute right-0 mt-2 w-56 rounded-[10px] border border-[#0C2230]/15 bg-white shadow-xl p-3 z-50 text-xs space-y-1.5">
                  <div className="font-bold text-[#0C2230]">{t("header.districtDesk")}</div>
                  <div className="text-[#173C48]/75">{t("header.utLadakh")}</div>
                  <div className="pt-1.5 border-t border-[#0C2230]/10">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onNavigate("data-assumptions");
                      }}
                      className="text-[#173C48] hover:underline font-medium cursor-pointer"
                    >
                      {t("header.viewDataAssumptions")} →
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
