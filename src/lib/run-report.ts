import type { RunnerState } from "../components/RunnerModal";
import type { SchemaNode } from "../vite-env";
import { analyzeConsistency, type ConsistencyReport } from "./shape";

export type RunReportRequest = {
  requestId: string;
  name: string;
  method: string;
  url?: string;
  folder: string;
  iteration?: number;
  status: number;
  statusText?: string;
  ok: boolean;
  durationMs: number;
  sizeBytes?: number;
  error?: string;
  tests: { name: string; passed: boolean; error?: string }[];
  reqHeaders: [string, string][];
  reqBody?: string | null;
  resHeaders: [string, string][];
  resBody?: string;
  schema?: SchemaNode | null;
};

export type RunReport = {
  title: string;
  generatedAt: string;
  durationMs: number;
  totals: {
    requests: number;
    failedRequests: number;
    assertions: number;
    passedAssertions: number;
    failedAssertions: number;
  };
  requests: RunReportRequest[];
};

/** Reduce a finished run into a serializable report (only completed entries count). */
export function buildRunReport(state: RunnerState): RunReport {
  const done = state.entries.filter((entry) => entry.state === "done");
  const requests: RunReportRequest[] = done.map((entry) => ({
    requestId: entry.requestId,
    name: entry.name,
    method: entry.method,
    url: entry.url,
    folder: entry.folder || "",
    iteration: entry.iteration,
    status: entry.status,
    statusText: entry.statusText,
    ok: entry.ok,
    durationMs: entry.durationMs,
    sizeBytes: entry.sizeBytes,
    error: entry.error,
    tests: entry.tests || [],
    reqHeaders: entry.reqHeaders || [],
    reqBody: entry.reqBody,
    resHeaders: entry.resHeaders ? Object.entries(entry.resHeaders) : [],
    resBody: entry.resBody,
    schema: entry.schema ?? null
  }));
  const assertions = requests.reduce((acc, r) => acc + r.tests.length, 0);
  const passedAssertions = requests.reduce((acc, r) => acc + r.tests.filter((t) => t.passed).length, 0);
  return {
    title: state.title,
    generatedAt: new Date().toISOString(),
    durationMs: (state.finishedAt ?? Date.now()) - state.startedAt,
    totals: {
      requests: requests.length,
      failedRequests: requests.filter((r) => !r.ok).length,
      assertions,
      passedAssertions,
      failedAssertions: assertions - passedAssertions
    },
    requests
  };
}

export function runReportJson(state: RunnerState): string {
  return JSON.stringify(buildRunReport(state), null, 2);
}

export type RequestConsistency = {
  requestId: string;
  name: string;
  method: string;
  iterations: number;
  consistency: ConsistencyReport;
};

/**
 * Response Consistency Radar: for each request that ran across multiple iterations, analyse
 * whether every input produced the same response shape. Returns one entry per repeated request.
 */
export function runConsistency(report: RunReport): RequestConsistency[] {
  const byId = new Map<string, RunReportRequest[]>();
  for (const r of report.requests) {
    if (!byId.has(r.requestId)) byId.set(r.requestId, []);
    byId.get(r.requestId)!.push(r);
  }
  const out: RequestConsistency[] = [];
  for (const group of byId.values()) {
    if (group.length < 2) continue; // shape consistency is only meaningful across ≥2 responses
    const consistency = analyzeConsistency(
      group.map((r) => ({ index: (r.iteration ?? 0) + 1, schema: r.schema ?? null }))
    );
    out.push({
      requestId: group[0].requestId,
      name: group[0].name,
      method: group[0].method,
      iterations: group.length,
      consistency
    });
  }
  return out;
}

const esc = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// Tone reflects the HTTP status code itself; a 2xx that fails an assertion still shows green
// (the failing check is surfaced in the test list).
function statusTone(status: number) {
  if (status >= 500 || status === 0) return "err";
  if (status >= 400) return "warn";
  return "ok";
}

const MAX_BODY_CHARS = 20000;

// Pretty-print JSON when possible, escape for HTML, and cap very large bodies.
function formatBody(raw: string | null | undefined): string {
  if (!raw) return "";
  let text = raw;
  try {
    text = JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    /* not JSON — show as-is */
  }
  const truncated = text.length > MAX_BODY_CHARS;
  if (truncated)
    text = `${text.slice(0, MAX_BODY_CHARS)}\n… (truncated — ${text.length.toLocaleString()} characters total)`;
  return esc(text);
}

