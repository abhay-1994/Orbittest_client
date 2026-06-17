import { readFileSync } from "node:fs";
import { runPreRequestScript, runTestScript, overlayEnvironment, flattenWrites } from "../src/lib/tests";
import { effectiveEnvironment } from "../src/lib/variables";
import { parseDataset, type DatasetRow } from "../src/lib/dataset";
import requestBuild from "../electron/lib/request-build.cjs";
import workspaceSchema from "../electron/lib/workspace-schema.cjs";
import type { ApiRequest, Environment, HistoryItem, KeyValueRow, Workspace } from "../src/vite-env";

// Explicit types for the shared CommonJS engine (allowJs infers them too loosely).
const { resolveVariables, buildUrl, headersFromRows, applyAuth, buildBody } = requestBuild as unknown as {
  resolveVariables: (value: string, env: Environment | null) => string;
  buildUrl: (req: ApiRequest, env: Environment | null) => URL;
  headersFromRows: (rows: KeyValueRow[], env: Environment | null) => Record<string, string>;
  applyAuth: (req: ApiRequest, env: Environment | null, url: URL, headers: Record<string, string>) => void;
  buildBody: (req: ApiRequest, env: Environment | null, headers: Record<string, string>) => string | undefined;
};
const { looksLikeWorkspace, migrateWorkspace } = workspaceSchema as unknown as {
  looksLikeWorkspace: (json: unknown) => boolean;
  migrateWorkspace: (json: unknown, workspaceFile: string) => Workspace;
};

export type RunOptions = {
  workspacePath: string;
  collection?: string;
  folder?: string;
  environment?: string;
  dataFile?: string;
  iterations?: number;
  timeoutMs?: number;
  insecure?: boolean;
  bail?: boolean;
};

export type AssertionResult = { name: string; passed: boolean; error?: string };

export type RequestResult = {
  name: string;
  method: string;
  url: string;
  iteration: number;
  status: number;
  ok: boolean;
  durationMs: number;
  sizeBytes: number;
  error?: string;
  assertions: AssertionResult[];
  logs: string[];
};

export type RunReport = {
  workspace: string;
  collection: string | null;
  environment: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  iterations: number;
  requests: RequestResult[];
  summary: {
    requests: number;
    failedRequests: number;
    assertions: number;
    passedAssertions: number;
    failedAssertions: number;
  };
};

function loadWorkspace(file: string): Workspace {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`Could not read workspace "${file}": ${(error as Error).message}`);
  }
  if (!looksLikeWorkspace(json)) throw new Error(`"${file}" is not a valid Orbittest workspace.`);
  return migrateWorkspace(json, file) as Workspace;
}

function pickEnvironment(ws: Workspace, selector?: string): Environment | null {
  const envs = ws.environments || [];
  if (selector) {
    const found = envs.find((e) => e.id === selector || e.name.toLowerCase() === selector.toLowerCase());
    if (!found) throw new Error(`Environment "${selector}" not found.`);
    return found;
  }
  return envs.find((e) => e.id === ws.activeEnvironmentId) || null;
}

type Selected = { request: ApiRequest; collectionId: string };

function selectRequests(ws: Workspace, opts: RunOptions): Selected[] {
  let collections = ws.collections || [];
  if (opts.collection) {
    const sel = opts.collection.toLowerCase();
    collections = collections.filter((c) => c.id === opts.collection || c.name.toLowerCase() === sel);
    if (!collections.length) throw new Error(`Collection "${opts.collection}" not found.`);
  }
  const out: Selected[] = [];
  for (const collection of collections) {
    for (const request of collection.requests || []) {
      if (opts.folder && (request.folder || "").toLowerCase() !== opts.folder.toLowerCase()) continue;
      out.push({ request, collectionId: collection.id });
    }
  }
  return out;
}

