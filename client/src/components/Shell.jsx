import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  IconDashboard,
  IconDemand,
  IconDispatch,
  IconInventory,
  IconMenu,
  IconPlan,
  IconScenario,
} from "./Icons";
import { LanguageSwitcher } from "./LanguageSwitcher";

export const NAV_ITEMS = [
  { id: "dashboard", labelKey: "nav.dashboard", icon: IconDashboard },
  { id: "demand", labelKey: "nav.demand", icon: IconDemand },
  { id: "scenario", labelKey: "nav.scenario", icon: IconScenario },
  { id: "inventory", labelKey: "nav.inventory", icon: IconInventory },
  { id: "dispatch", labelKey: "nav.dispatch", icon: IconDispatch },
  { id: "final-plan", labelKey: "nav.finalPlan", icon: IconPlan },
];

function SidebarMountains() {
  return (
    <div className="pointer-events-none select-none mt-auto pt-4 overflow-hidden" aria-hidden="true">
      <svg viewBox="0 0 240 120" className="w-full h-28 block" preserveAspectRatio="none">
        <path
          d="M0 120 L0 72 L32 48 L64 68 L106 30 L148 64 L188 38 L224 62 L240 52 L240 120 Z"
          fill="#24554B"
          opacity="0.55"
        />
        <path
          d="M0 120 L0 86 L46 58 L84 82 L128 46 L172 78 L210 56 L240 76 L240 120 Z"
          fill="#163932"
          opacity="0.85"
        />
        <path
          d="M0 120 L0 98 L16 80 L28 98 L40 84 L54 102 L72 92 L88 106 L112 94 L132 108 L156 88 L176 105 L196 86 L216 102 L230 90 L240 100 L240 120 Z"
          fill="#112C26"
        />
        <path d="M106 30 L96 42 L106 39 L115 43 Z" fill="#9BBDB3" opacity="0.35" />
        <path d="M128 46 L119 57 L128 54 L136 58 Z" fill="#9BBDB3" opacity="0.3" />
        <path d="M188 38 L180 48 L188 46 L195 49 Z" fill="#9BBDB3" opacity="0.28" />
      </svg>
    </div>
  );
}

export function Shell({ activeTab, onNavigate, children }) {
  const { t } = useTranslation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#1B433B] text-white">
      <div className="px-5 py-5 border-b border-white/10 flex items-center gap-3">
        <img
          src="/sanchay-logo.png"
          alt="Sanchay logo"
          className="w-11 h-11 rounded-full bg-white/95 p-0.5 object-contain shrink-0"
        />
        <div className="min-w-0">
          <div className="font-[Manrope] text-lg font-bold tracking-tight leading-tight text-white">
            {t("app.name")}
          </div>
        </div>
      </div>

      <nav className="px-3 py-4 space-y-1" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[8px] text-sm font-medium transition-colors cursor-pointer ${
                active
                  ? "bg-white/14 text-white shadow-xs"
                  : "text-[#9BBDB3] hover:bg-white/8 hover:text-white"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{t(item.labelKey)}</span>
            </button>
          );
        })}
      </nav>

      <SidebarMountains />
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F4F7F6] text-[#1F302C]">
      <aside className="hidden lg:block w-60 shrink-0 border-r border-[#14332D] print:hidden">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex print:hidden">
          <div className="w-64 h-full shadow-lg">{sidebarContent}</div>
          <div
            className="flex-1 bg-black/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
        </div>
      ) : null}

      <div className="flex-1 min-w-0 flex flex-col">
        <div className="lg:hidden sticky top-0 z-30 bg-white border-b border-[#DCE5E2] px-4 h-12 flex items-center justify-between gap-2 print:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="p-1.5 rounded-[8px] border border-[#DCE5E2] text-[#1F302C] hover:bg-[#F4F7F6]"
            aria-label="Open navigation menu"
          >
            <IconMenu className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2">
            <img src="/sanchay-logo.png" alt="Sanchay" className="w-7 h-7 rounded-full object-contain" />
            <span className="font-[Manrope] font-bold text-[#1B433B]">{t("app.name")}</span>
          </div>
          <LanguageSwitcher />
        </div>

        <div className="hidden lg:flex justify-end px-6 pt-4 pb-0 max-w-[1440px] w-full mx-auto print:hidden">
          <LanguageSwitcher />
        </div>

        <main className="flex-1 p-4 lg:px-6 lg:pt-3 lg:pb-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
