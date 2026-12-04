import { readFileSync, existsSync } from "node:fs";
import { runPreRequestScript, runTestScript, overlayEnvironment, flattenWrites } from "../src/lib/tests";
import { effectiveEnvironment } from "../src/lib/variables";
import { parseDataset, type DatasetRow } from "../src/lib/dataset";
import { runPulsarOnce, type PulsarSend } from "../src/lib/pulsar";
import requestBuild from "../electron/lib/request-build.cjs";
import workspaceSchema from "../electron/lib/workspace-schema.cjs";
import importExport from "../electron/lib/import-export.cjs";
import pulsarStore from "../electron/lib/pulsar.cjs";
import type {
  ApiRequest,
  Collection,
  Environment,
  HistoryItem,
  KeyValueRow,
  Pulsar,
  PulsarRun,
  Workspace
} from "../src/vite-env";

// Explicit types for the shared CommonJS engine (allowJs infers them too loosely).
const { resolveVariables, buildUrl, headersFromRows, applyAuth, buildBody } = requestBuild as unknown as {
  resolveVariables: (value: string, env: Environment | null) => string;
  buildUrl: (req: ApiRequest, env: Environment | null) => URL;
  headersFromRows: (rows: KeyValueRow[], env: Environment | null) => Record<string, string>;
  applyAuth: (req: ApiRequest, env: Environment | null, url: URL, headers: Record<string, string>) => void;
  buildBody: (
    req: ApiRequest,
    env: Environment | null,
    headers: Record<string, string>
  ) => string | undefined;
};
const { looksLikeWorkspace, migrateWorkspace, migrateRequest } = workspaceSchema as unknown as {
  looksLikeWorkspace: (json: unknown) => boolean;
  migrateWorkspace: (json: unknown, workspaceFile: string) => Workspace;
  migrateRequest: (req: unknown) => ApiRequest;
};
const { importPostmanCollection, environmentFromPostman } = importExport as unknown as {
  importPostmanCollection: (json: unknown) => Collection;
  environmentFromPostman: (json: unknown) => Environment | null;
};
const pulsar = pulsarStore as unknown as {
  configure: (opts: { dir: string }) => void;
  resolveStoreDir: (appName?: string) => string;
  append: (pulsarId: string, run: PulsarRun) => Promise<{ ok: boolean; error?: string }>;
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
  /** Name of the collection the request belongs to (used for the JUnit classname path). */
  collection: string;
  /** Folder within the collection, when the request is filed in one. */
  folder?: string;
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

// Turn a single collection file (Orbittest or Postman) into a Collection, or null if it isn't one.
function collectionFromFile(json: any): Collection | null {
  if (!json || typeof json !== "object") return null;
  if (Array.isArray(json.requests)) {
    return {
      id: "col",
      name: json.name || "Collection",
      variables: json.variables || [],
      requests: json.requests.map(migrateRequest)
    } as Collection;
  }
  if (json.info && Array.isArray(json.item)) return importPostmanCollection(json);
  return null;
}

// Turn an environment/variables file (Orbittest variables export, Orbittest env, a git
// environments.json array, or a Postman environment) into an Environment, or null.
function environmentFromFile(json: any): Environment | null {
  if (!json || typeof json !== "object") return null;
  if (json.orbittest === "variables" && Array.isArray(json.variables)) {
    return { id: "env-file", name: json.name || "Imported environment", variables: json.variables };
  }
  if (Array.isArray(json)) {
    const first = json.find((e) => e && typeof e === "object" && Array.isArray(e.variables));
    return first
      ? { id: first.id || "env-file", name: first.name || "Imported environment", variables: first.variables }
      : null;
  }
  const pm = environmentFromPostman(json);
  if (pm) return pm;
  if (typeof json.name === "string" && Array.isArray(json.variables)) {
    return { id: json.id || "env-file", name: json.name, variables: json.variables };
  }
  return null;
}

/**
 * Resolve the `run` input. Accepts either a workspace file (current behavior, `-e` selects an
 * environment by name) OR a loose collection file with an optional `-e <env file>` — the
 * Newman-style flow. Loose files are wrapped into an ephemeral, in-memory workspace.
 */
function loadRunInput(opts: RunOptions): { ws: Workspace; envSelector?: string } {
  let raw: any;
  try {
    raw = JSON.parse(readFileSync(opts.workspacePath, "utf8"));
  } catch (error) {
    throw new Error(`Could not read "${opts.workspacePath}": ${(error as Error).message}`);
  }
  if (looksLikeWorkspace(raw))
    return { ws: migrateWorkspace(raw, opts.workspacePath) as Workspace, envSelector: opts.environment };

  const collection = collectionFromFile(raw);
  if (!collection)
    throw new Error(`"${opts.workspacePath}" is not an Orbittest workspace or a collection file.`);

  let environments: Environment[] = [];
  let activeEnvironmentId = "";
  if (opts.environment) {
    if (!existsSync(opts.environment)) {
      throw new Error(
        `With a collection file, -e must be a path to an environment file (got "${opts.environment}").`
      );
    }
    const env = environmentFromFile(JSON.parse(readFileSync(opts.environment, "utf8")));
    if (!env) throw new Error(`"${opts.environment}" is not a recognizable environment or variables file.`);
    environments = [env];
    activeEnvironmentId = env.id;
  }
  const ws = {
    version: 3,
    workspacePath: "",
    activeEnvironmentId,
    globals: [],
    collections: [collection],
    environments,
    history: []
  } as unknown as Workspace;
  return { ws, envSelector: undefined };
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

type Selected = { request: ApiRequest; collectionId: string; collectionName: string };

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
      out.push({ request, collectionId: collection.id, collectionName: collection.name });
    }
  }
  return out;
}