// Node sender — mirrors the core of the Electron request engine (without mTLS/proxy/OAuth):
// resolve → build → fetch → shape a HistoryItem-like object for the assertion engine.
async function sendRequest(request: ApiRequest, env: Environment | null, opts: RunOptions): Promise<HistoryItem> {
  const url = buildUrl(request, env);
  const headers = headersFromRows(request.headers, env);
  applyAuth(request, env, url, headers);
  const body = buildBody(request, env, headers);
  // CLI is one-shot: don't pool keepalive sockets, so the process can exit promptly/cleanly.
  if (!Object.keys(headers).some((h) => h.toLowerCase() === "connection")) headers["Connection"] = "close";

  const timeoutMs = Number(request.settings?.timeoutMs) || Number(opts.timeoutMs) || 0;
  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(new Error("timeout")), timeoutMs) : null;
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: request.method,
      headers,
      body: body as BodyInit | undefined,
      redirect: request.settings?.followRedirects === false ? "manual" : "follow",
      signal: controller.signal
    });
    const buffer = Buffer.from(await res.arrayBuffer());
    const text = buffer.toString("utf8");
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    let parsed: unknown = text;
    if (contentType.includes("json") || /^\s*[[{]/.test(text)) {
      try {
        parsed = JSON.parse(text);
      } catch {
        /* leave as text */
      }
    }
    return {
      status: res.status,
      statusText: res.statusText,
      ok: res.ok,
      headers: Object.fromEntries(res.headers as unknown as Iterable<[string, string]>),
      body: parsed,
      rawBody: text,
      durationMs: Date.now() - started,
      sizeBytes: buffer.length
    } as HistoryItem;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Execute the selected requests across the configured iterations, running pre/post scripts. */
export async function runCli(opts: RunOptions): Promise<RunReport> {
  if (opts.insecure) process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

  const ws = loadWorkspace(opts.workspacePath);
  const selectedEnv = pickEnvironment(ws, opts.environment);
  const requests = selectRequests(ws, opts);

  let rows: (DatasetRow | undefined)[] = [undefined];
  if (opts.dataFile) {
    const dataset = parseDataset(readFileSync(opts.dataFile, "utf8"), opts.dataFile);
    if (dataset.error) throw new Error(`Data file: ${dataset.error}`);
    rows = dataset.rows;
  } else if (opts.iterations && opts.iterations > 1) {
    rows = Array.from({ length: opts.iterations }, () => undefined);
  }

  const startedAt = new Date();
  const results: RequestResult[] = [];
  // Variables written by scripts (env/collection/global scopes) carry forward to later requests.
  let carry: Record<string, string> = {};

  outer: for (let i = 0; i < rows.length; i++) {
    const dataRow = rows[i];
    const iteration = i + 1;
    carry = {}; // reset per iteration so runs are independent

    for (const { request, collectionId } of requests) {
      const baseEnv = effectiveEnvironment(ws, collectionId, selectedEnv);
      const preEnv = overlayEnvironment(baseEnv, carry);

      const pre = await runPreRequestScript(request.preRequestScript || "", preEnv, dataRow, iteration);
      const sendEnv = overlayEnvironment(preEnv, flattenWrites(pre.writes));
      carry = { ...carry, ...pre.writes.global, ...pre.writes.collection, ...pre.writes.environment };

      const result: RequestResult = {
        name: request.name,
        method: request.method,
        url: resolveVariables(request.url, sendEnv),
        iteration,
        status: 0,
        ok: false,
        durationMs: 0,
        sizeBytes: 0,
        assertions: [],
        logs: [...pre.logs]
      };

      try {
        const item = await sendRequest(request, sendEnv, opts);
        result.status = item.status;
        result.ok = item.ok;
        result.durationMs = item.durationMs;
        result.sizeBytes = item.sizeBytes;

        const post = await runTestScript(request.testScript || "", item, sendEnv, dataRow, iteration);
        result.assertions = post.results.map((r) => ({ name: r.name, passed: r.passed, error: r.error }));
        result.logs.push(...post.logs);
        carry = { ...carry, ...post.writes.global, ...post.writes.collection, ...post.writes.environment };
      } catch (error) {
        result.error = (error as Error).message || String(error);
      }

      results.push(result);
      if (opts.bail && (result.error || result.assertions.some((a) => !a.passed))) break outer;
    }
  }

  const finishedAt = new Date();
  const assertions = results.flatMap((r) => r.assertions);
  return {
    workspace: opts.workspacePath,
    collection: opts.collection || null,
    environment: selectedEnv?.name || "No Environment",
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),
    iterations: rows.length,
    requests: results,
    summary: {
      requests: results.length,
      failedRequests: results.filter((r) => r.error).length,
      assertions: assertions.length,
      passedAssertions: assertions.filter((a) => a.passed).length,
      failedAssertions: assertions.filter((a) => !a.passed).length
    }
  };
}
