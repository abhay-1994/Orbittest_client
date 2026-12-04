import { describe, it, expect } from "vitest";
import {
  clampSurgeConfig,
  looksLikeLocalTarget,
  formatRps,
  diffAgainstBaseline,
  describeBaselineDiff,
  findPreviousRun,
  findBreakingPoint,
  describeBreakingPoint,
  histogramBars,
  summarizeRun,
  formatLatency,
  type SurgeBaselineStats,
  type SurgeSummaryInput
} from "./surge";
import type { SurgeLatency, SurgeRunConfig, SurgeRunSummary, SurgeSeriesPoint } from "../vite-env";

const config = (patch: Partial<SurgeRunConfig>): SurgeRunConfig => ({
  collectionId: "c",
  requestId: "r",
  vus: 5,
  ...patch
});

describe("clampSurgeConfig", () => {
  it("clamps VUs and duration down when over the tier cap", () => {
    const out = clampSurgeConfig(config({ vus: 999, durationSec: 999 }), { maxVUs: 10, maxDurationSec: 60 });
    expect(out.vus).toBe(10);
    expect(out.durationSec).toBe(60);
  });

  it("clamps up to a minimum of 1 when under range", () => {
    const out = clampSurgeConfig(config({ vus: 0, durationSec: 0 }), { maxVUs: 10, maxDurationSec: 60 });
    expect(out.vus).toBe(1);
    expect(out.durationSec).toBe(1);
  });

  it("leaves a valid config untouched", () => {
    const out = clampSurgeConfig(config({ vus: 5, durationSec: 30 }), { maxVUs: 10, maxDurationSec: 60 });
    expect(out.vus).toBe(5);
    expect(out.durationSec).toBe(30);
  });

  it("leaves duration/count undefined when the caller didn't set them", () => {
    const out = clampSurgeConfig(config({}), { maxVUs: 10, maxDurationSec: 60 });
    expect(out.durationSec).toBeUndefined();
    expect(out.requestCount).toBeUndefined();
  });

  it("clamps ramp-up to the (clamped) run duration", () => {
    const out = clampSurgeConfig(config({ durationSec: 20, rampSec: 999 }), {
      maxVUs: 10,
      maxDurationSec: 60
    });
    expect(out.rampSec).toBe(20);
  });

  it("keeps iterations per VU, floored at 1, and leaves it undefined when unset", () => {
    expect(clampSurgeConfig(config({ iterations: 3 }), { maxVUs: 10, maxDurationSec: 60 }).iterations).toBe(
      3
    );
    expect(clampSurgeConfig(config({ iterations: 0 }), { maxVUs: 10, maxDurationSec: 60 }).iterations).toBe(
      1
    );
    expect(
      clampSurgeConfig(config({ durationSec: 30 }), { maxVUs: 10, maxDurationSec: 60 }).iterations
    ).toBeUndefined();
  });

  it("does not cap iterations by the VU cap — a one-wave run is still bounded by VUs, not loops", () => {
    const out = clampSurgeConfig(config({ vus: 999, iterations: 50 }), { maxVUs: 10, maxDurationSec: 60 });
    expect(out.vus).toBe(10);
    expect(out.iterations).toBe(50);
  });
});

describe("looksLikeLocalTarget", () => {
  it("recognizes localhost, loopback, and private IP ranges", () => {
    expect(looksLikeLocalTarget("http://localhost:3000/x")).toBe(true);
    expect(looksLikeLocalTarget("http://127.0.0.1:8080/x")).toBe(true);
    expect(looksLikeLocalTarget("http://192.168.1.5/x")).toBe(true);
    expect(looksLikeLocalTarget("http://10.0.0.5/x")).toBe(true);
    expect(looksLikeLocalTarget("http://172.16.0.5/x")).toBe(true);
  });

  it("rejects a public hostname", () => {
    expect(looksLikeLocalTarget("https://api.example.com/x")).toBe(false);
    expect(looksLikeLocalTarget("https://172.32.0.5/x")).toBe(false); // just outside the 172.16-31 private range
  });

  it("returns false for an invalid URL instead of throwing", () => {
    expect(looksLikeLocalTarget("not a url")).toBe(false);
  });
});

describe("formatRps", () => {
  it("shows one decimal place below 10", () => {
    expect(formatRps(3.14159)).toBe("3.1");
  });

  it("rounds and groups at/above 10", () => {
    expect(formatRps(1234.9)).toBe("1,235");
  });

  it("never returns a negative or NaN string", () => {
    expect(formatRps(NaN)).toBe("0");
    expect(formatRps(-5)).toBe("0");
  });
});

