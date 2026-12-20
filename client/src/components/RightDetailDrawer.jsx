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
      <aside className="w-full max-w-[440px] h-full bg-white border-l border-[#0C2230]/15 shadow-2xl flex flex-col">
        <div className="px-5 py-4 bg-[#0C2230] text-white flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-[Manrope] text-base font-bold truncate">{title}</h2>
              {badge}
            </div>
            {subtitle ? <p className="mt-0.5 text-xs text-[#B89560]">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="p-1.5 rounded-[6px] bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-[#F4F1E9]/45">
          {children}
        </div>
      </aside>
    </div>
  );
}
