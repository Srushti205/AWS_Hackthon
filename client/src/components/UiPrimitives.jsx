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
    <section className={`bg-white border border-[#0C2230]/12 rounded-[12px] ${padding} ${className}`}>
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
    "inline-flex items-center justify-center gap-2 font-medium rounded-[8px] transition-colors focus:outline-none focus:ring-2 focus:ring-[#173C48]/35 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer";
  const sizes = {
    sm: "px-3 py-1.5 text-xs",
    md: "px-4 py-2 text-sm",
  };
  const variants = {
    primary: "bg-[#0C2230] text-white hover:bg-[#173C48]",
    gold: "bg-[#B89560] text-[#0C2230] font-semibold hover:bg-[#a6834e]",
    secondary: "bg-white text-[#0C2230] border border-[#0C2230]/18 hover:bg-[#F4F1E9]",
    danger: "bg-[#B76D59] text-white hover:bg-[#a15a47]",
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
  ok: { bg: "bg-[#648A75]/15 text-[#2F5740] border-[#648A75]/35", label: "No Shortage" },
  success: { bg: "bg-[#648A75]/15 text-[#2F5740] border-[#648A75]/35", label: "Ready" },
  warning: { bg: "bg-[#C49A5A]/18 text-[#7C5A21] border-[#C49A5A]/45", label: "Constrained" },
  critical: { bg: "bg-[#B76D59]/18 text-[#7F3926] border-[#B76D59]/45", label: "Critical Risk" },
  danger: { bg: "bg-[#B76D59]/18 text-[#7F3926] border-[#B76D59]/45", label: "Critical" },
  info: { bg: "bg-[#173C48]/10 text-[#173C48] border-[#173C48]/25", label: "Active" },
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

export function MetricCard({ label, unit, value, subtext, tone = "default", tooltip }) {
  const accent =
    tone === "danger"
      ? "text-[#B76D59]"
      : tone === "warning"
      ? "text-[#8F6729]"
      : tone === "success"
      ? "text-[#4D725D]"
      : "text-[#0C2230]";

  return (
    <div
      title={tooltip}
      className="bg-white border border-[#0C2230]/12 rounded-[12px] p-4 flex flex-col justify-between"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-[#173C48]/80">{label}</span>
        {unit ? <span className="text-[11px] text-[#173C48]/65">{unit}</span> : null}
      </div>
      <div className={`mt-2 text-2xl font-bold tracking-tight tabular-nums ${accent}`}>
        {value}
      </div>
      {subtext ? <div className="mt-1 text-xs text-[#173C48]/70 tabular-nums">{subtext}</div> : null}
    </div>
  );
}

export const KpiCard = MetricCard;

export function StateNotice({ type = "info", title, message, action }) {
  const styles = {
    loading: "bg-white border-[#0C2230]/15 text-[#0C2230]",
    empty: "bg-white border-[#0C2230]/15 text-[#0C2230]",
    error: "bg-[#B76D59]/10 border-[#B76D59]/35 text-[#7F3926]",
    success: "bg-[#648A75]/10 border-[#648A75]/35 text-[#2F5740]",
    info: "bg-[#173C48]/8 border-[#173C48]/25 text-[#0C2230]",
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
          <h1 className="text-[26px] leading-tight font-bold tracking-tight text-[#0C2230]">
            {title}
          </h1>
          {badge}
        </div>
        {description ? <p className="mt-1 text-sm text-[#173C48]/80">{description}</p> : null}
      </div>
      {right ? <div className="flex flex-wrap items-center gap-2.5">{right}</div> : null}
    </header>
  );
}
