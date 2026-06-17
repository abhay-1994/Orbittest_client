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
  truncated?: boolean;
  schema: SchemaNode | null;
  schemaDiff: SchemaDiffEntry[];
  secretFindings: Array<{ id: string; label: string }>;
  createdAt: string;
};

export type GhostRoute = {
  method: string;
  path: string;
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
  /** Set when a start request was refused (e.g. licensing). */
  error?: string;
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
  createdAt: string;
  updatedAt: string;
};

/** Where a variable comes from. Resolution precedence: local > environment > collection > global. */
export type VariableScope = "global" | "collection" | "environment" | "local";

export type SendResult =
  | { ok: true; item: HistoryItem }
  | { ok: false; error: string; item?: HistoryItem };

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
};

export type AppInfo = {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  workspaceFile: string;
};

export type WorkspaceSwitchResult =
  | { ok: true; workspace: Workspace; file: string; recent: string[] }
  | { ok: false; error?: string; canceled?: boolean };

export type UpdateStatus =
  | { state: "checking" }
  | { state: "available"; version?: string }
  | { state: "none" }
  | { state: "downloading"; percent: number }
  | { state: "downloaded"; version?: string }
  | { state: "error"; message?: string };

export type UpdateCheckResult = { ok: boolean; version?: string; reason?: string; message?: string };

export type LicenseTier = "pro" | "limited" | "free";

export type LicenseStatus =
  | "active"
  | "invalid"
  | "machine_mismatch"
  | "expired"
  | "clock_tamper"
  | "unlicensed";

export type LicenseCapabilities = {
  tier: LicenseTier;
  report: boolean;
  ghost: boolean;
  maxCollections: number;
};

export type LicenseState = {
  status: LicenseStatus;
  /** Effective tier after expiry/clock checks. */
  tier: LicenseTier;
  /** Tier the key itself claims (null when no key). */
  keyTier: LicenseTier | null;
  name: string;
  issued: string;
  exp: string | null;
  licensed: boolean;
  machineId: string;
  capabilities: LicenseCapabilities;
};

export type LicenseActivateResult = { ok: true; state: LicenseState } | { ok: false; reason: string };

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
      io: {
        exportWorkspace: () => Promise<{ ok: boolean; path?: string; error?: string }>;
        exportGit: () => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
        importCollection: () => Promise<{ ok: boolean; workspace?: Workspace; error?: string; canceled?: boolean }>;
        openReport: (html: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
        saveReport: (
          format: "html" | "json",
          content: string
        ) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
        pickDataFile: () => Promise<{ ok: boolean; canceled?: boolean; path?: string; fileName?: string; content?: string; error?: string }>;
        readDataFile: (file: string) => Promise<{ ok: boolean; content?: string; error?: string }>;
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
      };
      license: {
        state: () => Promise<LicenseState>;
        activate: (key: string) => Promise<LicenseActivateResult>;
        deactivate: () => Promise<LicenseState>;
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
        authorize: (requestId: string, config: OAuth2Config, environment: Environment | null) => Promise<OAuth2Result>;
        fetchToken: (requestId: string, config: OAuth2Config, environment: Environment | null) => Promise<OAuth2Result>;
      };
    };
  }
}
