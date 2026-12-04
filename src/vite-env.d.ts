/// <reference types="vite/client" />

export type KeyValueRow = {
  id: string;
  key: string;
  value: string;
  enabled?: boolean;
  secret?: boolean;
  description?: string;
};

export type AuthType = "none" | "bearer" | "basic" | "apikey" | "oauth2";

export type OAuth2Grant = "authorization_code" | "client_credentials";

/** Non-secret OAuth 2.0 config stored in the workspace. The client secret + tokens live only
 *  in the OS-encrypted store (main process), never here. */
export type OAuth2Config = {
  grant: OAuth2Grant;
  authUrl?: string;
  tokenUrl?: string;
  clientId?: string;
  scope?: string;
  redirectUri?: string;
  usePkce?: boolean;
  clientAuth?: "body" | "basic";
  audience?: string;
  headerPrefix?: string;
  addTo?: "header" | "query";
};

/** Token metadata exposed to the renderer — never the raw secret or token value. */
export type OAuth2Meta = {
  hasSecret: boolean;
  hasToken: boolean;
  hasRefresh: boolean;
  tokenType: string | null;
  scope: string | null;
  expiresAt: number | null;
};

export type OAuth2Result = ({ ok: true } & OAuth2Meta) | { ok: false; error: string };

export type AuthConfig = {
  type: AuthType;
  token?: string;
  username?: string;
  password?: string;
  key?: string;
  value?: string;
  addTo?: "header" | "query";
  oauth2?: OAuth2Config;
};

export type BodyType = "none" | "json" | "text" | "form" | "multipart" | "graphql";

/** A multipart/form-data field — either a text value or a file picked from disk. */
export type MultipartRow = {
  id: string;
  key: string;
  enabled?: boolean;
  kind: "text" | "file";
  value?: string;
  filePath?: string;
  fileName?: string;
  contentType?: string;
};

export type GraphQLBody = {
  query: string;
  variables: string;
};

export type RequestSettings = {
  timeoutMs: number;
  followRedirects: boolean;
  /** When true, skips TLS certificate verification for this request (insecure). */
  insecureTLS?: boolean;
};

export type ApiRequest = {
  id: string;
  name: string;
  method: string;
  url: string;
  folder?: string;
  headers: KeyValueRow[];
  query: KeyValueRow[];
  bodyType: BodyType;
  body: string;
  formRows: KeyValueRow[];
  /** multipart/form-data fields (text + file uploads). */
  formData?: MultipartRow[];
  auth: AuthConfig;
  graphql?: GraphQLBody;
  preRequestScript?: string;
  testScript?: string;
  settings?: RequestSettings;
  notes?: string;
};

/** Saved data-driven run configuration for a collection (the "Run setup" panel). */
export type RunConfig = {
  dataFilePath?: string;
  dataFileName?: string;
  iterations?: number;
  delayMs?: number;
  stopOnFailure?: boolean;
  /** All request ids in the chosen run order. */
  requestOrder?: string[];
  /** Request ids excluded from the run. */
  disabledRequestIds?: string[];
  /** Persist variables captured during the run back to their scopes (default true). */
  keepVariables?: boolean;
  /** Keep response bodies for the report (default true). */
  saveResponses?: boolean;
};

export type Collection = {
  id: string;
  name: string;
  requests: ApiRequest[];
  /** Collection-scoped variables — available to every request in this collection. */
  variables?: KeyValueRow[];
  /** Last-used data-driven run setup (data file, iterations, delay, stop-on-failure). */
  runConfig?: RunConfig;
};

export type Environment = {
  id: string;
  name: string;
  variables: KeyValueRow[];
};

export type SchemaDiffEntry = { path: string; kind: string; before?: string; after?: string };

export type SchemaNode = {
  type: string;
  fields?: Record<string, SchemaNode>;
  item?: SchemaNode;
};

export type HistoryItem = {
  id: string;
  requestId: string;
  requestName: string;
  url: string;
  method: string;
  status: number;
  statusText: string;
  ok: boolean;
  error?: string;
  durationMs: number;
  timings?: { ttfbMs: number; downloadMs: number } | null;
  sizeBytes: number;
  headers: Record<string, string>;
  cookies?: string[];
  body: unknown;
  rawBody: string;
  /** How `rawBody` is encoded. Non-text bodies (PDF, images, zips, ...) that can't survive a utf8
   *  round trip are carried as base64 so downloads reproduce the exact bytes; omitted/"utf8" otherwise. */
  bodyEncoding?: "utf8" | "base64";
  truncated?: boolean;
  schema: SchemaNode | null;
  schemaDiff: SchemaDiffEntry[];
  secretFindings: Array<{ id: string; label: string }>;
  createdAt: string;
};

