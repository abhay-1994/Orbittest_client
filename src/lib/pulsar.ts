import type {
  ApiRequest,
  Environment,
  HistoryItem,
  Pulsar,
  PulsarRequestResult,
  PulsarRun,
  SchemaDiffEntry,
  SchemaNode,
  Workspace
} from "../vite-env";
import { effectiveEnvironment } from "./variables";
import { runPreRequestScript, runTestScript, overlayEnvironment, flattenWrites } from "./tests";
import { percentile } from "./beacon-metrics";
import { diffResponseSchemas, inferResponseSchema } from "./schema-diff";
import { scanSecretLabels } from "./secret-scan";
import type { DatasetRow } from "./dataset";

// Pulsar engine (pure, UI-agnostic): execute a monitor's collection once and roll a run's
// results up into metrics. Mirrors the single-pass core of the CLI runner (cli/engine.ts) but
// uses an injected `send` so it runs in the renderer (over the IPC bridge) and stays testable.

export type SendResult = { ok: boolean; item?: HistoryItem; error?: string };
export type PulsarSend = (request: ApiRequest, environment: Environment | null) => Promise<SendResult>;

/**
 * Run the monitor's collection/folder and return one aggregated PulsarRun. When `rows` is given
 * (a data file), the collection runs once per row (data-driven), aggregating across iterations.
 */
export async function runPulsarOnce(
  workspace: Workspace,
  pulsar: Pulsar,
  send: PulsarSend,
  source: "app" | "cli" = "app",
  rows?: DatasetRow[]
): Promise<PulsarRun> {
  const startedAt = Date.now();
  const collection = workspace.collections.find((c) => c.id === pulsar.collectionId) || null;
  const selectedEnv =
    (pulsar.environmentId
      ? workspace.environments.find((e) => e.id === pulsar.environmentId)
      : workspace.environments.find((e) => e.id === workspace.activeEnvironmentId)) || null;

  const requests = (collection?.requests || []).filter((r) =>
    pulsar.folder ? (r.folder || "") === pulsar.folder : true
  );
  const baseEnv = effectiveEnvironment(workspace, collection?.id, selectedEnv);
  const iterRows: Array<DatasetRow | undefined> = rows && rows.length ? rows : [undefined];

  const statuses: number[] = [];
  const durations: number[] = [];
  let failedRequests = 0;
  let passedAssertions = 0;
  let failedAssertions = 0;
  let firstError: string | undefined;
  const failures: Array<{ request: string; name: string; error?: string }> = [];
  const schemaById = new Map<string, { id: string; name: string; schema: SchemaNode | null }>();
  const secrets = new Set<string>();
  const requestResults: PulsarRequestResult[] = [];
  const REQ_CAP = 200; // keep the per-run breakdown bounded for data-driven monitors

  // Apply monitor-level run options by overriding each request's per-request settings, which the
  // send engine already honors (timeoutMs / insecureTLS).
  const applyOptions = (request: (typeof requests)[number]) =>
    pulsar.timeoutMs || pulsar.insecureTLS
      ? ({
          ...request,
          settings: {
            ...(request.settings || {}),
            ...(pulsar.timeoutMs ? { timeoutMs: pulsar.timeoutMs } : {}),
            ...(pulsar.insecureTLS ? { insecureTLS: true } : {})
          }
        } as typeof request)
      : request;

  let aborted = false;
  for (let it = 0; it < iterRows.length && !aborted; it++) {
    const dataRow = iterRows[it];
    const iteration = it + 1;
    // Each iteration is independent — script writes don't bleed across rows.
    let carry: Record<string, string> = {};

    for (const request of requests) {
      const preEnv = overlayEnvironment(baseEnv, { ...carry, ...(dataRow || {}) });
      const pre = await runPreRequestScript(request.preRequestScript || "", preEnv, dataRow, iteration);
      const sendEnv = overlayEnvironment(preEnv, flattenWrites(pre.writes));
      carry = { ...carry, ...pre.writes.global, ...pre.writes.collection, ...pre.writes.environment };

      let requestFailed = false;
      try {
        const result = await send(applyOptions(request), sendEnv);
        if (result.item) {
          statuses.push(result.item.status || 0);
          durations.push(result.item.durationMs || 0);
          // Engine usually infers schema already; fall back to inferring from the body (CLI path).
          const schema =
            result.item.schema ??
            (result.item.body && typeof result.item.body === "object"
              ? inferResponseSchema(result.item.body)
              : null);
          if (!schemaById.has(request.id))
            schemaById.set(request.id, { id: request.id, name: request.name, schema });
          for (const label of scanSecretLabels(result.item.rawBody ?? result.item.body)) secrets.add(label);
          if (!result.ok || !result.item.ok) {
            failedRequests++;
            requestFailed = true;
            const why = `HTTP ${result.item.status}${result.item.statusText ? ` ${result.item.statusText}` : ""}`;
            if (failures.length < 20) failures.push({ request: request.name, name: "request", error: why });
          }
          const post = await runTestScript(
            request.testScript || "",
            result.item,
            sendEnv,
            dataRow,
            iteration
          );
          passedAssertions += post.results.filter((r) => r.passed).length;
          failedAssertions += post.results.filter((r) => !r.passed).length;
          for (const r of post.results) {
            if (!r.passed && failures.length < 20)
              failures.push({ request: request.name, name: r.name, error: r.error });
          }
          carry = { ...carry, ...post.writes.global, ...post.writes.collection, ...post.writes.environment };
          if (requestResults.length < REQ_CAP) {
            const logs = [...(pre.logs || []), ...(post.logs || [])].slice(0, 50);
            requestResults.push({
              name: request.name,
              method: request.method,
              url: result.item.url || request.url,
              status: result.item.status || 0,
              ok: Boolean(result.ok && result.item.ok),
              durationMs: result.item.durationMs || 0,
              sizeBytes: result.item.sizeBytes || 0,
              iteration,
              tests: post.results.map((r) => ({ name: r.name, passed: r.passed, error: r.error })),
              logs: logs.length ? logs : undefined
            });
          }
        } else {
          statuses.push(0);
          durations.push(0);
          failedRequests++;
          requestFailed = true;
          if (!firstError) firstError = result.error || "Request failed";
          if (failures.length < 20)
            failures.push({
              request: request.name,
              name: "request",
              error: result.error || "Request failed"
            });
          if (requestResults.length < REQ_CAP)
            requestResults.push({
              name: request.name,
              method: request.method,
              url: request.url,
              status: 0,
              ok: false,
              durationMs: 0,
              sizeBytes: 0,
              iteration,
              error: result.error || "Request failed",
              tests: [],
              logs: pre.logs?.length ? pre.logs.slice(0, 50) : undefined
            });
        }
      } catch (error) {
        statuses.push(0);
        durations.push(0);
        failedRequests++;
        requestFailed = true;
        const msg = error instanceof Error ? error.message : String(error);
        if (!firstError) firstError = msg;
        if (failures.length < 20) failures.push({ request: request.name, name: "request", error: msg });
        if (requestResults.length < REQ_CAP)
          requestResults.push({
            name: request.name,
            method: request.method,
            url: request.url,
            status: 0,
            ok: false,
            durationMs: 0,
            sizeBytes: 0,
            iteration,
            error: msg,
            tests: []
          });
      }

      if (pulsar.stopOnFailure && requestFailed) {
        aborted = true;
        break;
      }
    }
  }

  if (!requests.length && !firstError) firstError = "No requests to run";
  const ok = statuses.length > 0 && failedRequests === 0 && failedAssertions === 0;

  return {
    pulsarId: pulsar.id,
    ts: startedAt,
    durationMs: Date.now() - startedAt,
    ok,
    requests: statuses.length,
    failedRequests,
    passedAssertions,
    failedAssertions,
    statuses,
    durations,
    error: firstError,
    failures,
    schemas: [...schemaById.values()],
    secrets: [...secrets],
    iterations: iterRows.length,
    requestResults,
    source
  };
}

