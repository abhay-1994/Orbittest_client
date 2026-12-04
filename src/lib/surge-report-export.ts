/**
 * The two SHAREABLE renderings of a Surge run: JSON (for tooling) and HTML (for people).
 *
 * These are one-way exports, unlike the `.otc` file in ./surge-report.ts — a `.otc` is a record
 * Orbittest can read back and re-open on the report screen, whereas these two are outputs. That
 * split is deliberate: JSON here is shaped for whoever consumes it (flat, labelled, ISO timestamps,
 * derived totals precomputed) rather than for a round trip, and HTML is a finished document.
 *
 * The HTML is self-contained by rule — inline CSS, inline SVG charts, no scripts, no fonts, no
 * network of any kind — because it gets emailed, attached to tickets, and opened from a file:// path
 * on a machine that has never heard of Orbittest. It also has to explain itself: the audience for a
 * shared load test is usually the person who did NOT run it, so every number is captioned in plain
 * English and the glossary defines the jargon rather than assuming it.
 *
 * Both reuse the same analysis the in-app report screen uses (summarizeRun, findBreakingPoint,
 * histogramBars), so a shared report can never disagree with what the runner saw on their screen.
 */

import type { SurgeRunSummary, SurgeSeriesPoint, SurgeStatusCounts } from "../vite-env";
import {
  MIN_POINTS_FOR_ANALYSIS,
  describeBreakingPoint,
  findBreakingPoint,
  formatLatency,
  formatRps,
  histogramBars,
  summarizeRun,
  type SurgeSummary
} from "./surge";
import { redactUrlForSharing } from "./surge-report";

const esc = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const int = (n: number) => Math.round(Number.isFinite(n) ? n : 0).toLocaleString();

/** How the run was bounded, said the way the person who set it up would say it. */
export function describeLoadShape(config: SurgeRunSummary["config"]): string {
  const users = `${config.vus} virtual user${config.vus === 1 ? "" : "s"}`;
  const ramp = config.rampSec ? `, ramped up over ${config.rampSec}s` : "";
  if (config.iterations === 1)
    return `${users}, each firing once at the same moment${ramp || " (no ramp-up — a single simultaneous burst)"}`;
  if (config.iterations) return `${users}, each firing ${config.iterations} times${ramp}`;
  if (config.requestCount)
    return `${users}, ${int(config.requestCount)} requests in total across all of them${ramp}`;
  return `${users}, running for ${config.durationSec}s${ramp}`;
}

const STOP_REASON_TEXT: Record<string, string> = {
  duration: "ran for its full configured duration",
  count: "reached its configured request count",
  iterations: "every virtual user finished its iterations",
  manual: "stopped by hand before it was due to finish",
  ceiling: "hit the safety time limit"
};

/** Requests that did not come back with a success status — wider than the engine's `errors`, which
 *  counts only requests that got NO response. A run of pure 500s has 0 errors but 100% failures. */
function failureTotals(run: SurgeRunSummary) {
  const succeeded = run.statusCounts["2xx"] + run.statusCounts["3xx"];
  const failed = Math.max(0, run.requestsCompleted - succeeded);
  return { succeeded, failed, failedPct: run.requestsCompleted ? (failed / run.requestsCompleted) * 100 : 0 };
}

function analysisOf(run: SurgeRunSummary): {
  summary: SurgeSummary;
  breakingPoint: ReturnType<typeof findBreakingPoint> | null;
} {
  return {
    summary: summarizeRun({
      vus: Math.max(1, run.config.vus),
      iterations: run.config.iterations || undefined,
      durationMs: run.durationMs,
      requestsCompleted: run.requestsCompleted,
      errors: run.errors,
      avgRps: run.avgRps,
      latency: run.latency,
      statusCounts: run.statusCounts
    }),
    breakingPoint: run.series.length >= MIN_POINTS_FOR_ANALYSIS ? findBreakingPoint(run.series) : null
  };
}

// ---------- JSON ----------