/** How Ghost simulates response latency: instant, the recorded time, or recorded + 2s. */
export type GhostLatencyMode = "off" | "real" | "slow";

export type GhostRoute = {
  method: string;
  path: string;
  /** Dynamic-param pattern (e.g. /users/:id) when the path has id-like segments; matched as a fallback. */
  pattern?: string;
  status: number;
  delayMs: number;
  body: unknown;
  hits?: number;
};

export type GhostState = {
  running: boolean;
  port: number | null;
  url?: string;
  routes?: GhostRoute[];
  responsesServed?: number;
  /** The fixed port Ghost always tries first (stable across restarts). */
  preferredPort?: number;
  /** True when another process held the preferred port and Ghost fell back to a free one. */
  preferredPortBusy?: boolean;
  /** Set when a start request failed. */
  error?: string;
};

/** One captured exchange in the live Beacon list (lightweight — no headers/bodies). */
export type BeaconRow = {
  id: string;
  seq: number;
  ts: number;
  method: string;
  scheme: "http" | "https";
  host: string;
  path: string;
  url: string;
  status: number;
  ok: boolean;
  tunnel: boolean;
  decrypted: boolean;
  /** This exchange was produced by Edit & Resend, not captured from live traffic. */
  replayed: boolean;
  /** This exchange passed through a breakpoint (it may have been edited mid-flight). */
  breakpointed: boolean;
  /** This exchange was mutated by a Chaos Mode rule (null when not). */
  chaos: ChaosApplied | null;
  /** This is a WebSocket connection (method "WS"); wsMessages = decoded frame count. */
  ws?: boolean;
  wsMessages?: number;
  mime: string;
  durationMs: number;
  resBytes: number;
  error: string | null;
  /** Secret Guard finding labels for this exchange (labels only, never the secret value). */
  secrets: string[];
  /** Response carried a Content-Encoding (gzip/br/deflate). */
  resEncoded: boolean;
  /** Response carried a Cache-Control / Expires header. */
  cacheControl: boolean;
};

/** A saved Beacon capture session (the on-disk format for save/reopen/diff). */
export type BeaconSession = {
  orbittestBeaconSession: number;
  savedAt: string;
  redacted: boolean;
  count: number;
  entries: Array<{
    id: string;
    ts: number;
    method: string;
    scheme: string;
    host: string;
    path: string;
    url: string;
    status: number;
    ok: boolean;
    tunnel?: boolean;
    ws?: boolean;
    decrypted?: boolean;
    durationMs: number;
    mime: string;
    reqBytes: number;
    resBytes: number;
    error?: string | null;
  }>;
};

/** A breakpoint rule: pause an exchange when host/method/url match, at the given stage. */
export type BeaconBreakpointRule = {
  id: string;
  enabled: boolean;
  host: string;
  method: string;
  urlContains: string;
  stage: "request" | "response" | "both";
};

/** A paused exchange pushed to the renderer for editing (request- or response-stage). */
export type BeaconBreakpointEvent = {
  id: string;
  stage: "request" | "response";
  method: string;
  url: string;
  host: string;
  decrypted: boolean;
  reqHeaders?: Record<string, string>;
  reqBody?: string;
  status?: number;
  resHeaders?: Record<string, string>;
  resBody?: string;
};

/** The renderer's verdict for a paused exchange. */
export type BeaconBreakpointDecision = {
  action: "continue" | "abort";
  method?: string;
  url?: string;
  reqHeaders?: Record<string, string>;
  reqBody?: string;
  status?: number;
  resHeaders?: Record<string, string>;
  resBody?: string;
};

/** A single chaos action: what a matched exchange should have done to it. */
export type ChaosAction =
  | { type: "latency"; delayMs: number; jitterMs: number }
  | { type: "error"; status: number; body: string }
  | { type: "drop" }
  | { type: "corrupt"; mode: "truncate" | "flip"; bytes: number; percent: number };

/** A chaos rule: inject a fault into exchanges matching host/method/url, at the given probability.
 *  Unlike breakpoint rules (any match pauses), only the FIRST enabled matching rule (array order)
 *  fires — one fault applies per exchange. */
export type ChaosRule = {
  id: string;
  enabled: boolean;
  host: string;
  method: string;
  urlContains: string;
  /** 0-100. 100 = always fires when matched; real chaos tools apply faults probabilistically. */
  probabilityPct: number;
  action: ChaosAction;
};

