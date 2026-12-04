/**
 * Beacon metrics engine — turns the raw captured exchanges into the numbers behind the
 * "Service Health" dashboard (an APM-style view, computed entirely client-side from the rows the
 * UI already holds; no extra IPC, no server, nothing written to disk).
 *
 * Vocabulary, kept deliberately honest about what a proxy can and cannot see:
 *   - A **transaction** is a real HTTP exchange (plain HTTP or a decrypted HTTPS request) — it has
 *     a method, a status and a measured duration, so it can feed latency/error/throughput maths.
 *   - A **tunnel** is a blind HTTPS CONNECT (contents not decrypted). We count how many there are
 *     but keep them OUT of the latency/error/Apdex maths, because a tunnel's "duration" is just how
 *     long the socket stayed open — it would wildly skew percentiles.
 *
 * Everything here is pure and deterministic so it can be unit-tested without a DOM or a proxy.
 */
import type { BeaconRow } from "../vite-env";

export type StatusClass = "2xx" | "3xx" | "4xx" | "5xx" | "err";

export interface Percentiles {
  p50: number;
  p90: number;
  p95: number;
  p99: number;
}

export interface MetricsSummary {
  /** Real HTTP exchanges (excludes blind tunnels). */
  total: number;
  /** Blind HTTPS tunnels seen (host/timing only). */
  tunnels: number;
  /** Span between the first and last captured exchange, in ms. */
  windowMs: number;
  /** Average requests per minute over the captured span. */
  rpm: number;
  /** Share of transactions that did not return a 2xx/3xx (0..1). */
  errorRate: number;
  errorCount: number;
  okCount: number;
  latency: Percentiles;
  avgLatency: number;
  maxLatency: number;
  /** Apdex score (0..1) against the satisfied-latency threshold. */
  apdex: number;
  apdexT: number;
  /** Total response bytes captured across transactions. */
  bytes: number;
}

export interface TimeBucket {
  /** Bucket start (epoch ms). */
  t: number;
  count: number;
  errors: number;
  p50: number;
  p95: number;
  p99: number;
  avg: number;
  /** Response bytes in this bucket (for the bandwidth chart). */
  bytes: number;
}

export interface HistogramBin {
  label: string;
  min: number;
  max: number; // Infinity for the open-ended top bin
  count: number;
}

export interface StatusDatum {
  key: StatusClass;
  label: string;
  count: number;
}

export interface EndpointStat {
  key: string;
  method: string;
  host: string;
  path: string;
  count: number;
  errorRate: number;
  p95: number;
  avg: number;
  bytes: number;
  lastTs: number;
}

export interface HostStat {
  host: string;
  count: number;
  errors: number;
  errorRate: number;
  avg: number;
  p95: number;
  bytes: number;
}

export interface BeaconMetrics {
  summary: MetricsSummary;
  series: TimeBucket[];
  bucketMs: number;
  histogram: HistogramBin[];
  status: StatusDatum[];
  endpoints: EndpointStat[];
  hosts: HostStat[];
}

export interface MetricsOptions {
  /** Apdex "satisfied" threshold in ms (tolerating = up to 4×). Default 500. */
  apdexT?: number;
  /** Target number of time-series buckets. Default 40. */
  buckets?: number;
}

const DEFAULT_APDEX_T = 500;
const DEFAULT_BUCKETS = 40;

const HIST_EDGES = [50, 100, 200, 300, 500, 800, 1200, 2000, 5000];

const STATUS_LABELS: Record<StatusClass, string> = {
  "2xx": "Success",
  "3xx": "Redirect",
  "4xx": "Client error",
  "5xx": "Server error",
  err: "Failed"
};

/** Nearest-rank percentile over an ascending-sorted array. Returns 0 for an empty input. */
export function percentile(sortedAsc: number[], p: number): number {
  const n = sortedAsc.length;
  if (!n) return 0;
  if (p <= 0) return sortedAsc[0];
  if (p >= 100) return sortedAsc[n - 1];
  const rank = Math.ceil((p / 100) * n);
  return sortedAsc[Math.min(n - 1, Math.max(0, rank - 1))];
}

function percentiles(sortedAsc: number[]): Percentiles {
  return {
    p50: percentile(sortedAsc, 50),
    p90: percentile(sortedAsc, 90),
    p95: percentile(sortedAsc, 95),
    p99: percentile(sortedAsc, 99)
  };
}

