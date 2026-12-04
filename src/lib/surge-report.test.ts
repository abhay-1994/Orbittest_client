import { describe, it, expect } from "vitest";
import {
  OTC_FORMAT,
  OTC_VERSION,
  buildReportDocument,
  parseReportDocument,
  redactUrlForSharing,
  serializeReport,
  suggestedReportFileName
} from "./surge-report";
import { findPreviousRun } from "./surge";
import type { SurgeRunSummary } from "../vite-env";

const run = (patch: Partial<SurgeRunSummary> = {}): SurgeRunSummary => ({
  runId: "surge_1",
  ts: 1_700_000_000_000,
  config: { vus: 50, durationSec: 0, requestCount: 0, iterations: 1, rampSec: 0 },
  durationMs: 420,
  requestsSent: 50,
  requestsCompleted: 50,
  errors: 0,
  bytesReceived: 4096,
  avgRps: 119,
  latency: { p50: 180, p90: 300, p95: 340, p99: 410, min: 90, max: 480, avg: 200 },
  latencyHistogram: { edges: [10, 50, 100, 500], buckets: [0, 0, 12, 38, 0] },
  statusCounts: { "2xx": 50, "3xx": 0, "4xx": 0, "5xx": 0, err: 0 },
  series: [{ t: 0, rps: 119, p95: 340, errors: 0 }],
  stopReason: "iterations",
  requestId: "req-1",
  requestName: "Checkout",
  requestMethod: "POST",
  requestUrl: "https://api.example.com/checkout",
  ...patch
});

/** A file as it actually reaches an importer: serialized, then read back as text. */
const roundTrip = (runs: SurgeRunSummary[]) =>
  parseReportDocument(serializeReport(buildReportDocument(runs, "Orbittest_Client 1.2.0")));

describe("buildReportDocument / serializeReport", () => {
  it("stamps the format marker and version so a reader can identify the file", () => {
    const doc = buildReportDocument([run()]);
    expect(doc.format).toBe(OTC_FORMAT);
    expect(doc.version).toBe(OTC_VERSION);
    expect(doc.runs).toHaveLength(1);
  });

  it("serializes to readable JSON, not a single line", () => {
    expect(serializeReport(buildReportDocument([run()]))).toContain("\n  ");
  });
});

describe("redactUrlForSharing", () => {
  it("masks query values but keeps the endpoint and the parameter names", () => {
    expect(redactUrlForSharing("https://api.example.com/v1/orders?api_key=live_sk_abc123&page=2")).toBe(
      "https://api.example.com/v1/orders?api_key=***&page=***"
    );
  });

  it("leaves a URL with no query untouched", () => {
    expect(redactUrlForSharing("https://api.example.com/v1/orders")).toBe(
      "https://api.example.com/v1/orders"
    );
  });

  it("preserves repeated keys instead of collapsing them, and does not encode the mask", () => {
    const out = redactUrlForSharing("https://x.test/a?id=1&id=2");
    expect(out).toBe("https://x.test/a?id=***&id=***");
    expect(out).not.toContain("%2A");
  });

  it("drops the fragment, where implicit-flow tokens live", () => {
    expect(redactUrlForSharing("https://x.test/cb#access_token=secret&type=bearer")).toBe(
      "https://x.test/cb"
    );
  });

  it("cuts an unparseable URL at the first delimiter rather than leaking the rest", () => {
    expect(redactUrlForSharing("{{host}}/orders?key=live_secret")).toBe("{{host}}/orders");
  });

  it("returns empty for an empty URL", () => {
    expect(redactUrlForSharing("")).toBe("");
  });
});

describe("round trip", () => {
  it("preserves everything the report screen renders", () => {
    const result = roundTrip([run()]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.runs[0]).toEqual(run());
    expect(result.doc.generator).toBe("Orbittest_Client 1.2.0");
  });

  it("never lets a resolved credential reach the exported file", () => {
    const doc = buildReportDocument([
      run({ requestUrl: "https://api.example.com/checkout?api_key=live_sk_9f3a2b" })
    ]);
    const serialized = serializeReport(doc);
    expect(serialized).not.toContain("live_sk_9f3a2b");
    expect(doc.runs[0].requestUrl).toBe("https://api.example.com/checkout?api_key=***");
  });

  it("does not mutate the caller's run — only the exported copy is redacted", () => {
    const mine = run({ requestUrl: "https://api.example.com/checkout?api_key=live_sk_9f3a2b" });
    buildReportDocument([mine]);
    expect(mine.requestUrl).toBe("https://api.example.com/checkout?api_key=live_sk_9f3a2b");
  });

  it("carries multiple runs in one file", () => {
    const result = roundTrip([run(), run({ runId: "surge_2", ts: 1_700_000_100_000 })]);
    expect(result.ok && result.runs.map((r) => r.runId)).toEqual(["surge_1", "surge_2"]);
  });
});