/** Which rule/action mutated a captured exchange, surfaced on the row + detail for a visible badge. */
export type ChaosApplied = { ruleId: string; action: ChaosAction["type"] };

/** Surge (load testing) run configuration — v1 targets a single saved request. */
export type SurgeRunConfig = {
  collectionId: string;
  requestId: string;
  environmentId?: string;
  vus: number;
  durationSec?: number;
  /** Total fires across ALL virtual users — a shared budget, so fast VUs take more of it than slow ones. */
  requestCount?: number;
  /** Fires per virtual user (JMeter's loop count). `iterations: 1` with no ramp is exactly one
   *  simultaneous wave of `vus` requests; total fires are always `vus * iterations`. */
  iterations?: number;
  rampSec?: number;
};

export type SurgeLatency = {
  p50: number;
  p90: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
  avg: number;
};
/** Fixed-bucket latency distribution (see electron/lib/histogram.cjs) — `buckets[i]` counts samples
 *  under `edges[i]` ms (and above `edges[i-1]`); the final bucket counts everything past the last edge. */
export type SurgeLatencyHistogram = { edges: number[]; buckets: number[] };
export type SurgeSeriesPoint = { t: number; rps: number; p95: number; errors: number };
export type SurgeStopReason = "duration" | "count" | "iterations" | "manual" | "ceiling";
export type SurgeStatusCounts = { "2xx": number; "3xx": number; "4xx": number; "5xx": number; err: number };

/** Live (or last-completed) state of the single, app-wide Surge run. */
export type SurgeSnapshot = {
  runId: string;
  running: boolean;
  startedAt: number;
  elapsedMs: number;
  activeVUs: number;
  targetVUs: number;
  /** Configured fires per VU, or 0 when this run is bounded by duration/count instead. */
  targetIterations?: number;
  requestsSent: number;
  requestsCompleted: number;
  requestsInFlight: number;
  errors: number;
  bytesReceived: number;
  rps: number;
  avgRps: number;
  latency: SurgeLatency;
  latencyHistogram: SurgeLatencyHistogram;
  statusCounts: SurgeStatusCounts;
  series: SurgeSeriesPoint[];
  done: boolean;
  stopReason?: SurgeStopReason;
  error?: string | null;
  requestId: string;
  requestName: string;
  requestMethod: string;
  requestUrl: string;
};

/** A completed run's persisted record (NDJSON history, one per run, never one per request). */
export type SurgeRunSummary = {
  runId: string;
  ts: number;
  /** The engine stores every unused stop mode as 0, so a truthy field identifies the mode that ran.
   *  `iterations` is optional because runs recorded before that mode existed simply have no such key. */
  config: { vus: number; durationSec: number; requestCount: number; iterations?: number; rampSec: number };
  durationMs: number;
  requestsSent: number;
  requestsCompleted: number;
  errors: number;
  bytesReceived: number;
  avgRps: number;
  latency: SurgeLatency;
  latencyHistogram: SurgeLatencyHistogram;
  statusCounts: SurgeStatusCounts;
  series: SurgeSeriesPoint[];
  stopReason: SurgeStopReason;
  requestId: string;
  requestName: string;
  requestMethod: string;
  requestUrl: string;
  /** Present only on runs read in from a shared `.otc` file. Someone else's machine, network, and
   *  target are not a valid baseline for yours, so these are excluded from run-to-run comparison. */
  imported?: { at: number; from?: string };
};

/** `otc` re-opens in Orbittest; `html` is a standalone document for people; `json` is for tooling. */
export type SurgeReportFormat = "otc" | "html" | "json";

export type SurgeStartResult =
  | { ok: true; runId: string; config: SurgeRunConfig; warning?: string }
  | { ok: false; error: string; warning?: string };

/** Decryption CA trust state surfaced to the renderer (never the private key). */
export type BeaconCaStatus = {
  supported: boolean;
  exists: boolean;
  installed: boolean;
  thumbprint: string | null;
};

/** Full detail for one captured exchange, loaded on demand when a row is opened. */
export type BeaconDetail = BeaconRow & {
  reqHeaders: Record<string, string>;
  resHeaders: Record<string, string>;
  reqBody: string;
  resBody: string;
  reqTruncated: boolean;
  resTruncated: boolean;
  reqBytes: number;
  note: string | null;
  /** Decoded WebSocket messages (present only for ws connections). */
  messages?: BeaconWsMessage[];
};