function lat(p95: number): SurgeLatency {
  return { p50: p95 * 0.6, p90: p95 * 0.9, p95, p99: p95 * 1.2, min: 1, max: p95 * 2, avg: p95 * 0.7 };
}
function stats(patch: Partial<SurgeBaselineStats> = {}): SurgeBaselineStats {
  return { avgRps: 100, latency: lat(200), errors: 0, requestsCompleted: 1000, ...patch };
}

describe("diffAgainstBaseline", () => {
  it("flags a regression when p95 gets much slower", () => {
    const diff = diffAgainstBaseline(stats({ latency: lat(300) }), stats({ latency: lat(200) }));
    expect(diff.verdict).toBe("worse");
    expect(diff.p95DeltaMs).toBe(100);
  });

  it("flags a regression when error rate rises by more than 2 points", () => {
    const diff = diffAgainstBaseline(stats({ errors: 40 }), stats({ errors: 0 }));
    expect(diff.verdict).toBe("worse");
    expect(diff.errorRateDeltaPts).toBeCloseTo(4, 5);
  });

  it("flags a regression when throughput drops sharply", () => {
    const diff = diffAgainstBaseline(stats({ avgRps: 70 }), stats({ avgRps: 100 }));
    expect(diff.verdict).toBe("worse");
  });

  it("flags an improvement when latency drops and nothing else regresses", () => {
    const diff = diffAgainstBaseline(stats({ latency: lat(100) }), stats({ latency: lat(200) }));
    expect(diff.verdict).toBe("better");
  });

  it("calls a small run-to-run wobble 'similar', not a verdict", () => {
    const diff = diffAgainstBaseline(stats({ latency: lat(205) }), stats({ latency: lat(200) }));
    expect(diff.verdict).toBe("similar");
  });

  it("doesn't divide by zero against an empty baseline", () => {
    const diff = diffAgainstBaseline(stats(), stats({ avgRps: 0, latency: lat(0) }));
    expect(Number.isFinite(diff.rpsDeltaPct)).toBe(true);
    expect(Number.isFinite(diff.p95DeltaPct)).toBe(true);
  });
});

describe("describeBaselineDiff", () => {
  it("describes a clear regression", () => {
    const text = describeBaselineDiff(
      diffAgainstBaseline(stats({ latency: lat(400) }), stats({ latency: lat(200) }))
    );
    expect(text).toMatch(/slower/);
  });

  it("says 'no meaningful change' when nothing moved", () => {
    expect(describeBaselineDiff(diffAgainstBaseline(stats(), stats()))).toBe("no meaningful change");
  });
});

describe("findPreviousRun", () => {
  const run = (patch: Partial<SurgeRunSummary>): SurgeRunSummary => ({
    runId: "r",
    ts: 0,
    config: { vus: 1, durationSec: 10, requestCount: 0, rampSec: 0 },
    durationMs: 1000,
    requestsSent: 10,
    requestsCompleted: 10,
    errors: 0,
    bytesReceived: 0,
    avgRps: 10,
    latency: lat(50),
    latencyHistogram: { edges: [10], buckets: [10, 0] },
    statusCounts: { "2xx": 10, "3xx": 0, "4xx": 0, "5xx": 0, err: 0 },
    series: [],
    stopReason: "count",
    requestId: "req-1",
    requestName: "R",
    requestMethod: "GET",
    requestUrl: "http://x",
    ...patch
  });

  it("picks the closest prior run for the same request", () => {
    const history = [
      run({ runId: "a", ts: 1000 }),
      run({ runId: "b", ts: 3000 }),
      run({ runId: "c", ts: 2000 })
    ];
    expect(findPreviousRun(history, "req-1", { runId: "d", ts: 4000 })?.runId).toBe("b");
  });

  it("ignores runs of a different request", () => {
    const history = [run({ runId: "a", ts: 1000, requestId: "other" })];
    expect(findPreviousRun(history, "req-1", { runId: "d", ts: 4000 })).toBeNull();
  });

  it("ignores runs at or after the current run's own timestamp, and the run itself", () => {
    const history = [run({ runId: "self", ts: 1000 }), run({ runId: "later", ts: 5000 })];
    expect(findPreviousRun(history, "req-1", { runId: "self", ts: 1000 })).toBeNull();
  });

  it("returns null with no history", () => {
    expect(findPreviousRun([], "req-1", { runId: "d", ts: 4000 })).toBeNull();
  });
});

function seriesPoint(t: number, rps: number, p95: number, errors = 0): SurgeSeriesPoint {
  return { t, rps, p95, errors };
}