/** Bucket a status code (and the error flag) into a coarse health class. */
export function statusClassOf(row: Pick<BeaconRow, "status" | "error">): StatusClass {
  if (row.error || !row.status) return "err";
  if (row.status >= 500) return "5xx";
  if (row.status >= 400) return "4xx";
  if (row.status >= 300) return "3xx";
  return "2xx";
}

/**
 * Collapse a concrete path into an endpoint template so that /users/1 and /users/2 aggregate.
 * Numeric ids, UUIDs and long hashes become :id / :uuid / :hash. Query/hash are dropped.
 */
export function normalizePath(path: string): string {
  const clean =
    String(path || "/")
      .split("?")[0]
      .split("#")[0] || "/";
  const parts = clean.split("/").map((seg) => {
    if (!seg) return seg;
    if (/^\d+$/.test(seg)) return ":id";
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return ":uuid";
    if (/^[0-9a-f]{16,}$/i.test(seg)) return ":hash";
    if (seg.length > 16 && /\d/.test(seg) && /[a-z]/i.test(seg)) return ":id";
    return seg;
  });
  const out = parts.join("/") || "/";
  return out.length > 64 ? `${out.slice(0, 61)}…` : out;
}

// A small set of multi-label public suffixes so api.example.co.uk groups under example.co.uk
// (not co.uk). This is a pragmatic heuristic, not the full Public Suffix List — good enough to
// cluster a site's subdomains for the scope picker, and it degrades to "last two labels" safely.
const MULTI_TLD = new Set([
  "co.uk",
  "org.uk",
  "gov.uk",
  "ac.uk",
  "me.uk",
  "ltd.uk",
  "plc.uk",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "gov.au",
  "id.au",
  "co.jp",
  "or.jp",
  "ne.jp",
  "ac.jp",
  "go.jp",
  "co.in",
  "net.in",
  "org.in",
  "gen.in",
  "firm.in",
  "com.br",
  "net.br",
  "org.br",
  "gov.br",
  "co.nz",
  "net.nz",
  "org.nz",
  "govt.nz",
  "com.cn",
  "net.cn",
  "org.cn",
  "gov.cn",
  "co.za",
  "org.za",
  "com.sg",
  "com.hk",
  "com.tw",
  "com.mx",
  "com.tr",
  "co.kr",
  "co.id",
  "com.my",
  "com.ph",
  "com.ar",
  "com.co",
  "co.th",
  "com.sa",
  "com.ua",
  "com.pk",
  "com.ng",
  "com.pl",
  "com.vn"
]);

/**
 * The registrable ("eTLD+1") domain for a host, so a site's many subdomains collapse into one
 * group: api.stripe.com → stripe.com, foo.bar.example.co.uk → example.co.uk. IPs and single-label
 * hosts (localhost) are returned unchanged. Port suffixes are stripped.
 */
export function registrableDomain(host: string): string {
  const h = String(host || "")
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "");
  if (!h) return "";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":")) return h; // IPv4 / IPv6
  const labels = h.split(".").filter(Boolean);
  if (labels.length <= 2) return h;
  const lastTwo = labels.slice(-2).join(".");
  const take = MULTI_TLD.has(lastTwo) ? 3 : 2;
  return labels.slice(-take).join(".");
}

export interface EntityGroup {
  key: string;
  count: number;
  errors: number;
  errorRate: number;
}

/**
 * Group transactions by destination site (registrable domain) or exact host, for the dashboard's
 * scope picker. Tunnels are ignored (nothing to chart for them). Busiest group first.
 */
export function entityGroups(rows: BeaconRow[], mode: "domain" | "host"): EntityGroup[] {
  const map = new Map<string, { count: number; errors: number }>();
  for (const r of rows) {
    if (r.tunnel) continue;
    const key = mode === "host" ? r.host.replace(/:\d+$/, "") : registrableDomain(r.host);
    if (!key) continue;
    let agg = map.get(key);
    if (!agg) {
      agg = { count: 0, errors: 0 };
      map.set(key, agg);
    }
    agg.count++;
    if (!r.ok) agg.errors++;
  }
  const out: EntityGroup[] = [];
  for (const [key, agg] of map) {
    out.push({
      key,
      count: agg.count,
      errors: agg.errors,
      errorRate: agg.count ? agg.errors / agg.count : 0
    });
  }
  out.sort((a, b) => b.count - a.count);
  return out;
}