/** One decoded WebSocket frame in a captured connection. */
export type BeaconWsMessage = {
  dir: "up" | "down";
  kind: "text" | "binary" | "ping" | "pong" | "close" | "continuation" | string;
  ts: number;
  bytes: number;
  text: string;
};

export type BeaconCounters = {
  http: number;
  tunnels: number;
  decrypted: number;
  bytesIn: number;
  bytesOut: number;
  startedAt: number;
};

/** Session-wide aggregates that survive ring-buffer eviction (true totals for the whole session). */
export type BeaconLifetime = {
  transactions: number;
  tunnels: number;
  errors: number;
  bytesIn: number;
  bytesOut: number;
  durSum: number;
  durMax: number;
  status: { "2xx": number; "3xx": number; "4xx": number; "5xx": number; err: number };
  /** Fixed-bucket latency histogram (counts); edges define the bucket boundaries. */
  latHist: number[];
  edges: number[];
  firstTs: number;
  lastTs: number;
  /** True when older exchanges have been evicted, so the live buffer is a subset of the session. */
  capped: boolean;
};

export type BeaconSystemProxy = { ok: boolean; error?: string; unsupported?: boolean; skipped?: boolean };

export type BeaconState = {
  running: boolean;
  port: number | null;
  error: string | null;
  decrypt: boolean;
  verifyUpstream: boolean;
  /** Host patterns to decrypt (empty = all). */
  decryptHosts: string[];
  /** Bytes retained per captured body. */
  bodyCap: number;
  /** Breakpoint (intercept & edit) configuration + count of currently-paused exchanges. */
  breakpoints: { enabled: boolean; rules: BeaconBreakpointRule[]; pending: number };
  /** Chaos Mode (fault injection) configuration. */
  chaos: { enabled: boolean; rules: ChaosRule[] };
  /** Device-capture mode: proxy bound to the LAN (opt-in). lanAddress is this machine's IP. */
  lan: boolean;
  lanAddress: string | null;
  captured: number;
  counters: BeaconCounters;
  lifetime: BeaconLifetime;
  systemProxyOn: boolean;
  /** Present on the start response: outcome of the OS proxy handoff. */
  systemProxy?: BeaconSystemProxy;
};

export type BeaconCaResult = {
  ok: boolean;
  error?: string;
  canceled?: boolean;
  unsupported?: boolean;
  path?: string;
  thumbprint?: string;
};

export type BeaconList = BeaconState & { rows: BeaconRow[] };

/** Non-secret GitHub sync config, persisted in the workspace. The PAT lives only in the
 *  OS-encrypted store in the main process, never here. */
export type GitConfig = {
  remoteUrl: string;
  branch: string;
  authorName: string;
  authorEmail: string;
};

/** A webhook alert channel (Slack-compatible incoming webhook). */
export type PulsarChannel = { kind: "desktop" } | { kind: "webhook"; url: string };

/** A saved monitor: a collection/folder + environment run on a schedule (the "Pulsar" feature). */
export type Pulsar = {
  id: string;
  name: string;
  /** Optional free-text note shown in the list/dashboard. */
  description?: string;
  collectionId: string;
  /** Optional: monitor just one folder within the collection. */
  folder?: string;
  /** Environment to bind; falls back to the active environment when omitted. */
  environmentId?: string;
  schedule: { everyMs: number; enabled: boolean };
  /** Per-request timeout override for this monitor's runs (ms); 0/undefined = engine default. */
  timeoutMs?: number;
  /** Skip TLS certificate verification for this monitor's requests (self-signed/staging). */
  insecureTLS?: boolean;
  /** Stop after the first failing request in a run (don't continue the remaining requests). */
  stopOnFailure?: boolean;
  /** Data-driven runs: path to a CSV/JSON file — the collection runs once per row. */
  dataFile?: string;
  /** Service-level objective tracked over a rolling window (error-budget burn). */
  slo?: { targetPct: number; latencyMs?: number; windowHours?: number };
  alerts: {
    onAssertionFail: boolean;
    /** Breach when error rate over recent runs exceeds this (0–100). */
    errorRatePct?: number;
    /** Breach when the run's p95 latency exceeds this (ms). */
    p95Ms?: number;
    /** Alert when a monitored endpoint's response SHAPE changes vs the previous run (contract drift). */
    onSchemaDrift?: boolean;
    /** Alert when a monitored response contains a secret/credential (reuses Secret Guard). */
    onSecretLeak?: boolean;
    /** Only alert after this many consecutive failing runs (default 1 = alert immediately). */
    failuresBeforeAlert?: number;
    channels: PulsarChannel[];
  };
  createdAt: string;
};