describe("findBreakingPoint", () => {
  it("returns null when there isn't enough data to say anything", () => {
    expect(findBreakingPoint([seriesPoint(0, 10, 20), seriesPoint(300, 10, 20)])).toBeNull();
  });

  it("returns null for a run that stays healthy throughout", () => {
    const series = Array.from({ length: 20 }, (_, i) => seriesPoint(i * 300, 50, 20 + (i % 2)));
    expect(findBreakingPoint(series)).toBeNull();
  });

  it("detects a sharp, sustained latency inflection", () => {
    const healthy = Array.from({ length: 10 }, (_, i) => seriesPoint(i * 300, 100, 20));
    const degraded = Array.from({ length: 10 }, (_, i) => seriesPoint((10 + i) * 300, 100, 500));
    const bp = findBreakingPoint([...healthy, ...degraded]);
    expect(bp?.cause).toBe("latency");
    expect(bp?.atMs).toBe(10 * 300);
  });

  it("ignores a single transient error blip", () => {
    const series = Array.from({ length: 20 }, (_, i) => seriesPoint(i * 300, 50, 20, i === 10 ? 1 : 0));
    expect(findBreakingPoint(series)).toBeNull();
  });

  it("detects sustained errors across multiple ticks", () => {
    const healthy = Array.from({ length: 10 }, (_, i) => seriesPoint(i * 300, 50, 20, 0));
    const failing = Array.from({ length: 5 }, (_, i) => seriesPoint((10 + i) * 300, 50, 20, 2));
    const bp = findBreakingPoint([...healthy, ...failing]);
    expect(bp?.cause).toBe("errors");
  });

  it("doesn't flag latency doubling on an already-fast endpoint as a regression", () => {
    // 2ms -> 5ms is a >2x relative jump but well under the 50ms absolute floor.
    const series = Array.from({ length: 20 }, (_, i) => seriesPoint(i * 300, 50, i < 10 ? 2 : 5));
    expect(findBreakingPoint(series)).toBeNull();
  });
});

describe("describeBreakingPoint", () => {
  it("describes a healthy run", () => {
    expect(describeBreakingPoint(null)).toMatch(/No degradation/);
  });

  it("describes a latency breaking point", () => {
    const text = describeBreakingPoint({ atMs: 5000, rps: 120, p95: 800, cause: "latency" });
    expect(text).toMatch(/Latency/);
    expect(text).toMatch(/5s/);
  });

  it("describes an error breaking point", () => {
    expect(describeBreakingPoint({ atMs: 5000, rps: 120, p95: 800, cause: "errors" })).toMatch(/Errors/);
  });
});

describe("histogramBars", () => {
  it("labels buckets by their range and trims leading/trailing empty ones", () => {
    const bars = histogramBars({ edges: [10, 25, 50], buckets: [0, 5, 3, 0] });
    expect(bars).toEqual([
      { label: "10–25ms", count: 5 },
      { label: "25–50ms", count: 3 }
    ]);
  });

  it("labels the first bucket as '<Xms' and the last as 'Xms+'", () => {
    const bars = histogramBars({ edges: [10, 25], buckets: [4, 2, 0] });
    expect(bars[0]).toEqual({ label: "<10ms", count: 4 });
    const overflow = histogramBars({ edges: [10, 25], buckets: [0, 0, 7] });
    expect(overflow).toEqual([{ label: "25ms+", count: 7 }]);
  });

  it("keeps interior zero buckets to preserve the distribution's shape", () => {
    const bars = histogramBars({ edges: [10, 25, 50], buckets: [2, 0, 3, 0] });
    expect(bars.map((b) => b.count)).toEqual([2, 0, 3]);
  });

  it("returns an empty array for an all-zero histogram", () => {
    expect(histogramBars({ edges: [10, 25], buckets: [0, 0, 0] })).toEqual([]);
  });
});

describe("formatLatency", () => {
  it("uses ms below a second and seconds above it", () => {
    expect(formatLatency(240)).toBe("240ms");
    expect(formatLatency(1500)).toBe("1.5s");
    expect(formatLatency(13010)).toBe("13s");
  });

  it("never renders a negative or NaN duration", () => {
    expect(formatLatency(NaN)).toBe("0ms");
    expect(formatLatency(-1)).toBe("0ms");
  });
});

