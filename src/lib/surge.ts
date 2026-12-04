// Renderer-side Surge (load testing) helpers. Pure, no I/O — the authoritative clamp lives in
// electron/lib/surge.cjs's clampConfig, run against the real safety caps at IPC-handler time; this
// is a client-side PREVIEW of that same clamp so the form fields cap visually before submit, never
// the enforcement boundary itself (a patched renderer still can't exceed what the main process allows).

import type {
  SurgeLatency,
  SurgeLatencyHistogram,
  SurgeRunConfig,
  SurgeRunSummary,
  SurgeSeriesPoint,
  SurgeStatusCounts
} from "../vite-env";

export function clampSurgeConfig(
  config: SurgeRunConfig,
  caps: { maxVUs: number; maxDurationSec: number }
): SurgeRunConfig {
  const maxVUs = Math.max(1, Math.round(caps.maxVUs) || 1);
  const maxDurationSec = Math.max(1, Math.round(caps.maxDurationSec) || 1);
  const vus = Math.min(maxVUs, Math.max(1, Math.round(config.vus) || 1));
  const durationSec =
    config.durationSec != null
      ? Math.min(maxDurationSec, Math.max(1, Math.round(config.durationSec)))
      : undefined;
  const requestCount = config.requestCount != null ? Math.max(1, Math.round(config.requestCount)) : undefined;
  const iterations = config.iterations != null ? Math.max(1, Math.round(config.iterations)) : undefined;
  const rampSec =
    config.rampSec != null
      ? Math.max(0, Math.min(durationSec ?? maxDurationSec, Math.round(config.rampSec)))
      : undefined;
  return { ...config, vus, durationSec, requestCount, iterations, rampSec };
}

const PRIVATE_IPV4 = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/;

/**
 * Best-effort heuristic (localhost/loopback/private-range host) used only to decide whether to
 * show a pre-flight "this will generate real load" confirmation before a large Surge run — UX
 * only, not a security control (a target can still be a real service reachable at a private IP).
 */
export function looksLikeLocalTarget(url: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (hostname === "localhost" || hostname === "::1" || hostname === "[::1]") return true;
  return PRIVATE_IPV4.test(hostname);
}

export function formatRps(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0";
  if (n < 10) return n.toFixed(1);
  return Math.round(n).toLocaleString();
}

// ---------- report: baseline comparison ----------
// "Did this get better or worse since last time" is the first question anyone asks after a load
// test, and every other local/GUI load-testing tool leaves that diff to you. Surge answers it
// automatically by comparing the just-finished run against the most recent PRIOR run of the same
// saved request.

export type SurgeBaselineStats = {
  avgRps: number;
  latency: SurgeLatency;
  errors: number;
  requestsCompleted: number;
};

export type SurgeBaselineDiff = {
  rpsDeltaPct: number;
  p95DeltaMs: number;
  p95DeltaPct: number;
  /** Percentage-POINT change in error rate (e.g. +2.5 = error rate rose from 1% to 3.5%), not a relative %. */
  errorRateDeltaPts: number;
  verdict: "better" | "worse" | "similar";
};

// Thresholds are deliberately conservative (a Surge run's own run-to-run noise on a healthy target
// is usually a few percent) so "worse"/"better" only fires on a change worth a human looking at.
const WORSE_P95_PCT = 15;
const WORSE_ERROR_PTS = 2;
const WORSE_RPS_PCT = -15;
const BETTER_P95_PCT = -15;
const BETTER_RPS_PCT = -5;

function errorRatePct(stats: SurgeBaselineStats): number {
  return stats.requestsCompleted ? (stats.errors / stats.requestsCompleted) * 100 : 0;
}

