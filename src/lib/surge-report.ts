/**
 * `.otc` — the portable Orbittest Client report file.
 *
 * A Surge run's results only live in this machine's local NDJSON history, which makes "send me the
 * load test" impossible without screenshots. A `.otc` file is that run's complete record — config,
 * latency percentiles + histogram, status breakdown, and the full time series — so anyone with
 * Orbittest can open it and read the SAME report screen the person who ran it saw, charts and
 * plain-English summary included.
 *
 * It is JSON with an identifying envelope, not a bespoke binary: readable in any editor, diffable in
 * git, and forward-compatible (an unknown newer `version` is refused with a clear message rather
 * than half-parsed). The envelope carries an ARRAY of runs even though exporting one report is the
 * common case — a file that can already hold several costs nothing now and avoids a format break
 * later.
 *
 * Everything here is pure: the main process only reads and writes the bytes, so the one validation
 * path is this one, and it is unit-tested against hand-broken files.
 */

import type { SurgeRunSummary, SurgeStopReason } from "../vite-env";

/** Anything else in a file's `stopReason` is treated as "duration" rather than rendered raw. */
const STOP_REASONS: SurgeStopReason[] = ["duration", "count", "iterations", "manual", "ceiling"];

export const OTC_FORMAT = "orbittest-client.surge-report";
/** Bump only for a BREAKING change. Additive fields don't need it — the parser fills defaults. */
export const OTC_VERSION = 1;
export const OTC_EXTENSION = "otc";

export type SurgeReportDocument = {
  format: string;
  version: number;
  /** When the file was written (not when the run happened — that's each run's own `ts`). */
  exportedAt: number;
  generator?: string;
  runs: SurgeRunSummary[];
};

export type ParseReportResult =
  | { ok: true; doc: SurgeReportDocument; runs: SurgeRunSummary[] }
  | { ok: false; error: string };

export const REDACTED = "***";

/**
 * Mask query-string values in a URL bound for a file someone else will read.
 *
 * A run record stores the FULLY RESOLVED target URL, so a request with `?token={{apiKey}}` has a
 * live credential sitting in it — which is exactly why Preflight already flags secrets in a URL as
 * `danger` (query strings leak into proxy and server logs). Exporting that verbatim would hand the
 * credential to everyone the report is forwarded to.
 *
 * Keys are kept and only values masked: which parameters the tested endpoint took is part of
 * reading the report, the values never are. The fragment is dropped wholesale — implicit-flow
 * tokens live there and it carries nothing worth reading. This affects only the exported copy; the
 * local History entry keeps the real URL.
 */