/** One request's outcome within a Pulsar run — powers the per-run drill-down. */
export type PulsarRequestResult = {
  name: string;
  method: string;
  url: string;
  status: number;
  ok: boolean;
  durationMs: number;
  sizeBytes: number;
  error?: string;
  /** Which data-file iteration produced this (1 when not data-driven). */
  iteration?: number;
  tests: Array<{ name: string; passed: boolean; error?: string }>;
  /** console output from the pre/post scripts for this request. */
  logs?: string[];
};

/** One execution of a Pulsar — persisted append-only, never in the workspace file. */
export type PulsarRun = {
  pulsarId: string;
  ts: number;
  durationMs: number;
  ok: boolean;
  requests: number;
  failedRequests: number;
  passedAssertions: number;
  failedAssertions: number;
  /** Per-request HTTP status codes (0 = transport error). */
  statuses: number[];
  /** Per-request durations in ms (feeds percentile math). */
  durations: number[];
  /** First request-level error message, if any (for the failures list). */
  error?: string;
  /** Failed assertions/requests in this run, so the dashboard can show WHY it failed (bounded). */
  failures?: Array<{ request: string; name: string; error?: string }>;
  /** Inferred response shape per request, so drift vs the previous run can be detected. */
  schemas?: Array<{ id: string; name: string; schema: SchemaNode | null }>;
  /** Secret Guard labels found in this run's responses (labels only, never the value). */
  secrets?: string[];
  /** Number of data-file iterations this run executed (1 when not data-driven). */
  iterations?: number;
  /** Per-request breakdown for the run drill-down (bounded). */
  requestResults?: PulsarRequestResult[];
  source: "app" | "cli";
};

export type Workspace = {
  version: number;
  workspacePath: string;
  workspaceFile?: string;
  activeEnvironmentId: string;
  /** Global variables — available everywhere, lowest precedence. */
  globals?: KeyValueRow[];
  collections: Collection[];
  environments: Environment[];
  history: HistoryItem[];
  /** Saved monitors (Pulsar). Definitions only — run results live outside the workspace. */
  pulsars?: Pulsar[];
  /** GitHub sync settings (Source Control panel). */
  git?: GitConfig;
  createdAt: string;
  updatedAt: string;
};

export type GitFileChange = {
  path: string;
  state: "added" | "modified" | "deleted";
  /** The index differs from HEAD (will be committed). */
  staged: boolean;
  /** The working tree differs from the index (not yet staged). */
  unstaged: boolean;
};

export type GitCommitInfo = { oid: string; message: string; author: string; email?: string; when: string };

export type GitHistory = { ok: true; commits: GitCommitInfo[] } | { ok: false; error: string };

export type GitDiff = { ok: true; path: string; head: string; work: string } | { ok: false; error: string };

export type GitStatus =
  | {
      ok: true;
      branch: string;
      remoteUrl: string;
      hasToken: boolean;
      files: GitFileChange[];
      pending: number;
      stagedCount: number;
      lastCommit: GitCommitInfo | null;
    }
  | { ok: false; error: string };

export type GitOpResult = { ok: true } | { ok: false; error: string };

export type GitCommitResult = { ok: true; commitOid: string } | { ok: false; error: string };

export type GitPushResult =
  | { ok: true; pushed: boolean; commitOid?: string | null; nothingToCommit?: boolean }
  | { ok: false; error: string };

/** Config passed to git status/push calls (PAT excluded — it is held in the main process). */
export type GitCallConfig = Partial<GitConfig> & { message?: string };

/** Where a variable comes from. Resolution precedence: local > environment > collection > global. */
export type VariableScope = "global" | "collection" | "environment" | "local";

export type SendResult = { ok: true; item: HistoryItem } | { ok: false; error: string; item?: HistoryItem };

export type WorkspaceInfo = {
  file: string;
  defaultFile: string;
  recent: string[];
};

export type ClientCert = {
  id: string;
  host: string;
  certPath: string;
  keyPath: string;
  passphrase?: string;
};

export type AppSettings = {
  httpVersion: string;
  requestTimeoutMs: number;
  maxResponseSizeMb: number;
  sslVerify: boolean;
  sslKeyLog: boolean;
  disableCookies: boolean;
  responseFormat: "auto" | "json";
  proxyUrl: string;
  clientCerts: ClientCert[];
  theme: string;
  accent: string;
  /** Whole-UI zoom factor (1 = 100%). */
  uiScale: number;
};

