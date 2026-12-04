import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  History,
  Lightbulb,
  Pencil,
  PlaneTakeoff,
  Play,
  Plus,
  Share2,
  Square,
  Upload,
  XCircle,
  Zap
} from "lucide-react";
import type {
  SurgeLatency,
  SurgeLatencyHistogram,
  SurgeReportFormat,
  SurgeRunConfig,
  SurgeRunSummary,
  SurgeSeriesPoint,
  SurgeSnapshot,
  SurgeStatusCounts,
  SurgeStopReason,
  Workspace
} from "../vite-env";
import {
  clampSurgeConfig,
  looksLikeLocalTarget,
  formatRps,
  diffAgainstBaseline,
  describeBaselineDiff,
  findPreviousRun,
  findBreakingPoint,
  describeBreakingPoint,
  histogramBars,
  summarizeRun,
  MIN_POINTS_FOR_ANALYSIS
} from "../lib/surge";
import { relativeTime } from "../lib/model";
import { TimeChart } from "./TimeChart";
import { analyzePreflight } from "../lib/preflight";
import { PreflightPanel } from "./PreflightPanel";
import { effectiveEnvironment } from "../lib/variables";
import { collectVariables } from "../lib/variable-scan";
import {
  buildReportDocument,
  parseReportDocument,
  serializeReport,
  suggestedReportFileName
} from "../lib/surge-report";
import { surgeReportHtml, surgeReportJson } from "../lib/surge-report-export";

type Props = {
  workspace: Workspace;
  onRunningChange?: (running: boolean) => void;
  /** Opens the tested request in the normal request editor (Collections view) so it can be fixed. */
  onEditRequest?: (requestId: string) => void;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
};

function Stat({ label, value, tone, hint }: { label: string; value: string; tone?: string; hint?: string }) {
  return (
    <div className={`pls-stat ${tone || ""}`} title={hint}>
      <span className="pls-stat-val">{value}</span>
      <span className="pls-stat-label">{label}</span>
    </div>
  );
}

// Hover text for the stat tiles — the labels themselves are load-testing shorthand, and a beginner
// has no way to find out what they mean without leaving the app.
const STAT_HINTS = {
  vus: "Simulated clients hitting the target at the same time. Each one sends the request again as soon as the previous answer arrives.",
  rps: "Requests per second — how much traffic the target actually served, averaged over the run.",
  liveRps: "Requests per second right now, in this moment of the run.",
  p95: "95th-percentile response time: 95% of requests were faster than this, 5% were slower. It's the 'bad day' number real users complain about — averages hide it.",
  errorRate:
    "Share of requests that got no response at all (timeout, refused, or dropped connection). Requests that came back as 4xx or 5xx are NOT counted here — see the summary below.",
  requests: "How many requests finished during the run."
} as const;

// The engine records why a run ended as a bare enum value; "Finished — ceiling" tells a reader
// nothing, so spell each one out where it's shown.
const STOP_REASON_LABEL: Record<SurgeStopReason, string> = {
  duration: "ran the full duration",
  count: "hit the request count",
  iterations: "every user finished its iterations",
  manual: "stopped manually",
  ceiling: "hit the safety time limit"
};

// Described by what each one is FOR. "HTML / JSON / .otc" alone doesn't tell anyone which to pick,
// and picking wrong means sending a colleague a file they can't open.
const EXPORT_FORMATS: Array<{ format: SurgeReportFormat; label: string; hint: string }> = [
  { format: "html", label: "HTML report", hint: "Opens in any browser — no Orbittest needed" },
  { format: "json", label: "JSON data", hint: "Every number, for a script or CI check" },
  { format: "otc", label: "Orbittest report (.otc)", hint: "Re-opens here, in the full report view" }
];

