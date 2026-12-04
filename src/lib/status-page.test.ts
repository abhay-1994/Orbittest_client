import { describe, expect, it } from "vitest";
import { buildStatusPage } from "./status-page";
import type { Pulsar, PulsarRun } from "../vite-env";

const pulsar = (over: Partial<Pulsar> = {}): Pulsar => ({
  id: "p1",
  name: "Prod API",
  collectionId: "c1",
  schedule: { everyMs: 300000, enabled: true },
  alerts: { onAssertionFail: true, channels: [] },
  createdAt: "",
  ...over
});

const run = (ok: boolean): PulsarRun => ({
  pulsarId: "p1",
  ts: Date.now(),
  durationMs: 120,
  ok,
  requests: 1,
  failedRequests: ok ? 0 : 1,
  passedAssertions: ok ? 1 : 0,
  failedAssertions: 0,
  statuses: [ok ? 200 : 500],
  durations: [120],
  source: "app"
});

describe("buildStatusPage", () => {
  it("produces a self-contained HTML page with each monitor", () => {
    const html = buildStatusPage([{ pulsar: pulsar(), runs: [run(true), run(true)] }]);
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("Prod API");
    expect(html).toContain("All systems operational");
    expect(html).not.toContain("http://"); // no external assets
  });

  it("reports degraded when a monitor's latest run failed", () => {
    const html = buildStatusPage([{ pulsar: pulsar(), runs: [run(true), run(false)] }]);
    expect(html).toContain("Degraded");
  });

  it("escapes monitor names to prevent HTML injection", () => {
    const html = buildStatusPage([{ pulsar: pulsar({ name: "<script>x</script>" }), runs: [] }]);
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