/** Does a captured row belong to the given scope (site/host)? Used to filter the dashboard. */
export function rowInScope(row: BeaconRow, mode: "domain" | "host", value: string | null): boolean {
  if (!value) return true;
  const host = row.host.replace(/:\d+$/, "");
  return mode === "host" ? host === value : registrableDomain(host) === value;
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

function buildHistogram(durations: number[]): HistogramBin[] {
  const bins: HistogramBin[] = [];
  let prev = 0;
  for (const edge of HIST_EDGES) {
    bins.push({ label: prev === 0 ? `<${edge}ms` : `${prev}–${edge}`, min: prev, max: edge, count: 0 });
    prev = edge;
  }
  bins.push({ label: `${prev}ms+`, min: prev, max: Infinity, count: 0 });
  for (const d of durations) {
    let placed = false;
    for (let i = 0; i < bins.length - 1; i++) {
      if (d < bins[i].max) {
        bins[i].count++;
        placed = true;
        break;
      }
    }
    if (!placed) bins[bins.length - 1].count++;
  }
  return bins;
}

function buildSeries(
  txns: BeaconRow[],
  firstTs: number,
  lastTs: number,
  targetBuckets: number
): { series: TimeBucket[]; bucketMs: number } {
  const span = Math.max(0, lastTs - firstTs);
  // At least a 1s bucket; spread the requested number of buckets across the captured span.
  const bucketMs = Math.max(1000, Math.ceil((span || 1) / Math.max(1, targetBuckets)));
  const bucketCount = Math.max(1, Math.min(targetBuckets, Math.floor(span / bucketMs) + 1));
  const grouped: number[][] = Array.from({ length: bucketCount }, () => []);
  const errs = new Array(bucketCount).fill(0);
  const bytesBy = new Array(bucketCount).fill(0);
  for (const row of txns) {
    let idx = Math.floor((row.ts - firstTs) / bucketMs);
    if (idx < 0) idx = 0;
    if (idx >= bucketCount) idx = bucketCount - 1;
    grouped[idx].push(row.durationMs);
    bytesBy[idx] += row.resBytes || 0;
    if (!row.ok) errs[idx]++;
  }
  const series: TimeBucket[] = grouped.map((durs, i) => {
    const sorted = [...durs].sort((a, b) => a - b);
    return {
      t: firstTs + i * bucketMs,
      count: durs.length,
      errors: errs[i],
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      p99: percentile(sorted, 99),
      avg: mean(durs),
      bytes: bytesBy[i]
    };
  });
  return { series, bucketMs };
}

function buildEndpoints(txns: BeaconRow[]): EndpointStat[] {
  const map = new Map<
    string,
    {
      method: string;
      host: string;
      path: string;
      durs: number[];
      errors: number;
      bytes: number;
      lastTs: number;
    }
  >();
  for (const row of txns) {
    const path = normalizePath(row.path);
    const key = `${row.method} ${row.host}${path}`;
    let agg = map.get(key);
    if (!agg) {
      agg = { method: row.method, host: row.host, path, durs: [], errors: 0, bytes: 0, lastTs: 0 };
      map.set(key, agg);
    }
    agg.durs.push(row.durationMs);
    if (!row.ok) agg.errors++;
    agg.bytes += row.resBytes || 0;
    if (row.ts > agg.lastTs) agg.lastTs = row.ts;
  }
  const out: EndpointStat[] = [];
  for (const [key, agg] of map) {
    const sorted = [...agg.durs].sort((a, b) => a - b);
    out.push({
      key,
      method: agg.method,
      host: agg.host,
      path: agg.path,
      count: agg.durs.length,
      errorRate: agg.errors / agg.durs.length,
      p95: percentile(sorted, 95),
      avg: mean(agg.durs),
      bytes: agg.bytes,
      lastTs: agg.lastTs
    });
  }
  // Busiest first; ties broken by slower p95 so the riskiest endpoints float up.
  out.sort((a, b) => b.count - a.count || b.p95 - a.p95);
  return out;
}

function buildHosts(txns: BeaconRow[]): HostStat[] {
  const map = new Map<string, { durs: number[]; errors: number; bytes: number }>();
  for (const row of txns) {
    const host = row.host.replace(/:\d+$/, "");
    let agg = map.get(host);
    if (!agg) {
      agg = { durs: [], errors: 0, bytes: 0 };
      map.set(host, agg);
    }
    agg.durs.push(row.durationMs);
    if (!row.ok) agg.errors++;
    agg.bytes += row.resBytes || 0;
  }
  const out: HostStat[] = [];
  for (const [host, agg] of map) {
    const sorted = [...agg.durs].sort((a, b) => a - b);
    out.push({
      host,
      count: agg.durs.length,
      errors: agg.errors,
      errorRate: agg.errors / agg.durs.length,
      avg: mean(agg.durs),
      p95: percentile(sorted, 95),
      bytes: agg.bytes
    });
  }
  out.sort((a, b) => b.count - a.count);
  return out;
}

// ---------- session-wide ("lifetime") summary from backend aggregates ----------
//
// The live capture is a bounded ring buffer, so charts/tables only reflect recent exchanges.
// The main process additionally keeps running totals + a fixed latency histogram for the WHOLE
// session; this turns those raw aggregates into the same MetricsSummary shape the cards use, with
// histogram-estimated (≈) percentiles and Apdex.

export interface LifetimeRaw {
  transactions: number;
  tunnels: number;
  errors: number;
  bytesIn: number;
  bytesOut: number;
  durSum: number;
  durMax: number;
  status: Record<StatusClass, number>;
  latHist: number[];
  edges: number[];
  firstTs: number;
  lastTs: number;
  capped: boolean;
}

// Linear-interpolated percentile from a cumulative histogram. Approximate by construction, but
// stable and monotonic — good enough for a session-wide headline next to the exact recent charts.
function histPercentile(raw: LifetimeRaw, p: number): number {
  const total = raw.transactions;
  if (!total) return 0;
  const target = (p / 100) * total;
  let cum = 0;
  for (let i = 0; i < raw.latHist.length; i++) {
    const prev = cum;
    cum += raw.latHist[i];
    if (cum >= target && raw.latHist[i] > 0) {
      const lo = i === 0 ? 0 : raw.edges[i - 1];
      const hi = i < raw.edges.length ? raw.edges[i] : raw.durMax || raw.edges[raw.edges.length - 1];
      const frac = (target - prev) / raw.latHist[i];
      return Math.round(lo + (hi - lo) * Math.min(1, Math.max(0, frac)));
    }
  }
  return raw.durMax;
}

// Apdex from the histogram: each bucket is classified by its upper bound (satisfied ≤ T,
// tolerating ≤ 4T). Approximate where T falls mid-bucket, but close enough for a session score.
function histApdex(raw: LifetimeRaw, apdexT: number): number {
  const total = raw.transactions;
  if (!total) return 0;
  let satisfied = 0;
  let tolerating = 0;
  for (let i = 0; i < raw.latHist.length; i++) {
    const hi = i < raw.edges.length ? raw.edges[i] : Infinity;
    if (hi <= apdexT) satisfied += raw.latHist[i];
    else if (hi <= apdexT * 4) tolerating += raw.latHist[i];
  }
  return (satisfied + tolerating / 2) / total;
}

/** Fold the backend's session-wide aggregates into a MetricsSummary (with ≈ percentiles/Apdex). */
export function summarizeLifetime(raw: LifetimeRaw, apdexT = 500): MetricsSummary {
  const total = raw.transactions;
  const okCount = (raw.status["2xx"] || 0) + (raw.status["3xx"] || 0);
  const errorCount = total - okCount;
  const windowMs = total ? Math.max(0, raw.lastTs - raw.firstTs) : 0;
  const minutes = windowMs > 0 ? windowMs / 60000 : 0;
  const rpm = total ? (minutes > 0 ? total / minutes : total) : 0;
  return {
    total,
    tunnels: raw.tunnels,
    windowMs,
    rpm,
    errorRate: total ? errorCount / total : 0,
    errorCount,
    okCount,
    latency: {
      p50: histPercentile(raw, 50),
      p90: histPercentile(raw, 90),
      p95: histPercentile(raw, 95),
      p99: histPercentile(raw, 99)
    },
    avgLatency: total ? raw.durSum / total : 0,
    maxLatency: raw.durMax,
    apdex: histApdex(raw, apdexT),
    apdexT,
    bytes: raw.bytesIn
  };
}

/** The slowest individual transactions (excludes tunnels), slowest first. */
export function slowest(rows: BeaconRow[], n = 8): BeaconRow[] {
  return rows
    .filter((r) => !r.tunnel)
    .slice()
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, n);
}

