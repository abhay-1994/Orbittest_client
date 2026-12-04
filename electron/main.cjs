const {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  dialog,
  screen,
  nativeImage,
  safeStorage,
  Notification,
  Menu
} = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");

const fsSync = require("node:fs");
const { initAutoUpdater, checkForUpdates, quitAndInstall } = require("./updater.cjs");
const {
  resolveVariables,
  buildUrl,
  headersFromRows,
  applyAuth,
  buildBody
} = require("./lib/request-build.cjs");
const { maskSecrets, scanSecrets } = require("./lib/secrets.cjs");
const { inferSchema, diffSchemas } = require("./lib/schema.cjs");
const { startGhostServer, stopGhostServer, getGhostState } = require("./lib/ghost.cjs");
const beacon = require("./lib/beacon.cjs");
const beaconCa = require("./lib/beacon-ca.cjs");
const pulsarStore = require("./lib/pulsar.cjs");
const surge = require("./lib/surge.cjs");
const systemProxy = require("./lib/system-proxy.cjs");
const {
  looksLikeWorkspace,
  migrateRequest,
  migrateWorkspace,
  createStarterWorkspace
} = require("./lib/workspace-schema.cjs");
const {
  importPostmanCollection,
  environmentFromPostman,
  collectionToV21,
  safeFileName,
  buildGitTree,
  redactSecretRows
} = require("./lib/import-export.cjs");
const git = require("./lib/git.cjs");
const oauth = require("./lib/oauth.cjs");
const terminal = require("./lib/terminal.cjs");

const isDev = process.env.ORBIT_DEV_SERVER === "1";

// Process-level safety net: record unexpected errors to a log instead of dying silently.
// We deliberately keep the app alive — one bad async path shouldn't take down the window.
function logCrash(kind, error) {
  const detail = error && error.stack ? error.stack : String(error);
  console.error(kind, error);
  try {
    fsSync.appendFileSync(
      path.join(app.getPath("userData"), "orbit-crash.log"),
      `[${new Date().toISOString()}] ${kind}: ${detail}\n`
    );
  } catch {
    /* logging must never throw */
  }
}
process.on("uncaughtException", (error) => logCrash("uncaughtException", error));
process.on("unhandledRejection", (reason) => logCrash("unhandledRejection", reason));

const workspaceDir = path.join(app.getPath("documents"), "Orbittest");
const defaultWorkspaceFile = path.join(workspaceDir, "workspace.json");
const configFile = path.join(app.getPath("userData"), "orbit-config.json");
const iconPath = path.join(__dirname, "..", "assets", "orbLogo.png");

let currentWorkspaceFile = defaultWorkspaceFile;

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_HISTORY = 500;

let mainWindow;
const inflightSends = new Map();

// ---------- application settings (General page) ----------

const DEFAULT_SETTINGS = {
  httpVersion: "auto",
  requestTimeoutMs: 0, // 0 = never time out
  maxResponseSizeMb: 50, // 0 = unlimited
  sslVerify: true,
  sslKeyLog: false,
  disableCookies: false,
  responseFormat: "auto", // "auto" | "json"
  proxyUrl: "",
  clientCerts: [], // [{ id, host, certPath, keyPath, passphrase }]
  theme: "dark",
  accent: "emerald",
  uiScale: 0.9 // zoom factor for the whole UI (1 = 100%)
};
let appSettings = { ...DEFAULT_SETTINGS };

// Cache undici dispatchers so repeated sends reuse one connection pool.
// Keyed by the combination of options that affect the TLS/proxy connection.
const dispatcherCache = new Map();

function hostMatches(hostname, pattern) {
  if (!pattern) return false;
  if (pattern === hostname) return true;
  if (pattern.startsWith("*.")) return hostname === pattern.slice(2) || hostname.endsWith(pattern.slice(1));
  return false;
}

// Pick a dispatcher for this host: combines proxy, "skip TLS verification", and any
// matching client certificate (mTLS). Returns undefined to use undici's default.
async function chooseDispatcher(hostname, insecure) {
  const proxy = (appSettings.proxyUrl || "").trim();
  const cert = (appSettings.clientCerts || []).find((item) => hostMatches(hostname, item.host));
  if (!proxy && !insecure && !cert) return undefined;

  const key = `${proxy}|${insecure}|${cert ? `${cert.certPath}:${cert.keyPath}` : ""}`;
  if (dispatcherCache.has(key)) return dispatcherCache.get(key);

  const connect = {};
  if (insecure) connect.rejectUnauthorized = false;
  if (cert) {
    try {
      connect.cert = await fs.readFile(cert.certPath);
      connect.key = await fs.readFile(cert.keyPath);
      if (cert.passphrase) connect.passphrase = cert.passphrase;
    } catch {
      /* unreadable cert/key — fall back to no client cert */
    }
  }

  const { Agent, ProxyAgent } = require("undici");
  const hasConnect = Object.keys(connect).length > 0;
  // proxyTunnel: false sends plain-http requests to the proxy as ordinary requests, as browsers do;
  // undici's default wraps them in a CONNECT tunnel, which capturing proxies (Beacon, Charles) can't
  // read and which proxies that only allow CONNECT to port 443 refuse. HTTPS still tunnels.
  const dispatcher = proxy
    ? new ProxyAgent({ uri: proxy, proxyTunnel: false, ...(hasConnect ? { requestTls: connect } : {}) })
    : new Agent({ connect });
  dispatcherCache.set(key, dispatcher);
  return dispatcher;
}

const MIN_WIDTH = 1000;
const MIN_HEIGHT = 640;

// A sensible default window: fits the primary display's work area and is centered.
function defaultBounds() {
  const { workArea } = screen.getPrimaryDisplay();
  const width = Math.max(MIN_WIDTH, Math.min(1440, workArea.width - 80));
  const height = Math.max(MIN_HEIGHT, Math.min(920, workArea.height - 80));
  return {
    width,
    height,
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2)
  };
}

// True only if a meaningful chunk of the window sits on some connected display's work area,
// so we never restore a window onto a monitor that's been unplugged or resized away.
function isVisibleOnSomeDisplay(bounds) {
  return screen.getAllDisplays().some((display) => {
    const a = display.workArea;
    return (
      bounds.x < a.x + a.width - 80 &&
      bounds.x + bounds.width > a.x + 80 &&
      bounds.y < a.y + a.height - 40 &&
      bounds.y + bounds.height > a.y + 20
    );
  });
}

async function loadWindowState() {
  const config = await readConfig();
  const saved = config.windowBounds;
  let bounds = defaultBounds();
  if (
    saved &&
    ["x", "y", "width", "height"].every((key) => Number.isFinite(saved[key])) &&
    isVisibleOnSomeDisplay(saved)
  ) {
    const work = screen.getDisplayMatching(saved).workArea;
    const width = Math.max(MIN_WIDTH, Math.min(saved.width, work.width));
    const height = Math.max(MIN_HEIGHT, Math.min(saved.height, work.height));
    bounds = {
      width,
      height,
      x: Math.min(Math.max(saved.x, work.x), work.x + work.width - width),
      y: Math.min(Math.max(saved.y, work.y), work.y + work.height - height)
    };
  }
  return { ...bounds, maximized: Boolean(config.windowMaximized) };
}

let saveBoundsTimer = null;
function persistWindowBounds() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return;
  const normalBounds = mainWindow.getNormalBounds();
  const maximized = mainWindow.isMaximized();
  clearTimeout(saveBoundsTimer);
  saveBoundsTimer = setTimeout(async () => {
    const config = await readConfig();
    config.windowBounds = normalBounds;
    config.windowMaximized = maximized;
    await writeConfig(config);
  }, 400);
}

