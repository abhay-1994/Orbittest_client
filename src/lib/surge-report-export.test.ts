// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { buildJsonReport, describeLoadShape, surgeReportHtml, surgeReportJson } from "./surge-report-export";
import type { SurgeRunSummary, SurgeSeriesPoint } from "../vite-env";

const series = (count: number): SurgeSeriesPoint[] =>
  Array.from({ length: count }, (_, i) => ({ t: i * 300, rps: 100 + i, p95: 200 + i * 5, errors: 0 }));

const run = (patch: Partial<SurgeRunSummary> = {}): SurgeRunSummary => ({
  runId: "surge_1",
  ts: 1_700_000_000_000,
  config: { vus: 50, durationSec: 30, requestCount: 0, iterations: 0, rampSec: 5 },
  durationMs: 30_000,
  requestsSent: 1000,
  requestsCompleted: 1000,
  errors: 0,
  bytesReceived: 40_960,
  avgRps: 33.3,
  latency: { p50: 180, p90: 300, p95: 340, p99: 410, min: 90, max: 480, avg: 200 },
  latencyHistogram: { edges: [10, 50, 100, 500, 1000], buckets: [0, 0, 120, 800, 80, 0] },
  statusCounts: { "2xx": 1000, "3xx": 0, "4xx": 0, "5xx": 0, err: 0 },
  series: series(12),
  stopReason: "duration",
  requestId: "req-1",
  requestName: "Checkout",
  requestMethod: "POST",
  requestUrl: "https://api.example.com/checkout",
  ...patch
});

describe("describeLoadShape", () => {
  it("describes each stop mode the way the person who configured it would", () => {
    expect(describeLoadShape({ vus: 50, durationSec: 30, requestCount: 0, iterations: 0, rampSec: 0 })).toBe(
      "50 virtual users, running for 30s"
    );
    expect(describeLoadShape({ vus: 10, durationSec: 0, requestCount: 500, iterations: 0, rampSec: 0 })).toBe(
      "10 virtual users, 500 requests in total across all of them"
    );
    expect(
      describeLoadShape({ vus: 50, durationSec: 0, requestCount: 0, iterations: 1, rampSec: 0 })
    ).toMatch(/each firing once at the same moment/);
    expect(describeLoadShape({ vus: 5, durationSec: 0, requestCount: 0, iterations: 4, rampSec: 0 })).toBe(
      "5 virtual users, each firing 4 times"
    );
  });

  it("mentions ramp-up only when there is one", () => {
    expect(
      describeLoadShape({ vus: 4, durationSec: 10, requestCount: 0, iterations: 0, rampSec: 3 })
    ).toMatch(/ramped up over 3s/);
    expect(
      describeLoadShape({ vus: 4, durationSec: 10, requestCount: 0, iterations: 0, rampSec: 0 })
    ).not.toMatch(/ramp/);
  });
});

describe("buildJsonReport", () => {
  it("precomputes the totals a consumer would otherwise have to derive", () => {
    const report = buildJsonReport(
      run({
        requestsCompleted: 100,
        errors: 4,
        statusCounts: { "2xx": 80, "3xx": 0, "4xx": 6, "5xx": 10, err: 4 }
      })
    );
    expect(report.totals.succeeded).toBe(80);
    expect(report.totals.failed).toBe(20);
    expect(report.totals.failedPct).toBe(20);
    expect(report.totals.noResponse).toBe(4);
    expect(report.totals.noResponsePct).toBe(4);
  });

  it("uses ISO timestamps rather than epoch milliseconds", () => {
    const report = buildJsonReport(run());
    expect(report.run.startedAt).toBe(new Date(1_700_000_000_000).toISOString());
    expect(() => new Date(report.generatedAt).toISOString()).not.toThrow();
  });

  it("carries the same verdict and next steps the app shows", () => {
    const report = buildJsonReport(run());
    expect(report.analysis.verdict).toBe("good");
    expect(report.analysis.headline).toMatch(/Healthy run/);
    expect(report.analysis.nextSteps.length).toBeGreaterThan(0);
    expect(report.analysis.details.map((d) => d.label)).toContain("Speed");
  });

  it("explains how the run ended in words, not just an enum", () => {
    expect(buildJsonReport(run({ stopReason: "iterations" })).run.stopReasonText).toMatch(
      /finished its iterations/
    );
    expect(buildJsonReport(run({ stopReason: "manual" })).run.stopReasonText).toMatch(/by hand/);
  });

  it("nulls out the stop modes that were not used, so the active one is unambiguous", () => {
    const config = buildJsonReport(
      run({ config: { vus: 3, durationSec: 0, requestCount: 0, iterations: 2, rampSec: 0 } })
    ).run.config;
    expect(config.iterationsPerUser).toBe(2);
    expect(config.durationSec).toBeNull();
    expect(config.totalRequestCount).toBeNull();
  });

  it("masks query values, exactly like the .otc export", () => {
    const report = buildJsonReport(
      run({ requestUrl: "https://api.example.com/checkout?api_key=live_sk_9f3a2b" })
    );
    expect(report.request.url).toBe("https://api.example.com/checkout?api_key=***");
    expect(surgeReportJson(run({ requestUrl: "https://api.example.com/x?k=live_sk_9f3a2b" }))).not.toContain(
      "live_sk_9f3a2b"
    );
  });

  it("serializes as valid, re-parseable JSON", () => {
    expect(() => JSON.parse(surgeReportJson(run(), "Orbittest_Client 1.2.0"))).not.toThrow();
    expect(JSON.parse(surgeReportJson(run(), "Orbittest_Client 1.2.0")).generator).toBe(
      "Orbittest_Client 1.2.0"
    );
  });

  it("reports no breaking point for a run too short to analyse", () => {
    const report = buildJsonReport(run({ series: series(3) }));
    expect(report.analysis.breakingPoint).toBeNull();
    expect(report.analysis.breakingPointText).toMatch(/too short/);
  });
});