/** The most recent failed transactions (4xx/5xx/transport error), newest first. */
export function recentFailures(rows: BeaconRow[], n = 8): BeaconRow[] {
  return rows
    .filter((r) => !r.tunnel && !r.ok)
    .slice()
    .sort((a, b) => b.ts - a.ts)
    .slice(0, n);
}

// ---------- content-type breakdown ----------

export type ContentFamily =
  | "JSON"
  | "HTML"
  | "JavaScript"
  | "CSS"
  | "Image"
  | "Font"
  | "XML"
  | "Text"
  | "Other";

export interface ContentTypeDatum {
  family: ContentFamily;
  count: number;
  bytes: number;
}

/** Map a MIME type to a coarse family for the content-type breakdown. */
export function contentFamily(mime: string): ContentFamily {
  const m = (mime || "").toLowerCase();
  if (!m) return "Other";
  if (m.includes("json")) return "JSON";
  if (m.includes("html")) return "HTML";
  if (m.includes("javascript") || m.includes("ecmascript")) return "JavaScript";
  if (m.includes("css")) return "CSS";
  if (m.startsWith("image/")) return "Image";
  if (m.startsWith("font/") || m.includes("woff") || m.includes("ttf") || m.includes("otf")) return "Font";
  if (m.includes("xml")) return "XML";
  if (m.startsWith("text/")) return "Text";
  return "Other";
}