export function diffAgainstBaseline(
  current: SurgeBaselineStats,
  baseline: SurgeBaselineStats
): SurgeBaselineDiff {
  const rpsDeltaPct = baseline.avgRps > 0 ? ((current.avgRps - baseline.avgRps) / baseline.avgRps) * 100 : 0;
  const p95DeltaMs = current.latency.p95 - baseline.latency.p95;
  const p95DeltaPct = baseline.latency.p95 > 0 ? (p95DeltaMs / baseline.latency.p95) * 100 : 0;
  const errorRateDeltaPts = errorRatePct(current) - errorRatePct(baseline);

  let verdict: SurgeBaselineDiff["verdict"] = "similar";
  if (p95DeltaPct >= WORSE_P95_PCT || errorRateDeltaPts >= WORSE_ERROR_PTS || rpsDeltaPct <= WORSE_RPS_PCT) {
    verdict = "worse";
  } else if (p95DeltaPct <= BETTER_P95_PCT && errorRateDeltaPts <= 0 && rpsDeltaPct >= BETTER_RPS_PCT) {
    verdict = "better";
  }
  return { rpsDeltaPct, p95DeltaMs, p95DeltaPct, errorRateDeltaPts, verdict };
}

/** Plain-English summary of what changed — the caller prefixes it with "vs your last run (Xh ago)". */
export function describeBaselineDiff(diff: SurgeBaselineDiff): string {
  const parts: string[] = [];
  if (Math.abs(diff.p95DeltaPct) >= 3) {
    parts.push(
      `p95 latency is ${Math.abs(Math.round(diff.p95DeltaPct))}% ${diff.p95DeltaMs >= 0 ? "slower" : "faster"}`
    );
  }
  if (Math.abs(diff.errorRateDeltaPts) >= 0.5) {
    parts.push(
      diff.errorRateDeltaPts >= 0
        ? `error rate rose ${diff.errorRateDeltaPts.toFixed(1)} pts`
        : `error rate dropped ${Math.abs(diff.errorRateDeltaPts).toFixed(1)} pts`
    );
  }
  if (Math.abs(diff.rpsDeltaPct) >= 5) {
    parts.push(
      `throughput is ${Math.abs(Math.round(diff.rpsDeltaPct))}% ${diff.rpsDeltaPct >= 0 ? "higher" : "lower"}`
    );
  }
  return parts.length ? parts.join(", ") : "no meaningful change";
}

/** The closest PRIOR run (by timestamp) of the same saved request — the correct baseline even when
 *  browsing an old History entry, not just "the most recent run overall".
 *
 *  Runs imported from a shared `.otc` file are never eligible: they were measured on someone else's
 *  machine, network, and target, so "p95 is 40% slower than last time" would be comparing two
 *  different experiments. A colleague's report is there to be read, not to silently redefine your
 *  own baseline. */
export function findPreviousRun(
  history: SurgeRunSummary[],
  requestId: string,
  current: { runId: string; ts: number }
): SurgeRunSummary | null {
  const priors = history.filter(
    (r) => !r.imported && r.requestId === requestId && r.runId !== current.runId && r.ts < current.ts
  );
  if (!priors.length) return null;
  return priors.reduce((latest, r) => (r.ts > latest.ts ? r : latest));
}

// ---------- report: breaking-point / bottleneck detection ----------
// No mainstream GUI load-testing tool auto-diagnoses WHERE a target started to degrade — you're
// expected to eyeball the RPS/latency graphs yourself. This walks the same time series the charts
// already render and reports the first point where either latency inflects sharply above its own
// early-run baseline, or errors start appearing on a sustained (not just one transient blip) basis.

export type SurgeBreakingPoint = { atMs: number; rps: number; p95: number; cause: "latency" | "errors" };

export const MIN_POINTS_FOR_ANALYSIS = 6; // too short a run to say anything meaningful about a trend — exported so the UI can gate on the same threshold rather than duplicate it
const BASELINE_FRACTION = 0.2; // first ~20% of ticks (still ramping/warm) establish "healthy" p95
const LATENCY_RELATIVE_JUMP = 2; // p95 at least 2x the healthy baseline...
const LATENCY_ABSOLUTE_FLOOR_MS = 50; // ...AND at least 50ms worse in absolute terms (ignores noise
// on an endpoint that's merely gone from 2ms to 5ms, which is still fast).
const ERROR_WINDOW = 3; // look at the last 3 ticks (~900ms at the default progress cadence)...
const ERROR_WINDOW_MIN_HITS = 2; // ...at least 2 of which must have a fresh error, not just one blip.

