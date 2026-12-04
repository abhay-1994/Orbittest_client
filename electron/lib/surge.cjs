/**
 * Surge — local load/stress-testing engine (main process).
 *
 * Ramps N virtual users against ONE resolved request (v1 scope — not a whole collection) for a
 * duration, a total request count, or a fixed number of iterations per VU, aggregating
 * throughput/latency/errors in bounded memory via histogram.cjs, and pushes throttled progress
 * snapshots to the renderer.
 *
 * Deliberately no worker_threads: undici's fetch/Agent perform non-blocking socket I/O, so Node's
 * single event loop handles the concurrency fine at the ceiling this ships with (LIMITS below: 500
 * VUs / 10 min). A dedicated worker/process for isolation is a reasonable future step, not required
 * for correctness at this scale.
 *
 * Deliberately no OAuth-refresh code path: the caller (electron/main.cjs's surge:start handler)
 * flattens an OAuth2 auth into a resolved apikey-style header/query value BEFORE calling start()
 * here, so this file never needs to know oauth.cjs exists — by construction, not special-casing,
 * there is no refresh-storm risk from many concurrent virtual users.
 *
 * Singleton: v1 runs ONE Surge test at a time app-wide, matching two existing precedents (Beacon
 * is a single global proxy; the UI Runner uses a single `runnerBusy` guard) — no multi-run
 * bookkeeping is needed.
 */
const fs = require("node:fs/promises");
const path = require("node:path");
const { buildUrl, headersFromRows, applyAuth, buildBody } = require("./request-build.cjs");
const hist = require("./histogram.cjs");

const MAX_RUNS = 200; // bounded run-history archive (one record per completed RUN, not per request)
const MAX_SERIES_POINTS = 400; // ~2 minutes of history at the progress cadence below
const PROGRESS_INTERVAL_MS = 300; // throttled push, independent of actual RPS
const DEFAULT_DURATION_SEC = 30; // used only when the caller gives no duration, count, or iterations
const MAX_ITERATIONS = 1_000_000; // per-VU loop-count ceiling; the run's duration ceiling still backstops it
const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
const SAFETY_MARGIN_MS = 5000; // backstop grace period past the configured/ceiling duration

// Absolute safety ceiling for a single run. Not a paywall: it keeps a typo (50000 VUs) from turning
// a local test into an accidental flood, and bounds the memory/socket footprint of one run.
const LIMITS = Object.freeze({ maxVUs: 500, maxDurationSec: 600 });

let baseDir = null;
let emit = null; // (channel, payload) => webContents.send(channel, payload)
let run = null; // the single active/last-completed run's mutable state, or null

function configure({ dir }) {
  baseDir = dir;
}

function setEmitter(fn) {
  emit = typeof fn === "function" ? fn : null;
}