function createWindow(state) {
  const bounds = state || defaultBounds();
  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    title: "Orbittest_Client",
    icon: nativeImage.createFromPath(iconPath),
    backgroundColor: "#0b1020",
    show: false,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#0b1020",
      symbolColor: "#dce7ff",
      height: 36
    },
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      // The preload only uses contextBridge + ipcRenderer (both available in the sandbox), so we
      // run the renderer in a true OS sandbox. This blocks Node access even if the renderer is
      // ever compromised via an XSS-style bug.
      sandbox: true
    }
  });

  // Production hardening: constrain what the renderer may load or execute. Skipped in dev
  // because the Vite dev server needs inline scripts, eval and a websocket for HMR.
  // 'unsafe-eval' is required for user pre/post-run scripts — but those execute only inside
  // a network-isolated sandbox worker with no bridge access (see src/lib/script-runtime.ts).
  if (!isDev) {
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "worker-src 'self' blob:",
      "child-src 'self' blob:",
      "frame-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'none'"
    ].join("; ");
    mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          "Content-Security-Policy": [csp]
        }
      });
    });
  }

  if (state && state.maximized) mainWindow.maximize();

  mainWindow.once("ready-to-show", () => {
    // Final safety net: if the window somehow lands off every display, recenter it.
    if (!isVisibleOnSomeDisplay(mainWindow.getBounds())) mainWindow.center();
    mainWindow.show();
  });

  mainWindow.on("resize", persistWindowBounds);
  mainWindow.on("move", persistWindowBounds);
  mainWindow.on("maximize", persistWindowBounds);
  mainWindow.on("unmaximize", persistWindowBounds);

  // On Windows, closing a native dialog, the OAuth child window, or a UAC prompt can return
  // OS focus to the window without restoring the renderer's *keyboard* focus: the window looks
  // focused and the mouse works, but keystrokes never reach the page until the app is
  // refocused/restarted (electron/electron#20400). Re-assert it on every OS focus gain; the
  // dialog wrappers below cover the cases where no focus event fires.
  mainWindow.on("focus", () => mainWindow.webContents.focus());

  // Headless visual check: ORBIT_SCREENSHOT=<file.png> captures the window and exits.
  // ORBIT_AUTOPLAY=1 clicks Send first; ORBIT_CLICK=<selector> clicks any element (retries until it exists).
  if (process.env.ORBIT_SCREENSHOT) {
    mainWindow.webContents.on("console-message", (_e, _level, message) => console.log("[renderer]", message));
    mainWindow.webContents.once("did-finish-load", async () => {
      const run = (script) =>
        mainWindow.webContents.executeJavaScript(script).catch((e) => `exec error: ${e}`);
      const clickSelector = process.env.ORBIT_CLICK || (process.env.ORBIT_AUTOPLAY ? ".send-btn" : "");
      if (clickSelector) {
        for (let attempt = 0; attempt < 20; attempt++) {
          const hit = await run(
            `(() => { const el = document.querySelector(${JSON.stringify(clickSelector)}); el?.click(); return !!el; })()`
          );
          if (hit) {
            console.log("[click]", clickSelector, `attempt ${attempt + 1}`);
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }
      await new Promise((resolve) => setTimeout(resolve, clickSelector ? 3500 : 2500));
      try {
        if (process.env.ORBIT_PROBE) {
          console.log("[probe]", JSON.stringify(await run(process.env.ORBIT_PROBE)));
        }
        const image = await mainWindow.webContents.capturePage();
        await fs.writeFile(process.env.ORBIT_SCREENSHOT, image.toPNG());
      } finally {
        app.quit();
      }
    });
  }
  // Only hand these schemes to the OS. Opening arbitrary schemes (file:, javascript:, custom
  // protocol handlers, ...) externally is a known remote-code-execution vector, so anything else
  // is silently dropped.
  const SAFE_EXTERNAL_SCHEMES = new Set(["http:", "https:", "mailto:"]);
  const openExternalSafely = (url) => {
    try {
      if (SAFE_EXTERNAL_SCHEMES.has(new URL(url).protocol)) shell.openExternal(url);
    } catch {
      /* not a parseable URL — ignore */
    }
  };

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: "deny" };
  });

  // The top-level frame must never navigate away from the app shell. Allow only the app's own
  // origin (Vite dev server in dev, the packaged file:// bundle in prod); route every external
  // link to the OS browser instead of loading it in-app.
  mainWindow.webContents.on("will-navigate", (event, navUrl) => {
    const appOrigin = isDev ? "http://127.0.0.1:5173" : "file://";
    if (navUrl.startsWith(appOrigin)) return;
    event.preventDefault();
    openExternalSafely(navUrl);
  });

  // Chromium/Electron shows no context menu anywhere by default. Build a minimal native one —
  // Cut/Copy/Paste/Select All/Undo/Redo on editable fields, plain Copy on read-only selections
  // (response bodies, logs) — that works for every input/textarea in the app with zero per-field
  // wiring. Fields with their own richer menu (see VariableField.tsx: Encode/Decode, Set as
  // variable) call preventDefault() on the DOM contextmenu event, which suppresses this one so
  // the two never show at the same time.
  mainWindow.webContents.on("context-menu", (_event, params) => {
    const flags = params.editFlags;
    if (params.isEditable) {
      Menu.buildFromTemplate([
        { role: "undo", enabled: flags.canUndo },
        { role: "redo", enabled: flags.canRedo },
        { type: "separator" },
        { role: "cut", enabled: flags.canCut },
        { role: "copy", enabled: flags.canCopy },
        { role: "paste", enabled: flags.canPaste },
        { type: "separator" },
        { role: "selectAll", enabled: flags.canSelectAll }
      ]).popup({ window: mainWindow });
    } else if (params.selectionText) {
      Menu.buildFromTemplate([{ role: "copy" }]).popup({ window: mainWindow });
    }
  });

  // Restore the saved UI zoom once the page is ready (zoom factor resets on each load).
  mainWindow.webContents.on("did-finish-load", applyUiScale);
  // Ctrl/Cmd +/-/0 adjust the whole-UI zoom and persist it.
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !(input.control || input.meta)) return;
    const current = Number(appSettings.uiScale) || 1;
    let next = null;
    if (input.key === "=" || input.key === "+") next = current + 0.05;
    else if (input.key === "-") next = current - 0.05;
    else if (input.key === "0") next = 1;
    if (next != null) {
      event.preventDefault();
      void saveSettings({ uiScale: Math.max(0.6, Math.min(1.6, Math.round(next * 100) / 100)) });
    }
  });

  if (isDev) {
    mainWindow.loadURL("http://127.0.0.1:5173");
  } else {
    mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

// ---------- native dialogs ----------

// Hand keyboard focus back to the page (see the mainWindow "focus" handler in createWindow —
// without this, text fields can stay keyboard-dead after a native dialog or child window closes).
// Also re-enable the window: on Windows, showing a native dialog can leave the parent HWND
// WS_DISABLED at the OS level, which Electron doesn't always reliably clear afterward — that
// blocks mouse clicks specifically (keyboard input still routes through Chromium's own focus
// tracking, independent of the native enabled flag) even after focus is restored. setEnabled(true)
// on an already-enabled window is a harmless no-op, so this is safe to call unconditionally.
function restoreRendererFocus() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!mainWindow.isEnabled()) mainWindow.setEnabled(true);
    mainWindow.webContents.focus();
  }
}

// Every native dialog must go through these wrappers, never dialog.show*Dialog directly:
// a dialog doesn't blur the parent window, so the "focus" handler alone can't repair the
// keyboard-focus drop it may cause.
async function showOpenDialog(options) {
  try {
    return await dialog.showOpenDialog(mainWindow, options);
  } finally {
    restoreRendererFocus();
  }
}

async function showSaveDialog(options) {
  try {
    return await dialog.showSaveDialog(mainWindow, options);
  } finally {
    restoreRendererFocus();
  }
}

// ---------- workspace persistence ----------

async function readConfig() {
  try {
    return JSON.parse(await fs.readFile(configFile, "utf8"));
  } catch {
    return {};
  }
}

async function writeConfig(config) {
  await fs.mkdir(path.dirname(configFile), { recursive: true });
  await fs.writeFile(configFile, JSON.stringify(config, null, 2));
}

async function loadSettings() {
  const config = await readConfig();
  appSettings = { ...DEFAULT_SETTINGS, ...(config.settings || {}) };
  return appSettings;
}

// Apply the saved UI zoom factor to the whole window (fonts, spacing — everything scales).
function applyUiScale() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.setZoomFactor(Number(appSettings.uiScale) || 1);
    } catch {
      /* window not ready yet */
    }
  }
}

async function saveSettings(next) {
  appSettings = { ...DEFAULT_SETTINGS, ...appSettings, ...(next || {}) };
  // Connection-affecting settings changed — drop cached dispatchers so the next send rebuilds.
  dispatcherCache.clear();
  applyUiScale();
  const config = await readConfig();
  config.settings = appSettings;
  await writeConfig(config);
  return appSettings;
}

async function rememberWorkspace(file) {
  const config = await readConfig();
  config.workspaceFile = file;
  config.recent = [file, ...(config.recent || []).filter((entry) => entry !== file)].slice(0, 6);
  await writeConfig(config);
  return config.recent;
}

async function restoreLastWorkspace() {
  const config = await readConfig();
  if (!config.workspaceFile) return;
  try {
    await fs.access(config.workspaceFile);
    currentWorkspaceFile = config.workspaceFile;
  } catch {
    /* last workspace file is gone — fall back to the default */
  }
}

async function ensureWorkspace() {
  await fs.mkdir(path.dirname(currentWorkspaceFile), { recursive: true });
  try {
    const raw = await fs.readFile(currentWorkspaceFile, "utf8");
    return migrateWorkspace(JSON.parse(raw), currentWorkspaceFile);
  } catch {
    const starter = createStarterWorkspace(currentWorkspaceFile);
    await writeWorkspace(starter);
    return starter;
  }
}

async function writeWorkspace(workspace) {
  workspace.updatedAt = new Date().toISOString();
  const tmp = `${currentWorkspaceFile}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(workspace, null, 2));
  await fs.rename(tmp, currentWorkspaceFile);
}

async function switchToWorkspaceFile(file, { createIfMissing = false } = {}) {
  try {
    const raw = await fs.readFile(file, "utf8");
    const json = JSON.parse(raw);
    if (!looksLikeWorkspace(json)) {
      return {
        ok: false,
        error: 'Not an Orbittest_Client workspace file — expected a JSON object with a "collections" array.'
      };
    }
    currentWorkspaceFile = file;
    const workspace = migrateWorkspace(json, currentWorkspaceFile);
    await writeWorkspace(workspace);
    const recent = await rememberWorkspace(file);
    return { ok: true, workspace, file, recent };
  } catch (error) {
    if (createIfMissing && error.code === "ENOENT") {
      currentWorkspaceFile = file;
      await fs.mkdir(path.dirname(file), { recursive: true });
      const starter = createStarterWorkspace(currentWorkspaceFile);
      await writeWorkspace(starter);
      const recent = await rememberWorkspace(file);
      return { ok: true, workspace: starter, file, recent };
    }
    return { ok: false, error: `Could not open workspace: ${error.message}` };
  }
}

// Workspace schema validation, migration and the starter workspace live in
// ./lib/workspace-schema.cjs (required at the top of this file).

// ---------- request engine ----------

// Request building (resolveVariables/buildUrl/headersFromRows/applyAuth/buildBody),
// secret scanning (maskSecrets/scanSecrets) and schema diffing (inferSchema/diffSchemas)
// are pure and live in ./lib/* — required at the top of this file.

function friendlyNetworkError(error) {
  const cause = error?.cause || error;
  const code = cause?.code || "";
  if (error?.name === "AbortError") return "Request was canceled.";
  if (
    error?.name === "TimeoutError" ||
    code === "UND_ERR_HEADERS_TIMEOUT" ||
    code === "UND_ERR_BODY_TIMEOUT"
  ) {
    return `Request timed out after ${REQUEST_TIMEOUT_MS / 1000}s.`;
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN")
    return `Could not resolve host${cause?.hostname ? ` "${cause.hostname}"` : ""}. Check the URL and your connection.`;
  if (code === "ECONNREFUSED") return "Connection refused. Is the server running?";
  if (code === "ECONNRESET") return "Connection was reset by the server.";
  if (
    code === "CERT_HAS_EXPIRED" ||
    code === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
    code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ||
    /CERT|SSL/i.test(code)
  ) {
    return `TLS certificate problem (${code}). To test anyway, enable "Skip TLS verification" in the request's Settings tab.`;
  }
  return cause?.message || error?.message || "Request failed.";
}

