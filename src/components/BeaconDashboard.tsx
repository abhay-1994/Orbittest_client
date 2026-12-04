import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  Bell,
  Check,
  ChevronDown,
  Database,
  FileWarning,
  Flag,
  Gauge,
  Globe,
  Hexagon,
  KeyRound,
  Layers,
  Network,
  Search,
  ShieldAlert,
  ShieldCheck,
  Timer,
  TrendingUp,
  Wifi,
  X,
  Zap
} from "lucide-react";
import type { BeaconLifetime, BeaconRow } from "../vite-env";
import {
  classifyThirdParty,
  compressionAudit,
  computeMetrics,
  contentTypeBreakdown,
  entityGroups,
  groupedErrors,
  heaviest,
  recentFailures,
  rowInScope,
  secretFindings,
  slowest,
  summarizeLifetime,
  type BeaconMetrics,
  type CompressionAudit,
  type ContentTypeDatum,
  type EndpointStat,
  type EntityGroup,
  type ErrorGroup,
  type HostStat,
  type MetricsSummary,
  type SecretReport,
  type StatusClass,
  type ThirdPartyReport
} from "../lib/beacon-metrics";
import { TimeChart, type ChartLine } from "./TimeChart";

type ScopeMode = "domain" | "host";

type Props = {
  rows: BeaconRow[];
  running: boolean;
  /** Session-wide aggregates from the main process (survive ring-buffer eviction). */
  lifetime?: BeaconLifetime;
  /** Open one captured exchange's detail (jumps back to the Traffic view). */
  onInspect?: (id: string) => void;
  /** Filter the Traffic view to a host (drill-down). */
  onFilterHost?: (host: string) => void;
};

const STATUS_COLOR: Record<StatusClass, string> = {
  "2xx": "#22c55e",
  "3xx": "#4d9eff",
  "4xx": "#fbbf24",
  "5xx": "#f87171",
  err: "#c084fc"
};

const WINDOWS: Array<{ label: string; ms: number }> = [
  { label: "1m", ms: 60_000 },
  { label: "5m", ms: 5 * 60_000 },
  { label: "15m", ms: 15 * 60_000 },
  { label: "All", ms: 0 }
];
const APDEX_TS = [100, 300, 500, 1000, 2000];

type SortKey = "count" | "errorRate" | "avg" | "p95" | "bytes";

// ---------- formatting ----------

function fmtCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(n);
}

function fmtMs(ms: number): string {
  if (!ms) return "0 ms";
  if (ms < 1) return "<1 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function fmtRate(rpm: number): string {
  if (rpm >= 1000) return `${(rpm / 1000).toFixed(1)}k`;
  if (rpm >= 100) return String(Math.round(rpm));
  if (rpm >= 10) return rpm.toFixed(1);
  return rpm.toFixed(2);
}

function fmtPct(frac: number): string {
  const pct = frac * 100;
  if (pct === 0) return "0%";
  if (pct < 0.1) return "<0.1%";
  if (pct < 10) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}

