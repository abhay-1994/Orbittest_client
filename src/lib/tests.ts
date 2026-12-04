import type { Environment, HistoryItem } from "../vite-env";
import {
  executeScript,
  runtimeWorkerSource,
  type SandboxPayload,
  type SandboxResponse,
  type SandboxResult
} from "./script-runtime";

export type TestResult = {
  id: string;
  name: string;
  passed: boolean;
  error?: string;
};

/** The scopes a script write can persist to (local never persists). */
export type PersistScope = "environment" | "collection" | "global";

/** Variables written by a script, bucketed by the scope they target. */
export type ScopedWrites = {
  local: Record<string, string>;
  environment: Record<string, string>;
  collection: Record<string, string>;
  global: Record<string, string>;
  /**
   * Keys the script explicitly marked secret via `ot.setEnvVar(k, v, { secret: true })`
   * (and the collection/global equivalents). Optional so older result shapes stay valid.
   */
  secrets?: Record<PersistScope, string[]>;
};

export type TestRun = {
  results: TestResult[];
  writes: ScopedWrites;
  /** console output captured from the test script. */
  logs: string[];
};

export type PreRunResult = {
  writes: ScopedWrites;
  error?: string;
  /** console output captured from the pre-request script. */
  logs: string[];
};

export function emptyWrites(): ScopedWrites {
  return {
    local: {},
    environment: {},
    collection: {},
    global: {},
    secrets: { environment: [], collection: [], global: [] }
  };
}

/** Union the explicit secret marks of several script runs for one persisted scope. */
export function secretKeysFor(scope: PersistScope, ...runs: Array<ScopedWrites | undefined>): Set<string> {
  const out = new Set<string>();
  for (const run of runs) for (const key of run?.secrets?.[scope] || []) out.add(key);
  return out;
}

/** Flatten scoped writes into one map with local > environment > collection > global. */
export function flattenWrites(writes: ScopedWrites): Record<string, string> {
  return { ...writes.global, ...writes.collection, ...writes.environment, ...writes.local };
}

function toMap(environment: Environment | null): Record<string, string> {
  return Object.fromEntries(
    (environment?.variables || [])
      .filter((row) => row.enabled !== false && row.key)
      .map((row) => [row.key, row.value])
  );
}

/**
 * How long a single pre-/post-run script may run before the sandbox terminates it.
 * Also guards against an infinite loop locking up the worker thread.
 */
const SCRIPT_TIMEOUT_MS = 5000;

// Built once: a Blob URL whose code is the locked-down runtime. Each run spins up a
// fresh Worker from it (clean global per run) and terminates it when done.
let cachedWorkerUrl: string | null | undefined;
function sandboxWorkerUrl(): string | null {
  if (cachedWorkerUrl !== undefined) return cachedWorkerUrl;
  const canSandbox =
    typeof Worker !== "undefined" &&
    typeof Blob !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function";
  cachedWorkerUrl = canSandbox
    ? URL.createObjectURL(new Blob([runtimeWorkerSource()], { type: "text/javascript" }))
    : null;
  return cachedWorkerUrl;
}

/**
 * Runs a script in an isolated Web Worker that has no `window.orbit` bridge, no DOM, and
 * no network globals (fetch/XHR/WebSocket are nulled out in the worker). A runaway script
 * is killed after SCRIPT_TIMEOUT_MS. When no Worker exists (Node / unit tests — not a
 * security boundary) the same logic runs inline.
 */
function runInSandbox(payload: SandboxPayload): Promise<SandboxResult> {
  const url = sandboxWorkerUrl();
  if (!url) return Promise.resolve(executeScript(payload));

  return new Promise((resolve) => {
    const worker = new Worker(url);
    const nonce = crypto.randomUUID();
    let settled = false;
    const finish = (result: SandboxResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      resolve(result);
    };
    const timer = setTimeout(() => {
      const message = `Script exceeded the ${SCRIPT_TIMEOUT_MS / 1000}s time limit`;
      finish(
        payload.mode === "test"
          ? {
              results: [{ id: crypto.randomUUID(), name: "Script timeout", passed: false, error: message }],
              writes: emptyWrites()
            }
          : { results: [], writes: emptyWrites(), error: message }
      );
    }, SCRIPT_TIMEOUT_MS);
    worker.onmessage = (event: MessageEvent) => {
      if (event.data && event.data.nonce === nonce) finish(event.data.result as SandboxResult);
    };
    worker.onerror = (event: ErrorEvent) => {
      const message = event.message || "Sandbox worker error";
      // Surface the failure as a visible result instead of an empty Tests tab.
      finish(
        payload.mode === "test"
          ? {
              results: [{ id: crypto.randomUUID(), name: "Script error", passed: false, error: message }],
              writes: emptyWrites()
            }
          : { results: [], writes: emptyWrites(), error: message }
      );
    };
    worker.postMessage({ ...payload, nonce });
  });
}

/**
 * Runs the request's test script against a response. Scripts use the `ot` API:
 *   ot.test("name", fn) — register an assertion block
 *   ot.expect(value).toBe(...) — matchers: toBe, toEqual, toContain, toBeLessThan,
 *     toBeGreaterThan, toBeDefined, toBeTruthy, toMatch
 *   ot.response — { status, ok, headers, json, text, durationMs, sizeBytes }
 *   ot.env.get("key") — read environment variables
 */
export async function runTestScript(
  script: string,
  item: HistoryItem,
  environment: Environment | null,
  data?: Record<string, string>,
  iteration?: number
): Promise<TestRun> {
  if (!script.trim()) return { results: [], writes: emptyWrites(), logs: [] };
  const response: SandboxResponse = {
    status: item.status,
    statusText: item.statusText,
    ok: item.ok,
    headers: item.headers,
    json: item.body,
    text: item.rawBody,
    durationMs: item.durationMs,
    sizeBytes: item.sizeBytes
  };
  const { results, writes, logs } = await runInSandbox({
    mode: "test",
    script,
    baseVars: toMap(environment),
    response,
    data,
    iteration
  });
  return { results, writes, logs: logs || [] };
}

/**
 * Runs the pre-request script. Scripts can stage variables at any scope; `local`
 * writes affect only this send, while environment/collection/global writes persist.
 */
export async function runPreRequestScript(
  script: string,
  environment: Environment | null,
  data?: Record<string, string>,
  iteration?: number
): Promise<PreRunResult> {
  if (!script.trim()) return { writes: emptyWrites(), logs: [] };
  const { writes, error, logs } = await runInSandbox({
    mode: "pre",
    script,
    baseVars: toMap(environment),
    data,
    iteration
  });
  return error ? { writes, error, logs: logs || [] } : { writes, logs: logs || [] };
}

/** Overlay pre-request variable overrides onto an environment without mutating it. */
export function overlayEnvironment(
  environment: Environment | null,
  vars: Record<string, string>
): Environment | null {
  const keys = Object.keys(vars);
  if (!keys.length) return environment;
  const base = environment
    ? structuredClone(environment)
    : { id: "env-ephemeral", name: "Ephemeral", variables: [] };
  for (const key of keys) {
    const existing = base.variables.find((row) => row.key === key);
    if (existing) existing.value = vars[key];
    else base.variables.push({ id: `var-${key}`, key, value: vars[key] });
  }
  return base;
}
