import { X } from "lucide-react";

export function RightDetailDrawer({ open, title, subtitle, badge, onClose, children }) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[1050] flex justify-end print:hidden" role="dialog" aria-modal="true" aria-label={title}>
      <div
        className="flex-1 bg-[#0C2230]/40 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="w-full max-w-[440px] h-full bg-white border-l border-[#648A75]/30 shadow-2xl flex flex-col">
        <div className="px-5 py-4 bg-[#E9F3EE] text-[#0C2230] border-b border-[#648A75]/25 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-[Manrope] text-base font-bold truncate text-[#0C2230]">
                {String(title || "").replace(/^Invented\s+/i, "")}
              </h2>
              {badge}
            </div>
            {subtitle ? (
              <p className="mt-0.5 text-xs font-medium text-[#1E5649]">
                {String(subtitle).replace(/\bInvented\s+/gi, "")}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="p-1.5 rounded-[6px] bg-white/80 hover:bg-white border border-[#648A75]/30 text-[#0C2230] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-[#F2F7F4]">
          {children}
        </div>
      </aside>
    </div>
  );
}