describe("surgeReportHtml", () => {
  const html = surgeReportHtml(run(), "Orbittest_Client 1.2.0");

  it("is a complete standalone document", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html.trimEnd().endsWith("</html>")).toBe(true);
    expect(html).toContain("<title>");
  });

  it("references nothing off the machine — it has to open from a file:// path offline", () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<link[^>]+href/i);
    expect(html).not.toMatch(/src\s*=\s*["']https?:/i);
    expect(html).not.toMatch(/@import/i);
    // The footer link is the one external URL, and it is a link to click, not a resource to load.
    expect(
      html
        .match(/https?:\/\//g)
        ?.every(
          (m) =>
            html.includes(`href="${m}`) || html.includes("orbittest.dev") || html.includes("api.example.com")
        )
    ).toBe(true);
  });

  it("explains the jargon instead of assuming the reader knows it", () => {
    expect(html).toContain("Glossary");
    expect(html).toMatch(/95% of requests were faster/);
    expect(html).toMatch(/One simulated client/);
  });

  it("shows the verdict, the numbers, and what to do next", () => {
    expect(html).toMatch(/Healthy run/);
    expect(html).toContain("What this means");
    expect(html).toContain("What to try next");
    expect(html).toContain("How every request ended");
  });

  it("draws the time series as inline SVG", () => {
    expect(html).toContain("<svg");
    expect(html).toContain("Throughput over time");
    expect(html).toContain("p95 latency over time");
  });

  it("omits the charts rather than drawing an empty one when there is no series", () => {
    const short = surgeReportHtml(run({ series: [] }));
    expect(short).not.toContain("Throughput over time");
    expect(short).toContain("What this means");
  });

  it("escapes values that would otherwise break out of the markup", () => {
    const nasty = surgeReportHtml(run({ requestName: `</title><script>alert(1)</script>` }));
    expect(nasty).not.toContain("<script>alert(1)</script>");
    expect(nasty).toContain("&lt;script&gt;");
  });

  it("masks query values in the rendered URL", () => {
    const masked = surgeReportHtml(
      run({ requestUrl: "https://api.example.com/checkout?api_key=live_sk_9f3a2b" })
    );
    expect(masked).not.toContain("live_sk_9f3a2b");
    expect(masked).toContain("api_key=***");
  });

  it("spells out that a 4xx/5xx run is not the same as a low error rate", () => {
    const bad = surgeReportHtml(
      run({ errors: 0, statusCounts: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 1000, err: 0 } })
    );
    expect(bad).toMatch(/5xx server error/);
    expect(bad).toMatch(/did not actually work/);
  });

  it("names the load shape so a reader knows what was actually run", () => {
    expect(
      surgeReportHtml(
        run({ config: { vus: 50, durationSec: 0, requestCount: 0, iterations: 1, rampSec: 0 } })
      )
    ).toMatch(/each firing once at the same moment/);
  });
});

// String assertions can't tell a well-formed document from a broken one — a stray `<` or an
// unclosed tag would still "contain" every phrase above. Parsing it is what proves it renders.
describe("surgeReportHtml is well-formed markup", () => {
  const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");

  it("parses, and the escaped request name lands as TEXT rather than as markup", () => {
    const doc = parse(surgeReportHtml(run({ requestName: `</title><script>alert(1)</script>` })));
    expect(doc.querySelectorAll("script")).toHaveLength(0);
    expect(doc.querySelector(".sub")?.textContent).toContain("<script>alert(1)</script>");
  });

  it("builds a real document tree with the sections a reader needs", () => {
    const doc = parse(surgeReportHtml(run()));
    expect(doc.querySelector("h1")?.textContent).toBe("Load Test Report");
    const headings = [...doc.querySelectorAll("h2")].map((h) => h.textContent);
    expect(headings).toContain("What this means");
    expect(headings).toContain("Glossary");
    expect(doc.querySelectorAll(".card").length).toBe(6);
    expect(doc.querySelectorAll("table").length).toBeGreaterThanOrEqual(3);
  });

  it("emits SVG charts whose paths carry real coordinates", () => {
    const doc = parse(surgeReportHtml(run()));
    const charts = doc.querySelectorAll("svg.chart");
    expect(charts.length).toBe(2);
    for (const chart of charts) {
      const [area, line] = chart.querySelectorAll("path");
      expect(line?.getAttribute("d")).toMatch(/^M[\d.]+,[\d.]+( L[\d.]+,[\d.]+)+$/);
      expect(area?.getAttribute("d")).toMatch(/Z$/); // the fill under the line must close
      expect(chart.querySelectorAll("text.ax").length).toBeGreaterThan(4); // axis labels on both axes
    }
    expect(surgeReportHtml(run())).not.toContain("NaN");
  });

  it("survives a zero-everything run without emitting NaN or Infinity", () => {
    const empty = run({
      requestsSent: 0,
      requestsCompleted: 0,
      errors: 0,
      avgRps: 0,
      durationMs: 0,
      latency: { p50: 0, p90: 0, p95: 0, p99: 0, min: 0, max: 0, avg: 0 },
      latencyHistogram: { edges: [], buckets: [] },
      statusCounts: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, err: 0 },
      series: []
    });
    const html = surgeReportHtml(empty);
    expect(html).not.toMatch(/NaN|Infinity|undefined/);
    expect(parse(html).querySelector("h1")).toBeTruthy();
  });
});