export function findBreakingPoint(series: SurgeSeriesPoint[]): SurgeBreakingPoint | null {
  if (series.length < MIN_POINTS_FOR_ANALYSIS) return null;
  const baselineCount = Math.max(2, Math.round(series.length * BASELINE_FRACTION));
  const baselineP95 = series.slice(0, baselineCount).reduce((sum, p) => sum + p.p95, 0) / baselineCount;

  for (let i = baselineCount; i < series.length; i++) {
    const point = series[i];
    if (
      point.p95 >= baselineP95 * LATENCY_RELATIVE_JUMP &&
      point.p95 - baselineP95 >= LATENCY_ABSOLUTE_FLOOR_MS
    ) {
      return { atMs: point.t, rps: point.rps, p95: point.p95, cause: "latency" };
    }
    const window = series.slice(Math.max(0, i - ERROR_WINDOW + 1), i + 1);
    if (
      window.length === ERROR_WINDOW &&
      window.filter((p) => p.errors > 0).length >= ERROR_WINDOW_MIN_HITS
    ) {
      return { atMs: point.t, rps: point.rps, p95: point.p95, cause: "errors" };
    }
  }
  return null;
}

export function describeBreakingPoint(bp: SurgeBreakingPoint | null): string {
  if (!bp) return "No degradation detected — throughput and latency held steady for the whole run.";
  const atSec = Math.max(0, Math.round(bp.atMs / 1000));
  if (bp.cause === "errors") {
    return `Errors started appearing consistently around ${formatRps(bp.rps)} req/s (~${atSec}s in) — likely where the target began rejecting or failing requests.`;
  }
  return `Latency started climbing sharply around ${formatRps(bp.rps)} req/s (~${atSec}s in, p95 reached ${Math.round(bp.p95)}ms) — a good signal of where this target starts to saturate.`;
}

// ---------- report: plain-English summary ----------
// Every number the dashboard shows (p95, RPS, the 4xx/5xx/err chips) assumes the reader already
// knows how to read a load test. summarizeRun restates the SAME run as sentences: what happened,
// what each number means for a real user, and what to change before running it again. Pure and
// tested so a run reads identically in the live dashboard and in a History entry.

export type SurgeTone = "good" | "warn" | "bad" | "neutral";
export type SurgeSummaryPoint = { label: string; text: string; tone: SurgeTone };
export type SurgeSummary = {
  tone: SurgeTone;
  headline: string;
  points: SurgeSummaryPoint[];
  nextSteps: string[];
};

export type SurgeSummaryInput = {
  vus: number;
  /** Fires per VU when the run was bounded that way — only used to word the Throughput point, since
   *  "each firing again as soon as the last answered" is wrong for a single simultaneous wave. */
  iterations?: number;
  durationMs: number;
  requestsCompleted: number;
  /** Transport-level failures ONLY (no response at all). The engine does not count a 4xx/5xx here. */
  errors: number;
  avgRps: number;
  latency: SurgeLatency;
  statusCounts: SurgeStatusCounts;
};

/** A duration the way a person says it: 240ms, 1.5s, 13s. */
export function formatLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
}

/** How a wait of this length actually feels to whoever is using the app on the other end. */
function feelOfLatency(ms: number): string {
  if (ms < 100) return "That feels instant.";
  if (ms < 300) return "That feels fast.";
  if (ms < 1000) return "That's noticeable, but most people accept it.";
  if (ms < 3000) return "That's slow enough that the app feels like it's hanging.";
  return "That's past the point where people (and a lot of HTTP clients) stop waiting.";
}

function runLength(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 90) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rest = sec % 60;
  return rest ? `${min}m ${rest}s` : `${min}m`;
}

const pct = (n: number): string => (n >= 10 ? String(Math.round(n)) : n.toFixed(1));
/** Request counts run into the tens of thousands — group them so they stay readable in prose. */
const count = (n: number): string => n.toLocaleString();

