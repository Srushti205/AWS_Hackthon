export function fmtNum(val, decimals = 0) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  return Number(val).toLocaleString("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function fmtCost(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  return `${fmtNum(val, 0)} cost units`;
}

export function fmtCompactCost(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  const num = Number(val);
  if (Math.abs(num) >= 1e6) return `${(num / 1e6).toFixed(2)}M`;
  if (Math.abs(num) >= 1e3) return `${(num / 1e3).toFixed(1)}K`;
  return fmtNum(num, 1);
}

export function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function Card({ children, className = "", padding = "p-5" }) {
  return (
    <section className={`bg-white border border-[#DCE5E2] rounded-[12px] ${padding} ${className}`}>
      {children}
    </section>
  );
}

export function Button({
  children,
  variant = "primary",
  size = "md",
  disabled = false,
  type = "button",
  className = "",
  ...rest
}) {
  const base =
    "inline-flex items-center justify-center gap-2 font-medium rounded-[8px] transition-colors focus:outline-none focus:ring-2 focus:ring-[#2E6659]/40 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer";
  const sizes = {
    sm: "px-3 py-1.5 text-xs",
    md: "px-4 py-2 text-sm",
  };
  const variants = {
    primary: "bg-[#1B433B] text-white hover:bg-[#14332D]",
    secondary: "bg-white text-[#1F302C] border border-[#DCE5E2] hover:bg-[#F4F7F6]",
    danger: "bg-[#B54747] text-white hover:bg-[#993a3a]",
  };
  return (
    <button
      type={type}
      disabled={disabled}
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

const BADGE_STYLES = {
  ok: { bg: "bg-[#287A58]/10 text-[#287A58] border-[#287A58]/25", label: "OK" },
  success: { bg: "bg-[#287A58]/10 text-[#287A58] border-[#287A58]/25", label: "Ready" },
  warning: { bg: "bg-[#C18B52]/12 text-[#8F5F2B] border-[#C18B52]/30", label: "Warning" },
  critical: { bg: "bg-[#B54747]/10 text-[#B54747] border-[#B54747]/25", label: "Critical" },
  danger: { bg: "bg-[#B54747]/10 text-[#B54747] border-[#B54747]/25", label: "Shortage" },
  info: { bg: "bg-[#2E6659]/10 text-[#1B433B] border-[#2E6659]/25", label: "Active" },
};

export function StatusBadge({ tone = "info", label }) {
  const style = BADGE_STYLES[tone] || BADGE_STYLES.info;
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-[6px] border text-xs font-medium whitespace-nowrap ${style.bg}`}
    >
      {label ?? style.label}
    </span>
  );
}

export function KpiCard({ label, unit, value, subtext, tone = "default" }) {
  const accent =
    tone === "danger"
      ? "text-[#B54747]"
      : tone === "warning"
      ? "text-[#8F5F2B]"
      : tone === "success"
      ? "text-[#287A58]"
      : "text-[#1B433B]";

  return (
    <div className="bg-white border border-[#DCE5E2] rounded-[12px] p-4 flex flex-col justify-between">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-[#5B6D68]">{label}</span>
        {unit ? <span className="text-[11px] text-[#5B6D68]">{unit}</span> : null}
      </div>
      <div className={`mt-2 text-2xl font-bold tracking-tight tabular-nums ${accent}`}>
        {value}
      </div>
      {subtext ? <div className="mt-1 text-xs text-[#5B6D68] tabular-nums">{subtext}</div> : null}
    </div>
  );
}

export function StateNotice({ type = "info", title, message, action }) {
  const styles = {
    loading: "bg-white border-[#DCE5E2] text-[#1F302C]",
    empty: "bg-white border-[#DCE5E2] text-[#1F302C]",
    error: "bg-[#B54747]/5 border-[#B54747]/30 text-[#B54747]",
    success: "bg-[#287A58]/5 border-[#287A58]/30 text-[#287A58]",
    info: "bg-[#2E6659]/5 border-[#2E6659]/25 text-[#1B433B]",
  };
  return (
    <div className={`border rounded-[12px] p-4 flex flex-wrap items-center justify-between gap-3 ${styles[type] || styles.info}`}>
      <div>
        {title ? <div className="text-sm font-semibold">{title}</div> : null}
        {message ? <div className="text-xs mt-0.5 opacity-90">{message}</div> : null}
      </div>
      {action ? <div>{action}</div> : null}
    </div>
  );
}

export function PageHeader({ title, description, badge, right }) {
  return (
    <header className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
      <div>
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[28px] leading-tight font-bold tracking-tight text-[#1B433B]">
            {title}
          </h1>
          {badge}
        </div>
        {description ? <p className="mt-1 text-sm text-[#5B6D68]">{description}</p> : null}
      </div>
      {right ? <div className="flex flex-wrap items-center gap-2.5">{right}</div> : null}
    </header>
  );
}