/**
 * Response-shape changes between two runs, per request (matched by id). Powers contract-drift
 * alerts — reuses the same diff that drives Drift Radar.
 */
export function schemaDrift(
  prev: PulsarRun | undefined,
  run: PulsarRun
): Array<{ request: string; changes: SchemaDiffEntry[] }> {
  if (!prev?.schemas || !run.schemas) return [];
  const before = new Map(prev.schemas.map((s) => [s.id, s]));
  const out: Array<{ request: string; changes: SchemaDiffEntry[] }> = [];
  for (const cur of run.schemas) {
    const prior = before.get(cur.id);
    if (!prior?.schema || !cur.schema) continue;
    const changes = diffResponseSchemas(prior.schema, cur.schema);
    if (changes.length) out.push({ request: cur.name, changes });
  }
  return out;
}

export type PulsarSummary = {
  total: number;
  /** Availability: % of runs where every request responded without a transport/HTTP failure. */
  uptimePct: number;
  /** Percentage of requests across all runs that failed (0–100). */
  errorRatePct: number;
  /** % of runs that fully passed including assertions (availability + tests green). */
  passRatePct: number;
  avgMs: number;
  p95Ms: number;
  lastRun: PulsarRun | null;
  lastOk: boolean;
};

/** Aggregate a monitor's run history into headline metrics for the dashboard. */
export function summarizePulsar(runs: PulsarRun[]): PulsarSummary {
  const total = runs.length;
  const lastRun = total ? runs[total - 1] : null;
  // Uptime is availability — a run counts as "up" if no request failed, regardless of assertions.
  // (A 200 that fails a test assertion still means the service was reachable.)
  const upRuns = runs.filter((r) => r.failedRequests === 0).length;
  const passRuns = runs.filter((r) => r.ok).length;
  const allDurations = runs.flatMap((r) => r.durations).sort((a, b) => a - b);
  const totalReq = runs.reduce((s, r) => s + r.requests, 0);
  const failedReq = runs.reduce((s, r) => s + r.failedRequests, 0);
  return {
    total,
    uptimePct: total ? (upRuns / total) * 100 : 0,
    errorRatePct: totalReq ? (failedReq / totalReq) * 100 : 0,
    passRatePct: total ? (passRuns / total) * 100 : 0,
    avgMs: allDurations.length ? allDurations.reduce((s, v) => s + v, 0) / allDurations.length : 0,
    p95Ms: percentile(allDurations, 95),
    lastRun,
    lastOk: lastRun ? lastRun.ok : false
  };
}