function clampInt(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// Clamp a run config against the given caps (LIMITS in the app). No duration, count, or iterations
// given -> a finite 30s default (never "run forever"). Authoritative — called from the IPC handler
// regardless of what the renderer sent, so the safety ceiling holds even for a bad renderer value.
// The three stop conditions are independent, not exclusive: whichever is set applies, and the run
// ends at whichever one is reached first.
function clampConfig(config, caps) {
  const maxVUs = Math.max(1, Number(caps?.maxVUs) || 1);
  const maxDurationSec = Math.max(1, Number(caps?.maxDurationSec) || 1);
  const vus = clampInt(config?.vus, 1, maxVUs, 1);
  const hasDuration = config?.durationSec != null;
  const hasCount = config?.requestCount != null;
  const hasIterations = config?.iterations != null;
  const durationSec = hasDuration
    ? clampInt(config.durationSec, 1, maxDurationSec, maxDurationSec)
    : hasCount || hasIterations
      ? 0
      : Math.min(DEFAULT_DURATION_SEC, maxDurationSec);
  const requestCount = hasCount ? clampInt(config.requestCount, 1, 10_000_000, 0) : 0;
  const iterations = hasIterations ? clampInt(config.iterations, 1, MAX_ITERATIONS, 0) : 0;
  const rampSec = clampInt(config?.rampSec, 0, durationSec || maxDurationSec, 0);
  return { vus, durationSec, requestCount, iterations, rampSec };
}

function statusClassKey(status, hasError) {
  if (hasError || !status) return "err";
  if (status >= 500) return "5xx";
  if (status >= 400) return "4xx";
  if (status >= 300) return "3xx";
  return "2xx";
}

// Linear ramp: virtual user `vuIndex` of `vus` waits this long before its first fire, so load
// builds smoothly across `rampSec` instead of an instant step.
function rampDelayFor(vuIndex, vus, rampSec) {
  if (!rampSec || vus <= 1) return 0;
  return Math.round((vuIndex / vus) * rampSec * 1000);
}

// Resolves early if `signal` aborts, so a ramp delay never blocks a manual Stop.
function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (ms <= 0) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

// A run-scoped dispatcher, tuned for load-test concurrency — deliberately NOT the interactive Send
// button's cached, unbounded-connections dispatcher (electron/main.cjs's chooseDispatcher). Capping
// `connections` to roughly the VU count also keeps Windows' ephemeral-port usage bounded at the
// high end of the VU range.
async function buildDispatcher(opts, vus) {
  const { Agent, ProxyAgent } = require("undici");
  const connect = {};
  if (opts.insecure) connect.rejectUnauthorized = false;
  if (opts.certPath && opts.keyPath) {
    try {
      connect.cert = await fs.readFile(opts.certPath);
      connect.key = await fs.readFile(opts.keyPath);
      if (opts.passphrase) connect.passphrase = opts.passphrase;
    } catch {
      /* unreadable cert/key — fall back to no client cert, same precedent as chooseDispatcher */
    }
  }
  const connections = Math.max(4, Math.min(vus, 512));
  const hasConnect = Object.keys(connect).length > 0;
  if (opts.proxyUrl) {
    // proxyTunnel: false — plain-http requests go to the proxy as ordinary requests (see chooseDispatcher).
    return new ProxyAgent({
      uri: opts.proxyUrl,
      proxyTunnel: false,
      connections,
      ...(hasConnect ? { requestTls: connect } : {})
    });
  }
  return new Agent({ connect, connections, pipelining: 1 });
}

// ---------- NDJSON run-history store (outside the workspace; one record per completed RUN) ----------

function storeFile() {
  return path.join(baseDir, "runs.ndjson");
}

async function readRuns() {
  try {
    const raw = await fs.readFile(storeFile(), "utf8");
    return raw
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

// Every change to the store is a read-modify-write of the whole file, so changes run one at a time.
// Two overlapping writes (a run finishing while a report is imported) would otherwise race on the
// temp file, failing one rename with ENOENT, and the slower write would drop the other's runs.
let storeQueue = Promise.resolve();

function withStore(task) {
  const result = storeQueue.then(task);
  storeQueue = result.catch(() => {});
  return result;
}

// Replace the store atomically: write a temp file, then rename it over the old one.
async function writeRuns(runs) {
  await fs.mkdir(baseDir, { recursive: true });
  const tmp = `${storeFile()}.tmp`;
  await fs.writeFile(tmp, runs.map((r) => JSON.stringify(r)).join("\n") + "\n");
  await fs.rename(tmp, storeFile());
}

function appendRun(summary) {
  if (!baseDir) return Promise.resolve();
  return withStore(async () => {
    try {
      const runs = await readRuns();
      runs.push(summary);
      await writeRuns(runs.slice(-MAX_RUNS));
    } catch {
      /* best-effort — a failed history write shouldn't undo a completed run */
    }
  });
}

/**
 * Merge runs read out of a shared `.otc` report into this machine's history so they survive a
 * restart and appear in the History list like any other run.
 *
 * The renderer has already validated and normalized the file (src/lib/surge-report.ts is the single
 * parsing path); this re-checks identity only, because it is what actually writes the store.
 * Deduped by runId so re-importing the same file — or a file that overlaps one already imported —
 * adds nothing rather than piling up copies. Every merged run is stamped `imported`, which is what
 * keeps it out of your own baseline comparisons.
 */
async function importRuns(runs, source) {
  if (!baseDir) return { ok: false, error: "The run history store isn't ready yet." };
  const incoming = (Array.isArray(runs) ? runs : []).filter(
    (r) => r && typeof r.runId === "string" && r.runId && Number.isFinite(Number(r.ts))
  );
  if (!incoming.length) return { ok: false, error: "That report contained no readable runs." };
  return withStore(() => mergeRuns(incoming, source));
}

async function mergeRuns(incoming, source) {
  try {
    const existing = await readRuns();
    const seen = new Set(existing.map((r) => r.runId));
    const added = [];
    for (const run of incoming) {
      if (seen.has(run.runId)) continue;
      seen.add(run.runId);
      added.push({ ...run, imported: { at: Date.now(), from: String(source || "") } });
    }
    if (added.length) await writeRuns(existing.concat(added).slice(-MAX_RUNS));
    return { ok: true, added: added.length, skipped: incoming.length - added.length, runs: added };
  } catch (error) {
    return { ok: false, error: `Could not save the imported report: ${error.message}` };
  }
}

async function history(limit) {
  const runs = await withStore(readRuns); // after any pending write, so a finished run is included
  const n = Number(limit) || 0;
  return n > 0 ? runs.slice(-n) : runs;
}

function clearHistory() {
  return withStore(async () => {
    try {
      await fs.unlink(storeFile());
    } catch {
      /* already gone */
    }
    return { ok: true };
  });
}

// ---------- fire loop ----------

async function fireOnce(r) {
  r.requestsSent++;
  const { request, environment, multipartBody } = r.template;
  const startedAt = Date.now();
  const timeoutMs =
    Number(request.settings?.timeoutMs) > 0 ? Number(request.settings.timeoutMs) : DEFAULT_REQUEST_TIMEOUT_MS;
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
  let signal = r.controller.signal;
  try {
    signal = AbortSignal.any([r.controller.signal, timeoutController.signal]);
  } catch {
    /* AbortSignal.any unavailable — fall back to the run-level signal only (Stop still works;
       a hung target just won't be individually timed out per-request). */
  }

  let ok;
  let status = 0;
  try {
    // Re-resolved fresh on every fire (cheap string work) so dynamic values like {{$randomUUID}}
    // roll naturally each request; OAuth was already flattened to a plain header/query value by
    // the caller, so this is the exact same pure pipeline the interactive Send button uses.
    const url = buildUrl(request, environment);
    const headers = headersFromRows(request.headers, environment);
    applyAuth(request, environment, url, headers);
    let body;
    if (request.bodyType === "multipart") {
      // Prebuilt once by electron/main.cjs's surge:start handler (see the comment there) — reused
      // as-is on every fire. Drop any manual Content-Type row so undici can set its own boundary.
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === "content-type") delete headers[key];
      }
      body = multipartBody;
    } else {
      body = buildBody(request, environment, headers);
    }
    const fetchOptions = {
      method: request.method,
      headers,
      body,
      redirect: request.settings?.followRedirects !== false ? "follow" : "manual",
      signal
    };
    if (r.dispatcher) fetchOptions.dispatcher = r.dispatcher;
    const res = await fetch(url, fetchOptions);
    const buf = Buffer.from(await res.arrayBuffer());
    r.bytesReceived += buf.length;
    status = res.status;
    ok = true;
  } catch {
    if (r.controller.signal.aborted) {
      // The RUN was stopped (not a per-request timeout) — don't count this as an error, it would
      // otherwise produce a misleading error spike at the exact moment of a manual Stop.
      clearTimeout(timer);
      return;
    }
    ok = false;
  } finally {
    clearTimeout(timer);
  }

  const durationMs = Date.now() - startedAt;
  r.requestsCompleted++;
  const cls = statusClassKey(status, !ok);
  r.statusCounts[cls] = (r.statusCounts[cls] || 0) + 1;
  if (!ok) r.errors++;
  hist.record(r.hist, durationMs);
}

async function vuLoop(r, vuIndex) {
  const delay = rampDelayFor(vuIndex, r.config.vus, r.config.rampSec);
  if (delay > 0) await sleep(delay, r.controller.signal);
  if (r.controller.signal.aborted) return;
  r.activeVUs++;
  try {
    // `iteration` is this VU's OWN fire count, deliberately not shared state: `iterations: 1` with
    // no ramp is therefore exactly one simultaneous wave of `vus` requests (JMeter's loop count),
    // whereas the run-wide `requestCount` is a shared budget the fastest VUs eat unevenly.
    for (let iteration = 0; ; iteration++) {
      if (r.controller.signal.aborted) break;
      if (r.deadlineAt && Date.now() >= r.deadlineAt) break;
      if (r.config.requestCount && r.requestsSent >= r.config.requestCount) break;
      if (r.config.iterations && iteration >= r.config.iterations) break;
      await fireOnce(r);
    }
  } finally {
    r.activeVUs = Math.max(0, r.activeVUs - 1);
  }
}

// ---------- snapshots + progress ----------

function snapshotOf(r) {
  const now = Date.now();
  const elapsedMs = now - r.startedAt;
  return {
    runId: r.runId,
    running: !r.done,
    startedAt: r.startedAt,
    elapsedMs,
    activeVUs: r.activeVUs,
    targetVUs: r.config.vus,
    // 0 unless this is an iterations run — the report words a one-wave run differently from a
    // continuously-looping one, and the live dashboard has no other access to the config.
    targetIterations: r.config.iterations,
    requestsSent: r.requestsSent,
    requestsCompleted: r.requestsCompleted,
    requestsInFlight: Math.max(0, r.requestsSent - r.requestsCompleted),
    errors: r.errors,
    bytesReceived: r.bytesReceived,
    rps: r.instantRps || 0,
    avgRps: elapsedMs > 0 ? (r.requestsCompleted / elapsedMs) * 1000 : 0,
    latency: {
      p50: hist.percentile(r.hist, 50),
      p90: hist.percentile(r.hist, 90),
      p95: hist.percentile(r.hist, 95),
      p99: hist.percentile(r.hist, 99),
      min: r.hist.count ? r.hist.min : 0,
      max: r.hist.max,
      avg: hist.mean(r.hist)
    },
    // The full bucket distribution, not just percentiles — cheap (16 fixed buckets) and lets the
    // report show a real latency histogram (e.g. a bimodal spread a single p95 number would hide).
    latencyHistogram: { edges: r.hist.edges, buckets: [...r.hist.buckets] },
    statusCounts: { ...r.statusCounts },
    series: r.series.slice(-MAX_SERIES_POINTS),
    done: r.done,
    stopReason: r.stopReason || undefined,
    error: r.error || null,
    requestId: r.requestMeta.id || "",
    requestName: r.requestMeta.name,
    requestMethod: r.requestMeta.method,
    requestUrl: r.requestMeta.url
  };
}

function tickProgress(r) {
  const now = Date.now();
  const dtSec = Math.max(0.001, (now - r.lastTickAt) / 1000);
  const deltaCompleted = r.requestsCompleted - r.lastTickCompleted;
  const deltaErrors = r.errors - r.lastTickErrors;
  r.instantRps = deltaCompleted / dtSec;
  r.series.push({
    t: now - r.startedAt,
    rps: r.instantRps,
    p95: hist.percentile(r.hist, 95),
    errors: deltaErrors
  });
  if (r.series.length > MAX_SERIES_POINTS) r.series.shift();
  r.lastTickAt = now;
  r.lastTickCompleted = r.requestsCompleted;
  r.lastTickErrors = r.errors;
  if (emit) emit("surge:progress", snapshotOf(r));
}

function summaryOf(r) {
  const snap = snapshotOf(r);
  return {
    runId: snap.runId,
    ts: r.startedAt,
    config: r.config,
    durationMs: Date.now() - r.startedAt,
    requestsSent: snap.requestsSent,
    requestsCompleted: snap.requestsCompleted,
    errors: snap.errors,
    bytesReceived: snap.bytesReceived,
    avgRps: snap.avgRps,
    latency: snap.latency,
    latencyHistogram: snap.latencyHistogram,
    statusCounts: snap.statusCounts,
    series: snap.series,
    stopReason: r.stopReason,
    requestId: snap.requestId,
    requestName: snap.requestName,
    requestMethod: snap.requestMethod,
    requestUrl: snap.requestUrl
  };
}

// ---------- lifecycle ----------

async function start({ config, caps, request, environment, multipartBody, dispatcherOpts, requestMeta }) {
  if (run && !run.done)
    return { ok: false, error: "A Surge run is already active. Stop it before starting another." };

  const clamped = clampConfig(config, caps);
  const startedAt = Date.now();
  const runId = `surge_${startedAt}_${Math.random().toString(36).slice(2, 8)}`;
  const controller = new AbortController();
  const dispatcher = await buildDispatcher(dispatcherOpts || {}, clamped.vus);

  const r = {
    runId,
    config: clamped,
    template: { request, environment: environment || null, multipartBody },
    dispatcher,
    controller,
    startedAt,
    deadlineAt: clamped.durationSec > 0 ? startedAt + clamped.durationSec * 1000 : null,
    hist: hist.createHistogram(),
    requestsSent: 0,
    requestsCompleted: 0,
    errors: 0,
    bytesReceived: 0,
    activeVUs: 0,
    statusCounts: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, err: 0 },
    series: [],
    lastTickAt: startedAt,
    lastTickCompleted: 0,
    lastTickErrors: 0,
    instantRps: 0,
    done: false,
    stopReason: null,
    error: null,
    requestMeta: requestMeta || { id: "", name: "", method: request.method, url: "" }
  };
  run = r;

  const progressTimer = setInterval(() => tickProgress(r), PROGRESS_INTERVAL_MS);
  progressTimer.unref?.();

  // Absolute safety backstop, independent of the configured duration — so a misbehaving VU loop
  // (or a caps/config bug) can never keep firing indefinitely.
  const ceilingMs =
    Math.max(clamped.durationSec, Number(caps?.maxDurationSec) || DEFAULT_DURATION_SEC) * 1000 +
    SAFETY_MARGIN_MS;
  const safetyTimer = setTimeout(() => {
    if (!r.done) {
      r.stopReason = "ceiling";
      controller.abort();
    }
  }, ceilingMs);
  safetyTimer.unref?.();

  r.runPromise = Promise.all(Array.from({ length: clamped.vus }, (_, i) => vuLoop(r, i)))
    .catch((err) => {
      r.error = err && err.message ? err.message : String(err);
    })
    .then(async () => {
      clearInterval(progressTimer);
      clearTimeout(safetyTimer);
      r.done = true;
      if (!r.stopReason) {
        if (r.config.requestCount && r.requestsSent >= r.config.requestCount) r.stopReason = "count";
        // Every VU finished its loop count without the (optional) deadline being the thing that
        // stopped them — checking the deadline rather than just "iterations was set" keeps the
        // reason honest if a caller ever sets both.
        else if (r.config.iterations && !(r.deadlineAt && Date.now() >= r.deadlineAt))
          r.stopReason = "iterations";
        else r.stopReason = "duration";
      }
      try {
        await r.dispatcher.close();
      } catch {
        /* best effort */
      }
      await appendRun(summaryOf(r));
      if (emit) emit("surge:progress", snapshotOf(r));
    });

  return { ok: true, runId, config: clamped };
}

function stop() {
  if (!run || run.done) return { ok: true };
  run.stopReason = "manual";
  run.controller.abort();
  return { ok: true };
}

function status() {
  return run ? snapshotOf(run) : null;
}

module.exports = {
  LIMITS,
  configure,
  setEmitter,
  start,
  stop,
  status,
  history,
  importRuns,
  clearHistory,
  // exported for tests
  clampConfig,
  statusClassKey,
  rampDelayFor
};
