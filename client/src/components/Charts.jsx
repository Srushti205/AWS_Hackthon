import { fmtNum } from "./UiPrimitives";

export function GroupedBarChart({
  data = [],
  labelKey = "label",
  series = [],
  unit = "MT",
  height = 210,
}) {
  if (!data.length || !series.length) {
    return <div className="text-xs text-[#5B6D68] py-8 text-center">No chart data available.</div>;
  }

  const maxVal = Math.max(
    1,
    ...data.flatMap((row) => series.map((s) => Number(row[s.key] || 0)))
  );
  const padLeft = 48;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 34;
  const width = Math.max(360, data.length * 76 + padLeft + padRight);
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const groupW = plotW / data.length;
  const barW = Math.min(18, (groupW - 16) / series.length);

  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-[11px] font-medium text-[#173C48]/75">Units: {unit}</span>
        <div className="flex flex-wrap items-center gap-3">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5 text-xs text-[#0C2230]">
              <span className="w-2.5 h-2.5 rounded-[2px]" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[340px] h-auto" role="img" aria-label={`Grouped bar chart in ${unit}`}>
          {ticks.map((t) => {
            const y = padTop + plotH * (1 - t);
            return (
              <g key={t}>
                <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#DCE5E2" strokeWidth="1" />
                <text
                  x={padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="10"
                  fill="#5B6D68"
                  className="tabular-nums"
                >
                  {fmtNum(maxVal * t, maxVal < 10 ? 1 : 0)}
                </text>
              </g>
            );
          })}

          {data.map((row, idx) => {
            const gx = padLeft + idx * groupW + (groupW - barW * series.length - (series.length - 1) * 3) / 2;
            const label = String(row[labelKey] || "");
            return (
              <g key={label + idx}>
                {series.map((s, sIdx) => {
                  const val = Number(row[s.key] || 0);
                  const h = (val / maxVal) * plotH;
                  const x = gx + sIdx * (barW + 3);
                  const y = padTop + plotH - h;
                  return (
                    <rect
                      key={s.key}
                      x={x}
                      y={y}
                      width={barW}
                      height={Math.max(0, h)}
                      rx="2"
                      fill={s.color}
                    >
                      <title>{`${label} — ${s.label}: ${fmtNum(val, 2)} ${unit}`}</title>
                    </rect>
                  );
                })}
                <text
                  x={padLeft + idx * groupW + groupW / 2}
                  y={height - 12}
                  textAnchor="middle"
                  fontSize="10.5"
                  fill="#0C2230"
                >
                  {label.length > 22 ? `${label.slice(0, 20)}…` : label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function SimpleBarChart({
  data = [],
  labelKey = "label",
  valueKey = "value",
  unit = "",
  color = "#1B433B",
  height = 200,
}) {
  if (!data.length) {
    return <div className="text-xs text-[#5B6D68] py-8 text-center">No chart data available.</div>;
  }

  const maxVal = Math.max(1, ...data.map((d) => Number(d[valueKey] || 0)));
  const padLeft = 46;
  const padRight = 12;
  const padTop = 12;
  const padBottom = 34;
  const width = Math.max(320, data.length * 64 + padLeft + padRight);
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const slotW = plotW / data.length;
  const barW = Math.min(32, slotW * 0.56);
  const ticks = [0, 0.33, 0.67, 1];

  return (
    <div className="w-full">
      {unit ? <div className="text-[11px] font-medium text-[#5B6D68] mb-2">Units: {unit}</div> : null}
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[300px] h-auto" role="img" aria-label={`Bar chart in ${unit}`}>
          {ticks.map((t) => {
            const y = padTop + plotH * (1 - t);
            return (
              <g key={t}>
                <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#DCE5E2" strokeWidth="1" />
                <text x={padLeft - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#5B6D68" className="tabular-nums">
                  {fmtNum(maxVal * t, maxVal < 10 ? 1 : 0)}
                </text>
              </g>
            );
          })}
          {data.map((d, idx) => {
            const val = Number(d[valueKey] || 0);
            const h = (val / maxVal) * plotH;
            const x = padLeft + idx * slotW + (slotW - barW) / 2;
            const y = padTop + plotH - h;
            const label = String(d[labelKey] || "");
            return (
              <g key={label + idx}>
                <rect x={x} y={y} width={barW} height={Math.max(0, h)} rx="3" fill={d.color || color}>
                  <title>{`${label}: ${fmtNum(val, 1)} ${unit}`}</title>
                </rect>
                <text
                  x={padLeft + idx * slotW + slotW / 2}
                  y={height - 12}
                  textAnchor="middle"
                  fontSize="10.5"
                  fill="#1F302C"
                >
                  {label.length > 10 ? `${label.slice(0, 9)}…` : label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

const ACCESS_COLORS = {
  road: "#1B433B",
  track: "#3E6F64",
  walk_in: "#C18B52",
};

const ACCESS_LABELS = {
  road: "Road",
  track: "Track",
  walk_in: "Walk-in",
};

export function AccessDonutChart({ items = [] }) {
  const total = items.reduce((acc, i) => acc + Number(i.count || 0), 0);
  if (!total) {
    return <div className="text-xs text-[#5B6D68] py-8 text-center">No access data.</div>;
  }

  const size = 148;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 50;
  const circumference = 2 * Math.PI * radius;

  let offset = 0;
  const arcs = items.map((item) => {
    const frac = Number(item.count || 0) / total;
    const len = frac * circumference;
    const arc = {
      ...item,
      color: ACCESS_COLORS[item.access_class] || "#9BBDB3",
      label: ACCESS_LABELS[item.access_class] || item.access_class,
      dasharray: `${len} ${circumference - len}`,
      dashoffset: -offset,
    };
    offset += len;
    return arc;
  });

  return (
    <div className="flex flex-col sm:flex-row items-center gap-4">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" role="img" aria-label="Access class mix">
        <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#DCE5E2" strokeWidth="20" />
        {arcs.map((a) => (
          <circle
            key={a.access_class}
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke={a.color}
            strokeWidth="20"
            strokeDasharray={a.dasharray}
            strokeDashoffset={a.dashoffset}
            transform={`rotate(-90 ${cx} ${cy})`}
          >
            <title>{`${a.label}: ${a.count} centres (${a.pct}%)`}</title>
          </circle>
        ))}
        <text x={cx} y={cy - 2} textAnchor="middle" fontSize="18" fontWeight="700" fill="#1B433B" className="tabular-nums">
          {total}
        </text>
        <text x={cx} y={cy + 14} textAnchor="middle" fontSize="10" fill="#5B6D68">
          centres
        </text>
      </svg>

      <div className="flex-1 w-full space-y-2">
        {arcs.map((a) => (
          <div key={a.access_class} className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-2 text-[#1F302C]">
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: a.color }} />
              {a.label}
            </span>
            <span className="font-medium text-[#1B433B] tabular-nums">
              {a.count} ({a.pct}%)
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function StackedCostChart({ rows = [], segments = [] }) {
  if (!rows.length || !segments.length) {
    return <div className="text-xs text-[#5B6D68] py-6 text-center">No cost breakdown data.</div>;
  }
  const maxTotal = Math.max(
    1,
    ...rows.map((r) => segments.reduce((sum, s) => sum + Number(r[s.key] || 0), 0))
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-[11px] font-medium text-[#5B6D68]">Units: cost units</span>
        <div className="flex flex-wrap items-center gap-3">
          {segments.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5 text-[#1F302C]">
              <span className="w-2.5 h-2.5 rounded-[2px]" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      </div>
      <div className="space-y-2.5">
        {rows.map((r) => {
          const total = segments.reduce((sum, s) => sum + Number(r[s.key] || 0), 0);
          return (
            <div key={r.label} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#1B433B] truncate">{r.label}</span>
                <span className="text-[#5B6D68] tabular-nums">{fmtNum(total, 0)} cost units</span>
              </div>
              <div className="h-4 w-full rounded-[4px] bg-[#F4F7F6] border border-[#DCE5E2] overflow-hidden flex">
                {segments.map((s) => {
                  const val = Number(r[s.key] || 0);
                  const pct = (val / maxTotal) * 100;
                  if (pct <= 0) return null;
                  return (
                    <div
                      key={s.key}
                      style={{ width: `${pct}%`, backgroundColor: s.color }}
                      title={`${r.label} — ${s.label}: ${fmtNum(val, 0)} cost units`}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
