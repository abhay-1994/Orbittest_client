import type { Pulsar, PulsarRun } from "../vite-env";
import { computeSlo, summarizePulsar } from "./pulsar";

// Build a self-contained static status page (inline CSS, no external assets) from monitor run
// history. Host it anywhere — drop it in your repo for GitHub Pages, etc. Pure string-building.

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] || c);
}

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleString();
}

export function buildStatusPage(
  monitors: Array<{ pulsar: Pulsar; runs: PulsarRun[] }>,
  generatedAt: number = Date.now()
): string {
  const allOk = monitors.every(({ runs }) => (runs.length ? runs[runs.length - 1].ok : true));
  const overall = monitors.length === 0 ? "No monitors" : allOk ? "All systems operational" : "Degraded";

  const cards = monitors
    .map(({ pulsar, runs }) => {
      const s = summarizePulsar(runs);
      const last = s.lastRun;
      const state = !last ? "idle" : last.ok ? "up" : "down";
      const slo = pulsar.slo ? computeSlo(runs, pulsar.slo, generatedAt) : null;
      // Recent run bars (oldest→newest), capped.
      const bars = runs
        .slice(-40)
        .map(
          (r) =>
            `<i class="b ${r.ok ? "ok" : "bad"}" title="${esc(fmtTime(r.ts))} — ${r.ok ? "ok" : "failed"} (${r.durationMs}ms)"></i>`
        )
        .join("");
      return `
      <section class="card">
        <div class="head">
          <span class="dot ${state}"></span>
          <div>
            <h2>${esc(pulsar.name)}</h2>
            ${pulsar.description ? `<p class="desc">${esc(pulsar.description)}</p>` : ""}
          </div>
          <span class="badge ${state}">${state === "up" ? "Operational" : state === "down" ? "Down" : "No data"}</span>
        </div>
        <div class="stats">
          <div><b>${s.uptimePct.toFixed(1)}%</b><span>uptime</span></div>
          <div><b>${s.passRatePct.toFixed(0)}%</b><span>tests</span></div>
          <div><b>${Math.round(s.p95Ms)}ms</b><span>p95</span></div>
          <div><b>${s.total}</b><span>runs</span></div>
          ${slo ? `<div class="${slo.met ? "" : "miss"}"><b>${slo.attainmentPct.toFixed(1)}%</b><span>SLO ${slo.targetPct}% / ${slo.windowHours}h</span></div>` : ""}
        </div>
        <div class="bars">${bars || '<span class="muted">No runs yet</span>'}</div>
        ${last ? `<p class="muted">Last run ${esc(fmtTime(last.ts))}</p>` : ""}
      </section>`;
    })
    .join("");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Status — Orbittest Pulsar</title>
<style>
  :root{color-scheme:light dark}
  *{box-sizing:border-box}
  body{margin:0;font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;background:#0a0d15;color:#e6e9f0;padding:32px}
  .wrap{max-width:820px;margin:0 auto}
  header{display:flex;align-items:center;justify-content:space-between;margin-bottom:24px;flex-wrap:wrap;gap:8px}
  h1{font-size:20px;margin:0}
  .overall{font-weight:600;padding:6px 12px;border-radius:999px}
  .overall.ok{background:rgba(34,197,94,.15);color:#4ade80}
  .overall.bad{background:rgba(248,113,113,.15);color:#f87171}
  .card{background:#111726;border:1px solid #1b2334;border-radius:12px;padding:18px;margin-bottom:14px}
  .head{display:flex;align-items:center;gap:12px}
  .head h2{font-size:15px;margin:0}
  .head .desc{margin:2px 0 0;color:#9aa3b8;font-size:12px}
  .head .badge{margin-left:auto;font-size:12px;padding:3px 10px;border-radius:999px}
  .dot{width:11px;height:11px;border-radius:50%;flex:none}
  .dot.up,.badge.up{background:rgba(34,197,94,.18);color:#4ade80}.dot.up{background:#22c55e}
  .dot.down,.badge.down{background:rgba(248,113,113,.18);color:#f87171}.dot.down{background:#f87171}
  .dot.idle,.badge.idle{background:#4b5468;color:#9aa3b8}
  .stats{display:flex;gap:22px;margin:16px 0 12px;flex-wrap:wrap}
  .stats div{display:flex;flex-direction:column}
  .stats b{font-size:19px}.stats span{font-size:11px;color:#626b80}
  .stats .miss b{color:#f87171}
  .bars{display:flex;gap:3px;align-items:flex-end;min-height:20px}
  .bars .b{width:7px;height:20px;border-radius:2px;display:inline-block}
  .bars .b.ok{background:#22c55e}.bars .b.bad{background:#f87171}
  .muted{color:#626b80;font-size:12px}
  footer{margin-top:24px;color:#626b80;font-size:12px;text-align:center}
</style></head>
<body><div class="wrap">
  <header>
    <h1>🛰️ Service Status</h1>
    <span class="overall ${allOk ? "ok" : "bad"}">${esc(overall)}</span>
  </header>
  ${cards || '<p class="muted">No monitors configured.</p>'}
  <footer>Generated ${esc(fmtTime(generatedAt))} by Orbittest Pulsar</footer>
</div></body></html>`;
}