function headersTable(entries: [string, string][]): string {
  const rows = entries
    .filter(([key]) => key)
    .map(([key, value]) => `<tr><td class="hk">${esc(key)}</td><td class="hv">${esc(value)}</td></tr>`)
    .join("");
  return rows ? `<table class="kv">${rows}</table>` : `<p class="empty">— none —</p>`;
}

function detailSection(r: RunReportRequest): string {
  const reqBody = formatBody(r.reqBody);
  const resBody = formatBody(r.resBody);
  return `<details class="rd">
    <summary>Request &amp; response details</summary>
    <div class="rd-body">
      <h4>Request headers</h4>${headersTable(r.reqHeaders)}
      ${reqBody ? `<h4>Payload</h4><pre>${reqBody}</pre>` : ""}
      <h4>Response headers</h4>${headersTable(r.resHeaders)}
      ${resBody ? `<h4>Response body</h4><pre>${resBody}</pre>` : ""}
    </div>
  </details>`;
}

/** Render the run as a self-contained, shareable HTML document (inline CSS, no externals). */
export function runReportHtml(state: RunnerState, logoDataUri = ""): string {
  const report = buildRunReport(state);
  const { totals } = report;
  const passRate = totals.assertions ? Math.round((totals.passedAssertions / totals.assertions) * 100) : 100;
  const allOk = totals.failedRequests === 0 && totals.failedAssertions === 0;
  const generated = new Date(report.generatedAt).toLocaleString();

  // With iterations, group by iteration; otherwise by folder.
  const groups = new Map<string, RunReportRequest[]>();
  for (const r of report.requests) {
    const key = r.iteration != null ? `Iteration ${r.iteration + 1}` : r.folder || "Ungrouped";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }

  // Response Consistency Radar — the unique cross-input shape-divergence analysis.
  const consistency = runConsistency(report);
  let radarHtml = "";
  if (consistency.length) {
    const divergent = consistency.filter((c) => !c.consistency.consistent);
    const cards = divergent
      .map((c) => {
        const rows = c.consistency.divergent
          .map((d) => {
            const bits: string[] = [];
            if (d.diff.removed.length)
              bits.push(`<span class="d-rem">− ${d.diff.removed.map(esc).join(", ")}</span>`);
            if (d.diff.added.length)
              bits.push(`<span class="d-add">+ ${d.diff.added.map(esc).join(", ")}</span>`);
            if (d.diff.changed.length)
              bits.push(`<span class="d-chg">~ ${d.diff.changed.map(esc).join(", ")}</span>`);
            return `<li><span class="d-it">Iteration ${d.index}</span>${bits.join(" ") || '<span class="d-it">different shape</span>'}</li>`;
          })
          .join("");
        const majority = c.consistency.groups[0]?.indices.length ?? 0;
        return `<div class="cons-req">
          <div class="cons-h"><span class="m m-${esc(c.method.toLowerCase())}">${esc(c.method)}</span><span class="cons-name">${esc(c.name)}</span><span class="cons-tag">${majority}/${c.iterations} share the majority shape</span></div>
          <ul class="cons-list">${rows}</ul>
        </div>`;
      })
      .join("");
    radarHtml = `<section class="radar ${divergent.length ? "warn" : "ok"}">
      <h2>🛰️ Response Consistency Radar</h2>
      ${
        divergent.length
          ? `<p>${divergent.length} request(s) returned a <strong>different response shape</strong> for some inputs — these rows may be hitting a different server code path:</p>${cards}`
          : `<p class="radar-ok">✓ All ${consistency.length} repeated request(s) returned a consistent response shape across every iteration.</p>`
      }
    </section>`;
  }

  const groupsHtml = [...groups.entries()]
    .map(([folder, requests]) => {
      const rows = requests
        .map((r) => {
          const tone = statusTone(r.status);
          const tests = r.tests
            .map(
              (t) =>
                `<li class="${t.passed ? "pass" : "fail"}"><span class="tick">${t.passed ? "✓" : "✗"}</span>${esc(t.name)}${
                  t.error ? `<span class="terr">${esc(t.error)}</span>` : ""
                }</li>`
            )
            .join("");
          return `<div class="req">
            <div class="req-head">
              <span class="m m-${esc(r.method.toLowerCase())}">${esc(r.method)}</span>
              <span class="req-name">${esc(r.name)}</span>
              <span class="status ${tone}">${r.status || "ERR"}${r.statusText ? " " + esc(r.statusText) : ""}</span>
              <span class="ms">${r.durationMs} ms${r.sizeBytes ? " · " + r.sizeBytes + " B" : ""}</span>
            </div>
            ${r.url ? `<div class="url">${esc(r.url)}</div>` : ""}
            ${r.error ? `<div class="req-error">${esc(r.error)}</div>` : ""}
            ${tests ? `<ul class="tests">${tests}</ul>` : ""}
            ${detailSection(r)}
          </div>`;
        })
        .join("");
      return `<section class="group"><h2>${esc(folder)}</h2>${rows}</section>`;
    })
    .join("");

  const logo = logoDataUri
    ? `<img class="logo" src="${logoDataUri}" alt="Orbittest" width="34" height="34">`
    : `<div class="logo logo-fallback"></div>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Orbittest_Client — Run Report · ${esc(report.title)}</title>
<style>
  :root{--bg:#0a0d15;--card:#111726;--inset:#0b0f19;--border:#1b2334;--text:#dce4f2;--mid:#9aa3b8;--dim:#626b80;--ok:#22c55e;--warn:#fbbf24;--err:#f87171;--blue:#4d9eff}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--text);font:14px/1.55 -apple-system,'Segoe UI',Roboto,sans-serif;padding:40px 20px}
  .wrap{max-width:880px;margin:0 auto}
  header{display:flex;align-items:center;gap:12px;margin-bottom:4px}
  header .logo{border-radius:8px;display:block}
  header .logo-fallback{width:34px;height:34px;background:radial-gradient(circle at 40% 35%,#1b3a6b,#0c1426);border:1px solid var(--border)}
  header h1{font-size:20px;margin:0}
  header .brand{font-size:12px;color:var(--dim);font-weight:600;letter-spacing:.04em;margin-top:2px}
  .sub{color:var(--dim);font-size:12.5px;margin:0 0 22px 46px}
  .verdict{display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:13px;padding:5px 12px;border-radius:999px;margin-left:46px}
  .verdict.ok{color:var(--ok);background:rgba(34,197,94,.12);border:1px solid rgba(34,197,94,.4)}
  .verdict.fail{color:var(--err);background:rgba(248,113,113,.12);border:1px solid rgba(248,113,113,.4)}
  .cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:24px 0}
  .card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:16px}
  .card .n{font-size:26px;font-weight:700}
  .card .l{font-size:11px;color:var(--mid);text-transform:uppercase;letter-spacing:.06em;margin-top:2px}
  .card .n.ok{color:var(--ok)}.card .n.err{color:var(--err)}
  .bar{height:8px;border-radius:6px;background:var(--inset);overflow:hidden;margin:6px 0 26px}
  .bar>i{display:block;height:100%;background:linear-gradient(90deg,#22c55e,#4d9eff)}
  .radar{border-radius:12px;padding:16px 18px;margin:0 0 24px;border:1px solid}
  .radar.warn{background:rgba(251,191,36,.07);border-color:rgba(251,191,36,.35)}
  .radar.ok{background:rgba(34,197,94,.07);border-color:rgba(34,197,94,.3)}
  .radar h2{font-size:14px;margin:0 0 8px}
  .radar p{margin:0 0 12px;font-size:13px;color:var(--mid)}
  .radar .radar-ok{color:var(--ok);margin:0;font-weight:600}
  .cons-req{background:var(--inset);border:1px solid var(--border);border-radius:8px;padding:10px 12px;margin-bottom:8px}
  .cons-h{display:flex;align-items:center;gap:10px;font-size:13px}
  .cons-name{font-weight:600;flex:1}
  .cons-tag{color:var(--dim);font-size:11.5px}
  .cons-list{list-style:none;margin:8px 0 0;padding:0;font:12px ui-monospace,Consolas,monospace}
  .cons-list li{padding:3px 0;display:flex;gap:10px;flex-wrap:wrap;align-items:baseline}
  .d-it{color:var(--warn);font-weight:700;white-space:nowrap}
  .d-add{color:var(--ok)}.d-rem{color:var(--err)}.d-chg{color:#e879f9}
  .group{margin-bottom:22px}
  .group h2{font-size:12px;color:var(--dim);text-transform:uppercase;letter-spacing:.07em;margin:0 0 10px;border-bottom:1px solid var(--border);padding-bottom:6px}
  .req{background:var(--card);border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:10px}
  .req-head{display:flex;align-items:center;gap:10px}
  .req-name{font-weight:600;flex:1}
  .m{font:700 11px/1 ui-monospace,Consolas,monospace;letter-spacing:.04em}
  .m-get{color:#34d399}.m-post{color:#fbbf24}.m-put{color:#818cf8}.m-patch{color:#e879f9}.m-delete{color:#f87171}.m-head,.m-options{color:#94a3b8}
  .status{font:700 12px ui-monospace,Consolas,monospace;padding:2px 8px;border-radius:6px;white-space:nowrap}
  .status.ok{color:var(--ok);background:rgba(34,197,94,.12)}.status.warn{color:var(--warn);background:rgba(251,191,36,.12)}.status.err{color:var(--err);background:rgba(248,113,113,.12)}
  .ms{color:var(--dim);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}
  .url{color:var(--mid);font:12px ui-monospace,Consolas,monospace;margin:6px 0 0;word-break:break-all}
  .req-error{color:var(--err);font-size:12.5px;margin-top:8px}
  .tests{list-style:none;margin:10px 0 0;padding:0;border-top:1px solid var(--border);padding-top:8px}
  .tests li{display:flex;align-items:baseline;gap:8px;font-size:13px;padding:2px 0}
  .tests .tick{font-weight:700}
  .tests li.pass .tick{color:var(--ok)}.tests li.fail{color:var(--err)}.tests li.fail .tick{color:var(--err)}
  .terr{color:var(--dim);font-size:12px;margin-left:6px}
  .rd{margin-top:10px;border-top:1px solid var(--border);padding-top:8px}
  .rd>summary{cursor:pointer;color:var(--blue);font-size:12.5px;font-weight:600;list-style:none;user-select:none}
  .rd>summary::-webkit-details-marker{display:none}
  .rd>summary::before{content:"▸ ";color:var(--dim)}
  .rd[open]>summary::before{content:"▾ "}
  .rd-body{padding:8px 2px 2px}
  .rd-body h4{font-size:11px;color:var(--dim);text-transform:uppercase;letter-spacing:.06em;margin:14px 0 6px}
  .rd-body h4:first-child{margin-top:6px}
  table.kv{width:100%;border-collapse:collapse;font:12px ui-monospace,Consolas,monospace}
  table.kv td{padding:3px 8px;border-bottom:1px solid var(--border);vertical-align:top;word-break:break-all}
  table.kv .hk{color:var(--blue);width:34%;white-space:nowrap}
  table.kv .hv{color:var(--text)}
  .empty{color:var(--dim);font-size:12px;margin:2px 0}
  pre{background:var(--inset);border:1px solid var(--border);border-radius:8px;padding:12px;margin:0;overflow-x:auto;font:12px/1.5 ui-monospace,Consolas,monospace;color:#a5d6ff;white-space:pre-wrap;word-break:break-word}
  footer{margin-top:30px;color:var(--dim);font-size:12px;text-align:center}
  footer a{color:var(--blue);text-decoration:none}
</style></head>
<body><div class="wrap">
  <header>${logo}<div><h1>Run Report</h1><div class="brand">ORBITTEST_CLIENT</div></div></header>
  <p class="sub">${esc(report.title)} · ${esc(generated)}</p>
  <span class="verdict ${allOk ? "ok" : "fail"}">${allOk ? "✓ All checks passed" : "✗ " + totals.failedRequests + " failed request(s), " + totals.failedAssertions + " failed assertion(s)"}</span>
  <div class="cards">
    <div class="card"><div class="n">${totals.requests}</div><div class="l">Requests</div></div>
    <div class="card"><div class="n ${totals.failedRequests ? "err" : "ok"}">${totals.requests - totals.failedRequests}/${totals.requests}</div><div class="l">Requests OK</div></div>
    <div class="card"><div class="n ${totals.failedAssertions ? "err" : "ok"}">${totals.passedAssertions}/${totals.assertions}</div><div class="l">Assertions</div></div>
    <div class="card"><div class="n">${(report.durationMs / 1000).toFixed(1)}s</div><div class="l">Duration</div></div>
  </div>
  <div class="bar"><i style="width:${passRate}%"></i></div>
  ${radarHtml}
  ${groupsHtml || '<p class="sub" style="margin-left:0">No completed requests in this run.</p>'}
  <footer>Generated by Orbittest_Client · <a href="https://orbittest.dev">orbittest.dev</a></footer>
</div></body></html>`;
}