// UTF-8 decoding a binary buffer (PDF, image, zip, ...) silently corrupts bytes it can't represent
// (replaced with U+FFFD). Round-tripping the decoded text back to bytes and comparing detects that
// loss content-type-agnostically; only bodies that survive the round trip stay as utf8 text, the
// rest are carried as base64 so downloads reproduce the exact bytes the server sent.
function bufferRoundTripsAsUtf8(buffer) {
  return Buffer.from(buffer.toString("utf8"), "utf8").equals(buffer);
}

async function recordHistory(item) {
  const workspace = await ensureWorkspace();
  const previous = workspace.history.find(
    (entry) => entry.requestId === item.requestId && entry.schema && !entry.error
  );
  item.schemaDiff = previous && item.schema ? diffSchemas(previous.schema, item.schema) : [];
  workspace.history.unshift(item);
  workspace.history = workspace.history.slice(0, MAX_HISTORY);
  await writeWorkspace(workspace);
  return item;
}

// Build a multipart/form-data body from the request's formData rows. Text fields are appended
// as-is (with variables resolved); file fields are read from disk and attached with a filename.
async function buildMultipart(request, environment) {
  if (["GET", "HEAD"].includes(request.method)) return undefined;
  const form = new FormData();
  for (const row of request.formData || []) {
    if (row.enabled === false || !row.key) continue;
    const key = resolveVariables(row.key, environment);
    if (row.kind === "file") {
      if (!row.filePath) continue;
      const buffer = await fs.readFile(row.filePath);
      const name = row.fileName || path.basename(row.filePath);
      const type = row.contentType || "application/octet-stream";
      form.append(key, new Blob([buffer], { type }), name);
    } else {
      form.append(key, resolveVariables(row.value || "", environment));
    }
  }
  return form;
}