export type AppInfo = {
  name: string;
  version: string;
  platform: string;
  workspaceFile: string;
};

/** Host system info that doesn't change sample-to-sample (CPU model, cores, total memory). */
export type PerfSystem = {
  cpuModel: string;
  /** Logical processors. */
  cpuCores: number;
  /** Base clock in GHz. */
  cpuSpeedGhz: number;
  totalMemMB: number;
  freeMemMB: number;
  /** How long the app has been running, in ms. */
  appUptimeMs: number;
};

/** One Chromium process in a performance snapshot (Browser/Tab/GPU/Utility/…). */
export type PerfProcess = {
  pid: number;
  type: string;
  /** Human label (process name for utilities, capitalised type otherwise). */
  label: string;
  /** CPU usage as a percentage out of 100 (can exceed 100 across cores). */
  cpu: number;
  /** Resident memory (working set) in MB. */
  memoryMB: number;
};

/** A single live sample of the app's combined (all-process) resource use, polled by the
 *  Performance page. */
export type PerfSnapshot = {
  ts: number;
  /** Combined CPU usage across all app processes, as a percentage out of 100 (can exceed 100). */
  cpu: number;
  /** Combined resident memory (working set) across all app processes, in MB. */
  memoryMB: number;
  /** Number of live app processes. */
  processCount: number;
  /** Per-process breakdown for the Processes view. */
  processes: PerfProcess[];
  system: PerfSystem;
};

/** Result of a TCP-connect latency probe (privilege-free ping stand-in). */
export type PingResult = { ok: true; latencyMs: number } | { ok: false; error: string };

export type WorkspaceSwitchResult =
  | { ok: true; workspace: Workspace; file: string; recent: string[] }
  | { ok: false; error?: string; canceled?: boolean };

export type UpdateRelease = {
  version?: string;
  releaseName?: string;
  releaseDate?: string;
  releaseNotes?: string;
};

export type UpdateStatus =
  | { state: "checking" }
  | ({ state: "available" } & UpdateRelease)
  | { state: "none" }
  | { state: "downloading"; percent: number }
  | ({ state: "downloaded" } & UpdateRelease)
  | { state: "error"; message?: string };

export type UpdateCheckResult = { ok: boolean; version?: string; reason?: string; message?: string };

export type TerminalShell = { id: string; label: string; path: string };

export type TerminalShellsInfo = {
  ok: boolean;
  shells: TerminalShell[];
  defaultShellId: string | null;
  defaultCwd: string;
  /** True when the Claude Code CLI is on PATH — enables the AI hint in the Terminal page. */
  claude: boolean;
};

export type TerminalSessionInfo = {
  id: string;
  shellId: string;
  title: string;
  cwd: string;
  cols: number;
  rows: number;
  exited: boolean;
  exitCode: number | null;
};

export type TerminalCreateResult = { ok: true; session: TerminalSessionInfo } | { ok: false; error: string };