// Node sender — mirrors the core of the Electron request engine (without mTLS/proxy/OAuth):
// resolve → build → fetch → shape a HistoryItem-like object for the assertion engine.
async function sendRequest(
  request: ApiRequest,
  env: Environment | null,
  opts: RunOptions
): Promise<HistoryItem> {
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

  const { ws, envSelector } = loadRunInput(opts);
  const selectedEnv = pickEnvironment(ws, envSelector);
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

    for (const { request, collectionId, collectionName } of requests) {
      const baseEnv = effectiveEnvironment(ws, collectionId, selectedEnv);
      const preEnv = overlayEnvironment(baseEnv, carry);

      const pre = await runPreRequestScript(request.preRequestScript || "", preEnv, dataRow, iteration);
      const sendEnv = overlayEnvironment(preEnv, flattenWrites(pre.writes));
      carry = { ...carry, ...pre.writes.global, ...pre.writes.collection, ...pre.writes.environment };

      const result: RequestResult = {
        name: request.name,
        method: request.method,
        url: resolveVariables(request.url, sendEnv),
        collection: collectionName,
        folder: request.folder || undefined,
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

// ---------- Pulsar (Tier 2: headless monitor runs) ----------

export type PulsarCliOptions = {
  workspacePath: string;
  pulsarId: string;
  storeDir?: string;
  insecure?: boolean;
};

function findPulsar(ws: Workspace, selector: string): Pulsar {
  const sel = selector.toLowerCase();
  const found = (ws.pulsars || []).find((p) => p.id === selector || p.name.toLowerCase() === sel);
  if (!found) throw new Error(`Monitor "${selector}" not found in this workspace.`);
  return found;
}

/** List the monitors defined in a workspace (for `pulsar list`). */
export function listPulsars(workspacePath: string): Pulsar[] {
  return loadWorkspace(workspacePath).pulsars || [];
}

/**
 * Run one monitor once, headlessly, and append the result to the SAME NDJSON store the desktop
 * app reads — so a cron/Task-Scheduler invocation feeds the app's dashboard. Returns the run.
 */
export async function runPulsarCli(
  opts: PulsarCliOptions
): Promise<{ run: PulsarRun; pulsar: Pulsar; storeDir: string }> {
  if (opts.insecure) process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  const ws = loadWorkspace(opts.workspacePath);
  const target = findPulsar(ws, opts.pulsarId);

  const send: PulsarSend = async (request, environment) => {
    try {
      const item = await sendRequest(request, environment, {
        workspacePath: opts.workspacePath,
        insecure: opts.insecure
      });
      return { ok: item.ok, item };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  };

  // Data-driven monitor: run once per row of the attached data file.
  let rows: DatasetRow[] | undefined;
  if (target.dataFile) {
    const ds = parseDataset(readFileSync(target.dataFile, "utf8"), target.dataFile);
    if (ds.error) throw new Error(`Data file: ${ds.error}`);
    rows = ds.rows;
  }

  const run = await runPulsarOnce(ws, target, send, "cli", rows);
  const storeDir = opts.storeDir || pulsar.resolveStoreDir();
  pulsar.configure({ dir: storeDir });
  await pulsar.append(target.id, run);
  return { run, pulsar: target, storeDir };
}

/**
 * Generate the OS-native command to schedule a monitor to run even when the app is closed.
 * Pure string-building (no system changes) — the caller prints it for the user to paste/run.
 */
export function scheduleHint(opts: {
  pulsarId: string;
  workspacePath: string;
  storeDir: string;
  everyMs: number;
  exe: string;
  script: string;
}): { runCommand: string; scheduler: string; platform: string } {
  const minutes = Math.max(1, Math.round(opts.everyMs / 60000));
  const runCommand = `"${opts.exe}" "${opts.script}" pulsar run "${opts.pulsarId}" --workspace "${opts.workspacePath}" --store "${opts.storeDir}"`;
  const taskName = `OrbittestPulsar_${opts.pulsarId}`;
  let scheduler: string;
  if (process.platform === "win32") {
    scheduler = `schtasks /Create /SC MINUTE /MO ${minutes} /TN "${taskName}" /TR '${runCommand}' /F`;
  } else if (process.platform === "darwin") {
    scheduler =
      `# Save as ~/Library/LaunchAgents/${taskName}.plist then: launchctl load ~/Library/LaunchAgents/${taskName}.plist\n` +
      `# ProgramArguments: ${opts.exe} ${opts.script} pulsar run ${opts.pulsarId} --workspace ${opts.workspacePath} --store ${opts.storeDir}\n` +
      `# StartInterval: ${minutes * 60}`;
  } else {
    scheduler = `*/${minutes} * * * * ${runCommand}`;
  }
  return { runCommand, scheduler, platform: process.platform };
}