export function contentTypeBreakdown(rows: BeaconRow[]): ContentTypeDatum[] {
  const map = new Map<ContentFamily, { count: number; bytes: number }>();
  for (const r of rows) {
    if (r.tunnel) continue;
    const fam = contentFamily(r.mime);
    let agg = map.get(fam);
    if (!agg) {
      agg = { count: 0, bytes: 0 };
      map.set(fam, agg);
    }
    agg.count++;
    agg.bytes += r.resBytes || 0;
  }
  return [...map.entries()]
    .map(([family, agg]) => ({ family, ...agg }))
    .sort((a, b) => b.bytes - a.bytes || b.count - a.count);
}

// ---------- heaviest responses ----------

/** The largest individual responses (by bytes), biggest first. */
export function heaviest(rows: BeaconRow[], n = 8): BeaconRow[] {
  return rows
    .filter((r) => !r.tunnel && (r.resBytes || 0) > 0)
    .slice()
    .sort((a, b) => (b.resBytes || 0) - (a.resBytes || 0))
    .slice(0, n);
}

// ---------- grouped errors ----------

export interface ErrorGroup {
  key: string;
  method: string;
  host: string;
  path: string;
  status: number;
  label: string; // e.g. "500" or "ERR"
  count: number;
  lastTs: number;
  sampleId: string; // an exchange id to open on click
}

