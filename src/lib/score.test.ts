import { describe, it, expect } from "vitest";
import { computeOrbitScore, scoreColor } from "./score";
import type { HistoryItem } from "../vite-env";

const run = (over: Partial<HistoryItem>): HistoryItem => ({
  id: crypto.randomUUID(),
  requestId: "r1",
  requestName: "req",
  url: "https://example.test",
  method: "GET",
  status: 200,
  statusText: "OK",
  ok: true,
  durationMs: 100,
  sizeBytes: 10,
  headers: {},
  body: {},
  rawBody: "{}",
  schema: { type: "object" },
  schemaDiff: [],
  secretFindings: [],
  createdAt: new Date().toISOString(),
  ...over
});

describe("computeOrbitScore", () => {
  it("returns a perfect first-flight score with no history", () => {
    const score = computeOrbitScore([]);
    expect(score.score).toBe(100);
    expect(score.grade).toBe("A+");
    expect(score.sampleSize).toBe(0);
  });

  it("scores 100 when all runs are fast, reliable and schema-stable", () => {
    const history = [run({}), run({}), run({})];
    const score = computeOrbitScore(history);
    expect(score.score).toBe(100);
    expect(score.reliabilityPct).toBe(100);
    expect(score.stabilityPct).toBe(100);
  });

  it("penalises reliability when requests fail", () => {
    const history = [run({ ok: true }), run({ ok: false, status: 500 })];
    const score = computeOrbitScore(history);
    expect(score.reliabilityPct).toBe(50);
    // reliability 0.5*50 + stability 1*30 + speed 1*20 = 75
    expect(score.score).toBe(75);
  });

  it("penalises stability when the schema drifts", () => {
    const history = [
      run({ schemaDiff: [] }),
      run({ schemaDiff: [{ path: "email", kind: "added" }] })
    ];
    const score = computeOrbitScore(history);
    expect(score.stabilityPct).toBe(50);
  });

  it("counts errored runs against reliability but not timing", () => {
    const history = [run({ ok: true, durationMs: 100 }), run({ ok: false, error: "ECONNREFUSED", status: 0 })];
    const score = computeOrbitScore(history);
    expect(score.sampleSize).toBe(2);
    expect(score.avgResponseMs).toBe(100); // errored run excluded from avg
  });

  it("gives zero speed credit for very slow responses", () => {
    const history = [run({ durationMs: 4000 })];
    const score = computeOrbitScore(history);
    // reliability 50 + stability 30 + speed 0 = 80
    expect(score.score).toBe(80);
    expect(score.avgResponseMs).toBe(4000);
  });
});

describe("scoreColor", () => {
  it("maps score bands to colors", () => {
    expect(scoreColor(90)).toBe("#22c55e");
    expect(scoreColor(70)).toBe("#f59e0b");
    expect(scoreColor(30)).toBe("#ef4444");
  });
});