function fmtBytes(n: number): string {
  if (!n) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function apdexTone(score: number): string {
  if (score >= 0.94) return "good";
  if (score >= 0.85) return "ok";
  if (score >= 0.7) return "warn";
  return "bad";
}

function errorTone(rate: number): string {
  if (rate === 0) return "good";
  if (rate < 0.02) return "ok";
  if (rate < 0.1) return "warn";
  return "bad";
}

function statusTone(row: BeaconRow): string {
  if (row.error || !row.status) return "err";
  if (row.status >= 500) return "err";
  if (row.status >= 400) return "warn";
  return "ok";
}

function methodClass(method: string): string {
  return (
    { GET: "get", POST: "post", PUT: "put", PATCH: "patch", DELETE: "delete" }[method.toUpperCase()] ||
    "other"
  );
}

// ---------- status donut ----------

function StatusDonut({ status, total }: { status: BeaconMetrics["status"]; total: number }) {
  const R = 52;
  const C = 2 * Math.PI * R;
  // Each segment starts where the previous one ended: offset = sum of the earlier dash lengths.
  const fracs = status.map((s) => (total ? s.count / total : 0));
  const segments = status.map((s, i) => {
    const frac = fracs[i];
    const offset = fracs.slice(0, i).reduce((sum, f) => sum + f * C, 0);
    return { ...s, frac, dash: frac * C, offset };
  });
  return (
    <div className="bd-donut-wrap">
      <svg viewBox="0 0 140 140" className="bd-donut" role="img">
        <circle cx="70" cy="70" r={R} className="bd-donut-track" />
        {segments.map((s) => (
          <circle
            key={s.key}
            cx="70"
            cy="70"
            r={R}
            fill="none"
            stroke={STATUS_COLOR[s.key]}
            strokeWidth="14"
            strokeDasharray={`${s.dash} ${C - s.dash}`}
            strokeDashoffset={-s.offset}
            transform="rotate(-90 70 70)"
            strokeLinecap="butt"
          />
        ))}
        <text x="70" y="64" className="bd-donut-num">
          {fmtCount(total)}
        </text>
        <text x="70" y="82" className="bd-donut-cap">
          requests
        </text>
      </svg>
      <ul className="bd-legend">
        {status.map((s) => (
          <li key={s.key}>
            <span className="bd-legend-dot" style={{ background: STATUS_COLOR[s.key] }} />
            <span className="bd-legend-label">{s.label}</span>
            <span className="bd-legend-val">{fmtCount(s.count)}</span>
            <span className="bd-legend-pct">{fmtPct(total ? s.count / total : 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- latency histogram ----------

function Histogram({ bins }: { bins: BeaconMetrics["histogram"] }) {
  const max = Math.max(1, ...bins.map((b) => b.count));
  return (
    <div className="bd-hist">
      {bins.map((b) => (
        <div className="bd-hist-col" key={b.label} title={`${b.label}: ${b.count}`}>
          <div className="bd-hist-bar-track">
            <div
              className="bd-hist-bar"
              style={{ height: `${b.count ? Math.max(3, (b.count / max) * 100) : 0}%` }}
            />
          </div>
          <span className="bd-hist-count">{b.count || ""}</span>
          <span className="bd-hist-label">{b.label}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- orbit service map ----------

function hostHealth(rate: number): string {
  if (rate < 0.05) return "#22c55e";
  if (rate < 0.2) return "#fbbf24";
  return "#f87171";
}

function OrbitMap({ hosts, onPick }: { hosts: HostStat[]; onPick?: (host: string) => void }) {
  const top = hosts.slice(0, 12);
  const cx = 270;
  const cy = 190;
  const ring = 138;
  const maxCount = Math.max(1, ...top.map((h) => h.count));
  const nodes = top.map((h, i) => {
    const angle = (-90 + (i * 360) / top.length) * (Math.PI / 180);
    const x = cx + ring * Math.cos(angle);
    const y = cy + ring * Math.sin(angle);
    const r = 8 + 16 * Math.sqrt(h.count / maxCount);
    const width = 1 + 5 * (h.count / maxCount);
    return { ...h, x, y, r, width, color: hostHealth(h.errorRate) };
  });
  return (
    <div className="bd-orbit-wrap">
      <svg viewBox="0 0 540 380" className="bd-orbit" role="img">
        <circle cx={cx} cy={cy} r={ring} className="bd-orbit-ring" />
        <circle cx={cx} cy={cy} r={ring * 0.62} className="bd-orbit-ring faint" />
        {nodes.map((nNode) => (
          <line
            key={`e-${nNode.host}`}
            x1={cx}
            y1={cy}
            x2={nNode.x}
            y2={nNode.y}
            stroke={nNode.color}
            strokeOpacity="0.32"
            strokeWidth={nNode.width}
          />
        ))}
        <circle cx={cx} cy={cy} r="26" className="bd-orbit-hub" />
        <circle cx={cx} cy={cy} r="26" className="bd-orbit-hub-ring" />
        <text x={cx} y={cy - 1} className="bd-orbit-hub-label">
          THIS
        </text>
        <text x={cx} y={cy + 11} className="bd-orbit-hub-label">
          DEVICE
        </text>
        {nodes.map((nNode) => {
          const labelRight = nNode.x >= cx;
          return (
            <g
              key={`n-${nNode.host}`}
              className={onPick ? "bd-orbit-node" : ""}
              onClick={() => onPick?.(nNode.host)}
            >
              <circle
                cx={nNode.x}
                cy={nNode.y}
                r={nNode.r}
                fill={nNode.color}
                fillOpacity="0.16"
                stroke={nNode.color}
                strokeWidth="1.5"
              />
              <circle cx={nNode.x} cy={nNode.y} r={Math.max(2.5, nNode.r * 0.28)} fill={nNode.color} />
              <text
                x={labelRight ? nNode.x + nNode.r + 6 : nNode.x - nNode.r - 6}
                y={nNode.y + 3.5}
                className="bd-orbit-label"
                textAnchor={labelRight ? "start" : "end"}
              >
                {nNode.host.length > 22 ? `${nNode.host.slice(0, 21)}…` : nNode.host}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ---------- stat card ----------

function StatCard({
  icon,
  label,
  value,
  sub,
  tone
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className={`bd-stat ${tone ? `tone-${tone}` : ""}`}>
      <div className="bd-stat-top">
        <span className="bd-stat-icon">{icon}</span>
        <span className="bd-stat-label">{label}</span>
      </div>
      <div className="bd-stat-value">{value}</div>
      {sub && <div className="bd-stat-sub">{sub}</div>}
    </div>
  );
}

function DeltaChip({
  label,
  value,
  format,
  goodWhenNegative
}: {
  label: string;
  value: number;
  format: (v: number) => string;
  goodWhenNegative: boolean;
}) {
  const flat = Math.abs(value) < 1e-9;
  const good = goodWhenNegative ? value < 0 : value > 0;
  const tone = flat ? "flat" : good ? "good" : "bad";
  const arrow = flat ? "·" : value > 0 ? "▲" : "▼";
  return (
    <span className={`bd-delta ${tone}`}>
      {label} {arrow} {format(value)}
    </span>
  );
}

function Panel({
  title,
  hint,
  span,
  children
}: {
  title: React.ReactNode;
  hint?: React.ReactNode;
  span?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className={`bd-panel ${span ? "span2" : ""}`}>
      <div className="bd-panel-head">
        <h3>{title}</h3>
        {hint && <span className="bd-panel-hint">{hint}</span>}
      </div>
      <div className="bd-panel-body">{children}</div>
    </section>
  );
}

// ---------- request list (slowest / errors) ----------

function RequestList({
  rows,
  kind,
  onInspect
}: {
  rows: BeaconRow[];
  kind: "slow" | "error";
  onInspect?: (id: string) => void;
}) {
  if (!rows.length) {
    return (
      <p className="bd-muted">
        {kind === "error" ? "No failed requests in this window. 🎉" : "No transactions yet."}
      </p>
    );
  }
  return (
    <div className="bd-reqlist">
      {rows.map((r) => (
        <button key={r.id} className="bd-req" onClick={() => onInspect?.(r.id)} title="Open in Traffic">
          <span className={`bd-ep-m ${methodClass(r.method)}`}>{r.method}</span>
          <span className="bd-req-url">
            <span className="bd-req-host">{r.host}</span>
            <span className="bd-req-path">{r.path || "/"}</span>
          </span>
          <span className={`bd-req-status ${statusTone(r)}`}>{r.error ? "ERR" : r.status}</span>
          <span className="bd-req-dur">{fmtMs(r.durationMs)}</span>
        </button>
      ))}
    </div>
  );
}

// ---------- top hosts bars ----------

function HostBars({ hosts, onPick }: { hosts: HostStat[]; onPick?: (host: string) => void }) {
  const top = hosts.slice(0, 7);
  const max = Math.max(1, ...top.map((h) => h.count));
  return (
    <div className="bd-hostbars">
      {top.map((h) => (
        <button
          className="bd-hostbar"
          key={h.host}
          onClick={() => onPick?.(h.host)}
          title="Filter Traffic to this host"
        >
          <span className="bd-hostbar-name">{h.host}</span>
          <span className="bd-hostbar-track">
            <span
              className="bd-hostbar-fill"
              style={{ width: `${(h.count / max) * 100}%`, background: hostHealth(h.errorRate) }}
            />
          </span>
          <span className="bd-hostbar-val">{fmtCount(h.count)}</span>
        </button>
      ))}
    </div>
  );
}

// ---------- endpoints table (sortable) ----------

function SortHeader({
  k,
  label,
  sort,
  onSort
}: {
  k: SortKey;
  label: string;
  sort: SortKey;
  onSort: (k: SortKey) => void;
}) {
  return (
    <button className={`bd-th num ${sort === k ? "on" : ""}`} onClick={() => onSort(k)}>
      {label}
      <ArrowUpDown size={10} />
    </button>
  );
}

function EndpointTable({
  endpoints,
  onPick
}: {
  endpoints: EndpointStat[];
  onPick?: (host: string) => void;
}) {
  const [sort, setSort] = useState<SortKey>("count");
  const sorted = useMemo(() => {
    const copy = endpoints.slice();
    copy.sort((a, b) => (b[sort] as number) - (a[sort] as number) || b.count - a.count);
    return copy.slice(0, 14);
  }, [endpoints, sort]);
  const maxCount = Math.max(1, ...sorted.map((e) => e.count));

  return (
    <div className="bd-table">
      <div className="bd-table-head">
        <span>Endpoint</span>
        <SortHeader k="count" label="Calls" sort={sort} onSort={setSort} />
        <SortHeader k="errorRate" label="Errors" sort={sort} onSort={setSort} />
        <SortHeader k="avg" label="Avg" sort={sort} onSort={setSort} />
        <SortHeader k="p95" label="p95" sort={sort} onSort={setSort} />
        <SortHeader k="bytes" label="Data" sort={sort} onSort={setSort} />
      </div>
      {sorted.map((e) => (
        <div
          className="bd-table-row"
          key={e.key}
          onClick={() => onPick?.(e.host)}
          title="Filter Traffic to this host"
        >
          <span className="bd-ep">
            <span className={`bd-ep-m ${methodClass(e.method)}`}>{e.method}</span>
            <span className="bd-ep-host">{e.host}</span>
            <span className="bd-ep-path" title={e.path}>
              {e.path}
            </span>
          </span>
          <span className="num bd-ep-calls">
            <span className="bd-ep-bar" style={{ width: `${(e.count / maxCount) * 100}%` }} />
            <em>{fmtCount(e.count)}</em>
          </span>
          <span className={`num ${e.errorRate > 0 ? "bd-bad" : "bd-dim"}`}>
            {e.errorRate > 0 ? fmtPct(e.errorRate) : "—"}
          </span>
          <span className="num">{fmtMs(e.avg)}</span>
          <span className="num">{fmtMs(e.p95)}</span>
          <span className="num bd-dim">{fmtBytes(e.bytes)}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- a small clickable request row reused by several panels ----------

function ReqRow({
  r,
  onInspect,
  trailing
}: {
  r: BeaconRow;
  onInspect?: (id: string) => void;
  trailing: React.ReactNode;
}) {
  return (
    <button className="bd-req" onClick={() => onInspect?.(r.id)} title="Open in Traffic">
      <span className={`bd-ep-m ${methodClass(r.method)}`}>{r.method}</span>
      <span className="bd-req-url">
        <span className="bd-req-host">{r.host}</span>
        <span className="bd-req-path">{r.path || "/"}</span>
      </span>
      {trailing}
    </button>
  );
}

// ---------- exposed secrets ----------

function ExposedSecrets({ report, onInspect }: { report: SecretReport; onInspect?: (id: string) => void }) {
  if (!report.affectedCount) {
    return (
      <div className="bd-allclear">
        <ShieldCheck size={16} /> No credentials, tokens or keys detected in captured traffic.
      </div>
    );
  }
  return (
    <div className="bd-secrets">
      <div className="bd-secret-tags">
        {report.groups.map((g) => (
          <span className="bd-secret-tag" key={g.label}>
            <KeyRound size={11} /> {g.label} <em>{g.count}</em>
          </span>
        ))}
      </div>
      <div className="bd-reqlist">
        {report.affected.map((r) => (
          <ReqRow
            key={r.id}
            r={r}
            onInspect={onInspect}
            trailing={
              <span className="bd-req-secret">
                {r.secrets.length} finding{r.secrets.length === 1 ? "" : "s"}
              </span>
            }
          />
        ))}
      </div>
    </div>
  );
}

// ---------- third-party split ----------

function ThirdPartySplit({ report }: { report: ThirdPartyReport }) {
  const total = report.total || 1;
  const firstC = report.total - report.thirdPartyRequests;
  const trackerC = report.trackerRequests;
  const otherC = report.thirdPartyRequests - report.trackerRequests;
  const segs = [
    { key: "first", label: "First-party", count: firstC, color: "#22c55e" },
    { key: "other", label: "Other third-party", count: otherC, color: "#4d9eff" },
    { key: "tracker", label: "Trackers / analytics", count: trackerC, color: "#fbbf24" }
  ].filter((s) => s.count > 0);
  return (
    <div className="bd-tp">
      <div className="bd-tp-bar">
        {segs.map((s) => (
          <span
            key={s.key}
            style={{ width: `${(s.count / total) * 100}%`, background: s.color }}
            title={`${s.label}: ${s.count}`}
          />
        ))}
      </div>
      <ul className="bd-legend">
        {segs.map((s) => (
          <li key={s.key}>
            <span className="bd-legend-dot" style={{ background: s.color }} />
            <span className="bd-legend-label">{s.label}</span>
            <span className="bd-legend-val">{fmtCount(s.count)}</span>
            <span className="bd-legend-pct">{fmtPct(s.count / total)}</span>
          </li>
        ))}
      </ul>
      <p className="bd-tp-note">
        {report.firstParty ? (
          <>
            First party inferred as <strong>{report.firstParty}</strong> ·{" "}
            {fmtPct(report.thirdPartyRequests / total)} of requests went to third parties.
          </>
        ) : (
          "Best-effort split — a proxy sees destinations, not which app made each call."
        )}
      </p>
    </div>
  );
}

// ---------- compression & cache audit ----------

function CompressionAuditPanel({
  audit,
  onInspect
}: {
  audit: CompressionAudit;
  onInspect?: (id: string) => void;
}) {
  if (!audit.uncompressed.length && !audit.uncacheable.length) {
    return (
      <div className="bd-allclear">
        <ShieldCheck size={16} /> No obvious wins — large responses are compressed and assets are cacheable.
      </div>
    );
  }
  return (
    <div className="bd-audit">
      {audit.uncompressed.length > 0 && (
        <div className="bd-audit-group">
          <div className="bd-audit-head">
            <FileWarning size={13} /> Uncompressed text · ~{fmtBytes(audit.uncompressedBytes)} could shrink
          </div>
          {audit.uncompressed.map((f) => (
            <button
              key={`u-${f.id}`}
              className="bd-audit-row"
              onClick={() => onInspect?.(f.id)}
              title="Open in Traffic"
            >
              <span className="bd-audit-path" title={`${f.host}${f.path}`}>
                {f.host}
                {f.path}
              </span>
              <span className="bd-audit-bytes">{fmtBytes(f.bytes)}</span>
            </button>
          ))}
        </div>
      )}
      {audit.uncacheable.length > 0 && (
        <div className="bd-audit-group">
          <div className="bd-audit-head">
            <Database size={13} /> Static assets without cache headers
          </div>
          {audit.uncacheable.map((f) => (
            <button
              key={`c-${f.id}`}
              className="bd-audit-row"
              onClick={() => onInspect?.(f.id)}
              title="Open in Traffic"
            >
              <span className="bd-audit-path" title={`${f.host}${f.path}`}>
                {f.host}
                {f.path}
              </span>
              <span className="bd-audit-bytes">{fmtBytes(f.bytes)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- content types ----------

const FAMILY_COLOR: Record<string, string> = {
  JSON: "#22c55e",
  HTML: "#4d9eff",
  JavaScript: "#fbbf24",
  CSS: "#c084fc",
  Image: "#f472b6",
  Font: "#2dd4bf",
  XML: "#f59e0b",
  Text: "#7c8aa5",
  Other: "#64748b"
};

function ContentTypes({ data }: { data: ContentTypeDatum[] }) {
  const maxBytes = Math.max(1, ...data.map((d) => d.bytes));
  return (
    <div className="bd-ct">
      {data.map((d) => (
        <div className="bd-ct-row" key={d.family}>
          <span className="bd-ct-name">
            <span className="bd-legend-dot" style={{ background: FAMILY_COLOR[d.family] || "#64748b" }} />
            {d.family}
          </span>
          <span className="bd-ct-track">
            <span
              className="bd-ct-fill"
              style={{
                width: `${(d.bytes / maxBytes) * 100}%`,
                background: FAMILY_COLOR[d.family] || "#64748b"
              }}
            />
          </span>
          <span className="bd-ct-bytes">{fmtBytes(d.bytes)}</span>
          <span className="bd-ct-count">{fmtCount(d.count)}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- grouped errors ----------

function GroupedErrorsPanel({
  groups,
  onInspect
}: {
  groups: ErrorGroup[];
  onInspect?: (id: string) => void;
}) {
  if (!groups.length) {
    return (
      <div className="bd-allclear">
        <ShieldCheck size={16} /> No failed requests in this view.
      </div>
    );
  }
  return (
    <div className="bd-reqlist">
      {groups.map((g) => (
        <button
          key={g.key}
          className="bd-req"
          onClick={() => onInspect?.(g.sampleId)}
          title="Open the latest example in Traffic"
        >
          <span className={`bd-req-status ${g.label === "ERR" || g.status >= 500 ? "err" : "warn"}`}>
            {g.label}
          </span>
          <span className="bd-req-url">
            <span className={`bd-ep-m ${methodClass(g.method)}`}>{g.method}</span>
            <span className="bd-req-host">{g.host}</span>
            <span className="bd-req-path">{g.path}</span>
          </span>
          <span className="bd-req-dur">×{fmtCount(g.count)}</span>
        </button>
      ))}
    </div>
  );
}

// ---------- honeycomb health map ----------

function Honeycomb({ hosts, onPick }: { hosts: HostStat[]; onPick?: (host: string) => void }) {
  const cells = hosts.slice(0, 24);
  const size = 30;
  const cols = Math.min(6, Math.max(3, Math.ceil(Math.sqrt(cells.length * 1.4))));
  const w = Math.sqrt(3) * size; // pointy-top hex width
  const vstep = 1.5 * size;
  const positioned = cells.map((h, i) => {
    const rowi = Math.floor(i / cols);
    const col = i % cols;
    const cx = w / 2 + col * w + (rowi % 2) * (w / 2);
    const cy = size + rowi * vstep;
    return { ...h, cx, cy };
  });
  const rows = Math.ceil(cells.length / cols);
  const vbW = cols * w + w / 2 + 4;
  const vbH = (rows - 1) * vstep + 2 * size + 4;
  const hexPoints = (cx: number, cy: number) =>
    Array.from({ length: 6 }, (_, k) => {
      const a = (Math.PI / 180) * (60 * k - 30); // pointy-top
      return `${(cx + size * Math.cos(a)).toFixed(1)},${(cy + size * Math.sin(a)).toFixed(1)}`;
    }).join(" ");
  return (
    <div className="bd-honey-wrap">
      <svg viewBox={`0 0 ${vbW} ${vbH}`} className="bd-honey" role="img">
        {positioned.map((h) => {
          const color = hostHealth(h.errorRate);
          const short = h.host.split(".")[0];
          return (
            <g key={h.host} className={onPick ? "bd-honey-cell" : ""} onClick={() => onPick?.(h.host)}>
              <title>{`${h.host} — ${fmtCount(h.count)} req · ${fmtPct(h.errorRate)} errors · p95 ${fmtMs(h.p95)}`}</title>
              <polygon
                points={hexPoints(h.cx, h.cy)}
                fill={color}
                fillOpacity="0.18"
                stroke={color}
                strokeWidth="1.5"
              />
              <text x={h.cx} y={h.cy - 2} className="bd-honey-name" textAnchor="middle">
                {short.length > 8 ? `${short.slice(0, 7)}…` : short}
              </text>
              <text x={h.cx} y={h.cy + 10} className="bd-honey-count" textAnchor="middle">
                {fmtCount(h.count)}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="bd-honey-legend">
        <span>
          <i style={{ background: "#22c55e" }} /> healthy
        </span>
        <span>
          <i style={{ background: "#fbbf24" }} /> elevated errors
        </span>
        <span>
          <i style={{ background: "#f87171" }} /> critical
        </span>
      </div>
    </div>
  );
}

// ---------- scope picker (Sites / Hosts dropdown) ----------

function ScopePicker({
  mode,
  value,
  options,
  total,
  onChangeMode,
  onChangeValue
}: {
  mode: ScopeMode;
  value: string | null;
  options: EntityGroup[];
  total: number;
  onChangeMode: (mode: ScopeMode) => void;
  onChangeValue: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0); // 0 = "All traffic"; 1..N = filtered[active-1]
  const ref = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    const t = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
      window.clearTimeout(t);
    };
  }, [open]);

  const needle = q.trim().toLowerCase();
  const filtered = needle ? options.filter((o) => o.key.toLowerCase().includes(needle)) : options;

  // Reset the keyboard cursor whenever the result set changes.
  useEffect(() => setActive(0), [q, open]);

  // Keep the highlighted option scrolled into view as the cursor moves.
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const pick = (next: string | null) => {
    onChangeValue(next);
    setOpen(false);
    setQ("");
  };

  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, filtered.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(active === 0 ? null : (filtered[active - 1]?.key ?? null));
    }
  };

  return (
    <div className="bd-scope" ref={ref}>
      <button
        className={`bd-scope-btn ${value ? "on" : ""}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <Globe size={13} />
        <span className="bd-scope-label" title={value || "All traffic"}>
          {value || "All traffic"}
        </span>
        {value && (
          <span
            className="bd-scope-x"
            role="button"
            aria-label="Clear site filter"
            onClick={(e) => {
              e.stopPropagation();
              pick(null);
            }}
          >
            <X size={12} />
          </span>
        )}
        <ChevronDown size={13} className="bd-scope-chev" />
      </button>
      {open && (
        <div className="bd-scope-pop" role="listbox">
          <div className="bd-scope-modes">
            <button className={mode === "domain" ? "on" : ""} onClick={() => onChangeMode("domain")}>
              Sites
            </button>
            <button className={mode === "host" ? "on" : ""} onClick={() => onChangeMode("host")}>
              Hosts
            </button>
          </div>
          <div className="bd-scope-search">
            <Search size={13} />
            <input
              ref={searchRef}
              value={q}
              spellCheck={false}
              placeholder={`Search ${mode === "domain" ? "sites" : "hosts"}…`}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onSearchKey}
            />
          </div>
          <div className="bd-scope-list" ref={listRef}>
            <button
              className={`bd-scope-opt ${!value ? "sel" : ""} ${active === 0 ? "active" : ""}`}
              data-idx={0}
              onClick={() => pick(null)}
              onMouseEnter={() => setActive(0)}
              role="option"
              aria-selected={!value}
            >
              <span className="bd-scope-dot all" />
              <span className="bd-scope-name">All traffic</span>
              <span className="bd-scope-count">{fmtCount(total)}</span>
              {!value && <Check size={13} />}
            </button>
            {filtered.map((o, i) => (
              <button
                key={o.key}
                className={`bd-scope-opt ${value === o.key ? "sel" : ""} ${active === i + 1 ? "active" : ""}`}
                data-idx={i + 1}
                onClick={() => pick(o.key)}
                onMouseEnter={() => setActive(i + 1)}
                role="option"
                aria-selected={value === o.key}
              >
                <span className="bd-scope-dot" style={{ background: hostHealth(o.errorRate) }} />
                <span className="bd-scope-name" title={o.key}>
                  {o.key}
                </span>
                <span className="bd-scope-count">{fmtCount(o.count)}</span>
                {value === o.key && <Check size={13} />}
              </button>
            ))}
            {!filtered.length && (
              <div className="bd-scope-nomatch">
                No {mode === "domain" ? "sites" : "hosts"} match “{q}”.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function BeaconDashboard({ rows, running, lifetime, onInspect, onFilterHost }: Props) {
  const [windowMs, setWindowMs] = useState(0); // 0 = All
  const [apdexT, setApdexT] = useState(500);
  const [scopeMode, setScopeMode] = useState<ScopeMode>("domain");
  const [scopeValue, setScopeValue] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [alertOn, setAlertOn] = useState(false);
  const [alertErr, setAlertErr] = useState(5);
  const [alertP95, setAlertP95] = useState(2000);
  const [baseline, setBaseline] = useState<MetricsSummary | null>(null);

  // Keep a live "now" so a sliding time window (e.g. last 1m) actually slides even when no new
  // rows arrive. Only ticks while running with a finite window — otherwise it's static.
  useEffect(() => {
    if (!running || !windowMs) return;
    const t = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running, windowMs]);

  // Window the rows relative to the freshest sample (so a paused capture still shows its data).
  const windowed = useMemo(() => {
    if (!windowMs || !rows.length) return rows;
    const ref = running ? nowTick : Math.max(...rows.map((r) => r.ts));
    const cutoff = ref - windowMs;
    return rows.filter((r) => r.ts >= cutoff);
  }, [rows, windowMs, running, nowTick]);

  // Scope-picker options come from the time-windowed rows (before the scope filter), so the list
  // stays stable while a site is selected. Then the dashboard itself is filtered to the scope.
  const scopeOptions = useMemo(() => entityGroups(windowed, scopeMode), [windowed, scopeMode]);
  const scopeTotal = useMemo(() => scopeOptions.reduce((sum, o) => sum + o.count, 0), [scopeOptions]);
  const scoped = useMemo(
    () => (scopeValue ? windowed.filter((r) => rowInScope(r, scopeMode, scopeValue)) : windowed),
    [windowed, scopeMode, scopeValue]
  );

  const metrics = useMemo(() => computeMetrics(scoped, { apdexT }), [scoped, apdexT]);
  const slowRows = useMemo(() => slowest(scoped, 7), [scoped]);
  const errorRows = useMemo(() => recentFailures(scoped, 7), [scoped]);
  const secrets = useMemo(() => secretFindings(scoped, 8), [scoped]);
  const thirdParty = useMemo(() => classifyThirdParty(scoped), [scoped]);
  const audit = useMemo(() => compressionAudit(scoped), [scoped]);
  const contentTypes = useMemo(() => contentTypeBreakdown(scoped), [scoped]);
  const heavy = useMemo(() => heaviest(scoped, 8), [scoped]);
  const errGroups = useMemo(() => groupedErrors(scoped, 10), [scoped]);
  const { summary, series, status, histogram, endpoints, hosts } = metrics;

  const changeScopeMode = (next: ScopeMode) => {
    setScopeMode(next);
    setScopeValue(null); // a host value isn't valid in domain mode and vice-versa
  };

  // Headline cards: when the view is unfiltered (no site scope, full time range) show TRUE
  // session-wide totals from the main process (which survive ring-buffer eviction). The moment a
  // scope or time window is applied — or there are no lifetime aggregates — fall back to the
  // exact in-buffer numbers for the filtered subset.
  const lifeSummary: MetricsSummary | null =
    lifetime && lifetime.transactions > 0 ? summarizeLifetime(lifetime, apdexT) : null;
  const unfiltered = !scopeValue && windowMs === 0;
  const usingLifetime = unfiltered && lifeSummary != null;
  const displaySummary = usingLifetime && lifeSummary ? lifeSummary : summary;
  const approxFlag = usingLifetime ? " ≈" : "";
  const bufferCount = rows.length;

  // Alert thresholds (active monitoring) + baseline deltas, both evaluated against what the cards show.
  const errBreach = alertOn && displaySummary.errorRate * 100 > alertErr;
  const p95Breach = alertOn && displaySummary.latency.p95 > alertP95;
  const bDelta = baseline
    ? {
        err: displaySummary.errorRate - baseline.errorRate,
        p95: displaySummary.latency.p95 - baseline.latency.p95,
        rpm: displaySummary.rpm - baseline.rpm
      }
    : null;

  const times = series.map((b) => b.t);
  const throughputLines: ChartLine[] = [
    { key: "count", label: "Requests", color: "#4d9eff", values: series.map((b) => b.count), fill: true },
    { key: "errors", label: "Errors", color: "#f87171", values: series.map((b) => b.errors) }
  ];
  const latencyLines: ChartLine[] = [
    { key: "p50", label: "p50", color: "#7c8aa5", values: series.map((b) => b.p50) },
    { key: "p95", label: "p95", color: "#22c55e", values: series.map((b) => b.p95), fill: true },
    { key: "p99", label: "p99", color: "#fbbf24", values: series.map((b) => b.p99), dashed: true }
  ];

  const toolbar = (
    <div className="bd-toolbar">
      <span
        className={`bd-livedot ${running ? "on" : ""}`}
        title={running ? "Live — updating as traffic arrives" : "Paused"}
      >
        <span /> {running ? "Live" : "Paused"}
      </span>
      <ScopePicker
        mode={scopeMode}
        value={scopeValue}
        options={scopeOptions}
        total={scopeTotal}
        onChangeMode={changeScopeMode}
        onChangeValue={setScopeValue}
      />
      <div className="bd-seg" role="group" aria-label="Time window">
        {WINDOWS.map((w) => (
          <button key={w.label} className={windowMs === w.ms ? "on" : ""} onClick={() => setWindowMs(w.ms)}>
            {w.label}
          </button>
        ))}
      </div>
      <label className="bd-apdex-pick">
        Apdex&nbsp;T
        <select value={apdexT} onChange={(e) => setApdexT(Number(e.target.value))}>
          {APDEX_TS.map((t) => (
            <option key={t} value={t}>
              {t} ms
            </option>
          ))}
        </select>
      </label>
    </div>
  );

  if (summary.total === 0) {
    return (
      <div className="bd-root">
        {toolbar}
        <div className="bd-empty">
          <Activity size={30} />
          <strong>{scopeValue ? `No traffic for ${scopeValue}` : "No analytics in this window"}</strong>
          <p>
            {scopeValue
              ? "There are no transactions for the selected site in this time window. Clear the site filter or widen the window above."
              : running
                ? "Waiting for traffic. Make a few requests from your browser or apps, or widen the time window above."
                : "Start capturing, then browse normally. Beacon turns the captured traffic into live latency, throughput, error-rate and dependency analytics — no agent, no setup."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="bd-root">
      {toolbar}

      <div className="bd-stat-grid">
        <StatCard
          icon={<Layers size={15} />}
          label="Requests"
          value={fmtCount(displaySummary.total)}
          sub={displaySummary.tunnels ? `+ ${fmtCount(displaySummary.tunnels)} tunnels` : "HTTP transactions"}
        />
        <StatCard
          icon={<TrendingUp size={15} />}
          label="Throughput"
          value={fmtRate(displaySummary.rpm)}
          sub="req / min (avg)"
        />
        <StatCard
          icon={<AlertTriangle size={15} />}
          label="Error rate"
          value={fmtPct(displaySummary.errorRate)}
          sub={`${fmtCount(displaySummary.errorCount)} of ${fmtCount(displaySummary.total)}`}
          tone={errorTone(displaySummary.errorRate)}
        />
        <StatCard
          icon={<Timer size={15} />}
          label="p95 latency"
          value={`${fmtMs(displaySummary.latency.p95)}${approxFlag}`}
          sub={`p50 ${fmtMs(displaySummary.latency.p50)} · p99 ${fmtMs(displaySummary.latency.p99)}`}
        />
        <StatCard
          icon={<Gauge size={15} />}
          label="Apdex"
          value={`${displaySummary.apdex.toFixed(2)}${approxFlag}`}
          sub={`T = ${displaySummary.apdexT} ms`}
          tone={apdexTone(displaySummary.apdex)}
        />
        <StatCard
          icon={<Wifi size={15} />}
          label="Data"
          value={fmtBytes(displaySummary.bytes)}
          sub="response payload"
        />
      </div>

      {(usingLifetime || !unfiltered) && (
        <div className="bd-coverage">
          {usingLifetime ? (
            lifetime?.capped ? (
              <>
                <strong>Cards show whole-session totals</strong> ({fmtCount(displaySummary.total)} requests).
                The charts and tables below reflect the most recent {fmtCount(bufferCount)} exchanges kept in
                memory; “≈” marks histogram-estimated percentiles.
              </>
            ) : (
              <>
                Whole session · {fmtCount(displaySummary.total)} requests. “≈” marks histogram-estimated
                percentiles.
              </>
            )
          ) : (
            <>
              <strong>Filtered view</strong>
              {scopeValue ? ` · site: ${scopeValue}` : ""}
              {windowMs ? ` · last ${WINDOWS.find((w) => w.ms === windowMs)?.label}` : ""} · stats reflect{" "}
              {fmtCount(summary.total)} matching exchange{summary.total === 1 ? "" : "s"} in the buffer.
            </>
          )}
        </div>
      )}

      <div className="bd-monitor">
        <label className={`bd-mon-alert ${alertOn ? "on" : ""}`}>
          <input type="checkbox" checked={alertOn} onChange={(e) => setAlertOn(e.target.checked)} />
          <Bell size={13} /> Alert when error rate &gt;
          <input
            className="bd-mon-num"
            type="number"
            min={0}
            value={alertErr}
            onChange={(e) => setAlertErr(Number(e.target.value))}
          />
          % or p95 &gt;
          <input
            className="bd-mon-num wide"
            type="number"
            min={0}
            step={100}
            value={alertP95}
            onChange={(e) => setAlertP95(Number(e.target.value))}
          />
          ms
        </label>
        <div className="bd-mon-baseline">
          {baseline ? (
            <>
              <span className="bd-mon-bl-label">
                <Flag size={12} /> vs baseline
              </span>
              <DeltaChip
                label="err"
                value={bDelta!.err}
                format={(v) => `${(v * 100).toFixed(1)}pt`}
                goodWhenNegative
              />
              <DeltaChip
                label="p95"
                value={bDelta!.p95}
                format={(v) => `${v >= 0 ? "+" : ""}${Math.round(v)}ms`}
                goodWhenNegative
              />
              <DeltaChip
                label="rpm"
                value={bDelta!.rpm}
                format={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}`}
                goodWhenNegative={false}
              />
              <button className="bd-mon-link" onClick={() => setBaseline(null)}>
                clear
              </button>
            </>
          ) : (
            <button
              className="bd-mon-link"
              onClick={() => setBaseline(displaySummary)}
              title="Snapshot current metrics to compare against"
            >
              <Flag size={12} /> Set baseline
            </button>
          )}
        </div>
      </div>

      {(errBreach || p95Breach) && (
        <div className="bd-breach">
          <AlertTriangle size={14} />
          {errBreach && (
            <span>
              Error rate {fmtPct(displaySummary.errorRate)} exceeds {alertErr}%.
            </span>
          )}
          {p95Breach && (
            <span>
              p95 latency {fmtMs(displaySummary.latency.p95)} exceeds {alertP95}ms.
            </span>
          )}
        </div>
      )}

      <div className="bd-grid">
        <Panel
          title={
            <>
              <ShieldAlert size={13} /> Exposed secrets in traffic
            </>
          }
          hint={secrets.affectedCount ? `${fmtCount(secrets.affectedCount)} affected` : "Secret Guard"}
          span
        >
          <ExposedSecrets report={secrets} onInspect={onInspect} />
        </Panel>

        <Panel title="Throughput & errors" hint="per interval" span>
          <TimeChart lines={throughputLines} times={times} format={(v) => fmtCount(v)} gradId="bd-grad-rpm" />
        </Panel>

        <Panel title="Response time" hint="p50 / p95 / p99">
          <TimeChart lines={latencyLines} times={times} format={fmtMs} gradId="bd-grad-lat" />
        </Panel>

        <Panel title="Status mix" hint="by response class">
          <StatusDonut status={status} total={summary.total} />
        </Panel>

        <Panel title="Service map" hint="click a host to drill in" span>
          <OrbitMap hosts={hosts} onPick={onFilterHost} />
        </Panel>

        <Panel
          title={
            <>
              <Zap size={13} /> Slowest transactions
            </>
          }
          hint="click to inspect"
        >
          <RequestList rows={slowRows} kind="slow" onInspect={onInspect} />
        </Panel>

        <Panel
          title={
            <>
              <AlertTriangle size={13} /> Recent errors
            </>
          }
          hint="click to inspect"
        >
          <RequestList rows={errorRows} kind="error" onInspect={onInspect} />
        </Panel>

        <Panel title="Latency distribution" hint="where time goes">
          <Histogram bins={histogram} />
        </Panel>

        <Panel title="Top hosts" hint="by call volume">
          <HostBars hosts={hosts} onPick={onFilterHost} />
        </Panel>

        <Panel title="Endpoints" hint="sortable · ids collapsed · click to filter" span>
          <EndpointTable endpoints={endpoints} onPick={onFilterHost} />
        </Panel>

        <Panel
          title={
            <>
              <Wifi size={13} /> Bandwidth
            </>
          }
          hint="response bytes / interval"
        >
          <TimeChart
            lines={[
              {
                key: "bytes",
                label: "Response bytes",
                color: "#a855f7",
                values: series.map((b) => b.bytes),
                fill: true
              }
            ]}
            times={times}
            format={fmtBytes}
            gradId="bd-grad-bw"
          />
        </Panel>

        <Panel title="Content types" hint="by size & count">
          <ContentTypes data={contentTypes} />
        </Panel>

        <Panel
          title={
            <>
              <Network size={13} /> Third-party traffic
            </>
          }
          hint="first-party vs trackers"
        >
          <ThirdPartySplit report={thirdParty} />
        </Panel>

        <Panel
          title={
            <>
              <FileWarning size={13} /> Compression & cache
            </>
          }
          hint="optimization wins"
        >
          <CompressionAuditPanel audit={audit} onInspect={onInspect} />
        </Panel>

        <Panel
          title={
            <>
              <AlertTriangle size={13} /> Errors by endpoint
            </>
          }
          hint="grouped · click latest"
        >
          <GroupedErrorsPanel groups={errGroups} onInspect={onInspect} />
        </Panel>

        <Panel
          title={
            <>
              <Database size={13} /> Heaviest responses
            </>
          }
          hint="largest payloads"
        >
          {heavy.length ? (
            <div className="bd-reqlist">
              {heavy.map((r) => (
                <ReqRow
                  key={r.id}
                  r={r}
                  onInspect={onInspect}
                  trailing={<span className="bd-req-dur">{fmtBytes(r.resBytes)}</span>}
                />
              ))}
            </div>
          ) : (
            <p className="bd-muted">No response payloads captured.</p>
          )}
        </Panel>

        <Panel
          title={
            <>
              <Hexagon size={13} /> Health map
            </>
          }
          hint="every host, colored by health · click to filter"
          span
        >
          <Honeycomb hosts={hosts} onPick={onFilterHost} />
        </Panel>
      </div>

      <p className="bd-note">
        <Hexagon size={12} /> Observability for the traffic Beacon can see — no agent installed. Metrics cover
        decrypted HTTP(S) transactions; blind HTTPS tunnels are counted but not timed. Everything is computed
        locally from in-memory capture.
      </p>
    </div>
  );
}
