import { describe, expect, it } from "vitest";
import {
  computeSlo,
  evaluateAlert,
  runPulsarOnce,
  schemaDrift,
  summarizePulsar,
  type SendResult
} from "./pulsar";
import type { ApiRequest, HistoryItem, Pulsar, PulsarRun, Workspace } from "../vite-env";

function req(partial: Partial<ApiRequest>): ApiRequest {
  return {
    id: partial.id || "r",
    name: partial.name || "R",
    method: "GET",
    url: "https://api.test/x",
    headers: [],
    query: [],
    bodyType: "none",
    body: "",
    formRows: [],
    auth: { type: "none", addTo: "header" },
    folder: partial.folder,
    preRequestScript: "",
    testScript: "",
    ...partial
  } as ApiRequest;
}

const workspace = {
  version: 3,
  activeEnvironmentId: "env-1",
  globals: [],
  environments: [{ id: "env-1", name: "Dev", variables: [] }],
  collections: [
    {
      id: "c1",
      name: "API",
      variables: [],
      requests: [req({ id: "r1", name: "List", folder: "" }), req({ id: "r2", name: "Get", folder: "Users" })]
    }
  ],
  history: []
} as unknown as Workspace;

const pulsar = (over: Partial<Pulsar> = {}): Pulsar => ({
  id: "pulsar-1",
  name: "Health",
  collectionId: "c1",
  schedule: { everyMs: 300000, enabled: true },
  alerts: { onAssertionFail: true, channels: [{ kind: "desktop" }] },
  createdAt: "",
  ...over
});

const okItem = (durationMs: number, status = 200): HistoryItem =>
  ({
    status,
    statusText: "OK",
    ok: status < 400,
    headers: {},
    body: {},
    rawBody: "{}",
    durationMs,
    sizeBytes: 2
  }) as HistoryItem;

describe("runPulsarOnce", () => {
  it("runs every request in the collection and records statuses + durations", async () => {
    const send = async (): Promise<SendResult> => ({ ok: true, item: okItem(120) });
    const run = await runPulsarOnce(workspace, pulsar(), send);
    expect(run.requests).toBe(2);
    expect(run.statuses).toEqual([200, 200]);
    expect(run.durations).toHaveLength(2);
    expect(run.failedRequests).toBe(0);
    expect(run.ok).toBe(true);
  });

  it("scopes to a single folder when set", async () => {
    const send = async (): Promise<SendResult> => ({ ok: true, item: okItem(50) });
    const run = await runPulsarOnce(workspace, pulsar({ folder: "Users" }), send);
    expect(run.requests).toBe(1);
  });

  it("marks the run failed and captures the first error when a send fails", async () => {
    const send = async (): Promise<SendResult> => ({ ok: false, error: "ECONNREFUSED" });
    const run = await runPulsarOnce(workspace, pulsar(), send);
    expect(run.failedRequests).toBe(2);
    expect(run.ok).toBe(false);
    expect(run.error).toBe("ECONNREFUSED");
    expect(run.statuses).toEqual([0, 0]);
  });

  it("counts failing assertions from test scripts", async () => {
    const reqWithTest = req({
      id: "r1",
      testScript: 'ot.test("is 200", () => ot.expect(ot.response.status).toBe(200));'
    });
    const ws = {
      ...workspace,
      collections: [{ id: "c1", name: "API", variables: [], requests: [reqWithTest] }]
    } as unknown as Workspace;
    const fail = await runPulsarOnce(ws, pulsar(), async () => ({ ok: true, item: okItem(10, 500) }));
    expect(fail.failedAssertions).toBe(1);
    expect(fail.ok).toBe(false);
    // the failing assertion's name is captured so the dashboard can show WHY it failed
    expect(fail.failures?.some((f) => f.name === "is 200")).toBe(true);
  });

  it("stops after the first failure when stopOnFailure is set", async () => {
    const send = async (): Promise<SendResult> => ({ ok: false, error: "boom" });
    const run = await runPulsarOnce(workspace, pulsar({ stopOnFailure: true }), send);
    expect(run.requests).toBe(1); // only the first of two requests ran
    expect(run.failedRequests).toBe(1);
  });

  it("runs once per data-file row (data-driven)", async () => {
    const send = async (): Promise<SendResult> => ({ ok: true, item: okItem(10) });
    const run = await runPulsarOnce(workspace, pulsar(), send, "app", [{ x: "1" }, { x: "2" }]);
    expect(run.iterations).toBe(2);
    expect(run.requests).toBe(4); // 2 requests × 2 rows
  });

  it("captures a per-request breakdown (method/url/status/tests) for the drill-down", async () => {
    const reqWithTest = req({
      id: "r1",
      name: "Get user",
      testScript: 'ot.test("is 200", () => ot.expect(ot.response.status).toBe(200));'
    });
    const ws = {
      ...workspace,
      collections: [{ id: "c1", name: "API", variables: [], requests: [reqWithTest] }]
    } as unknown as Workspace;
    const run = await runPulsarOnce(ws, pulsar(), async () => ({ ok: true, item: okItem(42) }));
    expect(run.requestResults).toHaveLength(1);
    const rr = run.requestResults![0];
    expect(rr).toMatchObject({ name: "Get user", method: "GET", status: 200, ok: true });
    expect(rr.tests).toEqual([{ name: "is 200", passed: true, error: undefined }]);
  });

  it("flags secrets found in a response", async () => {
    const leaky = {
      ...okItem(10),
      body: { token: "eyJabc.def.ghi" },
      rawBody: '{"token":"eyJabc.def.ghi"}'
    } as HistoryItem;
    const run = await runPulsarOnce(workspace, pulsar(), async () => ({ ok: true, item: leaky }));
    expect(run.secrets).toContain("JWT");
  });
});