function ExportMenu({ onExport, slim }: { onExport: (format: SurgeReportFormat) => void; slim?: boolean }) {
  const [open, setOpen] = useState(false);

  // Click-anywhere-to-dismiss. The wrapper stops propagation, so the click that OPENS the menu
  // never reaches this listener and can't close it again in the same tick.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [open]);

  return (
    <div className={`surge-export-wrap ${slim ? "" : "grow"}`} onClick={(event) => event.stopPropagation()}>
      <button
        className={`set-btn ${slim ? "slim" : ""}`}
        title="Save this report as a file"
        onClick={() => setOpen((value) => !value)}
      >
        <Share2 size={slim ? 12 : 13} /> Export{slim ? "" : " report"} <ChevronDown size={12} />
      </button>
      {open && (
        <div className="menu surge-export-menu">
          <div className="menu-caption">Export as</div>
          {EXPORT_FORMATS.map((item) => (
            <button
              key={item.format}
              onClick={() => {
                setOpen(false);
                onExport(item.format);
              }}
            >
              <span className="surge-export-name">{item.label}</span>
              <span className="surge-export-hint">{item.hint}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const STATUS_CLASSES: Array<keyof SurgeStatusCounts> = ["2xx", "3xx", "4xx", "5xx", "err"];
const STATUS_TONE: Record<keyof SurgeStatusCounts, string> = {
  "2xx": "good",
  "3xx": "info",
  "4xx": "bad",
  "5xx": "bad",
  err: "bad"
};
const STATUS_HINT: Record<keyof SurgeStatusCounts, string> = {
  "2xx": "Success — the server did what the request asked.",
  "3xx": "Redirect — the server sent the request somewhere else.",
  "4xx":
    "Rejected — the server understood the request and refused it (wrong URL, missing or expired auth, invalid body).",
  "5xx": "Server error — the server accepted the request and then failed handling it.",
  err: "No response at all — timed out, refused, or the connection dropped."
};

function LatencyHistogram({ hist }: { hist: SurgeLatencyHistogram }) {
  const bars = histogramBars(hist);
  const max = Math.max(1, ...bars.map((b) => b.count));
  if (!bars.length) return null;
  return (
    <div className="surge-hist">
      {bars.map((bar) => (
        <div className="surge-hist-row" key={bar.label}>
          <span className="surge-hist-label">{bar.label}</span>
          <div className="surge-hist-track">
            <div className="surge-hist-fill" style={{ width: `${Math.max(2, (bar.count / max) * 100)}%` }} />
          </div>
          <span className="surge-hist-count">{bar.count}</span>
        </div>
      ))}
    </div>
  );
}

function SurgeResultPanel({
  runId,
  requestId,
  startedAt,
  durationMs,
  requestsSent,
  requestsCompleted,
  errors,
  avgRps,
  rps,
  activeVUs,
  targetVUs,
  iterations,
  imported,
  latency,
  latencyHistogram,
  statusCounts,
  series,
  running,
  history
}: {
  runId: string;
  requestId: string;
  startedAt: number;
  durationMs: number;
  requestsSent: number;
  requestsCompleted: number;
  errors: number;
  avgRps: number;
  rps?: number;
  activeVUs?: number;
  targetVUs?: number;
  /** Fires per VU, when the run was bounded that way — 0/undefined for duration and count runs. */
  iterations?: number;
  /** Set when this report came from someone else's `.otc` file, which changes what may be compared. */
  imported?: SurgeRunSummary["imported"];
  latency: SurgeLatency;
  latencyHistogram?: SurgeLatencyHistogram;
  statusCounts: SurgeStatusCounts;
  series: SurgeSeriesPoint[];
  running?: boolean;
  history?: SurgeRunSummary[];
}) {
  const errorRatePct = requestsCompleted ? (errors / requestsCompleted) * 100 : 0;
  const times = series.map((p) => startedAt + p.t);

  // Report insights — only once the run has settled, so the verdict doesn't flicker mid-run.
  // Runs recorded before this history's requestId field existed can't be matched as a baseline —
  // that's fine going forward (every run from now on carries it), but it means the very next run
  // after upgrading will legitimately have "no prior run" even if older, unmatchable entries exist.
  // An imported report is one side of a comparison that can't be made: it was measured on another
  // machine against another target, so neither "vs your last run" direction is meaningful.
  const previousRun =
    !running && !imported && requestId && history?.length
      ? findPreviousRun(history, requestId, { runId, ts: startedAt })
      : null;
  const baselineDiff = previousRun
    ? diffAgainstBaseline(
        { avgRps, latency, errors, requestsCompleted },
        {
          avgRps: previousRun.avgRps,
          latency: previousRun.latency,
          errors: previousRun.errors,
          requestsCompleted: previousRun.requestsCompleted
        }
      )
    : null;
  const breakingPoint =
    !running && series.length >= MIN_POINTS_FOR_ANALYSIS ? findBreakingPoint(series) : undefined;

  // The plain-English report. Only for a settled run — mid-run the verdict would rewrite itself
  // every tick, which reads as noise rather than as an explanation.
  const summary = !running
    ? summarizeRun({
        vus: Math.max(1, targetVUs || 0), // clampSurgeConfig guarantees >= 1; the floor just keeps the wording sane
        iterations: iterations || undefined, // 0 means "not an iterations run", which the report words differently
        durationMs,
        requestsCompleted,
        errors,
        avgRps,
        latency,
        statusCounts
      })
    : null;

  return (
    <>
      <div className="pls-stats">
        {activeVUs != null && (
          <Stat label="Virtual users" value={`${activeVUs} / ${targetVUs}`} hint={STAT_HINTS.vus} />
        )}
        <Stat
          label={running ? "RPS (live)" : "Avg RPS"}
          value={formatRps(running ? rps || 0 : avgRps)}
          hint={running ? STAT_HINTS.liveRps : STAT_HINTS.rps}
        />
        <Stat label="p95 latency" value={`${Math.round(latency.p95)} ms`} hint={STAT_HINTS.p95} />
        <Stat
          label="Error rate"
          value={`${errorRatePct.toFixed(1)}%`}
          tone={errorRatePct === 0 ? "good" : errorRatePct < 5 ? "warn" : "bad"}
          hint={STAT_HINTS.errorRate}
        />
        <Stat
          label="Requests"
          value={
            running
              ? `${requestsCompleted.toLocaleString()} / ${requestsSent.toLocaleString()}`
              : requestsCompleted.toLocaleString()
          }
          hint={STAT_HINTS.requests}
        />
      </div>

      {summary && (
        <div className={`surge-summary ${summary.tone}`}>
          <div className="surge-summary-head">
            {summary.tone === "good" ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
            <div>
              <strong>What this means</strong>
              <p>{summary.headline}</p>
            </div>
          </div>
          {summary.points.length > 0 && (
            <div className="surge-summary-points">
              {summary.points.map((point) => (
                <div className={`surge-summary-point ${point.tone}`} key={point.label}>
                  <span className="surge-summary-label">{point.label}</span>
                  <span className="surge-summary-text">{point.text}</span>
                </div>
              ))}
            </div>
          )}
          <div className="surge-summary-next">
            <span className="surge-summary-label">
              <Lightbulb size={12} /> What to try next
            </span>
            <ul>
              {summary.nextSteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {!running && (breakingPoint !== undefined || requestId || imported) && (
        <div className="surge-insights">
          {breakingPoint !== undefined && (
            <div className={`surge-insight ${breakingPoint ? "warn" : "ok"}`}>
              {breakingPoint ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}
              <span>{describeBreakingPoint(breakingPoint)}</span>
            </div>
          )}
          {imported ? (
            <div className="surge-insight neutral">
              <Download size={13} />
              <span>
                Imported report{imported.from ? ` (${imported.from})` : ""} — every number below is exactly
                what the run recorded on the machine it ran on. It isn't compared against your own runs, and
                your runs aren't compared against it.
              </span>
            </div>
          ) : (
            requestId &&
            (baselineDiff && previousRun ? (
              <div
                className={`surge-insight ${baselineDiff.verdict === "worse" ? "warn" : baselineDiff.verdict === "better" ? "ok" : "neutral"}`}
              >
                {baselineDiff.verdict === "worse" ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}
                <span>
                  vs your last run ({relativeTime(new Date(previousRun.ts).toISOString())}):{" "}
                  {describeBaselineDiff(baselineDiff)}
                </span>
              </div>
            ) : (
              <div className="surge-insight neutral">
                <History size={13} />
                <span>
                  First recorded run for this request — run it again later to see a vs-last-run comparison
                  here.
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {series.length > 0 && (
        <>
          <div className="bd-panel">
            <div className="bd-panel-head">
              <span className="bd-panel-title">Throughput (requests/sec)</span>
              <span className="bd-panel-hint">how many requests the target answered each second</span>
            </div>
            <TimeChart
              lines={[
                { key: "rps", label: "req/s", color: "#4d9eff", values: series.map((p) => p.rps), fill: true }
              ]}
              times={times}
              format={(v) => `${v.toFixed(1)} req/s`}
              gradId="surge-grad-rps"
            />
          </div>
          <div className="bd-panel">
            <div className="bd-panel-head">
              <span className="bd-panel-title">Latency (p95)</span>
              <span className="bd-panel-hint">how long the slowest 5% of responses took, over the run</span>
            </div>
            <TimeChart
              lines={[
                {
                  key: "p95",
                  label: "p95 ms",
                  color: "#f59e0b",
                  values: series.map((p) => p.p95),
                  fill: true
                }
              ]}
              times={times}
              format={(v) => `${Math.round(v)} ms`}
              gradId="surge-grad-lat"
            />
          </div>
        </>
      )}

      {latencyHistogram && (
        <div className="bd-panel">
          <div className="bd-panel-head">
            <span className="bd-panel-title">Latency distribution</span>
            <span className="bd-panel-hint">how many requests landed in each speed range</span>
          </div>
          <LatencyHistogram hist={latencyHistogram} />
        </div>
      )}

      <div className="surge-status-breakdown">
        {STATUS_CLASSES.map((k) => (
          <span key={k} className={`surge-status-chip ${STATUS_TONE[k]}`} title={STATUS_HINT[k]}>
            {k}: {statusCounts[k]}
          </span>
        ))}
      </div>
    </>
  );
}

export function SurgePage({ workspace, onRunningChange, onEditRequest, notify }: Props) {
  const [view, setView] = useState<"run" | "history">("run");
  const [caps, setCaps] = useState({ maxVUs: 500, maxDurationSec: 600 });
  const [snapshot, setSnapshot] = useState<SurgeSnapshot | null>(null);
  const [history, setHistory] = useState<SurgeRunSummary[]>([]);
  const [openRun, setOpenRun] = useState<SurgeRunSummary | null>(null);
  const [busy, setBusy] = useState(false);
  // Stamped into exported reports so a file that outlives this build says which app wrote it.
  const [appVersion, setAppVersion] = useState("");

  const [collectionId, setCollectionId] = useState(workspace.collections[0]?.id || "");
  const [requestId, setRequestId] = useState("");
  const [environmentId, setEnvironmentId] = useState("");
  const [vus, setVus] = useState(5);
  const [stopMode, setStopMode] = useState<"duration" | "count" | "iterations">("duration");
  const [durationSec, setDurationSec] = useState(30);
  const [requestCount, setRequestCount] = useState(100);
  const [iterations, setIterations] = useState(1);
  const [rampSec, setRampSec] = useState(0);

  const collection = workspace.collections.find((c) => c.id === collectionId);
  const targetRequest = useMemo(
    () => collection?.requests.find((r) => r.id === requestId) || null,
    [collection, requestId]
  );

  // Same resolution the actual load-generation engine will use — lets the config form show the
  // exact request (URL, headers, body, secrets masked) Surge is about to fire concurrently, before
  // any traffic goes out. Reuses the same Preflight analysis Send already uses for one request.
  const targetEnvironment = useMemo(
    () =>
      (environmentId
        ? workspace.environments.find((e) => e.id === environmentId)
        : workspace.environments.find((e) => e.id === workspace.activeEnvironmentId)) || null,
    [environmentId, workspace.environments, workspace.activeEnvironmentId]
  );
  const targetEffectiveEnv = useMemo(
    () => effectiveEnvironment(workspace, collectionId, targetEnvironment),
    [workspace, collectionId, targetEnvironment]
  );
  const targetVariables = useMemo(
    () =>
      collectVariables(workspace, collectionId, targetEnvironment, [
        targetRequest?.preRequestScript,
        targetRequest?.testScript
      ]),
    [workspace, collectionId, targetEnvironment, targetRequest]
  );
  const targetPreflight = useMemo(
    () => (targetRequest ? analyzePreflight(targetRequest, targetEffectiveEnv, targetVariables) : null),
    [targetRequest, targetEffectiveEnv, targetVariables]
  );
  const targetSeverity = targetPreflight?.findings.some((f) => f.severity === "danger")
    ? "danger"
    : targetPreflight?.findings.length
      ? "warn"
      : "ok";

  // Keep the selected collection + request valid as the workspace changes (e.g. the previously
  // selected collection/request was deleted) — default back to the first available one instead of
  // silently leaving requestId empty, which would leave "Start Surge" permanently disabled with no
  // visible explanation.
  useEffect(() => {
    const validCollectionId = workspace.collections.some((c) => c.id === collectionId)
      ? collectionId
      : workspace.collections[0]?.id || "";
    if (validCollectionId !== collectionId) {
      setCollectionId(validCollectionId);
      return; // the next run of this effect (triggered by the collectionId change) picks the request
    }
    const requests = workspace.collections.find((c) => c.id === collectionId)?.requests || [];
    if (!requests.some((r) => r.id === requestId)) setRequestId(requests[0]?.id || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionId, workspace.collections]);

  useEffect(() => {
    void window.orbit.surge.caps().then(setCaps);
    void window.orbit.surge.status().then(setSnapshot);
    void window.orbit.surge.history(50).then(setHistory);
    void window.orbit.app.info().then((info) => setAppVersion(info.version));
  }, []);

  // Refresh the history list exactly once when a run transitions from active to done.
  const wasDoneRef = useRef(true);
  // A finished run's runId the user has explicitly dismissed via "New run". Guards against any
  // stray/late "surge:progress" push for that same run re-populating the dashboard right after the
  // user asked to go back to the config form — clicking New run must always stick.
  const dismissedRunIdRef = useRef<string | null>(null);
  useEffect(() => {
    const off = window.orbit.surge.onProgress((snap) => {
      if (snap.running)
        dismissedRunIdRef.current = null; // a genuinely new run started
      else if (snap.runId === dismissedRunIdRef.current) return; // stale echo of an already-dismissed run
      setSnapshot(snap);
      if (snap.done && !wasDoneRef.current) void window.orbit.surge.history(50).then(setHistory);
      wasDoneRef.current = snap.done;
    });
    return off;
  }, []);

  useEffect(() => {
    onRunningChange?.(Boolean(snapshot?.running));
  }, [snapshot?.running, onRunningChange]);

  // Big/non-local runs need a deliberate second confirmation. This is an in-page step (not
  // window.confirm()) — a native dialog on Windows can leave the app window's input silently
  // broken afterward (mouse clicks stop registering even though the window still looks and
  // otherwise behaves normally), which is a bad trade for a one-off safety check.
  const [pendingConfirm, setPendingConfirm] = useState<{ config: SurgeRunConfig; message: string } | null>(
    null
  );

  async function launch(clamped: SurgeRunConfig) {
    setPendingConfirm(null);
    setBusy(true);
    try {
      const result = await window.orbit.surge.start(clamped);
      if (!result.ok) {
        notify(result.error, "error");
        return;
      }
      if (result.warning) notify(result.warning, "info");
      setSnapshot(await window.orbit.surge.status());
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    const request = collection?.requests.find((r) => r.id === requestId);
    if (!request) {
      notify("Choose a request to load test.", "error");
      return;
    }
    const clamped = clampSurgeConfig(
      {
        collectionId,
        requestId,
        environmentId: environmentId || undefined,
        vus,
        durationSec: stopMode === "duration" ? durationSec : undefined,
        requestCount: stopMode === "count" ? requestCount : undefined,
        iterations: stopMode === "iterations" ? iterations : undefined,
        rampSec: rampSec || undefined
      },
      caps
    );
    if (clamped.vus > 50 || !looksLikeLocalTarget(request.url)) {
      const shape =
        clamped.iterations === 1
          ? `firing ${clamped.vus} simultaneous request${clamped.vus === 1 ? "" : "s"} at`
          : `repeatedly hitting`;
      setPendingConfirm({
        config: clamped,
        message: `This starts real load — ${clamped.vus} virtual user${clamped.vus === 1 ? "" : "s"} ${shape} ${request.url || "the target"}. Only run Surge against systems you own or are authorized to test.`
      });
      return;
    }
    await launch(clamped);
  }

  async function stop() {
    await window.orbit.surge.stop();
  }

  /**
   * Reopen the config form pre-filled with a finished run's settings, so "change one number and go
   * again" is two clicks instead of retyping the whole setup. A stored run only records the load
   * shape (VUs / duration / count / ramp) and its requestId — the collection is recovered by
   * locating that request, and the environment isn't recorded at all, so the current environment
   * selection is left untouched.
   */
  function editRun(run: {
    runId: string;
    requestId: string;
    vus: number;
    durationSec?: number;
    requestCount?: number;
    iterations?: number;
    rampSec?: number;
  }) {
    const owner = workspace.collections.find((c) => c.requests.some((r) => r.id === run.requestId));
    if (owner) {
      setCollectionId(owner.id);
      setRequestId(run.requestId);
    } else {
      notify("That request isn't in this workspace any more — pick another one to run.", "info");
    }
    setVus(Math.max(1, run.vus || 1));
    // The engine stores the unused mode as 0, so a truthy check is the mode itself.
    if (run.iterations) {
      setStopMode("iterations");
      setIterations(run.iterations);
    } else if (run.requestCount) {
      setStopMode("count");
      setRequestCount(run.requestCount);
    } else if (run.durationSec) {
      setStopMode("duration");
      setDurationSec(run.durationSec);
    }
    setRampSec(run.rampSec || 0);
    dismissedRunIdRef.current = run.runId; // same guard as "New run" — a late progress echo must not reopen the dashboard
    setSnapshot(null);
    setOpenRun(null);
    setView("run");
  }

  /**
   * Write one finished run out in the chosen format. The source is always the persisted history
   * entry rather than the live snapshot, so every format describes byte-for-byte the run this
   * machine recorded — nothing is re-derived or re-measured at export time.
   */
  async function exportReport(run: SurgeRunSummary, format: SurgeReportFormat) {
    const generator = appVersion ? `Orbittest_Client ${appVersion}` : undefined;
    const content =
      format === "html"
        ? surgeReportHtml(run, generator)
        : format === "json"
          ? surgeReportJson(run, generator)
          : serializeReport(buildReportDocument([run], generator));
    const result = await window.orbit.surge.exportReport({
      fileName: suggestedReportFileName(run, format),
      content,
      format
    });
    if (result.canceled) return;
    if (!result.ok) {
      notify(result.error || "Could not export the report.", "error");
      return;
    }
    notify(`Report saved to ${result.path}`, "success");
  }

  /** Open a `.otc` file, merge its runs into History, and show the first one straight away — the
   *  point of importing is to read the report, so landing on the file list would be a wasted step. */
  async function importReport() {
    const picked = await window.orbit.surge.pickReport();
    if (picked.canceled) return;
    if (!picked.ok || typeof picked.content !== "string") {
      notify(picked.error || "Could not read that file.", "error");
      return;
    }
    const parsed = parseReportDocument(picked.content);
    if (!parsed.ok) {
      notify(parsed.error, "error");
      return;
    }
    const saved = await window.orbit.surge.importRuns({ runs: parsed.runs, source: picked.fileName });
    if (!saved.ok) {
      notify(saved.error || "Could not import that report.", "error");
      return;
    }
    const refreshed = await window.orbit.surge.history(50);
    setHistory(refreshed);
    // Re-importing a file you already have adds nothing, so fall back to the copy already in
    // History — the user still asked to look at that report, and it's here.
    const toOpen = saved.runs?.[0] || refreshed.find((r) => r.runId === parsed.runs[0].runId) || null;
    setOpenRun(toOpen);
    setView("history");
    notify(
      saved.added
        ? `Imported ${saved.added} report${saved.added === 1 ? "" : "s"}${saved.skipped ? ` (${saved.skipped} already in History)` : ""}.`
        : "That report is already in your History.",
      "success"
    );
  }

  async function clearHistory() {
    await window.orbit.surge.clearHistory();
    setHistory([]);
    setOpenRun(null);
  }

  return (
    <main className="beacon-page surge-page">
      <header className="beacon-head">
        <div className="beacon-title">
          <Zap size={16} />
          <strong>Surge</strong>
          <span className="pls-sub">Local load &amp; stress testing</span>
        </div>
        <div className="beacon-views" role="tablist" aria-label="Surge view">
          <button
            role="tab"
            aria-selected={view === "run"}
            className={view === "run" ? "on" : ""}
            onClick={() => setView("run")}
          >
            <Play size={13} /> Run
          </button>
          <button
            role="tab"
            aria-selected={view === "history"}
            className={view === "history" ? "on" : ""}
            onClick={() => setView("history")}
          >
            <History size={13} /> History
          </button>
        </div>
      </header>

      {view === "run" ? (
        snapshot ? (
          <div className="pls-dash">
            <div className="pls-dash-head">
              <div>
                <h3>
                  {snapshot.requestMethod} {snapshot.requestName || snapshot.requestUrl}
                </h3>
                <span className="pls-sub">
                  {snapshot.running
                    ? "Running…"
                    : `Finished${snapshot.stopReason ? ` — ${STOP_REASON_LABEL[snapshot.stopReason] || snapshot.stopReason}` : ""}`}
                </span>
              </div>
              <div className="pls-dash-actions">
                {snapshot.running ? (
                  <button className="set-btn danger" onClick={() => void stop()}>
                    <Square size={13} /> Stop
                  </button>
                ) : (
                  <>
                    <button
                      className="set-btn"
                      title="Change this run's settings (virtual users, duration, ramp-up) and run it again"
                      onClick={() => {
                        // The live snapshot carries only targetVUs; the persisted entry for the same
                        // runId has the rest of the load shape once the run has been recorded.
                        const recorded = history.find((r) => r.runId === snapshot.runId)?.config;
                        editRun({
                          runId: snapshot.runId,
                          requestId: snapshot.requestId,
                          vus: recorded?.vus ?? snapshot.targetVUs,
                          durationSec: recorded?.durationSec,
                          requestCount: recorded?.requestCount,
                          iterations: recorded?.iterations ?? snapshot.targetIterations,
                          rampSec: recorded?.rampSec
                        });
                      }}
                    >
                      <Pencil size={13} /> Edit run
                    </button>
                    <ExportMenu
                      onExport={(format) => {
                        // The persisted entry, not the live snapshot: History is refreshed the moment
                        // a run finishes, so this is present by the time the menu is reachable.
                        const recorded = history.find((r) => r.runId === snapshot.runId);
                        if (!recorded) {
                          notify("This run is still being saved — try again in a moment.", "info");
                          return;
                        }
                        void exportReport(recorded, format);
                      }}
                    />
                    <button
                      className="set-btn"
                      onClick={() => {
                        dismissedRunIdRef.current = snapshot.runId;
                        setSnapshot(null);
                      }}
                    >
                      <Plus size={13} /> New run
                    </button>
                  </>
                )}
              </div>
            </div>
            <SurgeResultPanel
              runId={snapshot.runId}
              requestId={snapshot.requestId}
              startedAt={snapshot.startedAt}
              durationMs={snapshot.elapsedMs}
              requestsSent={snapshot.requestsSent}
              requestsCompleted={snapshot.requestsCompleted}
              errors={snapshot.errors}
              avgRps={snapshot.avgRps}
              rps={snapshot.rps}
              activeVUs={snapshot.activeVUs}
              targetVUs={snapshot.targetVUs}
              iterations={snapshot.targetIterations}
              latency={snapshot.latency}
              latencyHistogram={snapshot.latencyHistogram}
              statusCounts={snapshot.statusCounts}
              series={snapshot.series}
              running={snapshot.running}
              history={history}
            />
          </div>
        ) : (
          <div className="surge-config">
            {workspace.collections.length === 0 ? (
              <div className="pls-empty small">
                <p>Save a request in a collection first, then come back here to load test it.</p>
              </div>
            ) : (
              <div className="surge-config-grid">
                <div className="pls-editor surge-config-form">
                  <div className="pls-grid2">
                    <label className="pls-field">
                      Collection
                      <select value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
                        {workspace.collections.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="pls-field">
                      Request
                      <select value={requestId} onChange={(e) => setRequestId(e.target.value)}>
                        <option value="">Select a request…</option>
                        {(collection?.requests || []).map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.folder ? `${r.folder} / ` : ""}
                            {r.method} {r.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <label className="pls-field">
                    Environment
                    <select value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)}>
                      <option value="">Active environment</option>
                      {workspace.environments.map((env) => (
                        <option key={env.id} value={env.id}>
                          {env.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="pls-grid2">
                    <label className="pls-field">
                      Virtual users (up to {caps.maxVUs})
                      <input
                        type="number"
                        min={1}
                        max={caps.maxVUs}
                        value={vus}
                        onChange={(e) => setVus(Number(e.target.value) || 1)}
                      />
                    </label>
                    <label className="pls-field">
                      Ramp-up, seconds (optional)
                      <input
                        type="number"
                        min={0}
                        value={rampSec}
                        onChange={(e) => setRampSec(Number(e.target.value) || 0)}
                      />
                    </label>
                  </div>

                  <div className="surge-stopmode">
                    <label>
                      <input
                        type="radio"
                        checked={stopMode === "duration"}
                        onChange={() => setStopMode("duration")}
                      />{" "}
                      Run for a duration
                    </label>
                    <label>
                      <input
                        type="radio"
                        checked={stopMode === "count"}
                        onChange={() => setStopMode("count")}
                      />{" "}
                      Run a fixed number of requests
                    </label>
                    <label>
                      <input
                        type="radio"
                        checked={stopMode === "iterations"}
                        onChange={() => setStopMode("iterations")}
                      />{" "}
                      Each user fires a fixed number of times
                    </label>
                  </div>
                  {stopMode === "duration" ? (
                    <label className="pls-field">
                      Duration, seconds (up to {caps.maxDurationSec})
                      <input
                        type="number"
                        min={1}
                        max={caps.maxDurationSec}
                        value={durationSec}
                        onChange={(e) => setDurationSec(Number(e.target.value) || 1)}
                      />
                    </label>
                  ) : stopMode === "count" ? (
                    <label className="pls-field">
                      Request count
                      <input
                        type="number"
                        min={1}
                        value={requestCount}
                        onChange={(e) => setRequestCount(Number(e.target.value) || 1)}
                      />
                    </label>
                  ) : (
                    <label className="pls-field">
                      Iterations per user
                      <input
                        type="number"
                        min={1}
                        value={iterations}
                        onChange={(e) => setIterations(Number(e.target.value) || 1)}
                      />
                      <span className="surge-field-hint">
                        {iterations === 1
                          ? `One wave: all ${vus} user${vus === 1 ? "" : "s"} fire once, at the same moment${rampSec ? `, spread over the ${rampSec}s ramp-up` : ""}. ${vus} request${vus === 1 ? "" : "s"} total.`
                          : `Each user fires ${iterations} times in a row — ${vus * iterations} requests total.`}
                      </span>
                    </label>
                  )}

                  <p className="surge-caps-note">
                    Up to {caps.maxVUs} virtual users and {Math.round(caps.maxDurationSec / 60)} min per run —
                    a safety limit that keeps a local test from turning into an accidental flood.
                  </p>

                  {pendingConfirm ? (
                    <div className="surge-confirm">
                      <p>
                        <AlertTriangle size={13} /> {pendingConfirm.message}
                      </p>
                      <div className="surge-confirm-actions">
                        <button className="set-btn" onClick={() => setPendingConfirm(null)}>
                          Cancel
                        </button>
                        <button
                          className="set-btn danger"
                          disabled={busy}
                          onClick={() => void launch(pendingConfirm.config)}
                        >
                          <Play size={13} /> Start anyway
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      className="set-btn primary"
                      disabled={busy || !requestId}
                      onClick={() => void start()}
                    >
                      <Play size={14} /> Start Surge
                    </button>
                  )}
                </div>

                <div className="surge-preview">
                  <div className="surge-preview-head">
                    <PlaneTakeoff size={13} />
                    <span>Target preview</span>
                    {targetPreflight && <span className={`surge-preview-sev ${targetSeverity}`} />}
                    {targetRequest && onEditRequest && (
                      <button
                        className="set-btn slim surge-preview-edit"
                        title="Open this request in the editor"
                        onClick={() => onEditRequest(targetRequest.id)}
                      >
                        <Pencil size={12} /> Edit request
                      </button>
                    )}
                  </div>
                  {targetRequest && targetPreflight ? (
                    <>
                      <p className="surge-preview-note">
                        <strong>{vus}</strong> virtual user{vus === 1 ? "" : "s"} will fire this exact request
                        concurrently
                        {stopMode === "duration"
                          ? ` for ${durationSec}s`
                          : stopMode === "count"
                            ? `, ${requestCount} requests total`
                            : iterations === 1
                              ? `, once each — ${vus} request${vus === 1 ? "" : "s"} in a single wave`
                              : `, ${iterations} times each — ${vus * iterations} requests total`}
                        {rampSec ? `, ramping up over ${rampSec}s` : ""}.
                      </p>
                      <PreflightPanel result={targetPreflight} />
                    </>
                  ) : (
                    <div className="pls-empty small">
                      <p>
                        Pick a request to preview exactly what Surge will send — URL, headers, and body, with
                        secrets masked — before it fires.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      ) : (
        <div className="surge-history">
          <div className="pls-dash-actions surge-history-actions">
            <button
              className="set-btn slim"
              title="Open a .otc report someone shared with you"
              onClick={() => void importReport()}
            >
              <Upload size={13} /> Import report
            </button>
            <button
              className="icon-btn frame"
              title="Clear history"
              disabled={!history.length}
              onClick={() => void clearHistory()}
            >
              <Eraser size={14} />
            </button>
          </div>
          {openRun ? (
            <div className="bd-panel">
              <div className="bd-panel-head">
                <button className="icon-btn sm" onClick={() => setOpenRun(null)}>
                  <ChevronLeft size={14} />
                </button>
                <span className="bd-panel-title">
                  {openRun.requestMethod} {openRun.requestName}
                </span>
                <div className="surge-panel-edit">
                  <ExportMenu slim onExport={(format) => void exportReport(openRun, format)} />
                </div>
                <button
                  className="set-btn slim"
                  title="Load this run's settings into the form so you can change them and run it again"
                  onClick={() =>
                    editRun({ runId: openRun.runId, requestId: openRun.requestId, ...openRun.config })
                  }
                >
                  <Pencil size={12} /> Edit run
                </button>
              </div>
              <SurgeResultPanel
                runId={openRun.runId}
                requestId={openRun.requestId}
                startedAt={openRun.ts}
                durationMs={openRun.durationMs}
                requestsSent={openRun.requestsSent}
                requestsCompleted={openRun.requestsCompleted}
                errors={openRun.errors}
                avgRps={openRun.avgRps}
                targetVUs={openRun.config.vus}
                iterations={openRun.config.iterations}
                imported={openRun.imported}
                latency={openRun.latency}
                latencyHistogram={openRun.latencyHistogram}
                statusCounts={openRun.statusCounts}
                series={openRun.series}
                history={history}
              />
            </div>
          ) : history.length === 0 ? (
            <div className="pls-empty small">
              <p>
                No Surge runs yet — start one from the Run tab, or use Import report to open a .otc report
                someone shared with you.
              </p>
            </div>
          ) : (
            <div className="pls-runs">
              {[...history].reverse().map((r) => (
                <button
                  className={`pls-run clickable ${r.errors === 0 ? "ok" : "fail"}`}
                  key={r.runId}
                  onClick={() => setOpenRun(r)}
                >
                  <div className="pls-run-top">
                    {r.errors === 0 ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                    <span className="pls-run-time">{relativeTime(new Date(r.ts).toISOString())}</span>
                    {r.imported && (
                      <span
                        className="surge-imported-badge"
                        title={r.imported.from ? `Imported from ${r.imported.from}` : "Imported report"}
                      >
                        <Download size={10} /> Imported
                      </span>
                    )}
                    <span className="pls-run-meta">
                      {r.requestMethod} {r.requestName} · {r.requestsCompleted} req · {formatRps(r.avgRps)}{" "}
                      rps avg
                      {r.errors ? ` · ${r.errors} errors` : ""}
                    </span>
                    <ChevronRight size={14} className="pls-run-chev" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </main>
  );
}
