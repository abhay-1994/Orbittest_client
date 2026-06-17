const { app, BrowserWindow, ipcMain, shell, dialog, screen, nativeImage, safeStorage } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");

const fsSync = require("node:fs");
const { initAutoUpdater, checkForUpdates, quitAndInstall } = require("./updater.cjs");
const { resolveVariables, buildUrl, headersFromRows, applyAuth, buildBody } = require("./lib/request-build.cjs");
const { maskSecrets, scanSecrets } = require("./lib/secrets.cjs");
const { inferSchema, diffSchemas } = require("./lib/schema.cjs");
const { startGhostServer, stopGhostServer, getGhostState } = require("./lib/ghost.cjs");
const { looksLikeWorkspace, migrateRequest, migrateWorkspace, createStarterWorkspace } = require("./lib/workspace-schema.cjs");
const { importPostmanCollection, stableStringify, safeFileName } = require("./lib/import-export.cjs");
const license = require("./lib/license.cjs");
const oauth = require("./lib/oauth.cjs");

const isDev = process.env.ORBIT_DEV_SERVER === "1";

// Licensing is only enforced once the engine is wired up at app start (see app.whenReady).
// Leaving this false in non-app contexts (e.g. the backend smoke test) keeps those paths open.
let licenseReady = false;
function licenseAllows(capability) {
  return !licenseReady || license.can(capability);
}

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
  accent: "emerald"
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
  const dispatcher = proxy
    ? new ProxyAgent(hasConnect ? { uri: proxy, requestTls: connect } : { uri: proxy })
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
  if (saved && ["x", "y", "width", "height"].every((key) => Number.isFinite(saved[key])) && isVisibleOnSomeDisplay(saved)) {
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
      sandbox: false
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

  // Headless visual check: ORBIT_SCREENSHOT=<file.png> captures the window and exits.
  // ORBIT_AUTOPLAY=1 clicks Send first; ORBIT_CLICK=<selector> clicks any element (retries until it exists).
  if (process.env.ORBIT_SCREENSHOT) {
    mainWindow.webContents.on("console-message", (_e, _level, message) => console.log("[renderer]", message));
    mainWindow.webContents.once("did-finish-load", async () => {
      const run = (script) => mainWindow.webContents.executeJavaScript(script).catch((e) => `exec error: ${e}`);
      const clickSelector = process.env.ORBIT_CLICK || (process.env.ORBIT_AUTOPLAY ? ".send-btn" : "");
      if (clickSelector) {
        for (let attempt = 0; attempt < 20; attempt++) {
          const hit = await run(`(() => { const el = document.querySelector(${JSON.stringify(clickSelector)}); el?.click(); return !!el; })()`);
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
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  if (isDev) {
    mainWindow.loadURL("http://127.0.0.1:5173");
  } else {
    mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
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

async function saveSettings(next) {
  appSettings = { ...DEFAULT_SETTINGS, ...appSettings, ...(next || {}) };
  // Connection-affecting settings changed — drop cached dispatchers so the next send rebuilds.
  dispatcherCache.clear();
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
      return { ok: false, error: "Not an Orbittest_Client workspace file — expected a JSON object with a \"collections\" array." };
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
  if (error?.name === "TimeoutError" || code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT") {
    return `Request timed out after ${REQUEST_TIMEOUT_MS / 1000}s.`;
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return `Could not resolve host${cause?.hostname ? ` "${cause.hostname}"` : ""}. Check the URL and your connection.`;
  if (code === "ECONNREFUSED") return "Connection refused. Is the server running?";
  if (code === "ECONNRESET") return "Connection was reset by the server.";
  if (code === "CERT_HAS_EXPIRED" || code === "DEPTH_ZERO_SELF_SIGNED_CERT" || code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" || /CERT|SSL/i.test(code)) {
    return `TLS certificate problem (${code}). To test anyway, enable "Skip TLS verification" in the request's Settings tab.`;
  }
  return cause?.message || error?.message || "Request failed.";
}

async function recordHistory(item) {
  const workspace = await ensureWorkspace();
  const previous = workspace.history.find((entry) => entry.requestId === item.requestId && entry.schema && !entry.error);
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
  const effectiveTimeout = perRequestTimeout > 0 ? perRequestTimeout : Number(appSettings.requestTimeoutMs) || 0;
  const followRedirects = request.settings?.followRedirects !== false;
  const timer = effectiveTimeout > 0 ? setTimeout(() => controller.abort(new Error("timeout")), effectiveTimeout) : null;

  let url;
  try {
    url = buildUrl(request, environment);
  } catch {
    clearTimeout(timer);
    inflightSends.delete(sendId);
    return { ok: false, error: `Invalid URL: "${resolveVariables(request.url, environment) || request.url}"` };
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
      return { ok: false, error: `Multipart body: ${error && error.message ? error.message : String(error)}` };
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
    const maxBytes = Number(appSettings.maxResponseSizeMb) > 0 ? Number(appSettings.maxResponseSizeMb) * 1024 * 1024 : Infinity;
    const truncated = buffer.length > maxBytes;
    const text = (truncated ? buffer.subarray(0, maxBytes) : buffer).toString("utf8");
    const durationMs = Date.now() - startedAt;
    const cookies =
      appSettings.disableCookies || typeof response.headers.getSetCookie !== "function" ? [] : response.headers.getSetCookie();

    // Response format detection: "auto" parses JSON-looking bodies; "json" always attempts a parse.
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    const shouldParse = appSettings.responseFormat === "json" || contentType.includes("json") || /^\s*[[{]/.test(text);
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
      truncated,
      schema: typeof parsedBody === "object" && parsedBody !== null ? inferSchema(parsedBody) : null,
      secretFindings: scanSecrets({ headers, body: text }),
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

async function importCollectionFromFile() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Import collection",
    filters: [{ name: "JSON", extensions: ["json"] }],
    properties: ["openFile"]
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
  try {
    const raw = await fs.readFile(result.filePaths[0], "utf8");
    const json = JSON.parse(raw);
    let collection;
    if (json.info && json.item) {
      collection = importPostmanCollection(json);
    } else if (json.requests && Array.isArray(json.requests)) {
      collection = { id: crypto.randomUUID(), name: json.name || "Imported collection", requests: json.requests.map(migrateRequest) };
    } else if (json.collections) {
      // Full Orbittest_Client workspace export: merge all collections.
      const workspace = await ensureWorkspace();
      for (const col of json.collections) {
        workspace.collections.push({ ...col, id: crypto.randomUUID(), requests: (col.requests || []).map(migrateRequest) });
      }
      await writeWorkspace(workspace);
      return { ok: true, workspace };
    } else {
      return { ok: false, error: "Unrecognized file format. Expected a Postman v2.1 collection or an Orbittest_Client export." };
    }
    const workspace = await ensureWorkspace();
    workspace.collections.push(collection);
    await writeWorkspace(workspace);
    return { ok: true, workspace };
  } catch (error) {
    return { ok: false, error: `Import failed: ${error.message}` };
  }
}

async function exportWorkspaceToFile() {
  const result = await dialog.showSaveDialog(mainWindow, {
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

// Git-friendly export: a folder with one file per collection + shared env/globals,
// stably ordered and history-free, so it diffs and merges cleanly under version control.
async function exportWorkspaceGit() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose a folder for the git-friendly export",
    defaultPath: app.getPath("documents"),
    properties: ["openDirectory", "createDirectory"]
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
  try {
    const workspace = await ensureWorkspace();
    const root = path.join(result.filePaths[0], "orbittest-workspace");
    const collectionsDir = path.join(root, "collections");
    await fs.mkdir(collectionsDir, { recursive: true });

    const usedNames = new Map();
    const index = [];
    for (const collection of workspace.collections) {
      let file = `${safeFileName(collection.name)}.json`;
      const count = usedNames.get(file) || 0;
      usedNames.set(file, count + 1);
      if (count) file = file.replace(/\.json$/, `-${count + 1}.json`);
      index.push({ name: collection.name, file: `collections/${file}` });
      await fs.writeFile(path.join(collectionsDir, file), stableStringify(collection));
    }

    await fs.writeFile(path.join(root, "environments.json"), stableStringify(workspace.environments || []));
    await fs.writeFile(path.join(root, "globals.json"), stableStringify(workspace.globals || []));
    await fs.writeFile(
      path.join(root, "orbittest.json"),
      stableStringify({ version: workspace.version, activeEnvironmentId: workspace.activeEnvironmentId, collections: index })
    );
    await fs.writeFile(
      path.join(root, "README.md"),
      `# Orbittest workspace export\n\nGit-friendly export. Each collection is a file in \`collections/\`; environments and global variables are shared files. Request history is intentionally excluded.\n`
    );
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
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Open workspace",
    defaultPath: path.dirname(currentWorkspaceFile),
    filters: [{ name: "Orbittest_Client workspace", extensions: ["json"] }],
    properties: ["openFile"]
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
  return switchToWorkspaceFile(result.filePaths[0]);
});

ipcMain.handle("workspace:create", async () => {
  const result = await dialog.showSaveDialog(mainWindow, {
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

ipcMain.handle("workspace:switch", async (_, file) => switchToWorkspaceFile(file, { createIfMissing: file === defaultWorkspaceFile }));

ipcMain.handle("workspace:save", async (_, incoming) => {
  const workspace = await ensureWorkspace();
  workspace.collections = incoming.collections || workspace.collections;
  workspace.environments = incoming.environments || workspace.environments;
  workspace.globals = incoming.globals || workspace.globals;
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

      // Catch the redirect to our callback URL before the window tries to load it.
      const handle = (event, navUrl) => {
        if (!navUrl || !navUrl.startsWith(cfg.redirectUri)) return;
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
  }
}

ipcMain.handle("oauth:meta", (_, requestId) => oauth.metaFor(requestId));
ipcMain.handle("oauth:setSecret", (_, requestId, secret) => oauth.setSecret(requestId, secret));
ipcMain.handle("oauth:clearToken", (_, requestId) => oauth.clearToken(requestId));
ipcMain.handle("oauth:authorize", (_, requestId, config, environment) => runAuthorize(requestId, config, environment));
ipcMain.handle("oauth:fetchToken", async (_, requestId, config, environment) => {
  try {
    const meta = await oauth.fetchClientCredentials(requestId, config, (value) => resolveVariables(value, environment));
    return { ok: true, ...meta };
  } catch (error) {
    return { ok: false, error: error && error.message ? error.message : String(error) };
  }
});

ipcMain.handle("api:send", async (_, sendId, request, environment) => sendRequest(sendId, request, environment));

ipcMain.handle("api:cancel", async (_, sendId) => {
  inflightSends.get(sendId)?.abort();
});

ipcMain.handle("ghost:start", async (_, routes) => {
  if (!licenseAllows("ghost")) {
    return { running: false, port: null, error: "The Ghost mock server requires a full license." };
  }
  return startGhostServer(routes);
});
ipcMain.handle("ghost:stop", async () => stopGhostServer());
ipcMain.handle("ghost:status", async () => getGhostState());
ipcMain.handle("ghost:openDashboard", async () => {
  const ghost = getGhostState();
  if (ghost.running && ghost.url) await shell.openExternal(`${ghost.url}/__orbit__`);
});

ipcMain.handle("io:exportWorkspace", async () => exportWorkspaceToFile());
ipcMain.handle("io:exportGit", async () => exportWorkspaceGit());
ipcMain.handle("io:importCollection", async () => importCollectionFromFile());

// Data-driven runs: pick a CSV/JSON dataset (returns its text for parsing in the renderer),
// and re-read it by path at run time so edits to the file are always picked up live.
ipcMain.handle("io:pickDataFile", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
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
  if (!licenseAllows("report")) return { ok: false, error: "The run report requires a full license." };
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
  if (!licenseAllows("report")) return { ok: false, error: "The run report requires a full license." };
  const ext = format === "json" ? "json" : "html";
  const result = await dialog.showSaveDialog(mainWindow, {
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
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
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
ipcMain.handle("app:pickFile", async (_, title) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: title || "Choose a file",
    properties: ["openFile"]
  });
  return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
});

// ---------- licensing (offline, machine-locked) ----------
ipcMain.handle("license:state", () => license.getState());
ipcMain.handle("license:activate", (_, key) => license.activate(key));
ipcMain.handle("license:deactivate", () => license.deactivate());

ipcMain.handle("updates:check", () => checkForUpdates(app, isDev));
ipcMain.handle("updates:install", () => {
  quitAndInstall();
});

app.whenReady().then(async () => {
  // Makes Windows group the app under its own identity (and use its icon, not Electron's).
  if (process.platform === "win32") app.setAppUserModelId("com.orbittest.client");
  // Wire the license engine to OS-encrypted storage and turn enforcement on.
  license.configure({ storePath: path.join(app.getPath("userData"), "orbit-license.dat"), safeStorage });
  oauth.configure({ storePath: path.join(app.getPath("userData"), "orbit-oauth.dat"), safeStorage });
  licenseReady = true;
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
app.on("before-quit", () => {
  void stopGhostServer();
});