describe("summarizePulsar", () => {
  const runs: PulsarRun[] = [
    {
      pulsarId: "p",
      ts: 1,
      durationMs: 10,
      ok: true,
      requests: 2,
      failedRequests: 0,
      passedAssertions: 2,
      failedAssertions: 0,
      statuses: [200, 200],
      durations: [100, 200],
      source: "app"
    },
    {
      pulsarId: "p",
      ts: 2,
      durationMs: 10,
      ok: false,
      requests: 2,
      failedRequests: 1,
      passedAssertions: 1,
      failedAssertions: 0,
      statuses: [200, 500],
      durations: [120, 300],
      source: "app"
    }
  ];
  it("computes uptime, error rate, and p95", () => {
    const s = summarizePulsar(runs);
    expect(s.total).toBe(2);
    expect(s.uptimePct).toBe(50); // 1 of 2 runs had a failed request (down)
    expect(s.errorRatePct).toBe(25); // 1 failed of 4 requests
    expect(s.p95Ms).toBeGreaterThanOrEqual(200);
    expect(s.lastOk).toBe(false);
  });

  it("separates uptime (availability) from test pass rate", () => {
    // Both requests succeeded (200) but one run failed an assertion: up but not passing.
    const assertionFail: PulsarRun[] = [
      {
        pulsarId: "p",
        ts: 1,
        durationMs: 10,
        ok: false,
        requests: 1,
        failedRequests: 0,
        passedAssertions: 0,
        failedAssertions: 1,
        statuses: [200],
        durations: [50],
        source: "app"
      },
      {
        pulsarId: "p",
        ts: 2,
        durationMs: 10,
        ok: true,
        requests: 1,
        failedRequests: 0,
        passedAssertions: 1,
        failedAssertions: 0,
        statuses: [200],
        durations: [60],
        source: "app"
      }
    ];
    const s = summarizePulsar(assertionFail);
    expect(s.uptimePct).toBe(100); // every request responded — service is up
    expect(s.errorRatePct).toBe(0);
    expect(s.passRatePct).toBe(50); // but only half the runs passed assertions
  });
  it("is safe on no runs", () => {
    expect(summarizePulsar([]).uptimePct).toBe(0);
  });
});

describe("schemaDrift", () => {
  const runWith = (schema: Record<string, string>): PulsarRun => ({
    pulsarId: "p",
    ts: 1,
    durationMs: 10,
    ok: true,
    requests: 1,
    failedRequests: 0,
    passedAssertions: 0,
    failedAssertions: 0,
    statuses: [200],
    durations: [50],
    source: "app",
    schemas: [
      {
        id: "r1",
        name: "Get user",
        schema: {
          type: "object",
          fields: Object.fromEntries(Object.entries(schema).map(([k, t]) => [k, { type: t }]))
        }
      }
    ]
  });
  it("detects a field removed / type changed between runs", () => {
    const prev = runWith({ id: "number", name: "string", email: "string" });
    const next = runWith({ id: "string", name: "string" }); // email removed, id retyped
    const drift = schemaDrift(prev, next);
    expect(drift).toHaveLength(1);
    const kinds = drift[0].changes.map((c) => c.kind).sort();
    expect(kinds).toContain("removed");
    expect(kinds).toContain("type");
  });
  it("reports no drift when the shape is stable", () => {
    const a = runWith({ id: "number", name: "string" });
    expect(schemaDrift(a, runWith({ id: "number", name: "string" }))).toHaveLength(0);
  });
  it("alerts on schema drift when enabled", () => {
    const prev = runWith({ id: "number" });
    const next = runWith({ id: "number", surprise: "string" });
    const r = evaluateAlert(
      [prev, next],
      pulsar({ alerts: { onAssertionFail: false, onSchemaDrift: true, channels: [] } })
    );
    expect(r.breached).toBe(true);
    expect(r.reasons[0]).toMatch(/schema drift/);
  });
});