describe("parseReportDocument rejections", () => {
  const errorOf = (raw: string) => {
    const result = parseReportDocument(raw);
    return result.ok ? "" : result.error;
  };

  it("rejects non-JSON without leaking a parser error", () => {
    const message = errorOf("<html>not a report</html>");
    expect(message).toMatch(/isn't a readable Orbittest report/);
    expect(message).not.toMatch(/JSON at position|unexpected token/i);
  });

  it("rejects valid JSON that is not an Orbittest report", () => {
    expect(errorOf(JSON.stringify({ hello: "world" }))).toMatch(/isn't a Surge report/);
    expect(errorOf(JSON.stringify([1, 2, 3]))).toMatch(/isn't an Orbittest report/);
  });

  it("refuses a newer format version instead of half-reading it", () => {
    expect(errorOf(JSON.stringify({ format: OTC_FORMAT, version: OTC_VERSION + 1, runs: [run()] }))).toMatch(
      /newer version of Orbittest/
    );
  });

  it("accepts an older-versioned file", () => {
    expect(parseReportDocument(JSON.stringify({ format: OTC_FORMAT, version: 0, runs: [run()] })).ok).toBe(
      true
    );
  });

  it("rejects a report whose runs are missing or unreadable", () => {
    expect(errorOf(JSON.stringify({ format: OTC_FORMAT, version: 1 }))).toMatch(/missing its runs/);
    expect(errorOf(JSON.stringify({ format: OTC_FORMAT, version: 1, runs: [{ nope: true }] }))).toMatch(
      /no readable runs/
    );
  });
});

describe("parseReportDocument tolerance", () => {
  it("fills defaults for missing fields rather than failing a partly-trimmed file", () => {
    const result = parseReportDocument(
      JSON.stringify({ format: OTC_FORMAT, version: 1, runs: [{ runId: "r", ts: 5 }] })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const parsed = result.runs[0];
    expect(parsed.config.vus).toBe(1);
    expect(parsed.latency.p95).toBe(0);
    expect(parsed.statusCounts["2xx"]).toBe(0);
  });

  it("always returns array fields as arrays, since the charts map over them directly", () => {
    const result = parseReportDocument(
      JSON.stringify({
        format: OTC_FORMAT,
        version: 1,
        runs: [{ runId: "r", ts: 5, series: "nope", latencyHistogram: { edges: 3, buckets: null } }]
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.runs[0].series).toEqual([]);
    expect(result.runs[0].latencyHistogram).toEqual({ edges: [], buckets: [] });
  });

  it("drops entries with no identity but keeps the readable ones", () => {
    const result = parseReportDocument(
      JSON.stringify({ format: OTC_FORMAT, version: 1, runs: [{ ts: 1 }, run(), null] })
    );
    expect(result.ok && result.runs.map((r) => r.runId)).toEqual(["surge_1"]);
  });

  it("coerces NaN-producing values to numbers so the report can't render NaN", () => {
    const result = parseReportDocument(
      JSON.stringify({
        format: OTC_FORMAT,
        version: 1,
        runs: [{ runId: "r", ts: 5, avgRps: "fast", latency: { p95: null } }]
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.runs[0].avgRps).toBe(0);
    expect(result.runs[0].latency.p95).toBe(0);
  });
});

describe("suggestedReportFileName", () => {
  it("names the file after the request and when it ran", () => {
    const name = suggestedReportFileName({
      requestMethod: "POST",
      requestName: "Checkout API",
      requestUrl: "",
      ts: new Date(2026, 0, 9, 14, 5).getTime()
    });
    expect(name).toBe("surge-report-post-checkout-api-20260109-1405.otc");
  });

  it("falls back to the URL, then to a generic name, and never emits path separators", () => {
    expect(
      suggestedReportFileName({
        requestMethod: "GET",
        requestName: "",
        requestUrl: "https://api.example.com/v1/x",
        ts: 0
      })
    ).toMatch(/^surge-report-get-https-api-example-com/);
    const messy = suggestedReportFileName({
      requestMethod: "",
      requestName: "a/b\\c:d",
      requestUrl: "",
      ts: 0
    });
    expect(messy).not.toMatch(/[/\\:]/);
    expect(messy.endsWith(".otc")).toBe(true);
  });
});

describe("imported runs and baselines", () => {
  // The whole point of the `imported` stamp: a colleague's run measured on their machine against
  // their target must never silently become the baseline your next run is judged against.
  it("never picks an imported run as the baseline", () => {
    const mine = run({ runId: "mine-old", ts: 100 });
    const theirs: SurgeRunSummary = {
      ...run({ runId: "theirs", ts: 200 }),
      imported: { at: 300, from: "shared.otc" }
    };
    const current = { runId: "mine-new", ts: 400 };
    expect(findPreviousRun([mine, theirs], "req-1", current)?.runId).toBe("mine-old");
  });

  it("reports no baseline at all when the only prior run is imported", () => {
    const theirs: SurgeRunSummary = { ...run({ runId: "theirs", ts: 200 }), imported: { at: 300 } };
    expect(findPreviousRun([theirs], "req-1", { runId: "mine", ts: 400 })).toBeNull();
  });
});