async function sendRequest(sendId, request, environment) {
  const startedAt = Date.now();
  const controller = new AbortController();
  inflightSends.set(sendId, controller);
  // Per-request timeout overrides the global default; 0 (either) means never time out.
  const perRequestTimeout = Number(request.settings?.timeoutMs) || 0;
  const effectiveTimeout =
    perRequestTimeout > 0 ? perRequestTimeout : Number(appSettings.requestTimeoutMs) || 0;
  const followRedirects = request.settings?.followRedirects !== false;
  const timer =
    effectiveTimeout > 0 ? setTimeout(() => controller.abort(new Error("timeout")), effectiveTimeout) : null;

  let url;
  try {
    url = buildUrl(request, environment);
  } catch {
    clearTimeout(timer);
    inflightSends.delete(sendId);
    return {
      ok: false,
      error: `Invalid URL: "${resolveVariables(request.url, environment) || request.url}"`
    };
  }

  const headers = headersFromRows(request.headers, environment);
  applyAuth(request, environment, url, headers);

  // OAuth 2.0 is resolved here (not in the pure applyAuth) because it may refresh/fetch a token
  // over the network. A valid stored token is reused; otherwise it's refreshed/fetched on demand.
  if (request.auth?.type === "oauth2") {
    const cfg = request.auth.oauth2 || {};
    const token = await oauth.ensureToken(request.id, cfg, (value) => resolveVariables(value, environment));
    if (!token.ok) {
      clearTimeout(timer);
      inflightSends.delete(sendId);
      return { ok: false, error: `OAuth: ${token.error}` };
    }
    const prefix = (cfg.headerPrefix || token.tokenType || "Bearer").trim();
    if (cfg.addTo === "query") url.searchParams.set("access_token", token.accessToken);
    else headers["Authorization"] = `${prefix} ${token.accessToken}`;
  }

  let body;
  if (request.bodyType === "multipart") {
    // Let undici set the multipart Content-Type (with its boundary); drop any manual one.
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === "content-type") delete headers[key];
    }
    try {
      body = await buildMultipart(request, environment);
    } catch (error) {
      clearTimeout(timer);
      inflightSends.delete(sendId);
      return {
        ok: false,
        error: `Multipart body: ${error && error.message ? error.message : String(error)}`
      };
    }
  } else {
    body = buildBody(request, environment, headers);
  }

  try {
    const insecure = request.settings?.insecureTLS === true || appSettings.sslVerify === false;
    const fetchOptions = {
      method: request.method,
      headers,
      body,
      redirect: followRedirects ? "follow" : "manual",
      signal: controller.signal
    };
    const dispatcher = await chooseDispatcher(url.hostname, insecure);
    if (dispatcher) fetchOptions.dispatcher = dispatcher;
    const response = await fetch(url, fetchOptions);
    const headersReceivedAt = Date.now();
    const buffer = Buffer.from(await response.arrayBuffer());
    const maxBytes =
      Number(appSettings.maxResponseSizeMb) > 0
        ? Number(appSettings.maxResponseSizeMb) * 1024 * 1024
        : Infinity;
    const truncated = buffer.length > maxBytes;
    const bodyBuffer = truncated ? buffer.subarray(0, maxBytes) : buffer;
    const isUtf8Safe = bufferRoundTripsAsUtf8(bodyBuffer);
    const bodyEncoding = isUtf8Safe ? "utf8" : "base64";
    const text = bodyBuffer.toString(bodyEncoding);
    const durationMs = Date.now() - startedAt;
    const cookies =
      appSettings.disableCookies || typeof response.headers.getSetCookie !== "function"
        ? []
        : response.headers.getSetCookie();

    // Response format detection: "auto" parses JSON-looking bodies; "json" always attempts a parse.
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    const shouldParse =
      isUtf8Safe &&
      (appSettings.responseFormat === "json" || contentType.includes("json") || /^\s*[[{]/.test(text));
    let parsedBody = text;
    if (shouldParse) {
      try {
        parsedBody = JSON.parse(text);
      } catch {
        /* leave as text */
      }
    }

    const item = {
      id: crypto.randomUUID(),
      requestId: request.id,
      requestName: request.name,
      url: maskSecrets(url.toString()),
      method: request.method,
      status: response.status,
      statusText: response.statusText,
      ok: response.ok,
      durationMs,
      timings: {
        ttfbMs: headersReceivedAt - startedAt,
        downloadMs: Date.now() - headersReceivedAt
      },
      sizeBytes: buffer.length,
      headers: Object.fromEntries(response.headers.entries()),
      cookies,
      body: parsedBody,
      rawBody: text,
      bodyEncoding,
      truncated,
      schema: typeof parsedBody === "object" && parsedBody !== null ? inferSchema(parsedBody) : null,
      secretFindings: scanSecrets({ headers, body: isUtf8Safe ? text : "" }),
      createdAt: new Date().toISOString()
    };
    await recordHistory(item);
    return { ok: true, item };
  } catch (error) {
    const message = friendlyNetworkError(error);
    const item = {
      id: crypto.randomUUID(),
      requestId: request.id,
      requestName: request.name,
      url: maskSecrets(url.toString()),
      method: request.method,
      status: 0,
      statusText: "Error",
      ok: false,
      error: message,
      durationMs: Date.now() - startedAt,
      timings: null,
      sizeBytes: 0,
      headers: {},
      cookies: [],
      body: null,
      rawBody: "",
      schema: null,
      secretFindings: [],
      createdAt: new Date().toISOString()
    };
    await recordHistory(item);
    return { ok: false, error: message, item };
  } finally {
    clearTimeout(timer);
    inflightSends.delete(sendId);
  }
}

// ---------- ghost mock server ----------
// The ghost server lives in ./lib/ghost.cjs (required at the top of this file).

// ---------- import / export ----------
// Pure transforms (Postman import, stable stringify, safe file names) live in
// ./lib/import-export.cjs; the dialog-driven file I/O stays here.

// Turn one parsed JSON document into collection objects: Postman v2.1, a single Orbittest
// collection, or a full Orbittest workspace export. Returns null when nothing recognizable.
function collectionsFromJson(json) {
  if (!json || typeof json !== "object") return null;
  if (json.info && json.item) return [importPostmanCollection(json)];
  if (Array.isArray(json.requests)) {
    // An Orbittest collection file — keep ALL its fields (esp. `variables`), just remint the id
    // and migrate requests. (Previously this dropped collection-scoped variables on import.)
    return [
      {
        ...json,
        id: crypto.randomUUID(),
        name: json.name || "Imported collection",
        requests: json.requests.map(migrateRequest)
      }
    ];
  }
  if (Array.isArray(json.collections)) {
    // Full workspace export: only real collections (those carrying a `requests` array). This
    // skips the git export's `orbittest.json`, whose `collections` is just a {name,file} index
    // — otherwise it would create an empty duplicate collection for every real one.
    const real = json.collections.filter((col) => col && Array.isArray(col.requests));
    if (!real.length) return null;
    return real.map((col) => ({
      ...col,
      id: crypto.randomUUID(),
      requests: col.requests.map(migrateRequest)
    }));
  }
  return null;
}

// Merge a workspace export's shared variable scopes so referenced {{vars}} still resolve after
// import. Globals merge by key (existing wins); environments are added when the name is new.
function mergeGlobals(workspace, rows) {
  if (!Array.isArray(rows)) return;
  workspace.globals = workspace.globals || [];
  const have = new Set(workspace.globals.map((r) => r.key));
  for (const row of rows) {
    if (row && row.key && !have.has(row.key)) {
      workspace.globals.push({ ...row, id: row.id || crypto.randomUUID() });
      have.add(row.key);
    }
  }
}
function mergeEnvironments(workspace, envs) {
  const added = [];
  if (!Array.isArray(envs)) return added;
  workspace.environments = workspace.environments || [];
  const haveNames = new Set(workspace.environments.map((e) => e.name));
  for (const env of envs) {
    if (env && env.name && Array.isArray(env.variables) && !haveNames.has(env.name)) {
      const next = { ...env, id: crypto.randomUUID() };
      workspace.environments.push(next);
      added.push(next);
      haveNames.add(env.name);
    }
  }
  return added;
}

// After importing environments, activate one if the workspace has no (valid) active environment —
// so env-scoped {{vars}} from the import resolve instead of staying "No Environment" / empty.
function autoActivateEnvironment(workspace, addedEnvs) {
  if (!addedEnvs || !addedEnvs.length) return;
  const activeValid =
    workspace.activeEnvironmentId &&
    workspace.environments.some((e) => e.id === workspace.activeEnvironmentId);
  if (!activeValid) workspace.activeEnvironmentId = addedEnvs[0].id;
}

// Orbittest-native variables file (our own format — no Postman). Used by Export/Import variables.
function isVariablesDoc(json) {
  return (
    Boolean(json) &&
    typeof json === "object" &&
    json.orbittest === "variables" &&
    Array.isArray(json.variables)
  );
}

function buildVariablesDoc({ kind, name, variables }) {
  const rows = redactSecretRows(variables || []) // secret values are stripped on export
    .filter((r) => r && r.key)
    .map((r) => ({
      key: r.key,
      value: r.value ?? "",
      enabled: r.enabled !== false,
      ...(r.secret ? { secret: true } : {})
    }));
  return {
    orbittest: "variables",
    version: 1,
    kind,
    ...(name ? { name } : {}),
    exportedAt: new Date().toISOString(),
    variables: rows
  };
}

// Merge an imported variables file back into the workspace. Returns a summary, or null if not ours.
function mergeVariablesDoc(workspace, json) {
  if (!isVariablesDoc(json)) return null;
  const rows = json.variables;
  if (json.kind === "globals") {
    mergeGlobals(workspace, rows);
    return { kind: "globals", count: rows.length };
  }
  if (json.kind === "environment") {
    const added = mergeEnvironments(workspace, [
      { name: json.name || "Imported environment", variables: rows }
    ]);
    autoActivateEnvironment(workspace, added);
    return { kind: "environment", name: json.name, count: rows.length };
  }
  if (json.kind === "collection") {
    // Merge into a collection of the same name when one exists (collections aren't otherwise keyed).
    const col = (workspace.collections || []).find((c) => c.name === json.name);
    if (!col) return { kind: "collection", name: json.name, count: 0, noTarget: true };
    col.variables = col.variables || [];
    const have = new Set(col.variables.map((r) => r.key));
    for (const r of rows)
      if (r && r.key && !have.has(r.key)) {
        col.variables.push({
          id: r.id || crypto.randomUUID(),
          key: r.key,
          value: r.value ?? "",
          enabled: r.enabled !== false,
          ...(r.secret ? { secret: true } : {})
        });
        have.add(r.key);
      }
    return { kind: "collection", name: json.name, count: rows.length };
  }
  return null;
}

async function importCollectionFromFile() {
  const result = await showOpenDialog({
    title: "Import collection",
    filters: [{ name: "JSON", extensions: ["json"] }],
    properties: ["openFile"]
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
  try {
    const json = JSON.parse(await fs.readFile(result.filePaths[0], "utf8"));
    if (isVariablesDoc(json)) {
      const workspace = await ensureWorkspace();
      const summary = mergeVariablesDoc(workspace, json);
      await writeWorkspace(workspace);
      return { ok: true, workspace, variables: summary };
    }
    const cols = collectionsFromJson(json);
    if (!cols)
      return {
        ok: false,
        error: "Unrecognized file format. Expected an Orbittest collection, workspace, or variables export."
      };
    const workspace = await ensureWorkspace();
    workspace.collections.push(...cols);
    mergeGlobals(workspace, json.globals);
    autoActivateEnvironment(workspace, mergeEnvironments(workspace, json.environments));
    await writeWorkspace(workspace);
    return { ok: true, workspace, count: cols.length };
  } catch (error) {
    return { ok: false, error: `Import failed: ${error.message}` };
  }
}

async function importCollectionFromUrl(url) {
  if (!/^https?:\/\//i.test(String(url || ""))) return { ok: false, error: "Enter a valid http(s) URL." };
  try {
    const res = await fetch(url);
    if (!res.ok) return { ok: false, error: `Fetch failed: HTTP ${res.status}` };
    const json = JSON.parse(await res.text());
    if (isVariablesDoc(json)) {
      const workspace = await ensureWorkspace();
      const summary = mergeVariablesDoc(workspace, json);
      await writeWorkspace(workspace);
      return { ok: true, workspace, variables: summary };
    }
    const cols = collectionsFromJson(json);
    const pmEnv = cols ? null : environmentFromPostman(json);
    if (!cols && !pmEnv)
      return { ok: false, error: "That URL did not return a Postman v2.1 or Orbittest collection." };
    const workspace = await ensureWorkspace();
    if (cols) workspace.collections.push(...cols);
    mergeGlobals(workspace, json.globals);
    const added = [
      ...mergeEnvironments(workspace, json.environments),
      ...mergeEnvironments(workspace, pmEnv ? [pmEnv] : [])
    ];
    autoActivateEnvironment(workspace, added);
    await writeWorkspace(workspace);
    return { ok: true, workspace, count: cols ? cols.length : 0 };
  } catch (error) {
    return { ok: false, error: `Import failed: ${error.message}` };
  }
}

async function importCollectionFromGit(opts) {
  const cloned = await git.cloneRepoJson(opts || {});
  if (!cloned.ok) return cloned;
  const collected = [];
  let sharedEnvs = null;
  let sharedGlobals = null;
  const postmanEnvs = [];
  for (const file of cloned.files) {
    const base = file.name.split("/").pop();
    // The Orbittest git export keeps shared variable scopes in these files — import them too so
    // referenced {{env/global vars}} resolve (not just collection-scoped ones).
    if (base === "environments.json" && Array.isArray(file.json)) sharedEnvs = file.json;
    else if (base === "globals.json" && Array.isArray(file.json)) sharedGlobals = file.json;
    else {
      // A Postman environment export (*.postman_environment.json) — convert + import its vars.
      const pmEnv = environmentFromPostman(file.json);
      if (pmEnv) {
        postmanEnvs.push(pmEnv);
        continue;
      }
      const cols = collectionsFromJson(file.json);
      if (cols) collected.push(...cols);
    }
  }
  if (!collected.length)
    return { ok: false, error: "No Postman/Orbittest collection files were found in that repository." };
  const workspace = await ensureWorkspace();
  workspace.collections.push(...collected);
  mergeGlobals(workspace, sharedGlobals);
  const addedEnvs = [
    ...mergeEnvironments(workspace, sharedEnvs),
    ...mergeEnvironments(workspace, postmanEnvs)
  ];
  autoActivateEnvironment(workspace, addedEnvs);
  await writeWorkspace(workspace);
  return { ok: true, workspace, count: collected.length };
}

async function exportWorkspaceToFile() {
  const result = await showSaveDialog({
    title: "Export workspace",
    defaultPath: path.join(app.getPath("documents"), "orbittest_client-export.json"),
    filters: [{ name: "JSON", extensions: ["json"] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    const workspace = await ensureWorkspace();
    const exportable = { ...workspace, history: [] };
    await fs.writeFile(result.filePath, JSON.stringify(exportable, null, 2));
    return { ok: true, path: result.filePath };
  } catch (error) {
    return { ok: false, error: `Export failed: ${error.message}` };
  }
}

// Export a single collection as an interoperable v2.1 collection document, so it imports
// cleanly back here or into other API tools.
async function exportCollectionToFile(collectionId) {
  const workspace = await ensureWorkspace();
  const collection = (workspace.collections || []).find((item) => item.id === collectionId);
  if (!collection) return { ok: false, error: "Collection not found." };
  const result = await showSaveDialog({
    title: "Export collection",
    defaultPath: path.join(app.getPath("documents"), `${safeFileName(collection.name)}.json`),
    filters: [{ name: "JSON", extensions: ["json"] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    await fs.writeFile(result.filePath, JSON.stringify(collectionToV21(collection), null, 2));
    return { ok: true, path: result.filePath };
  } catch (error) {
    return { ok: false, error: `Export failed: ${error.message}` };
  }
}

// Git-friendly export: a folder with one file per collection + shared env/globals,
// stably ordered and history-free, so it diffs and merges cleanly under version control.
async function exportWorkspaceGit() {
  const result = await showOpenDialog({
    title: "Choose a folder for the git-friendly export",
    defaultPath: app.getPath("documents"),
    properties: ["openDirectory", "createDirectory"]
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
  try {
    const workspace = await ensureWorkspace();
    const root = path.join(result.filePaths[0], "orbittest-workspace");
    for (const { path: rel, content } of buildGitTree(workspace)) {
      const target = path.join(root, rel);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content);
    }
    return { ok: true, path: root };
  } catch (error) {
    return { ok: false, error: `Export failed: ${error.message}` };
  }
}

// ---------- IPC ----------

ipcMain.handle("workspace:load", async () => ensureWorkspace());

ipcMain.handle("workspace:info", async () => {
  const config = await readConfig();
  return { file: currentWorkspaceFile, defaultFile: defaultWorkspaceFile, recent: config.recent || [] };
});

ipcMain.handle("workspace:openFile", async () => {
  const result = await showOpenDialog({
    title: "Open workspace",
    defaultPath: path.dirname(currentWorkspaceFile),
    filters: [{ name: "Orbittest_Client workspace", extensions: ["json"] }],
    properties: ["openFile"]
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
  return switchToWorkspaceFile(result.filePaths[0]);
});

ipcMain.handle("workspace:create", async () => {
  const result = await showSaveDialog({
    title: "Create new workspace",
    defaultPath: path.join(app.getPath("documents"), "orbittest_client-workspace.json"),
    filters: [{ name: "Orbittest_Client workspace", extensions: ["json"] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  // The save dialog confirms overwrites, so a fresh starter workspace is intended either way.
  currentWorkspaceFile = result.filePath;
  await fs.mkdir(path.dirname(result.filePath), { recursive: true });
  const starter = createStarterWorkspace(currentWorkspaceFile);
  await writeWorkspace(starter);
  const recent = await rememberWorkspace(result.filePath);
  return { ok: true, workspace: starter, file: result.filePath, recent };
});

ipcMain.handle("workspace:switch", async (_, file) =>
  switchToWorkspaceFile(file, { createIfMissing: file === defaultWorkspaceFile })
);

ipcMain.handle("workspace:save", async (_, incoming) => {
  const workspace = await ensureWorkspace();
  workspace.collections = incoming.collections || workspace.collections;
  workspace.environments = incoming.environments || workspace.environments;
  workspace.globals = incoming.globals || workspace.globals;
  workspace.pulsars = incoming.pulsars ?? workspace.pulsars ?? [];
  workspace.activeEnvironmentId = incoming.activeEnvironmentId ?? workspace.activeEnvironmentId;
  await writeWorkspace(workspace);
  return workspace;
});

ipcMain.handle("workspace:clearHistory", async (_, requestId) => {
  const workspace = await ensureWorkspace();
  workspace.history = requestId ? workspace.history.filter((item) => item.requestId !== requestId) : [];
  await writeWorkspace(workspace);
  return workspace;
});

// ---------- OAuth 2.0 ----------

// Run the Authorization Code flow: open a child window at the provider's authorize URL and
// intercept the redirect to capture the `code`, then exchange it for tokens (with PKCE + state).
async function runAuthorize(requestId, rawConfig, environment) {
  const resolve = (value) => resolveVariables(value, environment);
  const cfg = oauth.resolveConfig(rawConfig, resolve);
  if (!cfg.authUrl) return { ok: false, error: "Authorization URL is required." };
  if (!cfg.redirectUri) return { ok: false, error: "Redirect URI is required." };

  const state = oauth.createState();
  const pkce = cfg.usePkce === false ? null : oauth.createPkce();
  let authorizeUrl;
  try {
    authorizeUrl = oauth.buildAuthorizeUrl(cfg, { state, challenge: pkce && pkce.challenge });
  } catch {
    return { ok: false, error: "Authorization URL is not a valid URL." };
  }

  let authWindow = null;
  try {
    const code = await new Promise((resolveCode, rejectCode) => {
      authWindow = new BrowserWindow({
        parent: mainWindow,
        width: 520,
        height: 700,
        show: true,
        autoHideMenuBar: true,
        title: "Sign in",
        webPreferences: { nodeIntegration: false, contextIsolation: true, partition: "persist:oauth" }
      });

      // The configured callback URL, reduced to origin + path so we can match it exactly. A bare
      // startsWith() would also match a hostile URL that merely *begins* with the callback string
      // (e.g. https://cb.example.com.attacker.tld/...), so we compare the normalized form instead.
      let expectedCallback = null;
      try {
        const u = new URL(cfg.redirectUri);
        expectedCallback = u.origin + u.pathname;
      } catch {
        /* validated earlier; leave null */
      }

      // Catch the redirect to our callback URL before the window tries to load it.
      const handle = (event, navUrl) => {
        let candidate;
        try {
          const u = new URL(navUrl);
          candidate = u.origin + u.pathname;
        } catch {
          return;
        }
        if (!expectedCallback || candidate !== expectedCallback) return;
        event.preventDefault();
        try {
          const params = new URL(navUrl).searchParams;
          const err = params.get("error");
          if (err) rejectCode(new Error(params.get("error_description") || err));
          else if (params.get("state") !== state) rejectCode(new Error("State mismatch — request aborted."));
          else if (params.get("code")) resolveCode(params.get("code"));
          else rejectCode(new Error("Authorization response contained no code."));
        } catch (error) {
          rejectCode(error);
        }
        if (authWindow && !authWindow.isDestroyed()) authWindow.close();
      };

      authWindow.webContents.on("will-redirect", handle);
      authWindow.webContents.on("will-navigate", handle);
      authWindow.on("closed", () => rejectCode(new Error("Sign-in window was closed.")));
      authWindow.loadURL(authorizeUrl).catch(rejectCode);
    });
    const meta = await oauth.exchangeCode(requestId, rawConfig, code, pkce && pkce.verifier, resolve);
    return { ok: true, ...meta };
  } catch (error) {
    return { ok: false, error: error && error.message ? error.message : String(error) };
  } finally {
    if (authWindow && !authWindow.isDestroyed()) authWindow.close();
    restoreRendererFocus();
  }
}

ipcMain.handle("oauth:meta", (_, requestId) => oauth.metaFor(requestId));
ipcMain.handle("oauth:setSecret", (_, requestId, secret) => oauth.setSecret(requestId, secret));
ipcMain.handle("oauth:clearToken", (_, requestId) => oauth.clearToken(requestId));
ipcMain.handle("oauth:authorize", (_, requestId, config, environment) =>
  runAuthorize(requestId, config, environment)
);
ipcMain.handle("oauth:fetchToken", async (_, requestId, config, environment) => {
  try {
    const meta = await oauth.fetchClientCredentials(requestId, config, (value) =>
      resolveVariables(value, environment)
    );
    return { ok: true, ...meta };
  } catch (error) {
    return { ok: false, error: error && error.message ? error.message : String(error) };
  }
});

ipcMain.handle("api:send", async (_, sendId, request, environment) =>
  sendRequest(sendId, request, environment)
);

ipcMain.handle("api:cancel", async (_, sendId) => {
  inflightSends.get(sendId)?.abort();
});

ipcMain.handle("ghost:start", async (_, routes) => startGhostServer(routes));
ipcMain.handle("ghost:stop", async () => stopGhostServer());
ipcMain.handle("ghost:status", async () => getGhostState());
ipcMain.handle("ghost:openDashboard", async () => {
  const ghost = getGhostState();
  if (ghost.running && ghost.url) await shell.openExternal(`${ghost.url}/__orbit__`);
});

// ---------- Beacon (capturing proxy) ----------
// The proxy engine lives in ./lib/beacon.cjs; OS proxy handoff in ./lib/system-proxy.cjs.
// We remember whether WE turned the system proxy on so stop()/quit only restores our own change.
let beaconSystemProxyOn = false;

ipcMain.handle("beacon:start", async (_, options) => {
  const state = await beacon.start(options);
  if (!state.running) return state; // port bind failed — don't touch the OS
  let systemProxy_ = { ok: false, skipped: true };
  if (options?.useSystemProxy !== false) {
    systemProxy_ = await systemProxy.enable(state.port);
    beaconSystemProxyOn = systemProxy_.ok;
  }
  return { ...state, systemProxy: systemProxy_, systemProxyOn: beaconSystemProxyOn };
});

ipcMain.handle("beacon:stop", async () => {
  if (beaconSystemProxyOn) {
    await systemProxy.disable();
    beaconSystemProxyOn = false;
  }
  const state = await beacon.stop();
  return { ...state, systemProxyOn: false };
});

ipcMain.handle("beacon:status", async () => ({ ...beacon.getState(), systemProxyOn: beaconSystemProxyOn }));
ipcMain.handle("beacon:list", async (_, sinceSeq) => ({
  ...beacon.list(Number(sinceSeq) || 0),
  systemProxyOn: beaconSystemProxyOn
}));
ipcMain.handle("beacon:detail", async (_, id) => beacon.detail(String(id || "")));
ipcMain.handle("beacon:clear", async () => beacon.clear());
// Edit & Resend: send a (possibly edited) request through Beacon and capture the result.
ipcMain.handle("beacon:replay", async (_, request) => beacon.replay(request || {}));
// Breakpoints: intercept & edit live traffic.
ipcMain.handle("beacon:setBreakpoints", async (_, on) =>
  withBeaconExtras(beacon.setBreakpointsEnabled(Boolean(on)))
);
ipcMain.handle("beacon:setBreakpointRules", async (_, rules) =>
  withBeaconExtras(beacon.setBreakpointRules(rules))
);
ipcMain.handle("beacon:resolveBreakpoint", async (_, id, decision) =>
  beacon.resolveBreakpoint(String(id || ""), decision || {})
);
ipcMain.handle("beacon:pendingBreakpoints", async () => beacon.pendingList());
// Chaos Mode: probabilistic fault injection into proxied traffic.
ipcMain.handle("beacon:setChaos", async (_, on) => withBeaconExtras(beacon.setChaosEnabled(Boolean(on))));
ipcMain.handle("beacon:setChaosRules", async (_, rules) => {
  const nextState = withBeaconExtras(beacon.setChaosRules(rules));
  // Persist rule DEFINITIONS only (per-machine config, same file as window bounds/recent
  // workspaces) — the enabled flag is deliberately never persisted, see beacon.cjs.
  const config = await readConfig();
  config.beaconChaosRules = nextState.chaos.rules;
  await writeConfig(config);
  return nextState;
});
// Push paused-exchange events to the renderer so the breakpoint editor can open.
beacon.setEmitter((channel, payload) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
});
// Live setters return the full UI-facing state (engine state + proxy/session info) so the
// renderer can replace its state object without losing the countdown / system-proxy fields.
const withBeaconExtras = (state) => ({ ...state, systemProxyOn: beaconSystemProxyOn });
ipcMain.handle("beacon:setDecrypt", async (_, on) => withBeaconExtras(await beacon.setDecrypt(Boolean(on))));
ipcMain.handle("beacon:setVerifyUpstream", async (_, on) =>
  withBeaconExtras(beacon.setVerifyUpstream(Boolean(on)))
);
ipcMain.handle("beacon:setBodyCap", async (_, bytes) => withBeaconExtras(beacon.setBodyCap(bytes)));
ipcMain.handle("beacon:setDecryptHosts", async (_, list) => withBeaconExtras(beacon.setDecryptHosts(list)));

// Beacon CA — decryption trust anchor. The renderer only ever sees public status / the public
// cert; the private key never crosses the bridge.
ipcMain.handle("beacon:caStatus", async () => beaconCa.status());
ipcMain.handle("beacon:caInstall", async () => beaconCa.install());
ipcMain.handle("beacon:caRemove", async () => beaconCa.clear());
ipcMain.handle("beacon:exportHar", async () => {
  const har = beacon.toHar();
  if (!har.log.entries.length) {
    return { ok: false, error: "No HTTP or decrypted-HTTPS traffic has been captured to export yet." };
  }
  const result = await showSaveDialog({
    title: "Export captured traffic (HAR)",
    defaultPath: path.join(app.getPath("documents"), `beacon-capture-${Date.now()}.har`),
    filters: [{ name: "HTTP Archive", extensions: ["har", "json"] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    await fs.writeFile(result.filePath, JSON.stringify(har, null, 2), "utf8");
    return { ok: true, path: result.filePath, count: har.log.entries.length };
  } catch (error) {
    return { ok: false, error: `Could not export HAR: ${error.message}` };
  }
});

// Session persistence: save the current capture (redacted by default), open/load a saved one.
ipcMain.handle("beacon:saveSession", async (_, redact) => {
  const session = beacon.exportSession(redact !== false);
  if (!session.count) return { ok: false, error: "There is no captured traffic to save yet." };
  const result = await showSaveDialog({
    title: "Save Beacon session",
    defaultPath: path.join(app.getPath("documents"), `beacon-session-${Date.now()}.json`),
    filters: [{ name: "Beacon session", extensions: ["json"] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    await fs.writeFile(result.filePath, JSON.stringify(session, null, 2), "utf8");
    return { ok: true, path: result.filePath, count: session.count, redacted: session.redacted };
  } catch (error) {
    return { ok: false, error: `Could not save the session: ${error.message}` };
  }
});

ipcMain.handle("beacon:openSession", async () => {
  const result = await showOpenDialog({
    title: "Open Beacon session",
    properties: ["openFile"],
    filters: [{ name: "Beacon session", extensions: ["json"] }]
  });
  if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
  try {
    const raw = await fs.readFile(result.filePaths[0], "utf8");
    const session = JSON.parse(raw);
    if (!session || !Array.isArray(session.entries))
      return { ok: false, error: "Not a valid Beacon session file." };
    return { ok: true, session };
  } catch (error) {
    return { ok: false, error: `Could not open the session: ${error.message}` };
  }
});

ipcMain.handle("beacon:loadSession", async (_, session) => beacon.loadSession(session || {}));

ipcMain.handle("beacon:caExport", async () => {
  if (!beaconCa.exists()) return { ok: false, error: "No Beacon certificate has been generated yet." };
  const result = await showSaveDialog({
    title: "Export Beacon CA certificate",
    defaultPath: path.join(app.getPath("documents"), "orbittest-beacon-ca.crt"),
    filters: [{ name: "Certificate", extensions: ["crt", "pem"] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    await fs.writeFile(result.filePath, beaconCa.getCertPem(), "utf8");
    return { ok: true, path: result.filePath };
  } catch (error) {
    return { ok: false, error: `Could not export certificate: ${error.message}` };
  }
});

// ---------- Surge (local load/stress testing) ----------
// The engine lives in ./lib/surge.cjs (one run at a time, app-wide). This handler resolves the
// target request ONCE — URL/headers/auth/OAuth — before handing off; the engine itself re-resolves
// the (already-flattened) template per fire but never touches OAuth or the workspace.
function surgeCaps() {
  return { ...surge.LIMITS };
}

ipcMain.handle("surge:start", async (_, config) => {
  const workspace = await ensureWorkspace();
  const collection = (workspace.collections || []).find((c) => c.id === config?.collectionId);
  const request = collection?.requests?.find((r) => r.id === config?.requestId);
  if (!request) return { ok: false, error: "Request not found. Save the request in a collection first." };
  const environment = config?.environmentId
    ? (workspace.environments || []).find((e) => e.id === config.environmentId) || null
    : (workspace.environments || []).find((e) => e.id === workspace.activeEnvironmentId) || null;

  let fireRequest = request;
  let warning;
  if (request.auth?.type === "oauth2") {
    // Resolve the OAuth token ONCE, here, and flatten it into a plain apikey-style auth so
    // electron/lib/surge.cjs's fire loop never needs to know OAuth exists — no per-VU refresh,
    // no refresh storm, by construction rather than special-casing.
    const cfg = request.auth.oauth2 || {};
    const token = await oauth.ensureToken(request.id, cfg, (v) => resolveVariables(v, environment));
    if (!token.ok) return { ok: false, error: `OAuth: ${token.error}` };
    const prefix = (cfg.headerPrefix || token.tokenType || "Bearer").trim();
    fireRequest = {
      ...request,
      auth:
        cfg.addTo === "query"
          ? { type: "apikey", addTo: "query", key: "access_token", value: token.accessToken }
          : { type: "apikey", addTo: "header", key: "Authorization", value: `${prefix} ${token.accessToken}` }
    };
    const durationSec = Number(config?.durationSec) || 0;
    if (token.expiresAt && durationSec && token.expiresAt < Date.now() + durationSec * 1000) {
      warning =
        "This request's OAuth token expires before the run finishes — Surge doesn't refresh tokens mid-run, so later requests may fail with 401.";
    }
  }

  let testUrl;
  try {
    testUrl = buildUrl(fireRequest, environment);
  } catch {
    return {
      ok: false,
      error: `Invalid URL: "${resolveVariables(request.url, environment) || request.url}"`
    };
  }

  // Multipart bodies are built ONCE, here — file reads and text-field variable resolution happen a
  // single time regardless of VU count or run length, not per fire. This is safe to replay
  // concurrently: FormData/Blob parts are immutable and re-readable (unlike a single-use stream),
  // so electron/lib/surge.cjs's fire loop just reuses the same FormData for every VU/request. The
  // trade-off (documented, not a bug): unlike JSON/text bodies, dynamic values in multipart text
  // fields (e.g. {{$randomUUID}}) resolve once for the whole run rather than re-rolling per request.
  let multipartBody;
  if (fireRequest.bodyType === "multipart") {
    try {
      multipartBody = await buildMultipart(fireRequest, environment);
    } catch (error) {
      return {
        ok: false,
        error: `Multipart body: ${error && error.message ? error.message : String(error)}`
      };
    }
  }

  const insecure = request.settings?.insecureTLS === true || appSettings.sslVerify === false;
  const cert = (appSettings.clientCerts || []).find((c) => hostMatches(testUrl.hostname, c.host));

  const result = await surge.start({
    config,
    caps: surgeCaps(),
    request: fireRequest,
    environment,
    multipartBody,
    dispatcherOpts: {
      proxyUrl: appSettings.proxyUrl,
      insecure,
      certPath: cert?.certPath,
      keyPath: cert?.keyPath,
      passphrase: cert?.passphrase
    },
    requestMeta: { id: request.id, name: request.name, method: request.method, url: testUrl.toString() }
  });
  return warning ? { ...result, warning } : result;
});
ipcMain.handle("surge:stop", async () => surge.stop());
ipcMain.handle("surge:status", async () => surge.status());
ipcMain.handle("surge:history", async (_, limit) => surge.history(limit));
ipcMain.handle("surge:clearHistory", async () => surge.clearHistory());
ipcMain.handle("surge:caps", async () => surgeCaps());

// ---------- .otc report files (share a Surge run with someone else) ----------
// These three deliberately move only BYTES and already-validated records: the sole place a `.otc`
// file is understood is src/lib/surge-report.ts in the renderer, so there is one parser to keep
// correct and one set of error messages, and this process never has to trust file contents.
const SURGE_REPORT_FILTERS = {
  otc: { name: "Orbittest report", extensions: ["otc"] },
  html: { name: "HTML report", extensions: ["html"] },
  json: { name: "JSON report", extensions: ["json"] }
};

ipcMain.handle("surge:exportReport", async (_, { fileName, content, format }) => {
  const safeName = path.basename(String(fileName || "surge-report.otc"));
  const filter = SURGE_REPORT_FILTERS[format] || SURGE_REPORT_FILTERS.otc;
  const result = await showSaveDialog({
    title: "Export Surge report",
    defaultPath: path.join(app.getPath("documents"), safeName),
    filters: [filter, { name: "All Files", extensions: ["*"] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    await fs.writeFile(result.filePath, String(content ?? ""), "utf8");
    return { ok: true, path: result.filePath };
  } catch (error) {
    return { ok: false, error: `Could not save the report: ${error.message}` };
  }
});

ipcMain.handle("surge:pickReport", async () => {
  const result = await showOpenDialog({
    title: "Import Surge report",
    properties: ["openFile"],
    filters: [
      { name: "Orbittest report", extensions: ["otc"] },
      { name: "All Files", extensions: ["*"] }
    ]
  });
  if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
  try {
    const file = result.filePaths[0];
    return { ok: true, path: file, fileName: path.basename(file), content: await fs.readFile(file, "utf8") };
  } catch (error) {
    return { ok: false, error: `Could not read that file: ${error.message}` };
  }
});

ipcMain.handle("surge:importRuns", async (_, { runs, source }) => surge.importRuns(runs, source));
surge.setEmitter((channel, payload) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
});

// ---------- Pulsar (scheduled monitors) ----------
// Scheduling runs in the renderer (Tier 1: while the app is open); the main process owns the
// run-result store and native notifications. Definitions persist via the workspace (pulsars[]).
ipcMain.handle("pulsar:append", async (_, pulsarId, run) =>
  pulsarStore.append(String(pulsarId || ""), run || {})
);
ipcMain.handle("pulsar:history", async (_, pulsarId, limit) =>
  pulsarStore.history(String(pulsarId || ""), limit)
);
ipcMain.handle("pulsar:clear", async (_, pulsarId) => pulsarStore.clear(String(pulsarId || "")));
ipcMain.handle("pulsar:notify", async (_, payload) => {
  try {
    if (Notification && Notification.isSupported()) {
      const note = new Notification({
        title: String(payload?.title || "Pulsar"),
        body: String(payload?.body || ""),
        icon: nativeImage.createFromPath(iconPath)
      });
      const pulsarId = payload && payload.pulsarId ? String(payload.pulsarId) : "";
      // Clicking the notification brings the app forward and jumps to the failing monitor.
      note.on("click", () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        if (pulsarId) mainWindow.webContents.send("pulsar:focus", pulsarId);
      });
      note.show();
    }
  } catch {
    /* notifications are best-effort */
  }
  return { ok: true };
});
// Outbound alert webhook (Slack-compatible: posts {text}). Best-effort, short timeout.
ipcMain.handle("pulsar:webhook", async (_, url, text) => {
  const target = String(url || "");
  if (!/^https?:\/\//i.test(target)) return { ok: false, error: "Invalid webhook URL" };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const res = await fetch(target, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: String(text || "") }),
      signal: controller.signal
    }).finally(() => clearTimeout(timer));
    return { ok: res.ok, status: res.status };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle("io:exportWorkspace", async () => exportWorkspaceToFile());
ipcMain.handle("io:exportCollection", async (_, collectionId) => exportCollectionToFile(collectionId));
ipcMain.handle("io:exportGit", async () => exportWorkspaceGit());
ipcMain.handle("io:exportVariables", async (_, payload) => {
  const kind = payload && payload.kind;
  if (!["globals", "environment", "collection"].includes(kind))
    return { ok: false, error: "Unknown variable scope." };
  const doc = buildVariablesDoc(payload);
  const slug =
    String(payload.name || kind)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || kind;
  const result = await showSaveDialog({
    title: "Export variables",
    defaultPath: path.join(app.getPath("documents"), `orbittest-${slug}-variables.json`),
    filters: [{ name: "JSON", extensions: ["json"] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    await fs.writeFile(result.filePath, JSON.stringify(doc, null, 2));
    return { ok: true, path: result.filePath, count: doc.variables.length };
  } catch (error) {
    return { ok: false, error: `Export failed: ${error.message}` };
  }
});

ipcMain.handle("io:importCollection", async () => importCollectionFromFile());
ipcMain.handle("io:importCollectionUrl", async (_, url) => importCollectionFromUrl(url));
ipcMain.handle("io:importCollectionGit", async (_, opts) => importCollectionFromGit(opts));

// Git / GitHub sync. status/commitAndPush snapshot the live workspace into the managed repo;
// the PAT is held only in git.cjs's encrypted store and never crosses to the renderer.
ipcMain.handle("git:status", async (_, config) => git.status(await ensureWorkspace(), config || {}));
ipcMain.handle("git:stage", async (_, config, paths) =>
  git.stage(await ensureWorkspace(), config || {}, paths)
);
ipcMain.handle("git:unstage", async (_, config, paths) =>
  git.unstage(await ensureWorkspace(), config || {}, paths)
);
ipcMain.handle("git:stageAll", async (_, config) => git.stageAll(await ensureWorkspace(), config || {}));
ipcMain.handle("git:unstageAll", async (_, config) => git.unstageAll(await ensureWorkspace(), config || {}));
ipcMain.handle("git:commit", async (_, config) => git.commit(await ensureWorkspace(), config || {}));
ipcMain.handle("git:push", async (_, config) => git.push(config || {}));
ipcMain.handle("git:history", async (_, config) => git.history(config || {}));
ipcMain.handle("git:diffFile", async (_, config, filepath) =>
  git.diffFile(await ensureWorkspace(), config || {}, filepath)
);
ipcMain.handle("git:commitAndPush", async (_, config) =>
  git.commitAndPush(await ensureWorkspace(), config || {})
);
ipcMain.handle("git:commitAndPushCollection", async (_, config, collectionId, includeShared) =>
  git.commitAndPushCollection(await ensureWorkspace(), config || {}, collectionId, includeShared)
);
ipcMain.handle("git:setToken", async (_, token) => git.setToken(token));
ipcMain.handle("git:clearToken", async () => git.clearToken());
ipcMain.handle("git:hasToken", async () => git.hasToken());

// Data-driven runs: pick a CSV/JSON dataset (returns its text for parsing in the renderer),
// and re-read it by path at run time so edits to the file are always picked up live.
ipcMain.handle("io:pickDataFile", async () => {
  const result = await showOpenDialog({
    title: "Choose a data file",
    filters: [{ name: "Data files", extensions: ["csv", "json"] }],
    properties: ["openFile"]
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
  try {
    const file = result.filePaths[0];
    const content = await fs.readFile(file, "utf8");
    return { ok: true, path: file, fileName: path.basename(file), content };
  } catch (error) {
    return { ok: false, error: `Could not read file: ${error.message}` };
  }
});
ipcMain.handle("io:readDataFile", async (_, file) => {
  try {
    return { ok: true, content: await fs.readFile(file, "utf8") };
  } catch (error) {
    return { ok: false, error: `Could not read file: ${error.message}` };
  }
});

// Write an HTML run report to a temp file and open it in the default browser.
ipcMain.handle("io:openReport", async (_, html) => {
  try {
    const file = path.join(app.getPath("temp"), `orbit-run-report-${Date.now()}.html`);
    await fs.writeFile(file, String(html), "utf8");
    await shell.openPath(file);
    return { ok: true, path: file };
  } catch (error) {
    return { ok: false, error: `Could not open report: ${error.message}` };
  }
});

// Save report content (html or json) to a user-chosen location.
ipcMain.handle("io:saveReport", async (_, { format, content }) => {
  const ext = format === "json" ? "json" : "html";
  const result = await showSaveDialog({
    title: "Save run report",
    defaultPath: path.join(app.getPath("documents"), `orbit-run-report.${ext}`),
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    await fs.writeFile(result.filePath, String(content), "utf8");
    return { ok: true, path: result.filePath };
  } catch (error) {
    return { ok: false, error: `Save failed: ${error.message}` };
  }
});

// Save a response body (any content type — JSON, HTML, or a binary file such as a PDF/image from
// a multipart download) to a user-chosen location via the native Save dialog.
ipcMain.handle("io:saveResponseFile", async (_, { fileName, content, encoding }) => {
  const safeName = path.basename(String(fileName || "response.bin"));
  const ext = path.extname(safeName).replace(/^\./, "");
  const result = await showSaveDialog({
    title: "Save response",
    defaultPath: path.join(app.getPath("downloads"), safeName),
    filters: ext
      ? [
          { name: `${ext.toUpperCase()} File`, extensions: [ext] },
          { name: "All Files", extensions: ["*"] }
        ]
      : [{ name: "All Files", extensions: ["*"] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    await fs.writeFile(result.filePath, String(content ?? ""), encoding === "base64" ? "base64" : "utf8");
    return { ok: true, path: result.filePath };
  } catch (error) {
    return { ok: false, error: `Save failed: ${error.message}` };
  }
});

ipcMain.handle("settings:get", async () => appSettings);
ipcMain.handle("settings:set", async (_, next) => saveSettings(next));

// Recolor the native window-controls overlay (min/max/close) to match the active theme.
// Only Windows/Linux draw this overlay; macOS uses native traffic lights, so skip it there.
ipcMain.handle("window:setTitleBarOverlay", (_, overlay) => {
  if (process.platform === "darwin" || !mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.setTitleBarOverlay({
      color: overlay.color,
      symbolColor: overlay.symbolColor,
      height: 36
    });
  } catch {
    /* overlay unsupported on this platform/build — ignore */
  }
});
ipcMain.handle("app:info", async () => ({
  name: app.getName(),
  version: app.getVersion(),
  platform: `${process.platform} ${process.arch}`,
  workspaceFile: currentWorkspaceFile
}));
ipcMain.handle("app:openWorkspaceFolder", async () => {
  await shell.openPath(path.dirname(currentWorkspaceFile));
});
// Small base64 logo (downscaled) for embedding in self-contained exports like run reports.
let logoDataUri = null;
ipcMain.handle("app:logo", () => {
  if (logoDataUri === null) {
    try {
      logoDataUri = nativeImage.createFromPath(iconPath).resize({ width: 72, height: 72 }).toDataURL();
    } catch {
      logoDataUri = "";
    }
  }
  return logoDataUri;
});
// ---------- performance (Task-Manager-style live metrics) ----------
// Human label for Chromium's process `type` values (Browser/Tab/GPU/Utility/…).
function perfProcessLabel(metric) {
  if (metric.name) return metric.name; // utility processes carry a descriptive name
  const t = String(metric.type || "Unknown");
  return t.charAt(0).toUpperCase() + t.slice(1);
}
// Combined "all processes" snapshot of the app's own resource use, plus host system info
// and a per-process breakdown.
ipcMain.handle("perf:metrics", () => {
  const os = require("node:os");
  const metrics = app.getAppMetrics();
  // percentCPUUsage is a percentage out of 100 (can exceed 100 across cores); workingSetSize is KB.
  const processes = metrics.map((m) => ({
    pid: m.pid,
    type: m.type,
    label: perfProcessLabel(m),
    cpu: m.cpu ? m.cpu.percentCPUUsage : 0,
    memoryMB: m.memory ? m.memory.workingSetSize / 1024 : 0
  }));
  const cpus = os.cpus();
  return {
    ts: Date.now(),
    cpu: processes.reduce((sum, p) => sum + p.cpu, 0),
    memoryMB: processes.reduce((sum, p) => sum + p.memoryMB, 0),
    processCount: processes.length,
    processes,
    system: {
      cpuModel: cpus[0] ? cpus[0].model.trim() : "Unknown CPU",
      cpuCores: cpus.length,
      cpuSpeedGhz: cpus[0] ? cpus[0].speed / 1000 : 0,
      totalMemMB: os.totalmem() / (1024 * 1024),
      freeMemMB: os.freemem() / (1024 * 1024),
      // process.uptime() is the main process's lifetime — i.e. how long the app has run.
      appUptimeMs: process.uptime() * 1000
    }
  };
});
// TCP-connect latency to a host (a privilege-free stand-in for ICMP ping). Accepts
// "host", "host:port", or a URL; defaults to port 443.
ipcMain.handle("perf:ping", (_e, target) => {
  const net = require("node:net");
  let raw = String(target || "").trim();
  try {
    if (/^[a-z]+:\/\//i.test(raw)) raw = new URL(raw).host; // strip scheme/path if a URL was given
  } catch {
    /* not a URL — treat as host[:port] */
  }
  // host, host:port, [IPv6] or [IPv6]:port; a bare IPv6 address has no port and matches neither.
  const m = raw.match(/^\[([^\]]+)\](?::(\d+))?$/) || raw.match(/^([^:]+)(?::(\d+))?$/);
  const host = m ? m[1] : raw;
  const port = m && m[2] ? Number(m[2]) : 443;
  if (!host) return Promise.resolve({ ok: false, error: "No host" });
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const start = process.hrtime.bigint();
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(3000);
    socket.once("connect", () =>
      finish({ ok: true, latencyMs: Number(process.hrtime.bigint() - start) / 1e6 })
    );
    socket.once("timeout", () => finish({ ok: false, error: "Timed out" }));
    socket.once("error", (err) => finish({ ok: false, error: err.message }));
    socket.connect(port, host);
  });
});
ipcMain.handle("app:pickFile", async (_, title) => {
  const result = await showOpenDialog({
    title: title || "Choose a file",
    properties: ["openFile"]
  });
  return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
});

// window.confirm()/alert() in the renderer show a native dialog Electron manages internally —
// unlike showOpenDialog/showSaveDialog above, there's no wrapper the app calls through, so every
// renderer call site that uses window.confirm() (see src/lib/confirm.ts) invokes this afterward.
// Without it, the window can be left keyboard/mouse-dead, same root cause restoreRendererFocus()
// exists to fix for the dialog wrappers.
ipcMain.handle("app:refocus", () => {
  restoreRendererFocus();
  return { ok: true };
});

// ---------- integrated terminal (PTY sessions) ----------
ipcMain.handle("terminal:shells", () => terminal.shells());
ipcMain.handle("terminal:create", (_e, options) => terminal.create(options));
ipcMain.handle("terminal:resize", (_e, id, cols, rows) => terminal.resize(id, cols, rows));
ipcMain.handle("terminal:kill", (_e, id) => terminal.kill(id));
ipcMain.handle("terminal:buffer", (_e, id) => terminal.buffer(id));
ipcMain.handle("terminal:list", () => terminal.list());
// Keystrokes are fire-and-forget send() — lower latency than invoke on the input hot path.
ipcMain.on("terminal:input", (_e, id, data) => terminal.write(id, data));

ipcMain.handle("updates:check", () => checkForUpdates(app, isDev));
ipcMain.handle("updates:install", () => {
  quitAndInstall();
});

app.whenReady().then(async () => {
  // Makes Windows group the app under its own identity and take its taskbar icon and name from the
  // installer's Start-menu shortcut, which carries this ID (build.appId in package.json).
  // Development runs use a separate ID: they run the stock electron.exe, and any shortcut made for
  // them would otherwise share the installed app's ID and replace its icon with Electron's.
  if (process.platform === "win32") {
    app.setAppUserModelId(app.isPackaged ? "com.orbittest.client" : "com.orbittest.client.dev");
  }
  oauth.configure({ storePath: path.join(app.getPath("userData"), "orbit-oauth.dat"), safeStorage });
  git.configure({
    storePath: path.join(app.getPath("userData"), "orbit-git.dat"),
    repoDir: path.join(app.getPath("userData"), "git-repo"),
    safeStorage
  });
  // Beacon's OS-proxy backup. Restore any snapshot left by a previous run that crashed while the
  // system proxy was pointed at our (now-dead) port, so the user is never stuck without internet.
  systemProxy.configure({ backupPath: path.join(app.getPath("userData"), "orbit-beacon-proxy.json") });
  await systemProxy.restoreStaleOnStartup().catch(() => {});
  // Beacon's HTTPS-decryption CA — the private key is stored OS-encrypted, never shipped.
  beaconCa.configure({ storePath: path.join(app.getPath("userData"), "orbit-beacon-ca.dat"), safeStorage });
  // Chaos Mode rule DEFINITIONS persist across restarts (per-machine testing config, same
  // orbit-config.json file as window bounds/recent workspaces); the enabled flag never does —
  // Chaos always starts off after a relaunch (see beacon.cjs's chaosEnabled comment).
  const persistedBeaconConfig = await readConfig();
  if (Array.isArray(persistedBeaconConfig.beaconChaosRules))
    beacon.setChaosRules(persistedBeaconConfig.beaconChaosRules);
  // Pulsar monitor run-results store (NDJSON, one file per monitor, outside the workspace).
  pulsarStore.configure({ dir: path.join(app.getPath("userData"), "pulsar") });
  // Surge load-test run-history store (NDJSON, one record per completed run, outside the workspace).
  surge.configure({ dir: path.join(app.getPath("userData"), "surge") });
  // Integrated terminal: sessions open in the workspace folder so CLI tools (orbittest,
  // claude, git) operate on the user's collections right away.
  terminal.configure({
    send: (channel, payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
    },
    defaultCwd: () => path.dirname(currentWorkspaceFile)
  });
  await restoreLastWorkspace();
  await loadSettings();
  const windowState = await loadWindowState();
  createWindow(windowState);
  initAutoUpdater(app, () => mainWindow, isDev);
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
// Clean teardown on quit. If Beacon pointed the OS at our proxy, restore the user's settings
// before exiting; the startup restore (restoreStaleOnStartup) is the guaranteed fallback if this
// is interrupted. We defer the quit once to let the async restore complete.
let teardownDone = false;
app.on("before-quit", (event) => {
  void stopGhostServer();
  void beacon.stop();
  void surge.stop();
  terminal.disposeAll();
  if (beaconSystemProxyOn && !teardownDone) {
    event.preventDefault();
    teardownDone = true;
    systemProxy
      .disable()
      .catch(() => {})
      .finally(() => {
        beaconSystemProxyOn = false;
        app.quit();
      });
  }
});