export function summarizeRun(input: SurgeSummaryInput): SurgeSummary {
  const { vus, iterations, durationMs, requestsCompleted, errors, avgRps, latency, statusCounts } = input;
  const users = `${vus} virtual user${vus === 1 ? "" : "s"}`;

  if (requestsCompleted === 0) {
    return {
      tone: "bad",
      headline: `Nothing came back from the target, so there are no results to read — ${users} started, but not one request completed.`,
      points: [],
      nextSteps: [
        "Open the request and send it once on its own — if a single request can't reach the target, a load test can't either.",
        "Check the URL, and that the server is running and reachable from this machine."
      ]
    };
  }

  // "Failed" here means "did not come back with a success status" — deliberately WIDER than the
  // engine's `errors` (which counts only requests that got no response at all). A run where every
  // response is a 500 has an error rate of 0% but is not a working target, and that trap is exactly
  // what trips up someone reading this screen for the first time.
  const succeeded = statusCounts["2xx"] + statusCounts["3xx"];
  const failed = Math.max(0, requestsCompleted - succeeded);
  const failedPct = (failed / requestsCompleted) * 100;
  const errorRatePct = (errors / requestsCompleted) * 100;
  const badStatus = statusCounts["4xx"] + statusCounts["5xx"];

  let tone: SurgeTone;
  let headline: string;
  if (failedPct >= 25) {
    headline = `This target couldn't keep up with ${users} — ${pct(failedPct)}% of the ${count(requestsCompleted)} requests it handled did not succeed.`;
    tone = "bad";
  } else if (failedPct > 0) {
    headline = `Mostly working under ${users}: ${count(succeeded)} of ${count(requestsCompleted)} requests succeeded, but ${count(failed)} didn't — so this target isn't fully comfortable at this load.`;
    tone = "warn";
  } else if (latency.p95 >= 3000) {
    headline = `Nothing failed under ${users}, but it got slow — the slowest 5% of requests took ${formatLatency(latency.p95)} or more.`;
    tone = "warn";
  } else if (latency.p95 >= 1000) {
    headline = `Every request succeeded under ${users}, though the slowest 5% slowed to ${formatLatency(latency.p95)}.`;
    tone = "warn";
  } else {
    headline = `Healthy run — all ${count(requestsCompleted)} requests succeeded under ${users}, and even the slowest 5% came back in ${formatLatency(latency.p95)}.`;
    tone = "good";
  }

  const points: SurgeSummaryPoint[] = [];

  points.push({
    label: "Speed",
    text: `Half the requests finished in under ${formatLatency(latency.p50)}, and the slowest 5% took ${formatLatency(latency.p95)} or more — that slowest-5% number is what "p95 latency" above means. ${feelOfLatency(latency.p95)}`,
    tone: latency.p95 < 1000 ? "good" : latency.p95 < 3000 ? "warn" : "bad"
  });

  // Each part is countless so a single-category failure can read as one clean sentence ("The other
  // 70 never came back at all…") instead of repeating the number ("The other 70: 70 never came…").
  const failureParts: Array<{ count: number; text: string }> = [];
  if (statusCounts["5xx"]) {
    failureParts.push({
      count: statusCounts["5xx"],
      text: "returned a 5xx server error (the server took the request and then broke handling it)"
    });
  }
  if (statusCounts["4xx"]) {
    failureParts.push({
      count: statusCounts["4xx"],
      text: "were rejected with a 4xx (the server understood the request and refused it — wrong URL, missing or expired auth, or an invalid body; usually a problem with the request itself, not with load)"
    });
  }
  if (statusCounts.err) {
    failureParts.push({
      count: statusCounts.err,
      text: "never came back at all (timed out, refused, or dropped the connection — the classic sign of a target at its limit)"
    });
  }
  const failureText =
    failureParts.length === 1 && failureParts[0].count === failed
      ? `The other ${count(failed)} ${failureParts[0].text}.`
      : `The other ${count(failed)}: ${failureParts.map((part) => `${count(part.count)} ${part.text}`).join("; ")}.`;
  points.push({
    label: "Reliability",
    text: failureParts.length
      ? `${count(succeeded)} of ${count(requestsCompleted)} requests came back with a success status. ${failureText}`
      : `All ${count(requestsCompleted)} requests came back with a success status — nothing failed.`,
    tone: failed === 0 ? "good" : failedPct >= 25 ? "bad" : "warn"
  });

  points.push({
    label: "Throughput",
    text:
      iterations === 1
        ? `${users} each fired the request once, all at the same moment — the whole wave was answered in ${runLength(durationMs)}, about ${formatRps(avgRps)} requests per second. This measures how a target copes with a burst, not with sustained load.`
        : iterations
          ? `${users} each fired the request ${iterations} times in a row — ${count(requestsCompleted)} requests in ${runLength(durationMs)}, about ${formatRps(avgRps)} per second (roughly ${Math.round(avgRps * 60).toLocaleString()} a minute).`
          : `The target served about ${formatRps(avgRps)} requests per second on average (roughly ${Math.round(avgRps * 60).toLocaleString()} a minute) while ${users} — simulated clients, each firing the request again as soon as the last one answered — hit it for ${runLength(durationMs)}.`,
    tone: "neutral"
  });

  // The Error rate tile can read reassuringly low while most responses are 4xx/5xx. Say so plainly
  // rather than letting the number quietly mislead.
  if (badStatus > 0 && failed > errors) {
    points.push({
      label: "About that error rate",
      text: `The Error rate above (${pct(errorRatePct)}%) counts only requests that got no response at all. Another ${count(badStatus)} did come back — with a 4xx or 5xx status — so the share of requests that didn't actually work is ${pct(failedPct)}%.`,
      tone: "warn"
    });
  }

  const nextSteps: string[] = [];
  if (statusCounts["4xx"] > 0 && statusCounts["4xx"] >= failed / 2) {
    nextSteps.push(
      `Send this request once from the editor before load testing it — ${count(statusCounts["4xx"])} of the failures were 4xx rejections, which usually means the URL, auth, or body needs fixing rather than the server being overloaded.`
    );
  }
  if (statusCounts.err > 0 || statusCounts["5xx"] > 0) {
    nextSteps.push(
      `Re-run with fewer virtual users (try ${Math.max(1, Math.floor(vus / 2))}) to find the load this target handles cleanly — that number is its real capacity today.`
    );
  }
  if (failed === 0 && latency.p95 >= 1000) {
    nextSteps.push(
      `Nothing broke, so latency is the limit here — look at what the endpoint does per request (database queries, calls to other services) at around ${formatRps(avgRps)} req/s.`
    );
  }
  if (failed === 0 && latency.p95 < 1000) {
    nextSteps.push(
      `Nothing broke at ${users} — raise the virtual users (or add a ramp-up) until something does, to find this target's ceiling.`
    );
  }
  nextSteps.push(
    "Change one thing, then run it again — Surge compares the next run against this one automatically."
  );

  return { tone, headline, points, nextSteps };
}

// ---------- report: latency distribution ----------
// The histogram already computes fixed buckets to derive percentiles server-side; surfacing the
// buckets themselves (not just p50/p90/p95/p99) reveals shapes percentiles alone hide, like a
// bimodal spread from a cold connection pool. Trims leading/trailing empty buckets so a fast,
// consistent endpoint doesn't render a long tail of zero-count bars.

export function histogramBars(hist: SurgeLatencyHistogram): Array<{ label: string; count: number }> {
  const bars = hist.buckets.map((count, i) => {
    const lo = i === 0 ? 0 : hist.edges[i - 1];
    const hi = i < hist.edges.length ? hist.edges[i] : null;
    const label = hi === null ? `${lo}ms+` : lo === 0 ? `<${hi}ms` : `${lo}–${hi}ms`;
    return { label, count };
  });
  let start = 0;
  let end = bars.length;
  while (start < end && bars[start].count === 0) start++;
  while (end > start && bars[end - 1].count === 0) end--;
  return bars.slice(start, end);
}