/** Decide whether the latest run breaches the monitor's alert thresholds. */
export function evaluateAlert(runs: PulsarRun[], pulsar: Pulsar): { breached: boolean; reasons: string[] } {
  const latest = runs[runs.length - 1];
  if (!latest) return { breached: false, reasons: [] };
  const reasons: string[] = [];

  // Only alert on failure once it has happened this many runs in a row (debounces flapping).
  const need = Math.max(1, pulsar.alerts.failuresBeforeAlert || 1);
  const runFailed = (r: PulsarRun) => r.failedRequests > 0 || r.failedAssertions > 0;
  const recent = runs.slice(-need);
  const consecutiveFail = recent.length >= need && recent.every(runFailed);

  if (pulsar.alerts.onAssertionFail && consecutiveFail) {
    reasons.push(
      need > 1
        ? `${need} consecutive failing runs`
        : latest.failedRequests > 0
          ? `${latest.failedRequests} request${latest.failedRequests > 1 ? "s" : ""} failed`
          : `${latest.failedAssertions} assertion${latest.failedAssertions > 1 ? "s" : ""} failed`
    );
  }
  if (pulsar.alerts.p95Ms != null) {
    const p95 = percentile(
      [...latest.durations].sort((a, b) => a - b),
      95
    );
    if (p95 > pulsar.alerts.p95Ms) reasons.push(`p95 ${Math.round(p95)}ms exceeds ${pulsar.alerts.p95Ms}ms`);
  }
  if (pulsar.alerts.errorRatePct != null) {
    const window = runs.slice(-10);
    const totalReq = window.reduce((s, r) => s + r.requests, 0);
    const failed = window.reduce((s, r) => s + r.failedRequests, 0);
    const rate = totalReq ? (failed / totalReq) * 100 : 0;
    if (rate > pulsar.alerts.errorRatePct)
      reasons.push(`error rate ${rate.toFixed(0)}% exceeds ${pulsar.alerts.errorRatePct}%`);
  }
  if (pulsar.alerts.onSchemaDrift && runs.length >= 2) {
    const drift = schemaDrift(runs[runs.length - 2], latest);
    const n = drift.reduce((s, d) => s + d.changes.length, 0);
    if (n)
      reasons.push(
        `schema drift: ${n} field change${n > 1 ? "s" : ""} (${drift.map((d) => d.request).join(", ")})`
      );
  }
  if (pulsar.alerts.onSecretLeak && latest.secrets && latest.secrets.length) {
    reasons.push(`secret exposed in response: ${latest.secrets.join(", ")}`);
  }
  return { breached: reasons.length > 0, reasons };
}

export type SloReport = {
  targetPct: number;
  windowHours: number;
  /** % of in-window runs that met the objective (up, and under latency if set). */
  attainmentPct: number;
  /** 0–100: how much of the allowed error budget is still unspent (100 = none used). */
  budgetRemainingPct: number;
  met: boolean;
  total: number;
};

/** Error-budget / SLO attainment over a rolling time window. */
export function computeSlo(
  runs: PulsarRun[],
  slo: NonNullable<Pulsar["slo"]>,
  now: number = Date.now()
): SloReport {
  const windowHours = slo.windowHours || 24;
  const cutoff = now - windowHours * 3600_000;
  const window = runs.filter((r) => r.ts >= cutoff);
  const good = window.filter((r) => {
    if (r.failedRequests > 0) return false;
    if (slo.latencyMs != null)
      return (
        percentile(
          [...r.durations].sort((a, b) => a - b),
          95
        ) <= slo.latencyMs
      );
    return true;
  }).length;
  const total = window.length;
  const attainmentPct = total ? (good / total) * 100 : 100;
  // Error budget = the slack below 100% the target allows; how much remains unspent.
  const allowedFailurePct = 100 - slo.targetPct;
  const actualFailurePct = 100 - attainmentPct;
  const budgetRemainingPct =
    allowedFailurePct <= 0
      ? actualFailurePct === 0
        ? 100
        : 0
      : Math.max(0, Math.min(100, (1 - actualFailurePct / allowedFailurePct) * 100));
  return {
    targetPct: slo.targetPct,
    windowHours,
    attainmentPct,
    budgetRemainingPct,
    met: attainmentPct >= slo.targetPct,
    total
  };
}
