import { useRef, useState, type CSSProperties } from "react";

// Interactive multi-series time chart (hand-rolled inline SVG — CSP blocks chart CDNs).
// Shared by the Beacon Service Health dashboard and the Pulsar monitor dashboard.

const VBW = 1000;
const VBH = 220;
const PAD_T = 14;
const PAD_B = 10;

export interface ChartLine {
  key: string;
  label: string;
  color: string;
  values: number[];
  fill?: boolean;
  dashed?: boolean;
}

function fmtClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmtDate(ts: number): string {
  const d = new Date(ts);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

// Up to `count` evenly spaced ticks across the sample indices, with edge ticks anchored
// inside the plot so their labels don't overflow. The date is shown on the first tick and
// whenever the day changes from the previous tick.
function buildTicks(times: number[], count = 5) {
  const n = times.length;
  if (n === 0) return [];
  const ticks = Math.min(count, n);
  const out: Array<{ i: number; left: string; transform: string; time: string; date: string | null }> = [];
  let prevDay = "";
  for (let t = 0; t < ticks; t++) {
    const ratio = ticks === 1 ? 0 : t / (ticks - 1);
    const i = Math.round(ratio * (n - 1));
    const ts = times[i];
    const day = fmtDate(ts);
    const showDate = t === 0 || day !== prevDay;
    prevDay = day;
    out.push({
      i,
      left: `${ratio * 100}%`,
      transform: ratio === 0 ? "translateX(0)" : ratio === 1 ? "translateX(-100%)" : "translateX(-50%)",
      time: fmtClock(ts),
      date: showDate ? day : null
    });
  }
  return out;
}

// Smoothed path via quadratic midpoints, so the line curves without overshooting the data.
function buildSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (!points.length) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y} L ${VBW} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const c = points[i];
    const n = points[i + 1];
    const mx = (c.x + n.x) / 2;
    const my = (c.y + n.y) / 2;
    d += ` Q ${c.x} ${c.y} ${mx} ${my}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

export function TimeChart({
  lines,
  times,
  format,
  gradId
}: {
  lines: ChartLine[];
  times: number[];
  format: (v: number) => string;
  gradId: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const n = times.length;
  const max = Math.max(1, ...lines.flatMap((l) => l.values));
  const gridY = [0.25, 0.5, 0.75];

  const xAt = (i: number) => (n <= 1 ? 0 : (i / (n - 1)) * VBW);
  const yAt = (v: number) => VBH - PAD_B - (v / max) * (VBH - PAD_T - PAD_B);

  const onMove = (e: React.MouseEvent) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || n === 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    setHover(Math.round(ratio * (n - 1)));
  };

  const hoverRatio = hover != null && n > 1 ? hover / (n - 1) : 0;
  const ticks = buildTicks(times);

  // Anchor the tooltip to the nearest chart edge near the sides so it never
  // overflows (and gets clipped) when hovering the first/last runs.
  const tipStyle: CSSProperties =
    hoverRatio < 0.15
      ? { left: 0, transform: "translateX(0)" }
      : hoverRatio > 0.85
        ? { left: "100%", transform: "translateX(-100%)" }
        : { left: `${hoverRatio * 100}%`, transform: "translateX(-50%)" };

  return (
    <div className="bd-chart" ref={wrapRef} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${VBW} ${VBH}`} preserveAspectRatio="none" className="bd-chart-svg" role="img">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop
              offset="0%"
              stopColor={lines.find((l) => l.fill)?.color || lines[0]?.color || "#4d9eff"}
              stopOpacity="0.32"
            />
            <stop
              offset="100%"
              stopColor={lines.find((l) => l.fill)?.color || lines[0]?.color || "#4d9eff"}
              stopOpacity="0"
            />
          </linearGradient>
        </defs>
        {gridY.map((g) => (
          <line
            key={g}
            x1="0"
            x2={VBW}
            y1={PAD_T + g * (VBH - PAD_T - PAD_B)}
            y2={PAD_T + g * (VBH - PAD_T - PAD_B)}
            className="bd-chart-grid"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {lines.map((line) => {
          const pts = line.values.map((v, i) => ({ x: xAt(i), y: yAt(v) }));
          const path = buildSmoothPath(pts);
          const area =
            line.fill && pts.length ? `${path} L ${pts[pts.length - 1].x} ${VBH} L ${pts[0].x} ${VBH} Z` : "";
          return (
            <g key={line.key}>
              {area && <path d={area} fill={`url(#${gradId})`} />}
              {path && (
                <path
                  d={path}
                  fill="none"
                  stroke={line.color}
                  strokeWidth={line.fill ? 2 : 1.6}
                  strokeDasharray={line.dashed ? "5 4" : undefined}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </g>
          );
        })}
        {hover != null && (
          <line
            x1={xAt(hover)}
            x2={xAt(hover)}
            y1="0"
            y2={VBH}
            className="bd-chart-cross"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {hover != null &&
          lines.map((line) => (
            <circle
              key={`h-${line.key}`}
              cx={xAt(hover)}
              cy={yAt(line.values[hover] ?? 0)}
              r="3.2"
              fill={line.color}
              vectorEffect="non-scaling-stroke"
            />
          ))}
      </svg>
      {hover != null && times[hover] != null && (
        <div className="bd-tip" style={tipStyle}>
          <div className="bd-tip-time">{fmtClock(times[hover])}</div>
          {lines.map((line) => (
            <div className="bd-tip-row" key={line.key}>
              <span className="bd-tip-dot" style={{ background: line.color }} />
              <span className="bd-tip-label">{line.label}</span>
              <span className="bd-tip-val">{format(line.values[hover] ?? 0)}</span>
            </div>
          ))}
        </div>
      )}
      {ticks.length > 0 && (
        <div className="bd-chart-axis">
          {ticks.map((tick) => (
            <span
              key={tick.i}
              className="bd-axis-tick"
              style={{ left: tick.left, transform: tick.transform }}
            >
              <span className="bd-axis-time">{tick.time}</span>
              {tick.date && <span className="bd-axis-date">{tick.date}</span>}
            </span>
          ))}
        </div>
      )}
      <div className="bd-chart-legend">
        {lines.map((line) => (
          <span key={line.key} className="bd-legend-chip">
            <span className="bd-legend-dot" style={{ background: line.color }} />
            {line.label}
          </span>
        ))}
      </div>
    </div>
  );
}
