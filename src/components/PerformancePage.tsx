import { useEffect, useMemo, useRef, useState } from "react";
import type { PerfSnapshot } from "../vite-env";
import { TimeChart, type ChartLine } from "./TimeChart";

// Live, Task-Manager-style performance view. Polls the app's combined (all-process) resource
// use once a second and renders a category rail (CPU / Memory / Network / Processes) with mini
// sparklines, a big graph, and a stats grid for the selected category.

const POLL_MS = 1000;
const PING_MS = 2000;
const HISTORY = 90; // ~90 samples retained

type MetricId = "cpu" | "memory" | "network" | "processes";

const CPU_COLOR = "#4d9eff";
const MEM_COLOR = "#a855f7";
const NET_COLOR = "#22c55e";

type PingSample = { ts: number; latencyMs: number | null };

function fmtUptime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (v: number) => String(v).padStart(2, "0");
  return d > 0 ? `${d}:${pad(h)}:${pad(m)}:${pad(s)}` : `${h}:${pad(m)}:${pad(s)}`;
}

function fmtMem(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(0)} MB`;
}

function fmtMs(v: number): string {
  return `${v.toFixed(0)} ms`;
}

// Tiny axis-less area sparkline for the category rail.
function Sparkline({ values, color }: { values: number[]; color: string }) {
  const W = 100;
  const H = 36;
  const max = Math.max(1, ...values);
  const n = values.length;
  if (n === 0) return <svg className="perf-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" />;
  const x = (i: number) => (n <= 1 ? W : (i / (n - 1)) * W);
  const y = (v: number) => H - (v / max) * (H - 2) - 1;
  const line = values.map((v, i) => `${i === 0 ? "M" : "L"} ${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L ${W} ${H} L 0 ${H} Z`;
  return (
    <svg className="perf-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img">
      <path d={area} fill={color} fillOpacity={0.18} />
      <path d={line} fill="none" stroke={color} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function PerformancePage() {
  const [history, setHistory] = useState<PerfSnapshot[]>([]);
  const [selected, setSelected] = useState<MetricId>("cpu");

  // Network latency (TCP-connect "ping") sampling.
  const [pingTarget, setPingTarget] = useState("1.1.1.1");
  const [targetInput, setTargetInput] = useState("1.1.1.1");
  const [pings, setPings] = useState<PingSample[]>([]);
  const pingTargetRef = useRef(pingTarget);
  pingTargetRef.current = pingTarget;

  useEffect(() => {
    let active = true;
    const tick = async () => {
      try {
        const snap = await window.orbit.perf.metrics();
        if (!active) return;
        setHistory((prev) => {
          const next = [...prev, snap];
          return next.length > HISTORY ? next.slice(next.length - HISTORY) : next;
        });
      } catch {
        /* metrics are best-effort; skip a beat on error */
      }
    };
    void tick();
    const timer = window.setInterval(tick, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  // Ping the target host on its own cadence. Re-runs (and resets the series) when the target changes.
  useEffect(() => {
    let active = true;
    let inFlight = false;
    setPings([]);
    const tick = async () => {
      if (inFlight || !pingTargetRef.current) return;
      inFlight = true;
      const ts = Date.now();
      try {
        const res = await window.orbit.perf.ping(pingTargetRef.current);
        if (!active) return;
        setPings((prev) => {
          const next = [...prev, { ts, latencyMs: res.ok ? res.latencyMs : null }];
          return next.length > HISTORY ? next.slice(next.length - HISTORY) : next;
        });
      } finally {
        inFlight = false;
      }
    };
    void tick();
    const timer = window.setInterval(tick, PING_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [pingTarget]);

  const latest = history[history.length - 1];
  const sys = latest?.system;
  const times = useMemo(() => history.map((s) => s.ts), [history]);
  const cpuValues = useMemo(() => history.map((s) => s.cpu), [history]);
  const memValues = useMemo(() => history.map((s) => s.memoryMB), [history]);

  // Network/ping derived series + stats.
  const pingTimes = useMemo(() => pings.map((p) => p.ts), [pings]);
  const pingValues = useMemo(() => pings.map((p) => p.latencyMs ?? 0), [pings]);
  const okPings = pings.filter((p) => p.latencyMs != null).map((p) => p.latencyMs as number);
  const lastPing = pings[pings.length - 1];
  const lossPct = pings.length ? (pings.filter((p) => p.latencyMs == null).length / pings.length) * 100 : 0;
  const avgPing = okPings.length ? okPings.reduce((a, b) => a + b, 0) / okPings.length : 0;
  const minPing = okPings.length ? Math.min(...okPings) : 0;
  const maxPing = okPings.length ? Math.max(...okPings) : 0;

  const sysUsedMB = sys ? sys.totalMemMB - sys.freeMemMB : 0;
  const sysUsedPct = sys && sys.totalMemMB ? Math.round((sysUsedMB / sys.totalMemMB) * 100) : 0;

  const procRows = useMemo(
    () => [...(latest?.processes ?? [])].sort((a, b) => b.memoryMB - a.memoryMB),
    [latest]
  );

  const categories: Array<{ id: MetricId; name: string; sub: string; values?: number[]; color: string }> = [
    {
      id: "cpu",
      name: "CPU",
      sub: latest ? `${latest.cpu.toFixed(0)}%  ${sys ? `${sys.cpuSpeedGhz.toFixed(2)} GHz` : ""}` : "—",
      values: cpuValues,
      color: CPU_COLOR
    },
    {
      id: "memory",
      name: "Memory",
      sub: latest ? `${fmtMem(latest.memoryMB)} in use` : "—",
      values: memValues,
      color: MEM_COLOR
    },
    {
      id: "network",
      name: "Network",
      sub: lastPing
        ? lastPing.latencyMs != null
          ? `${fmtMs(lastPing.latencyMs)} · ${pingTarget}`
          : `lost · ${pingTarget}`
        : `pinging ${pingTarget}…`,
      values: pingValues,
      color: NET_COLOR
    },
    {
      id: "processes",
      name: "Processes",
      sub: latest ? `${latest.processCount} running` : "—",
      color: "#f59e0b"
    }
  ];

  return (
    <main className="perf-page tm">
      <header className="perf-head">
        <div className="perf-title">
          <strong>Performance</strong>
          <span className="perf-live">
            <span className="perf-live-dot" />
            Live · all processes
          </span>
        </div>
      </header>

      <div className="perf-tm-body">
        <nav className="perf-rail" aria-label="Performance categories">
          {categories.map((cat) => (
            <button
              key={cat.id}
              className={`perf-cat ${selected === cat.id ? "active" : ""}`}
              onClick={() => setSelected(cat.id)}
            >
              <div className="perf-cat-spark" style={{ borderColor: cat.color }}>
                {cat.values ? (
                  <Sparkline values={cat.values} color={cat.color} />
                ) : (
                  <span className="perf-cat-count" style={{ color: cat.color }}>
                    {latest?.processCount ?? "—"}
                  </span>
                )}
              </div>
              <div className="perf-cat-text">
                <div className="perf-cat-name">{cat.name}</div>
                <div className="perf-cat-sub">{cat.sub}</div>
              </div>
            </button>
          ))}
        </nav>

        <section className="perf-main">
          {selected === "cpu" && (
            <MetricDetail
              title="CPU"
              subtitle={sys?.cpuModel ?? ""}
              scaleLabel="% Utilization"
              scaleValue={latest ? `${latest.cpu.toFixed(0)}%` : ""}
              lines={[{ key: "cpu", label: "CPU %", color: CPU_COLOR, values: cpuValues, fill: true }]}
              times={times}
              format={(v) => `${v.toFixed(1)}%`}
              gradId="perf-grad-cpu"
              stats={[
                { label: "Utilization", value: latest ? `${latest.cpu.toFixed(0)}%` : "—" },
                { label: "Processes", value: latest ? String(latest.processCount) : "—" },
                { label: "Up time", value: sys ? fmtUptime(sys.appUptimeMs) : "—" },
                { label: "Logical processors", value: sys ? String(sys.cpuCores) : "—" },
                { label: "Base speed", value: sys ? `${sys.cpuSpeedGhz.toFixed(2)} GHz` : "—" }
              ]}
            />
          )}

          {selected === "memory" && (
            <MetricDetail
              title="Memory"
              subtitle={sys ? `${fmtMem(sys.totalMemMB)} total` : ""}
              scaleLabel="Memory in use (MB)"
              scaleValue={latest ? fmtMem(latest.memoryMB) : ""}
              lines={[{ key: "mem", label: "Memory", color: MEM_COLOR, values: memValues, fill: true }]}
              times={times}
              format={fmtMem}
              gradId="perf-grad-mem"
              stats={[
                { label: "In use (app)", value: latest ? fmtMem(latest.memoryMB) : "—" },
                { label: "Processes", value: latest ? String(latest.processCount) : "—" },
                { label: "System in use", value: sys ? `${fmtMem(sysUsedMB)} (${sysUsedPct}%)` : "—" },
                { label: "Available", value: sys ? fmtMem(sys.freeMemMB) : "—" },
                { label: "Total", value: sys ? fmtMem(sys.totalMemMB) : "—" }
              ]}
            />
          )}

          {selected === "network" && (
            <NetworkDetail
              target={pingTarget}
              targetInput={targetInput}
              onInput={setTargetInput}
              onApply={(value) => {
                const v = value.trim() || "1.1.1.1";
                setTargetInput(v);
                setPingTarget(v);
              }}
              times={pingTimes}
              values={pingValues}
              current={lastPing ? lastPing.latencyMs : null}
              hasSample={Boolean(lastPing)}
              avg={avgPing}
              best={minPing}
              worst={maxPing}
              lossPct={lossPct}
              okCount={okPings.length}
            />
          )}

          {selected === "processes" && (
            <div className="perf-procs">
              <div className="perf-main-head">
                <h2>Processes</h2>
                <span className="perf-main-sub">{latest ? `${latest.processCount} running` : ""}</span>
              </div>
              <div className="perf-proc-table">
                <div className="perf-proc-row head">
                  <span>Process</span>
                  <span>PID</span>
                  <span>CPU</span>
                  <span>Memory</span>
                </div>
                {procRows.map((p) => (
                  <div className="perf-proc-row" key={p.pid}>
                    <span className="perf-proc-name">{p.label}</span>
                    <span className="perf-proc-num">{p.pid}</span>
                    <span className="perf-proc-num">{p.cpu.toFixed(1)}%</span>
                    <span className="perf-proc-num">{fmtMem(p.memoryMB)}</span>
                  </div>
                ))}
                {procRows.length === 0 && <p className="perf-collecting">Collecting…</p>}
              </div>
            </div>
          )}

          {history.length < 2 && selected !== "processes" && (
            <p className="perf-collecting">Collecting samples…</p>
          )}
        </section>
      </div>
    </main>
  );
}

// Plain-language quality rating for a TCP-connect round-trip time. Thresholds are a little
// looser than ICMP since a full TCP handshake adds overhead.
function pingQuality(ms: number | null, lost: boolean): { label: string; tone: string; help: string } {
  if (lost)
    return {
      label: "Offline",
      tone: "bad",
      help: "The server didn't respond — your connection may be down."
    };
  if (ms == null) return { label: "Checking…", tone: "", help: "Measuring the connection." };
  if (ms < 80) return { label: "Excellent", tone: "good", help: "Very responsive connection." };
  if (ms < 150) return { label: "Good", tone: "good", help: "Healthy connection." };
  if (ms < 300) return { label: "Fair", tone: "warn", help: "A bit slow — fine for most requests." };
  return { label: "Poor", tone: "bad", help: "High latency — requests will feel sluggish." };
}

const NET_PRESETS: Array<{ label: string; host: string }> = [
  { label: "Cloudflare", host: "1.1.1.1" },
  { label: "Google", host: "8.8.8.8" }
];

function NetworkDetail({
  target,
  targetInput,
  onInput,
  onApply,
  times,
  values,
  current,
  hasSample,
  avg,
  best,
  worst,
  lossPct,
  okCount
}: {
  target: string;
  targetInput: string;
  onInput: (value: string) => void;
  onApply: (value: string) => void;
  times: number[];
  values: number[];
  current: number | null;
  hasSample: boolean;
  avg: number;
  best: number;
  worst: number;
  lossPct: number;
  okCount: number;
}) {
  const lost = hasSample && current == null;
  const quality = pingQuality(current, lost);

  return (
    <div className="perf-net">
      <div className="perf-main-head">
        <h2>Network</h2>
        <span className="perf-main-sub">Connection health</span>
      </div>

      <p className="perf-net-desc">
        Live round-trip time from this computer to a server — how long a message takes to get there and back.
        <strong> Lower is better.</strong> Spikes or “Offline” mean a slow or dropped connection.
      </p>

      <div className="perf-net-target-row">
        <label className="perf-net-target">
          Server to test
          <input
            value={targetInput}
            spellCheck={false}
            placeholder="1.1.1.1 or api.example.com"
            onChange={(e) => onInput(e.target.value)}
            onBlur={() => onApply(targetInput)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onApply(targetInput);
            }}
          />
        </label>
        <div className="perf-net-presets">
          {NET_PRESETS.map((p) => (
            <button
              key={p.host}
              className={`perf-net-chip ${target === p.host ? "on" : ""}`}
              title={`Test against ${p.label} (${p.host})`}
              onClick={() => onApply(p.host)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className={`perf-net-hero ${quality.tone}`}>
        <div className="perf-net-hero-num">
          {current != null ? (
            <>
              {Math.round(current)}
              <span className="perf-net-hero-unit">ms</span>
            </>
          ) : lost ? (
            "Offline"
          ) : (
            "…"
          )}
        </div>
        <div className="perf-net-hero-meta">
          <span className={`perf-net-badge ${quality.tone}`}>{quality.label}</span>
          <span className="perf-net-hero-help">
            {quality.help} Testing {target}.
          </span>
        </div>
      </div>

      <div className="perf-scale">
        <span>Round-trip time over the last {values.length || 0} checks · lower is better</span>
        <span>{current != null ? fmtMs(current) : lost ? "lost" : ""}</span>
      </div>
      <TimeChart
        lines={[{ key: "ping", label: "Round-trip time", color: NET_COLOR, values, fill: true }]}
        times={times}
        format={fmtMs}
        gradId="perf-grad-net"
      />

      <dl className="perf-stats">
        <div className="perf-stat">
          <dt>Average</dt>
          <dd>{okCount ? fmtMs(avg) : "—"}</dd>
        </div>
        <div className="perf-stat">
          <dt>Best</dt>
          <dd>{okCount ? fmtMs(best) : "—"}</dd>
        </div>
        <div className="perf-stat">
          <dt>Worst</dt>
          <dd>{okCount ? fmtMs(worst) : "—"}</dd>
        </div>
        <div className="perf-stat">
          <dt title="Share of checks the server didn't answer">Dropped checks</dt>
          <dd className={lossPct > 0 ? "bad" : ""}>{lossPct.toFixed(0)}%</dd>
        </div>
      </dl>
    </div>
  );
}

function MetricDetail({
  title,
  subtitle,
  scaleLabel,
  scaleValue,
  lines,
  times,
  format,
  gradId,
  stats,
  children
}: {
  title: string;
  subtitle: string;
  scaleLabel: string;
  scaleValue: string;
  lines: ChartLine[];
  times: number[];
  format: (v: number) => string;
  gradId: string;
  stats: Array<{ label: string; value: string }>;
  children?: React.ReactNode;
}) {
  return (
    <>
      <div className="perf-main-head">
        <h2>{title}</h2>
        <span className="perf-main-sub">{subtitle}</span>
      </div>
      {children}
      <div className="perf-scale">
        <span>{scaleLabel}</span>
        <span>{scaleValue}</span>
      </div>
      <TimeChart lines={lines} times={times} format={format} gradId={gradId} />
      <dl className="perf-stats">
        {stats.map((s) => (
          <div className="perf-stat" key={s.label}>
            <dt>{s.label}</dt>
            <dd>{s.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