export function redactUrlForSharing(url: string): string {
  if (!url) return "";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    // Unparseable — cut at the first delimiter rather than guess where a secret starts and ends.
    return url.split(/[?#]/)[0];
  }
  const keys = [...parsed.searchParams.keys()];
  // Built by hand rather than via URLSearchParams, which would percent-encode the mask itself
  // (`%2A%2A%2A`) and collapse repeated keys.
  parsed.search = keys.length
    ? `?${keys.map((key) => `${encodeURIComponent(key)}=${REDACTED}`).join("&")}`
    : "";
  parsed.hash = "";
  return parsed.toString();
}

/** Builds the shareable document. Redaction happens HERE, at the one boundary where a run leaves
 *  this machine, so no caller can accidentally export an unmasked record. */
export function buildReportDocument(runs: SurgeRunSummary[], generator?: string): SurgeReportDocument {
  return {
    format: OTC_FORMAT,
    version: OTC_VERSION,
    exportedAt: Date.now(),
    ...(generator ? { generator } : {}),
    runs: runs.map((run) => ({ ...run, requestUrl: redactUrlForSharing(run.requestUrl) }))
  };
}

/** Pretty-printed on purpose: a report someone else opens in an editor should be readable, and the
 *  size difference is irrelevant next to the bounded (<=400 point) time series. */
export function serializeReport(doc: SurgeReportDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function stamp(ts: number): string {
  const d = new Date(Number.isFinite(ts) ? ts : Date.now());
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** A filename that says what the report IS at a glance in a chat window or a downloads folder —
 *  method, request, and when it ran — rather than an opaque run id. */
export function suggestedReportFileName(
  run: Pick<SurgeRunSummary, "requestMethod" | "requestName" | "requestUrl" | "ts">,
  extension: string = OTC_EXTENSION
): string {
  const name = slug(run.requestName || run.requestUrl || "request") || "request";
  const method = slug(run.requestMethod || "") || "run";
  return `surge-report-${method}-${name}-${stamp(run.ts)}.${extension}`;
}

const NUM = (value: unknown, fallback = 0): number =>
  Number.isFinite(Number(value)) ? Number(value) : fallback;

function normalizeLatency(value: unknown): SurgeRunSummary["latency"] {
  const l = (value || {}) as Record<string, unknown>;
  return {
    p50: NUM(l.p50),
    p90: NUM(l.p90),
    p95: NUM(l.p95),
    p99: NUM(l.p99),
    min: NUM(l.min),
    max: NUM(l.max),
    avg: NUM(l.avg)
  };
}

function normalizeStatusCounts(value: unknown): SurgeRunSummary["statusCounts"] {
  const s = (value || {}) as Record<string, unknown>;
  return {
    "2xx": NUM(s["2xx"]),
    "3xx": NUM(s["3xx"]),
    "4xx": NUM(s["4xx"]),
    "5xx": NUM(s["5xx"]),
    err: NUM(s.err)
  };
}

/**
 * Coerce one entry into a run the report screen can render without crashing, or null if it isn't a
 * run at all. Deliberately lenient about MISSING fields (a hand-trimmed or older file still opens,
 * just with zeros) and strict only about identity — `runId` and `ts` are what History keys and
 * sorts on, so an entry without them has nowhere to go. Array fields are the crash risk: the charts
 * and histogram map over them directly, so they are always returned as arrays.
 */
function normalizeRun(value: unknown): SurgeRunSummary | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if (typeof r.runId !== "string" || !r.runId || !Number.isFinite(Number(r.ts))) return null;

  const config = (r.config || {}) as Record<string, unknown>;
  const histogram = (r.latencyHistogram || {}) as Record<string, unknown>;
  const stopReason = STOP_REASONS.includes(r.stopReason as SurgeStopReason)
    ? (r.stopReason as SurgeStopReason)
    : "duration";
  return {
    runId: r.runId,
    ts: Number(r.ts),
    config: {
      vus: Math.max(1, NUM(config.vus, 1)),
      durationSec: NUM(config.durationSec),
      requestCount: NUM(config.requestCount),
      iterations: NUM(config.iterations),
      rampSec: NUM(config.rampSec)
    },
    durationMs: NUM(r.durationMs),
    requestsSent: NUM(r.requestsSent),
    requestsCompleted: NUM(r.requestsCompleted),
    errors: NUM(r.errors),
    bytesReceived: NUM(r.bytesReceived),
    avgRps: NUM(r.avgRps),
    latency: normalizeLatency(r.latency),
    latencyHistogram: {
      edges: Array.isArray(histogram.edges) ? histogram.edges.map((e: unknown) => NUM(e)) : [],
      buckets: Array.isArray(histogram.buckets) ? histogram.buckets.map((b: unknown) => NUM(b)) : []
    },
    statusCounts: normalizeStatusCounts(r.statusCounts),
    series: Array.isArray(r.series)
      ? r.series.map((p: Record<string, unknown> | null) => ({
          t: NUM(p?.t),
          rps: NUM(p?.rps),
          p95: NUM(p?.p95),
          errors: NUM(p?.errors)
        }))
      : [],
    stopReason,
    requestId: typeof r.requestId === "string" ? r.requestId : "",
    requestName: typeof r.requestName === "string" ? r.requestName : "",
    requestMethod: typeof r.requestMethod === "string" ? r.requestMethod : "",
    requestUrl: typeof r.requestUrl === "string" ? r.requestUrl : ""
  };
}

/**
 * Parse a `.otc` file's text. Every rejection names what was actually wrong — someone who picked the
 * wrong file needs to be told that, not handed "unexpected token < in JSON at position 0".
 */
export function parseReportDocument(raw: string): ParseReportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      error: "That file isn't a readable Orbittest report — it couldn't be parsed as JSON."
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "That file isn't an Orbittest report." };
  }
  const doc = parsed as Record<string, unknown>;
  if (doc.format !== OTC_FORMAT) {
    return {
      ok: false,
      error:
        "That file isn't a Surge report. Orbittest reports start with a format marker this file doesn't have."
    };
  }
  const version = NUM(doc.version, 0);
  if (version > OTC_VERSION) {
    return {
      ok: false,
      error: `This report was written by a newer version of Orbittest (report format v${version}). Update the app to open it.`
    };
  }
  if (!Array.isArray(doc.runs)) {
    return { ok: false, error: "That report is missing its runs." };
  }
  const runs = doc.runs.map(normalizeRun).filter((run): run is SurgeRunSummary => run !== null);
  if (!runs.length) {
    return {
      ok: false,
      error: "That report contains no readable runs — the file may be truncated or edited."
    };
  }
  return {
    ok: true,
    doc: {
      format: OTC_FORMAT,
      version,
      exportedAt: NUM(doc.exportedAt, Date.now()),
      generator: typeof doc.generator === "string" ? doc.generator : undefined,
      runs
    },
    runs
  };
}
