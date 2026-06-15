import { describe, it, expect } from "vitest";
import { executeScript, runtimeWorkerSource, type SandboxResponse } from "./script-runtime";

const response: SandboxResponse = {
  status: 200,
  statusText: "OK",
  ok: true,
  headers: {},
  json: { token: "abc", items: [1, 2, 3] },
  text: "{}",
  durationMs: 50,
  sizeBytes: 10
};

describe("executeScript (pure runtime)", () => {
  it("runs a passing test assertion", () => {
    const out = executeScript({
      mode: "test",
      script: `ot.test("ok", () => ot.expect(ot.response.status).toBe(200));`,
      baseVars: {},
      response
    });
    expect(out.results[0].passed).toBe(true);
  });

  it("stages a local var in pre mode", () => {
    const out = executeScript({ mode: "pre", script: `ot.setVar("a", "1");`, baseVars: {} });
    expect(out.writes.local).toEqual({ a: "1" });
    expect(out.error).toBeUndefined();
  });

  it("surfaces a pre-mode script error", () => {
    const out = executeScript({ mode: "pre", script: `throw new Error("nope");`, baseVars: {} });
    expect(out.error).toContain("nope");
  });

  it("reads base variables through ot.env.get", () => {
    const out = executeScript({ mode: "pre", script: `ot.setVar("copy", ot.env.get("host"));`, baseVars: { host: "x" } });
    expect(out.writes.local.copy).toBe("x");
  });
});

describe("runtimeWorkerSource (assembled worker code)", () => {
  // Exercise the EXACT code that ships inside the Blob worker, by running its source in a
  // fake worker global. This fails loudly if `.toString()` assembly ever breaks (e.g. minification).
  function loadWorker() {
    const self: Record<string, unknown> = {};
    new Function("self", runtimeWorkerSource())(self);
    return self as {
      onmessage: (event: { data: unknown }) => void;
      postMessage: (msg: unknown) => void;
      fetch?: unknown;
      XMLHttpRequest?: unknown;
    };
  }

  it("assembles into runnable code that handles a message and echoes the nonce", () => {
    const worker = loadWorker();
    let received: { nonce: string; result: { results: { passed: boolean }[] } } | undefined;
    worker.postMessage = (msg) => {
      received = msg as typeof received;
    };
    worker.onmessage({
      data: {
        mode: "test",
        script: `ot.test("x", () => ot.expect(1).toBe(1));`,
        baseVars: {},
        response,
        nonce: "nonce-123"
      }
    });
    expect(received?.nonce).toBe("nonce-123");
    expect(received?.result.results[0].passed).toBe(true);
  });

  it("nulls out network globals inside the worker", () => {
    const worker = loadWorker();
    expect(worker.fetch).toBeUndefined();
    expect(worker.XMLHttpRequest).toBeUndefined();
  });
});