export type SurgeJsonReport = ReturnType<typeof buildJsonReport>;

/**
 * A flat, self-describing document for whoever consumes it downstream — a CI gate, a dashboard, a
 * spreadsheet. Everything a reader would otherwise have to derive (success/failure split, error
 * rate, percentage of each status class, the same verdict the app shows) is precomputed, and every
 * timestamp is ISO rather than epoch milliseconds so it's readable without conversion.
 */
export function buildJsonReport(run: SurgeRunSummary, generator?: string) {
  const { summary, breakingPoint } = analysisOf(run);
  const { succeeded, failed, failedPct } = failureTotals(run);
  const statusPct = (key: keyof SurgeStatusCounts) =>
    run.requestsCompleted ? +((run.statusCounts[key] / run.requestsCompleted) * 100).toFixed(2) : 0;

  return {
    report: "orbittest-surge",
    version: 1,
    generatedAt: new Date().toISOString(),
    ...(generator ? { generator } : {}),
    request: {
      name: run.requestName,
      method: run.requestMethod,
      // Same masking as the .otc export: a run stores its fully resolved URL, so query values can
      // be live credentials. See redactUrlForSharing.
      url: redactUrlForSharing(run.requestUrl)
    },
    run: {
      id: run.runId,
      startedAt: new Date(run.ts).toISOString(),
      durationMs: run.durationMs,
      stopReason: run.stopReason,
      stopReasonText: STOP_REASON_TEXT[run.stopReason] || run.stopReason,
      loadShape: describeLoadShape(run.config),
      config: {
        virtualUsers: run.config.vus,
        rampUpSec: run.config.rampSec,
        durationSec: run.config.durationSec || null,
        totalRequestCount: run.config.requestCount || null,
        iterationsPerUser: run.config.iterations || null
      }
    },
    totals: {
      requestsSent: run.requestsSent,
      requestsCompleted: run.requestsCompleted,
      /** 2xx + 3xx. */
      succeeded,
      /** Completed but not a success status, PLUS requests that never came back. */
      failed,
      failedPct: +failedPct.toFixed(2),
      /** Transport-level failures only: no response at all (timeout, refused, dropped). */
      noResponse: run.errors,
      noResponsePct: run.requestsCompleted ? +((run.errors / run.requestsCompleted) * 100).toFixed(2) : 0,
      bytesReceived: run.bytesReceived
    },
    throughput: { averageRps: +run.avgRps.toFixed(2), averageRpm: Math.round(run.avgRps * 60) },
    latencyMs: {
      p50: Math.round(run.latency.p50),
      p90: Math.round(run.latency.p90),
      p95: Math.round(run.latency.p95),
      p99: Math.round(run.latency.p99),
      min: Math.round(run.latency.min),
      max: Math.round(run.latency.max),
      average: Math.round(run.latency.avg)
    },
    latencyDistribution: histogramBars(run.latencyHistogram).map((bar) => ({
      range: bar.label,
      count: bar.count
    })),
    statusCounts: {
      "2xx": { count: run.statusCounts["2xx"], pct: statusPct("2xx") },
      "3xx": { count: run.statusCounts["3xx"], pct: statusPct("3xx") },
      "4xx": { count: run.statusCounts["4xx"], pct: statusPct("4xx") },
      "5xx": { count: run.statusCounts["5xx"], pct: statusPct("5xx") },
      noResponse: { count: run.statusCounts.err, pct: statusPct("err") }
    },
    timeline: run.series.map((point) => ({
      atMs: point.t,
      rps: +point.rps.toFixed(2),
      p95Ms: Math.round(point.p95),
      errors: point.errors
    })),
    analysis: {
      verdict: summary.tone,
      headline: summary.headline,
      details: summary.points.map((point) => ({ label: point.label, tone: point.tone, text: point.text })),
      nextSteps: summary.nextSteps,
      breakingPoint: breakingPoint
        ? {
            atMs: breakingPoint.atMs,
            rps: +breakingPoint.rps.toFixed(2),
            p95Ms: Math.round(breakingPoint.p95),
            cause: breakingPoint.cause
          }
        : null,
      breakingPointText:
        run.series.length >= MIN_POINTS_FOR_ANALYSIS
          ? describeBreakingPoint(breakingPoint)
          : "Run too short to analyse for degradation."
    }
  };
}