declare global {
  interface Window {
    orbit: {
      workspace: {
        load: () => Promise<Workspace>;
        save: (workspace: Workspace) => Promise<Workspace>;
        clearHistory: (requestId?: string) => Promise<Workspace>;
        info: () => Promise<WorkspaceInfo>;
        openFile: () => Promise<WorkspaceSwitchResult>;
        create: () => Promise<WorkspaceSwitchResult>;
        switch: (file: string) => Promise<WorkspaceSwitchResult>;
      };
      api: {
        send: (sendId: string, request: ApiRequest, environment: Environment | null) => Promise<SendResult>;
        cancel: (sendId: string) => Promise<void>;
      };
      ghost: {
        start: (routes: GhostRoute[]) => Promise<GhostState>;
        stop: () => Promise<GhostState>;
        status: () => Promise<GhostState>;
        openDashboard: () => Promise<void>;
      };
      beacon: {
        start: (options?: {
          useSystemProxy?: boolean;
          decrypt?: boolean;
          verifyUpstream?: boolean;
          bodyCap?: number;
          decryptHosts?: string[];
          lan?: boolean;
        }) => Promise<BeaconState>;
        stop: () => Promise<BeaconState>;
        status: () => Promise<BeaconState>;
        list: (sinceSeq?: number) => Promise<BeaconList>;
        detail: (id: string) => Promise<BeaconDetail | null>;
        clear: () => Promise<{ ok: boolean }>;
        replay: (request: {
          method: string;
          url: string;
          headers?: Record<string, string>;
          body?: string;
        }) => Promise<{ ok: boolean; id?: string; status?: number; error?: string }>;
        setDecrypt: (on: boolean) => Promise<BeaconState>;
        setVerifyUpstream: (on: boolean) => Promise<BeaconState>;
        setBodyCap: (bytes: number) => Promise<BeaconState>;
        setDecryptHosts: (list: string[]) => Promise<BeaconState>;
        caStatus: () => Promise<BeaconCaStatus>;
        caInstall: () => Promise<BeaconCaResult>;
        caRemove: () => Promise<BeaconCaResult>;
        caExport: () => Promise<BeaconCaResult>;
        exportHar: () => Promise<{
          ok: boolean;
          error?: string;
          canceled?: boolean;
          path?: string;
          count?: number;
        }>;
        saveSession: (redact: boolean) => Promise<{
          ok: boolean;
          error?: string;
          canceled?: boolean;
          path?: string;
          count?: number;
          redacted?: boolean;
        }>;
        openSession: () => Promise<{
          ok: boolean;
          error?: string;
          canceled?: boolean;
          session?: BeaconSession;
        }>;
        loadSession: (session: BeaconSession) => Promise<{ ok: boolean; error?: string; count?: number }>;
        setBreakpoints: (on: boolean) => Promise<BeaconState>;
        setBreakpointRules: (rules: BeaconBreakpointRule[]) => Promise<BeaconState>;
        resolveBreakpoint: (
          id: string,
          decision: BeaconBreakpointDecision
        ) => Promise<{ ok: boolean; error?: string }>;
        pendingBreakpoints: () => Promise<BeaconBreakpointEvent[]>;
        setChaos: (on: boolean) => Promise<BeaconState>;
        setChaosRules: (rules: ChaosRule[]) => Promise<BeaconState>;
        onBreakpoint: (callback: (event: BeaconBreakpointEvent) => void) => () => void;
      };
      surge: {
        start: (config: SurgeRunConfig) => Promise<SurgeStartResult>;
        stop: () => Promise<{ ok: boolean; error?: string }>;
        status: () => Promise<SurgeSnapshot | null>;
        history: (limit?: number) => Promise<SurgeRunSummary[]>;
        clearHistory: () => Promise<{ ok: boolean }>;
        caps: () => Promise<{ maxVUs: number; maxDurationSec: number }>;
        /** Writes an already-rendered report to a user-chosen path; `format` only picks the dialog's file filter. */
        exportReport: (payload: {
          fileName: string;
          content: string;
          format: SurgeReportFormat;
        }) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
        /** Reads a `.otc` file's raw text — parsing lives in src/lib/surge-report.ts, not the main process. */
        pickReport: () => Promise<{
          ok: boolean;
          canceled?: boolean;
          path?: string;
          fileName?: string;
          content?: string;
          error?: string;
        }>;
        importRuns: (payload: { runs: SurgeRunSummary[]; source?: string }) => Promise<{
          ok: boolean;
          added?: number;
          skipped?: number;
          runs?: SurgeRunSummary[];
          error?: string;
        }>;
        onProgress: (callback: (snapshot: SurgeSnapshot) => void) => () => void;
      };
      pulsar: {
        append: (pulsarId: string, run: PulsarRun) => Promise<{ ok: boolean; error?: string }>;
        history: (pulsarId: string, limit?: number) => Promise<PulsarRun[]>;
        clear: (pulsarId: string) => Promise<{ ok: boolean }>;
        notify: (payload: { title: string; body: string; pulsarId?: string }) => Promise<{ ok: boolean }>;
        webhook: (url: string, text: string) => Promise<{ ok: boolean; status?: number; error?: string }>;
        /** Fires when the user clicks a Pulsar desktop notification (passes the monitor id). */
        onFocus: (callback: (pulsarId: string) => void) => () => void;
      };
      io: {
        exportWorkspace: () => Promise<{ ok: boolean; path?: string; error?: string }>;
        exportVariables: (payload: {
          kind: "globals" | "environment" | "collection";
          name?: string;
          variables: KeyValueRow[];
        }) => Promise<{ ok: boolean; path?: string; count?: number; error?: string; canceled?: boolean }>;
        exportCollection: (
          collectionId: string
        ) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
        exportGit: () => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
        importCollection: () => Promise<{
          ok: boolean;
          workspace?: Workspace;
          error?: string;
          canceled?: boolean;
          count?: number;
        }>;
        importCollectionUrl: (
          url: string
        ) => Promise<{ ok: boolean; workspace?: Workspace; error?: string; count?: number }>;
        importCollectionGit: (opts: {
          url: string;
          branch?: string;
          token?: string;
          useStoredToken?: boolean;
        }) => Promise<{
          ok: boolean;
          workspace?: Workspace;
          error?: string;
          count?: number;
        }>;
        openReport: (html: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
        saveReport: (
          format: "html" | "json",
          content: string
        ) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
        saveResponseFile: (payload: {
          fileName: string;
          content: string;
          encoding: "utf8" | "base64";
        }) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
        pickDataFile: () => Promise<{
          ok: boolean;
          canceled?: boolean;
          path?: string;
          fileName?: string;
          content?: string;
          error?: string;
        }>;
        readDataFile: (file: string) => Promise<{ ok: boolean; content?: string; error?: string }>;
      };
      git: {
        status: (config: GitCallConfig) => Promise<GitStatus>;
        stage: (config: GitCallConfig, paths: string | string[]) => Promise<GitOpResult>;
        unstage: (config: GitCallConfig, paths: string | string[]) => Promise<GitOpResult>;
        stageAll: (config: GitCallConfig) => Promise<GitOpResult>;
        unstageAll: (config: GitCallConfig) => Promise<GitOpResult>;
        commit: (config: GitCallConfig) => Promise<GitCommitResult>;
        push: (config: GitCallConfig) => Promise<GitPushResult>;
        commitAndPush: (config: GitCallConfig) => Promise<GitPushResult>;
        commitAndPushCollection: (
          config: GitCallConfig,
          collectionId: string,
          includeShared: boolean
        ) => Promise<GitPushResult>;
        history: (config: GitCallConfig) => Promise<GitHistory>;
        diffFile: (config: GitCallConfig, filepath: string) => Promise<GitDiff>;
        setToken: (token: string) => Promise<{ ok: boolean }>;
        clearToken: () => Promise<{ ok: boolean }>;
        hasToken: () => Promise<boolean>;
      };
      settings: {
        get: () => Promise<AppSettings>;
        set: (settings: Partial<AppSettings>) => Promise<AppSettings>;
      };
      window: {
        setTitleBarOverlay: (overlay: { color: string; symbolColor: string }) => Promise<void>;
      };
      app: {
        info: () => Promise<AppInfo>;
        openWorkspaceFolder: () => Promise<void>;
        pickFile: (title?: string) => Promise<string | null>;
        logo: () => Promise<string>;
        /** Restore keyboard/mouse focus to the window after a window.confirm()/alert() dialog
         *  closes — Electron doesn't always hand it back on its own. Use src/lib/confirm.ts's
         *  confirmDialog() instead of calling window.confirm() directly so this always happens. */
        refocus: () => Promise<{ ok: boolean }>;
      };
      perf: {
        metrics: () => Promise<PerfSnapshot>;
        ping: (target: string) => Promise<PingResult>;
      };
      terminal: {
        shells: () => Promise<TerminalShellsInfo>;
        create: (options?: {
          shellId?: string;
          cwd?: string;
          cols?: number;
          rows?: number;
        }) => Promise<TerminalCreateResult>;
        /** Fire-and-forget keystroke path (ipcRenderer.send, not invoke). */
        input: (id: string, data: string) => void;
        resize: (id: string, cols: number, rows: number) => Promise<{ ok: boolean }>;
        kill: (id: string) => Promise<{ ok: boolean }>;
        buffer: (
          id: string
        ) => Promise<{ ok: boolean; data?: string; session?: TerminalSessionInfo; error?: string }>;
        list: () => Promise<{ ok: boolean; sessions: TerminalSessionInfo[] }>;
        onData: (callback: (payload: { id: string; data: string }) => void) => () => void;
        onExit: (callback: (payload: { id: string; exitCode: number | null }) => void) => () => void;
      };
      updates: {
        check: () => Promise<UpdateCheckResult>;
        install: () => Promise<void>;
        onStatus: (callback: (status: UpdateStatus) => void) => () => void;
      };
      oauth: {
        meta: (requestId: string) => Promise<OAuth2Meta>;
        setSecret: (requestId: string, secret: string) => Promise<OAuth2Meta>;
        clearToken: (requestId: string) => Promise<OAuth2Meta>;
        authorize: (
          requestId: string,
          config: OAuth2Config,
          environment: Environment | null
        ) => Promise<OAuth2Result>;
        fetchToken: (
          requestId: string,
          config: OAuth2Config,
          environment: Environment | null
        ) => Promise<OAuth2Result>;
      };
    };
  }
}
