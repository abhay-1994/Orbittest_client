import type { ScopedWrites, TestResult } from "./tests";

/** Serializable response surface handed to a post-run script as `ot.response`. */
export type SandboxResponse = {
  status: number;
  statusText: string;
  ok: boolean;
  headers: Record<string, string>;
  json: unknown;
  text: string;
  durationMs: number;
  sizeBytes: number;
};

export type SandboxPayload = {
  mode: "pre" | "test";
  script: string;
  baseVars: Record<string, string>;
  response?: SandboxResponse;
  /** Current data-driven row (exposed to scripts as `ot.data`), if any. */
  data?: Record<string, string>;
  /** 1-based iteration number (exposed as `ot.iteration`), if a data-driven run. */
  iteration?: number;
};

export type SandboxResult = {
  results: TestResult[];
  writes: ScopedWrites;
  error?: string;
  /** console.log / warn / error output captured from the user script, in order. */
  logs?: string[];
};

/**
 * Executes a user pre-/post-run script and returns its results and variable writes.
 *
 * IMPORTANT: this function is **fully self-contained** — it references only standard
 * globals (crypto, Date, JSON, Function, RegExp) and its own nested helpers, and it
 * imports nothing at runtime. That is what lets us serialize it with `.toString()` and
 * run it verbatim inside a locked-down Web Worker (see runtimeWorkerSource). Do not add
 * imports or module-scope references here, or the sandboxed worker will break.
 */
export function executeScript(payload: SandboxPayload): SandboxResult {
  const { mode, script, baseVars, response } = payload;
  const data = payload.data || {};
  const iteration = payload.iteration ?? null;

  const writes: ScopedWrites = { local: {}, environment: {}, collection: {}, global: {} };

  // Capture console output so it can surface in the in-app Console. We pass this object in as
  // the `console` binding for the script, shadowing the worker's real console.
  const logs: string[] = [];
  const fmt = (args: unknown[]) =>
    args
      .map((value) => {
        if (typeof value === "string") return value;
        try {
          return JSON.stringify(value);
        } catch {
          return String(value);
        }
      })
      .join(" ");
  const con = {
    log: (...args: unknown[]) => logs.push(fmt(args)),
    info: (...args: unknown[]) => logs.push(fmt(args)),
    debug: (...args: unknown[]) => logs.push(fmt(args)),
    warn: (...args: unknown[]) => logs.push(`[warn] ${fmt(args)}`),
    error: (...args: unknown[]) => logs.push(`[error] ${fmt(args)}`)
  };

  const read = (key: string) =>
    writes.local[key] ?? writes.environment[key] ?? writes.collection[key] ?? writes.global[key] ?? baseVars[key];
  const setter = (bucket: keyof ScopedWrites) => (key: string, value: unknown) => {
    writes[bucket][String(key)] = String(value);
  };
  const api = {
    env: { get: read, set: setter("environment") },
    get: read,
    setVar: setter("local"),
    setEnvVar: setter("environment"),
    setCollectionVar: setter("collection"),
    setGlobalVar: setter("global"),
    timestamp: () => Date.now(),
    uuid: () => crypto.randomUUID()
  };

  const results: TestResult[] = [];

  if (mode === "pre") {
    try {
      const runner = new Function("ot", "console", `"use strict";\n${script}`);
      runner({ ...api, data, iteration, console: con }, con);
      return { results, writes, logs };
    } catch (error) {
      return { results, writes, logs, error: error instanceof Error ? error.message : String(error) };
    }
  }

  // ----- test mode -----
  const makeExpect = (actual: unknown) => {
    const fail = (message: string): never => {
      throw new Error(message);
    };
    const show = (value: unknown) => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return text && text.length > 80 ? `${text.slice(0, 80)}…` : text;
    };
    return {
      toBe(expected: unknown) {
        if (actual !== expected) fail(`expected ${show(actual)} to be ${show(expected)}`);
      },
      toEqual(expected: unknown) {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) fail(`expected ${show(actual)} to equal ${show(expected)}`);
      },
      toContain(expected: unknown) {
        if (typeof actual === "string" && !actual.includes(String(expected))) fail(`expected text to contain ${show(expected)}`);
        else if (Array.isArray(actual) && !actual.includes(expected)) fail(`expected array to contain ${show(expected)}`);
        else if (typeof actual !== "string" && !Array.isArray(actual)) fail(`toContain needs a string or array, got ${typeof actual}`);
      },
      toBeLessThan(expected: number) {
        if (!(Number(actual) < expected)) fail(`expected ${show(actual)} to be less than ${expected}`);
      },
      toBeGreaterThan(expected: number) {
        if (!(Number(actual) > expected)) fail(`expected ${show(actual)} to be greater than ${expected}`);
      },
      toBeDefined() {
        if (actual === undefined || actual === null) fail(`expected a value, got ${show(actual)}`);
      },
      toBeTruthy() {
        if (!actual) fail(`expected ${show(actual)} to be truthy`);
      },
      toMatch(pattern: RegExp | string) {
        const regex = typeof pattern === "string" ? new RegExp(pattern) : pattern;
        if (!regex.test(String(actual))) fail(`expected ${show(actual)} to match ${regex}`);
      }
    };
  };

  const ot = {
    ...api,
    data,
    iteration,
    console: con,
    response: response || ({} as SandboxResponse),
    expect: makeExpect,
    test(name: string, fn: () => void) {
      try {
        fn();
        results.push({ id: crypto.randomUUID(), name, passed: true });
      } catch (error) {
        results.push({ id: crypto.randomUUID(), name, passed: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
  };

  try {
    const runner = new Function("ot", "console", `"use strict";\n${script}`);
    runner(ot, con);
  } catch (error) {
    results.push({
      id: crypto.randomUUID(),
      name: "Script error",
      passed: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }
  return { results, writes, logs };
}

/**
 * Source for the sandbox worker: the serialized executeScript plus a message handler.
 * Network and storage globals are nulled out first so that even a script which escapes
 * `new Function` lands in a barren worker global with no IPC bridge, DOM, or network.
 */
export function runtimeWorkerSource(): string {
  return [
    '"use strict";',
    "self.fetch = undefined;",
    "self.XMLHttpRequest = undefined;",
    "self.WebSocket = undefined;",
    "self.importScripts = undefined;",
    "self.indexedDB = undefined;",
    "self.caches = undefined;",
    `var __execute = (${executeScript.toString()});`,
    "self.onmessage = function (event) {",
    "  var data = event.data || {};",
    "  var result;",
    "  try {",
    "    result = __execute({ mode: data.mode, script: data.script, baseVars: data.baseVars, response: data.response, data: data.data, iteration: data.iteration });",
    "  } catch (err) {",
    "    result = { results: [], writes: { local: {}, environment: {}, collection: {}, global: {} }, error: (err && err.message) ? String(err.message) : String(err) };",
    "  }",
    "  self.postMessage({ nonce: data.nonce, result: result });",
    "};"
  ].join("\n");
}