export function surgeReportJson(run: SurgeRunSummary, generator?: string): string {
  return `${JSON.stringify(buildJsonReport(run, generator), null, 2)}\n`;
}

// ---------- HTML ----------

/** Round a max up to a 1/2/5 x 10^n step so the chart's top gridline is a number a person would
 *  actually pick, instead of "1,847.3". */
function niceMax(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 1;
  const power = Math.pow(10, Math.floor(Math.log10(max)));
  const normalized = max / power;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * power;
}

const CHART_W = 840;
const CHART_H = 190;
const PAD = { left: 62, right: 14, top: 14, bottom: 30 };

/**
 * An inline SVG line chart with a filled area, gridlines, and axis labels. Hand-built rather than
 * pulled from a charting library because the whole document has to work with no network and no
 * scripts — an offline file:// page in someone else's browser.
 */
function svgLineChart(
  series: SurgeSeriesPoint[],
  pick: (p: SurgeSeriesPoint) => number,
  color: string,
  format: (v: number) => string
): string {
  if (series.length < 2)
    return `<p class="empty">This run was too short to plot a trend — see the numbers above.</p>`;
  const maxT = Math.max(...series.map((p) => p.t)) || 1;
  const maxV = niceMax(Math.max(...series.map(pick)));
  const plotW = CHART_W - PAD.left - PAD.right;
  const plotH = CHART_H - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + (t / maxT) * plotW;
  const y = (v: number) => PAD.top + (1 - Math.min(v, maxV) / maxV) * plotH;

  const points = series.map((p) => `${x(p.t).toFixed(1)},${y(pick(p)).toFixed(1)}`);
  const line = `M${points.join(" L")}`;
  const area = `${line} L${x(maxT).toFixed(1)},${(PAD.top + plotH).toFixed(1)} L${PAD.left.toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`;

  const levels = [0, 0.25, 0.5, 0.75, 1];
  const grid = levels
    .map((level) => {
      const value = maxV * level;
      const yy = y(value).toFixed(1);
      return `<line class="g" x1="${PAD.left}" y1="${yy}" x2="${CHART_W - PAD.right}" y2="${yy}"/><text class="ax" x="${PAD.left - 8}" y="${yy}" text-anchor="end" dominant-baseline="middle">${esc(format(value))}</text>`;
    })
    .join("");

  const baseline = (PAD.top + plotH).toFixed(1);
  const times = [0, 0.5, 1]
    .map((f) => {
      const t = maxT * f;
      const anchor = f === 0 ? "start" : f === 1 ? "end" : "middle";
      return `<text class="ax" x="${x(t).toFixed(1)}" y="${Number(baseline) + 18}" text-anchor="${anchor}">${(t / 1000).toFixed(t < 10000 ? 1 : 0)}s</text>`;
    })
    .join("");

  return `<svg class="chart" viewBox="0 0 ${CHART_W} ${CHART_H}" role="img" preserveAspectRatio="xMidYMid meet">
    ${grid}
    <path d="${area}" fill="${color}" fill-opacity="0.13"/>
    <path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    ${times}
  </svg>`;
}

function histogramHtml(run: SurgeRunSummary): string {
  const bars = histogramBars(run.latencyHistogram);
  if (!bars.length) return "";
  const max = Math.max(...bars.map((b) => b.count)) || 1;
  const rows = bars
    .map(
      (bar) => `<div class="hb">
        <span class="hb-l">${esc(bar.label)}</span>
        <span class="hb-track"><i style="width:${Math.max(bar.count ? 2 : 0, (bar.count / max) * 100).toFixed(1)}%"></i></span>
        <span class="hb-n">${int(bar.count)}</span>
      </div>`
    )
    .join("");
  return `<section class="block">
    <h2>Where the response times landed</h2>
    <p class="cap">Each bar is a speed bucket and how many requests fell into it. One tall bar means the endpoint is consistent; two separated humps usually mean something like a cold connection pool or a cache that only sometimes hits — a shape the percentiles above cannot show you.</p>
    <div class="hist">${rows}</div>
  </section>`;
}