describe("summarizeRun", () => {
  const summaryInput = (patch: Partial<SurgeSummaryInput> = {}): SurgeSummaryInput => ({
    vus: 10,
    durationMs: 30_000,
    requestsCompleted: 100,
    errors: 0,
    avgRps: 3.3,
    latency: lat(200),
    statusCounts: { "2xx": 100, "3xx": 0, "4xx": 0, "5xx": 0, err: 0 },
    ...patch
  });
  const pointText = (input: SurgeSummaryInput, label: string) =>
    summarizeRun(input).points.find((p) => p.label === label)?.text || "";

  it("describes a single-wave run as a burst, not as clients re-firing in a loop", () => {
    const text = pointText(
      summaryInput({ iterations: 1, vus: 50, requestsCompleted: 50, durationMs: 400 }),
      "Throughput"
    );
    expect(text).toMatch(/all at the same moment/);
    expect(text).toMatch(/burst/);
    expect(text).not.toMatch(/as soon as the last one answered/);
  });

  it("describes a multi-iteration run by its per-VU loop count and total", () => {
    const text = pointText(summaryInput({ iterations: 4, vus: 10, requestsCompleted: 40 }), "Throughput");
    expect(text).toMatch(/each fired the request 4 times/);
    expect(text).toMatch(/40 requests/);
  });

  it("keeps the closed-loop wording for duration and count runs", () => {
    expect(pointText(summaryInput(), "Throughput")).toMatch(/as soon as the last one answered/);
  });

  it("calls a fast, all-successful run healthy", () => {
    const summary = summarizeRun(summaryInput());
    expect(summary.tone).toBe("good");
    expect(summary.headline).toMatch(/Healthy run/);
    expect(pointText(summaryInput(), "Reliability")).toMatch(/nothing failed/i);
  });

  it("calls out slowness even when every request succeeded", () => {
    const summary = summarizeRun(summaryInput({ latency: lat(4000) }));
    expect(summary.tone).toBe("warn");
    expect(summary.headline).toMatch(/got slow/);
    expect(summary.nextSteps.join(" ")).toMatch(/latency is the limit/);
  });

  it("reports a mostly-failed run as bad and names the transport failures", () => {
    const input = summaryInput({
      requestsCompleted: 138,
      errors: 70,
      statusCounts: { "2xx": 68, "3xx": 0, "4xx": 0, "5xx": 0, err: 70 }
    });
    const summary = summarizeRun(input);
    expect(summary.tone).toBe("bad");
    expect(summary.headline).toMatch(/couldn't keep up/);
    expect(pointText(input, "Reliability")).toMatch(/The other 70 never came back at all/);
    expect(summary.nextSteps.join(" ")).toMatch(/fewer virtual users \(try 5\)/);
  });

  // The engine counts only no-response failures in `errors`, so a wall of 500s reads as a 0% error
  // rate on the dashboard — the summary has to say that out loud.
  it("warns when the error-rate tile hides 4xx/5xx responses", () => {
    const summary = summarizeRun(
      summaryInput({ errors: 0, statusCounts: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 100, err: 0 } })
    );
    const caveat = summary.points.find((p) => p.label === "About that error rate");
    expect(caveat?.text).toMatch(/counts only requests that got no response/);
    expect(caveat?.text).toMatch(/100%/);
    expect(summary.tone).toBe("bad");
  });

  it("points a 4xx-dominated run at the request rather than at capacity", () => {
    const summary = summarizeRun(
      summaryInput({ errors: 0, statusCounts: { "2xx": 40, "3xx": 0, "4xx": 60, "5xx": 0, err: 0 } })
    );
    expect(summary.nextSteps[0]).toMatch(/Send this request once from the editor/);
  });

  it("lists each failure kind with its own count when a run failed several ways", () => {
    const input = summaryInput({
      errors: 10,
      statusCounts: { "2xx": 70, "3xx": 0, "4xx": 5, "5xx": 15, err: 10 }
    });
    const text = pointText(input, "Reliability");
    expect(text).toMatch(/The other 30: 15 returned a 5xx/);
    expect(text).toMatch(/5 were rejected with a 4xx/);
    expect(text).toMatch(/10 never came back/);
  });

  it("explains what p95 means in the speed point", () => {
    expect(pointText(summaryInput(), "Speed")).toMatch(/slowest 5%/);
  });

  it("handles a run where nothing completed without dividing by zero", () => {
    const summary = summarizeRun(
      summaryInput({
        requestsCompleted: 0,
        avgRps: 0,
        statusCounts: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, err: 0 }
      })
    );
    expect(summary.tone).toBe("bad");
    expect(summary.headline).toMatch(/Nothing came back/);
    expect(summary.points).toEqual([]);
    expect(summary.nextSteps.length).toBeGreaterThan(0);
  });

  it("always ends with the re-run hint", () => {
    expect(summarizeRun(summaryInput()).nextSteps.at(-1)).toMatch(/run it again/);
  });
});