/** Aggregate failures by method + host + templated path + status, busiest first. */
export function groupedErrors(rows: BeaconRow[], n = 10): ErrorGroup[] {
  const map = new Map<string, ErrorGroup>();
  for (const r of rows) {
    if (r.tunnel || r.ok) continue;
    const path = normalizePath(r.path);
    const label = r.error || !r.status ? "ERR" : String(r.status);
    const key = `${r.method} ${r.host}${path} ${label}`;
    let g = map.get(key);
    if (!g) {
      g = {
        key,
        method: r.method,
        host: r.host,
        path,
        status: r.status,
        label,
        count: 0,
        lastTs: 0,
        sampleId: r.id
      };
      map.set(key, g);
    }
    g.count++;
    if (r.ts >= g.lastTs) {
      g.lastTs = r.ts;
      g.sampleId = r.id; // keep the most recent example to open
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || b.lastTs - a.lastTs).slice(0, n);
}

// ---------- third-party / tracker classification ----------

// A small built-in list of well-known tracker / ad / analytics domains. Heuristic, not exhaustive,
// but enough to surface "how much of this traffic is third-party telemetry".
const TRACKER_DOMAINS = new Set([
  "google-analytics.com",
  "googletagmanager.com",
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "google.com",
  "facebook.com",
  "facebook.net",
  "fbcdn.net",
  "segment.com",
  "segment.io",
  "mixpanel.com",
  "amplitude.com",
  "hotjar.com",
  "fullstory.com",
  "sentry.io",
  "bugsnag.com",
  "datadoghq.com",
  "newrelic.com",
  "nr-data.net",
  "intercom.io",
  "branch.io",
  "adjust.com",
  "appsflyer.com",
  "criteo.com",
  "scorecardresearch.com",
  "quantserve.com",
  "adsrvr.org",
  "taboola.com",
  "outbrain.com",
  "clarity.ms",
  "snowplowanalytics.com"
]);

export type HostCategory = "tracker" | "first" | "other";

export interface ThirdPartyDatum {
  domain: string;
  category: HostCategory;
  count: number;
  bytes: number;
}

export interface ThirdPartyReport {
  domains: ThirdPartyDatum[];
  total: number;
  trackerRequests: number;
  thirdPartyRequests: number;
  /** The inferred first-party domain (busiest non-tracker), if any. */
  firstParty: string | null;
}

/**
 * Classify destination domains into the (inferred) first party, known trackers, and others.
 * The first party is heuristically the busiest non-tracker domain — at a proxy we can't truly
 * know "whose" a request is, so this is a best-effort split, clearly labelled as such in the UI.
 */
export function classifyThirdParty(rows: BeaconRow[]): ThirdPartyReport {
  const groups = entityGroups(
    rows.map((r) => ({ ...r, host: registrableDomain(r.host) })),
    "host"
  );
  const byBytes = new Map<string, number>();
  for (const r of rows) {
    if (r.tunnel) continue;
    const d = registrableDomain(r.host);
    byBytes.set(d, (byBytes.get(d) || 0) + (r.resBytes || 0));
  }
  const isTracker = (domain: string) => {
    if (TRACKER_DOMAINS.has(domain)) return true;
    // also match a tracker as a parent (e.g. ssl.google-analytics.com → google-analytics.com)
    return [...TRACKER_DOMAINS].some((t) => domain === t || domain.endsWith(`.${t}`));
  };
  const firstParty = groups.find((g) => !isTracker(g.key))?.key || null;
  const domains: ThirdPartyDatum[] = groups.map((g) => ({
    domain: g.key,
    category: isTracker(g.key) ? "tracker" : g.key === firstParty ? "first" : "other",
    count: g.count,
    bytes: byBytes.get(g.key) || 0
  }));
  const total = domains.reduce((s, d) => s + d.count, 0);
  const trackerRequests = domains.filter((d) => d.category === "tracker").reduce((s, d) => s + d.count, 0);
  const thirdPartyRequests = domains.filter((d) => d.category !== "first").reduce((s, d) => s + d.count, 0);
  return { domains, total, trackerRequests, thirdPartyRequests, firstParty };
}

// ---------- compression & cache audit ----------

const TEXTUAL = /(json|javascript|ecmascript|text\/|xml|svg|html|css)/i;
const STATIC_ASSET = /(javascript|ecmascript|css|image\/|font\/|woff|ttf|otf)/i;

export interface AuditFinding {
  id: string;
  method: string;
  host: string;
  path: string;
  bytes: number;
  mime: string;
}

export interface CompressionAudit {
  uncompressed: AuditFinding[]; // large text responses sent without compression
  uncacheable: AuditFinding[]; // static assets served without cache headers
  uncompressedBytes: number;
}

/**
 * Flag optimisation opportunities from response headers we captured: large textual responses sent
 * without Content-Encoding, and static assets served without Cache-Control. Threshold keeps the
 * noise down (only responses worth compressing show up).
 */
export function compressionAudit(rows: BeaconRow[], minBytes = 30 * 1024): CompressionAudit {
  const uncompressed: AuditFinding[] = [];
  const uncacheable: AuditFinding[] = [];
  let uncompressedBytes = 0;
  for (const r of rows) {
    if (r.tunnel || !r.ok) continue;
    const finding: AuditFinding = {
      id: r.id,
      method: r.method,
      host: r.host,
      path: normalizePath(r.path),
      bytes: r.resBytes || 0,
      mime: r.mime
    };
    if ((r.resBytes || 0) >= minBytes && TEXTUAL.test(r.mime) && !r.resEncoded) {
      uncompressed.push(finding);
      uncompressedBytes += r.resBytes || 0;
    }
    if (STATIC_ASSET.test(r.mime) && !r.cacheControl) uncacheable.push(finding);
  }
  uncompressed.sort((a, b) => b.bytes - a.bytes);
  uncacheable.sort((a, b) => b.bytes - a.bytes);
  return { uncompressed: uncompressed.slice(0, 8), uncacheable: uncacheable.slice(0, 8), uncompressedBytes };
}

// ---------- exposed-secret findings ----------

export interface SecretGroup {
  label: string;
  count: number;
}

export interface SecretReport {
  groups: SecretGroup[]; // by finding label, busiest first
  affected: BeaconRow[]; // exchanges that carry at least one finding (most recent first)
  affectedCount: number;
}

/** Summarise Secret Guard findings across captured traffic (labels only, never secret values). */
export function secretFindings(rows: BeaconRow[], n = 8): SecretReport {
  const labelCounts = new Map<string, number>();
  const affected: BeaconRow[] = [];
  for (const r of rows) {
    if (!r.secrets || !r.secrets.length) continue;
    affected.push(r);
    for (const label of r.secrets) labelCounts.set(label, (labelCounts.get(label) || 0) + 1);
  }
  affected.sort((a, b) => b.ts - a.ts);
  const groups = [...labelCounts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
  return { groups, affected: affected.slice(0, n), affectedCount: affected.length };
}

/** The one entry point: fold a list of captured rows into every series the dashboard needs. */
export function computeMetrics(rows: BeaconRow[], options: MetricsOptions = {}): BeaconMetrics {
  const apdexT = options.apdexT ?? DEFAULT_APDEX_T;
  const targetBuckets = options.buckets ?? DEFAULT_BUCKETS;

  const txns = rows.filter((r) => !r.tunnel);
  const tunnels = rows.length - txns.length;

  const durations = txns.map((r) => r.durationMs).filter((d) => Number.isFinite(d) && d >= 0);
  const sortedDur = [...durations].sort((a, b) => a - b);

  let okCount = 0;
  let bytes = 0;
  let satisfied = 0;
  let tolerating = 0;
  const statusCounts: Record<StatusClass, number> = { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, err: 0 };
  let firstTs = Infinity;
  let lastTs = 0;
  for (const row of txns) {
    if (row.ok) okCount++;
    bytes += row.resBytes || 0;
    statusCounts[statusClassOf(row)]++;
    if (row.durationMs <= apdexT) satisfied++;
    else if (row.durationMs <= apdexT * 4) tolerating++;
    if (row.ts < firstTs) firstTs = row.ts;
    if (row.ts > lastTs) lastTs = row.ts;
  }
  if (!Number.isFinite(firstTs)) firstTs = 0;

  const total = txns.length;
  const errorCount = total - okCount;
  const windowMs = total ? Math.max(0, lastTs - firstTs) : 0;
  const minutes = windowMs > 0 ? windowMs / 60000 : 0;
  const rpm = total ? (minutes > 0 ? total / minutes : total) : 0;
  const apdex = total ? (satisfied + tolerating / 2) / total : 0;

  const { series, bucketMs } = buildSeries(txns, firstTs, lastTs, targetBuckets);

  const status: StatusDatum[] = (Object.keys(statusCounts) as StatusClass[])
    .map((key) => ({ key, label: STATUS_LABELS[key], count: statusCounts[key] }))
    .filter((d) => d.count > 0);

  return {
    summary: {
      total,
      tunnels,
      windowMs,
      rpm,
      errorRate: total ? errorCount / total : 0,
      errorCount,
      okCount,
      latency: percentiles(sortedDur),
      avgLatency: mean(durations),
      maxLatency: sortedDur.length ? sortedDur[sortedDur.length - 1] : 0,
      apdex,
      apdexT,
      bytes
    },
    series,
    bucketMs,
    histogram: buildHistogram(durations),
    status,
    endpoints: buildEndpoints(txns),
    hosts: buildHosts(txns)
  };
}