const STATUS_META: Array<{ key: keyof SurgeStatusCounts; label: string; tone: string; help: string }> = [
  { key: "2xx", label: "2xx success", tone: "ok", help: "The server did what the request asked." },
  { key: "3xx", label: "3xx redirect", tone: "info", help: "The server pointed the request somewhere else." },
  {
    key: "4xx",
    label: "4xx rejected",
    tone: "bad",
    help: "The server understood the request and refused it — usually wrong URL, missing auth, or an invalid body, not overload."
  },
  {
    key: "5xx",
    label: "5xx server error",
    tone: "bad",
    help: "The server accepted the request and then broke while handling it."
  },
  {
    key: "err",
    label: "No response",
    tone: "bad",
    help: "Timed out, refused, or dropped the connection — the classic sign of a target at its limit."
  }
];

/** Render one finished run as a standalone, offline-readable HTML document. */
export function surgeReportHtml(run: SurgeRunSummary, generator?: string): string {
  const { summary, breakingPoint } = analysisOf(run);
  const { succeeded, failed, failedPct } = failureTotals(run);
  const errorRatePct = run.requestsCompleted ? (run.errors / run.requestsCompleted) * 100 : 0;
  const url = redactUrlForSharing(run.requestUrl);
  const ran = new Date(run.ts).toLocaleString();
  const toneClass =
    summary.tone === "good"
      ? "ok"
      : summary.tone === "bad"
        ? "err"
        : summary.tone === "warn"
          ? "warn"
          : "neutral";

  const cards = [
    { n: int(run.config.vus), l: "Virtual users", tone: "" },
    { n: int(run.requestsCompleted), l: "Requests completed", tone: "" },
    { n: formatRps(run.avgRps), l: "Requests / second", tone: "" },
    {
      n: formatLatency(run.latency.p95),
      l: "p95 latency",
      tone: run.latency.p95 < 1000 ? "ok" : run.latency.p95 < 3000 ? "warn" : "err"
    },
    {
      n: `${failedPct.toFixed(1)}%`,
      l: "Requests that failed",
      tone: failed === 0 ? "ok" : failedPct >= 25 ? "err" : "warn"
    },
    { n: formatLatency(run.durationMs), l: "Run length", tone: "" }
  ]
    .map(
      (c) =>
        `<div class="card"><div class="n ${c.tone}">${esc(c.n)}</div><div class="l">${esc(c.l)}</div></div>`
    )
    .join("");

  const points = summary.points
    .map(
      (point) => `<div class="pt ${esc(point.tone)}">
        <div class="pt-l">${esc(point.label)}</div>
        <div class="pt-t">${esc(point.text)}</div>
      </div>`
    )
    .join("");

  const steps = summary.nextSteps.map((step) => `<li>${esc(step)}</li>`).join("");

  const statusRows = STATUS_META.filter((meta) => run.statusCounts[meta.key] > 0)
    .map((meta) => {
      const count = run.statusCounts[meta.key];
      const pct = run.requestsCompleted ? (count / run.requestsCompleted) * 100 : 0;
      return `<tr>
        <td><span class="chip ${meta.tone}">${esc(meta.label)}</span></td>
        <td class="num">${int(count)}</td>
        <td class="num">${pct.toFixed(1)}%</td>
        <td class="help">${esc(meta.help)}</td>
      </tr>`;
    })
    .join("");

  const percentileRows = (
    [
      ["p50 (median)", run.latency.p50, "Half of all requests were faster than this."],
      ["p90", run.latency.p90, "9 in 10 requests were faster than this."],
      [
        "p95",
        run.latency.p95,
        "The slowest 1 in 20. This is the number real users complain about — averages hide it."
      ],
      ["p99", run.latency.p99, "The worst 1 in 100."],
      ["Fastest", run.latency.min, "The single quickest response."],
      ["Slowest", run.latency.max, "The single slowest response."],
      [
        "Average",
        run.latency.avg,
        "Useful for a rough sense of scale, but it hides the slow tail — read p95 instead."
      ]
    ] as Array<[string, number, string]>
  )
    .map(
      ([label, value, help]) =>
        `<tr><td>${esc(label)}</td><td class="num">${esc(formatLatency(value))}</td><td class="help">${esc(help)}</td></tr>`
    )
    .join("");

  const degradation =
    run.series.length >= MIN_POINTS_FOR_ANALYSIS
      ? `<div class="finding ${breakingPoint ? "warn" : "ok"}">${esc(describeBreakingPoint(breakingPoint))}</div>`
      : "";

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Orbittest_Client — Load Test Report · ${esc(run.requestName || run.requestMethod)}</title>
<style>
  :root{--bg:#0a0d15;--card:#111726;--inset:#0b0f19;--border:#1b2334;--text:#dce4f2;--mid:#9aa3b8;--dim:#626b80;--ok:#22c55e;--warn:#fbbf24;--err:#f87171;--blue:#4d9eff}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--text);font:14px/1.6 -apple-system,'Segoe UI',Roboto,sans-serif;padding:40px 20px}
  .wrap{max-width:900px;margin:0 auto}
  header{display:flex;align-items:center;gap:12px;margin-bottom:6px}
  header .logo{width:34px;height:34px;border-radius:8px;background:radial-gradient(circle at 40% 35%,#1b3a6b,#0c1426);border:1px solid var(--border)}
  header h1{font-size:20px;margin:0}
  header .brand{font-size:12px;color:var(--dim);font-weight:600;letter-spacing:.04em;margin-top:2px}
  .target{margin:14px 0 0 46px;font:12.5px ui-monospace,Consolas,monospace;color:var(--mid);word-break:break-all}
  .target .m{color:var(--blue);font-weight:700}
  .sub{color:var(--dim);font-size:12.5px;margin:6px 0 20px 46px}
  .verdict{border-radius:12px;padding:16px 18px;margin:0 0 22px;border:1px solid;font-size:15px;line-height:1.55}
  .verdict.ok{background:rgba(34,197,94,.08);border-color:rgba(34,197,94,.35)}
  .verdict.warn{background:rgba(251,191,36,.07);border-color:rgba(251,191,36,.35)}
  .verdict.err{background:rgba(248,113,113,.08);border-color:rgba(248,113,113,.35)}
  .verdict.neutral{background:var(--card);border-color:var(--border)}
  .verdict .vl{display:block;font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:var(--dim);margin-bottom:6px}
  .cards{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:0 0 26px}
  .card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:14px 16px}
  .card .n{font-size:24px;font-weight:700;font-variant-numeric:tabular-nums}
  .card .n.ok{color:var(--ok)}.card .n.warn{color:var(--warn)}.card .n.err{color:var(--err)}
  .card .l{font-size:11px;color:var(--mid);text-transform:uppercase;letter-spacing:.06em;margin-top:2px}
  .block{margin:0 0 26px}
  .block h2{font-size:12px;color:var(--dim);text-transform:uppercase;letter-spacing:.07em;margin:0 0 10px;border-bottom:1px solid var(--border);padding-bottom:6px}
  .cap{color:var(--mid);font-size:12.5px;margin:0 0 12px}
  .pt{background:var(--card);border:1px solid var(--border);border-left-width:3px;border-radius:8px;padding:11px 14px;margin-bottom:8px}
  .pt.good{border-left-color:var(--ok)}.pt.warn{border-left-color:var(--warn)}.pt.bad{border-left-color:var(--err)}.pt.neutral{border-left-color:var(--border)}
  .pt-l{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--dim);margin-bottom:3px}
  .pt-t{font-size:13.5px}
  .finding{border-radius:8px;padding:11px 14px;margin-bottom:8px;font-size:13.5px;border:1px solid}
  .finding.ok{background:rgba(34,197,94,.07);border-color:rgba(34,197,94,.3)}
  .finding.warn{background:rgba(251,191,36,.07);border-color:rgba(251,191,36,.32)}
  ul.steps{margin:0;padding-left:20px}
  ul.steps li{margin-bottom:7px;font-size:13.5px}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{padding:7px 10px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}
  th{font-size:11px;color:var(--dim);text-transform:uppercase;letter-spacing:.06em;font-weight:600}
  td.num{font-variant-numeric:tabular-nums;white-space:nowrap;width:1%;font-family:ui-monospace,Consolas,monospace}
  td.help{color:var(--mid);font-size:12.5px}
  .chip{display:inline-block;padding:2px 9px;border-radius:999px;font:700 11.5px ui-monospace,Consolas,monospace;white-space:nowrap}
  .chip.ok{color:var(--ok);background:rgba(34,197,94,.12)}
  .chip.info{color:var(--blue);background:rgba(77,158,255,.12)}
  .chip.bad{color:var(--err);background:rgba(248,113,113,.12)}
  .chart{width:100%;height:auto;display:block;background:var(--inset);border:1px solid var(--border);border-radius:10px}
  .chart .g{stroke:var(--border);stroke-width:1}
  .chart .ax{fill:var(--dim);font:11px ui-monospace,Consolas,monospace}
  .hist{background:var(--card);border:1px solid var(--border);border-radius:10px;padding:12px 14px}
  .hb{display:flex;align-items:center;gap:10px;padding:2px 0}
  .hb-l{width:110px;color:var(--mid);font:11.5px ui-monospace,Consolas,monospace;text-align:right;flex:none}
  .hb-track{flex:1;height:12px;background:var(--inset);border-radius:4px;overflow:hidden}
  .hb-track>i{display:block;height:100%;background:linear-gradient(90deg,#4d9eff,#22c55e)}
  .hb-n{width:60px;text-align:right;font:11.5px ui-monospace,Consolas,monospace;color:var(--text);flex:none}
  .setup{background:var(--card);border:1px solid var(--border);border-radius:10px;padding:4px 14px}
  .empty{color:var(--dim);font-size:12.5px}
  footer{margin-top:34px;padding-top:14px;border-top:1px solid var(--border);color:var(--dim);font-size:12px;text-align:center}
  footer a{color:var(--blue);text-decoration:none}
  @media (max-width:640px){.cards{grid-template-columns:repeat(2,1fr)}body{padding:24px 14px}.target,.sub{margin-left:0}}
</style></head>
<body><div class="wrap">
  <header><div class="logo"></div><div><h1>Load Test Report</h1><div class="brand">ORBITTEST_CLIENT · SURGE</div></div></header>
  <div class="target"><span class="m">${esc(run.requestMethod)}</span> ${esc(url || run.requestName)}</div>
  <p class="sub">${esc(run.requestName)} · ran ${esc(ran)} · ${esc(describeLoadShape(run.config))}</p>

  <div class="verdict ${toneClass}"><span class="vl">What happened</span>${esc(summary.headline)}</div>

  <div class="cards">${cards}</div>

  <section class="block">
    <h2>What this means</h2>
    ${points}
  </section>

  ${
    degradation
      ? `<section class="block"><h2>Did it start to struggle?</h2><p class="cap">Whether the target held steady, or reached a point where it began to slow down or fail.</p>${degradation}</section>`
      : ""
  }

  <section class="block">
    <h2>What to try next</h2>
    <ul class="steps">${steps}</ul>
  </section>

  <section class="block">
    <h2>Response times in detail</h2>
    <p class="cap">"p95" means 95% of requests were faster than the number shown and 5% were slower. Load tests are read on the slow end, not the average — a fast average with a slow p95 still means one user in twenty had a bad time.</p>
    <table><thead><tr><th>Measure</th><th>Time</th><th>What it means</th></tr></thead><tbody>${percentileRows}</tbody></table>
  </section>

  <section class="block">
    <h2>How every request ended</h2>
    <p class="cap">${int(succeeded)} of ${int(run.requestsCompleted)} requests came back with a success status. Note that <strong>"No response"</strong> is counted separately from <strong>5xx</strong>: a 5xx means the server answered with an error, while "no response" means nothing came back at all.</p>
    <table><thead><tr><th>Outcome</th><th>Count</th><th>Share</th><th>What it means</th></tr></thead><tbody>${
      statusRows || `<tr><td colspan="4" class="help">No responses were recorded.</td></tr>`
    }</tbody></table>
  </section>

  ${
    run.series.length >= 2
      ? `<section class="block">
    <h2>Throughput over time</h2>
    <p class="cap">Requests per second the target actually served, second by second. A line that climbs then flattens shows where the target stopped being able to keep up.</p>
    ${svgLineChart(
      run.series,
      (p) => p.rps,
      "#4d9eff",
      (v) => formatRps(v)
    )}
  </section>
  <section class="block">
    <h2>p95 latency over time</h2>
    <p class="cap">The slow end of response times as the run progressed. Climbing means the target was falling behind.</p>
    ${svgLineChart(
      run.series,
      (p) => p.p95,
      "#fbbf24",
      (v) => formatLatency(v)
    )}
  </section>`
      : ""
  }

  ${histogramHtml(run)}

  <section class="block">
    <h2>How this test was set up</h2>
    <div class="setup"><table><tbody>
      <tr><td>Load</td><td class="help">${esc(describeLoadShape(run.config))}</td></tr>
      <tr><td>Ramp-up</td><td class="help">${
        run.config.rampSec
          ? esc(`Virtual users started gradually over ${run.config.rampSec}s rather than all at once.`)
          : "None — every virtual user started at the same moment."
      }</td></tr>
      <tr><td>How it ended</td><td class="help">${esc(STOP_REASON_TEXT[run.stopReason] || run.stopReason)}</td></tr>
      <tr><td>Requests sent</td><td class="help">${int(run.requestsSent)} sent, ${int(run.requestsCompleted)} completed, ${int(run.bytesReceived)} bytes received</td></tr>
      <tr><td>Error rate</td><td class="help">${errorRatePct.toFixed(1)}% of completed requests got no response at all. ${
        failed > run.errors
          ? `A further ${int(failed - run.errors)} came back with a 4xx or 5xx status, so ${failedPct.toFixed(1)}% did not actually work.`
          : ""
      }</td></tr>
    </tbody></table></div>
  </section>

  <section class="block">
    <h2>Glossary</h2>
    <table><tbody>
      <tr><td>Virtual user</td><td class="help">One simulated client. Each sends the request, waits for the whole reply, then sends again — so the virtual-user count is how many requests are in flight at once.</td></tr>
      <tr><td>Requests / second</td><td class="help">How much traffic the target actually served. This is a result, not a setting: a slower target produces fewer requests from the same test.</td></tr>
      <tr><td>Latency</td><td class="help">How long one request took, from sending it to having the whole reply.</td></tr>
      <tr><td>p95</td><td class="help">The slowest 5% threshold. 95% of requests were faster than this.</td></tr>
      <tr><td>Error rate</td><td class="help">Requests that got no response at all. Requests answered with a 4xx or 5xx are NOT counted here — see "How every request ended".</td></tr>
    </tbody></table>
  </section>

  <footer>Generated by ${esc(generator || "Orbittest_Client")} · <a href="https://orbittest.dev">orbittest.dev</a><br>Query-string values in the URL above are masked.</footer>
</div></body></html>`;
}
