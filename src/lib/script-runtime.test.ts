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
    const out = executeScript({
      mode: "pre",
      script: `ot.setVar("copy", ot.env.get("host"));`,
      baseVars: { host: "x" }
    });
    expect(out.writes.local.copy).toBe("x");
  });

  it("records a failing assertion as a result (not an empty list)", () => {
    const out = executeScript({
      mode: "test",
      script: `ot.test("is 201", () => ot.expect(ot.response.status).toBe(201));`,
      baseVars: {},
      response
    });
    expect(out.results).toHaveLength(1);
    expect(out.results[0].passed).toBe(false);
    expect(out.results[0].error).toContain("to be 201");
  });
});

describe("runtimeWorkerSource (sandbox serialization)", () => {
  // The worker is built from executeScript.toString(); it must stay self-contained — no object
  // spread (bundlers hoist it to a module helper) and no bare crypto.randomUUID (throws in some
  // worker contexts). Either would silently blank the Tests tab.
  it("is self-contained: uses Object.assign and guards crypto", () => {
    const source = runtimeWorkerSource();
    expect(source).toContain("Object.assign");
    expect(source).toContain("self.onmessage");
    // no bundler spread/assign helper references leaked into the serialized function
    expect(source).not.toMatch(/__spread|_objectSpread|__assign\b/);
    // every crypto.randomUUID call must be guarded (inside safeUuid's try) — none bare in test()
    expect(source).not.toContain("id: crypto.randomUUID()");
  });

  it("the serialized worker actually executes a script end-to-end", () => {
    const source = runtimeWorkerSource();
    // Simulate the Worker global: install the source onto a fake `self`, then drive onmessage.
    const fakeSelf: Record<string, unknown> = {};
    // Reproduce the real failure: a getter-only global (like WorkerGlobalScope.indexedDB) must
    // not crash the worker's neutralization step.
    Object.defineProperty(fakeSelf, "indexedDB", { get: () => ({}), configurable: false });
    new Function("self", source)(fakeSelf);
    let captured: { nonce: string; result: { results: Array<{ passed: boolean }> } } | undefined;
    (fakeSelf as { postMessage: (m: unknown) => void }).postMessage = (msg) => {
      captured = msg as typeof captured;
    };
    (fakeSelf as { onmessage: (e: { data: unknown }) => void }).onmessage({
      data: {
        nonce: "n1",
        mode: "test",
        script: `ot.test("ok", () => ot.expect(ot.response.status).toBe(200));`,
        baseVars: {},
        response
      }
    });
    expect(captured?.nonce).toBe("n1");
    expect(captured?.result.results[0].passed).toBe(true);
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