describe("evaluateAlert", () => {
  const base = (over: Partial<PulsarRun>): PulsarRun => ({
    pulsarId: "p",
    ts: 1,
    durationMs: 10,
    ok: true,
    requests: 1,
    failedRequests: 0,
    passedAssertions: 0,
    failedAssertions: 0,
    statuses: [200],
    durations: [100],
    source: "app",
    ...over
  });
  it("breaches on assertion/request failure when enabled", () => {
    const r = evaluateAlert(
      [base({ failedRequests: 1, ok: false })],
      pulsar({ alerts: { onAssertionFail: true, channels: [] } })
    );
    expect(r.breached).toBe(true);
  });
  it("breaches when p95 exceeds the threshold", () => {
    const r = evaluateAlert(
      [base({ durations: [1200] })],
      pulsar({ alerts: { onAssertionFail: false, p95Ms: 500, channels: [] } })
    );
    expect(r.breached).toBe(true);
    expect(r.reasons[0]).toMatch(/p95/);
  });
  it("does not breach a healthy run", () => {
    const r = evaluateAlert(
      [base({})],
      pulsar({ alerts: { onAssertionFail: true, p95Ms: 500, errorRatePct: 10, channels: [] } })
    );
    expect(r.breached).toBe(false);
  });
  it("waits for N consecutive failing runs when failuresBeforeAlert is set", () => {
    const p = pulsar({ alerts: { onAssertionFail: true, failuresBeforeAlert: 2, channels: [] } });
    const oneFail = [base({}), base({ failedRequests: 1, ok: false })];
    expect(evaluateAlert(oneFail, p).breached).toBe(false); // only the latest failed
    const twoFail = [base({ failedRequests: 1, ok: false }), base({ failedRequests: 1, ok: false })];
    expect(evaluateAlert(twoFail, p).breached).toBe(true); // two in a row
  });
  it("alerts on a secret leak when enabled", () => {
    const p = pulsar({ alerts: { onAssertionFail: false, onSecretLeak: true, channels: [] } });
    expect(evaluateAlert([base({ secrets: ["JWT"] })], p).breached).toBe(true);
    expect(evaluateAlert([base({})], p).breached).toBe(false);
  });
});

describe("computeSlo", () => {
  const now = 1_000_000_000_000;
  const at = (ageHours: number, over: Partial<PulsarRun>): PulsarRun => ({
    pulsarId: "p",
    ts: now - ageHours * 3600_000,
    durationMs: 10,
    ok: true,
    requests: 1,
    failedRequests: 0,
    passedAssertions: 0,
    failedAssertions: 0,
    statuses: [200],
    durations: [100],
    source: "app",
    ...over
  });
  it("computes attainment and error budget within the window", () => {
    const runs = [
      at(50, { failedRequests: 1 }),
      at(2, { failedRequests: 1, ok: false }),
      at(1, {}),
      at(0.5, {}),
      at(0.2, {})
    ];
    // window 24h → 4 in-window runs, 1 down → 75% attainment vs 90% target → missed.
    const slo = computeSlo(runs, { targetPct: 90, windowHours: 24 }, now);
    expect(slo.total).toBe(4);
    expect(slo.attainmentPct).toBe(75);
    expect(slo.met).toBe(false);
    expect(slo.budgetRemainingPct).toBe(0); // 25% failure >> 10% allowed → budget exhausted
  });
  it("honors a latency objective", () => {
    const runs = [at(1, { durations: [800] }), at(0.5, { durations: [100] })];
    const slo = computeSlo(runs, { targetPct: 50, latencyMs: 300, windowHours: 24 }, now);
    expect(slo.attainmentPct).toBe(50); // one run breached the 300ms latency objective
  });
});
