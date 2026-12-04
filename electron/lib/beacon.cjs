/**
 * Beacon — local capturing proxy (main process).
 *
 * A Charles/Fiddler-style traffic inspector. The user flips one switch in the app; Beacon starts
 * a forward proxy and (optionally) points the OS at it, so every request the machine makes flows
 * through here and shows up live in the Beacon page.
 *
 * Capture modes:
 *   - Plain **HTTP** is always fully captured: method, URL, headers, request/response bodies.
 *   - **HTTPS** is blind-tunnelled via CONNECT by default — secure traffic passes through
 *     untouched and we record only host/timing. When the user explicitly enables decryption AND
 *     has trusted the local CA (see beacon-ca.cjs), HTTPS is man-in-the-middled so its content is
 *     captured too. The upstream TLS connection is ALWAYS verified (rejectUnauthorized=true), so
 *     decryption re-terminates TLS rather than weakening the user's protection against fake servers.
 *
 * Security model (deliberately conservative — this is a man-in-the-middle component):
 *   1. Localhost only. The proxy binds to 127.0.0.1 exclusively, so it can NEVER be reached from
 *      another machine and abused as an open relay.
 *   2. In-memory only. Captured traffic (which routinely contains credentials and tokens) lives
 *      in a bounded ring buffer and is NEVER written to disk. It is wiped on stop and on quit.
 *   3. Bounded capture. Bodies are retained only up to BODY_CAP bytes; larger payloads still
 *      stream through in full but are recorded as truncated, so a big download can't exhaust memory.
 *   4. Header hygiene. Hop-by-hop headers are stripped on both legs (anti request-smuggling).
 *   5. Opt-in decryption. HTTPS is only decrypted when the user turns it on; the trust anchor is a
 *      per-machine CA whose private key is encrypted at rest (beacon-ca.cjs).
 */
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const tls = require("node:tls");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const os = require("node:os");
const { URL } = require("node:url");
const ca = require("./beacon-ca.cjs");
const { scanSecrets, maskSecrets } = require("./secrets.cjs");

// MIME families considered "compressible text" — used to flag large, uncompressed responses.
const TEXTUAL_MIME = /(json|javascript|ecmascript|text\/|xml|svg|x-www-form-urlencoded|html|css)/i;
const SECRET_SCAN_LIMIT = 200 * 1024; // bound the body slice we scan for secrets (cost guard)

const ENTRY_CAP = 600; // most-recent N exchanges kept
const DEFAULT_BODY_CAP = 1024 * 1024; // 1 MB retained per body by default (configurable)
const MIN_BODY_CAP = 16 * 1024;
const MAX_BODY_CAP = 10 * 1024 * 1024; // hard ceiling so a huge body can't exhaust memory
const HEADER_TRUNC = 32 * 1024; // safety cap on a single header block we record

// Fixed latency buckets (ms) used for the session-wide histogram, so true percentiles survive
// ring-buffer eviction even though we never keep every individual sample. Mirrors the dashboard's
// histogram edges. N edges → N+1 buckets (the last is open-ended).
const LAT_EDGES = [50, 100, 200, 300, 500, 800, 1200, 2000, 5000];

let bodyCap = DEFAULT_BODY_CAP; // live, user-configurable

// Hop-by-hop headers (RFC 7230 §6.1) plus proxy-specific ones. These describe a single transport
// link and must not be forwarded; passing them through enables smuggling and credential leaks.
const HOP_BY_HOP = new Set([
  "connection",
  "proxy-connection",
  "keep-alive",
  "transfer-encoding",
  "te",
  "trailer",
  "upgrade",
  "proxy-authenticate",
  "proxy-authorization"
]);

let server = null;
let fakeServer = null; // internal HTTPS endpoint that terminates intercepted TLS when decrypting

// Every socket a Beacon server has accepted, per server. closeAllConnections() only reaches sockets
// the HTTP parser still owns: CONNECT tunnels and WebSocket upgrades are detached from it, yet
// server.close() keeps waiting for them, so stop() would hang while one is open. Tracking them
// lets closeServer() destroy every one.
const serverSockets = new WeakMap();

function trackSockets(srv) {
  const sockets = new Set();
  serverSockets.set(srv, sockets);
  srv.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
}

// Stop listening and destroy every open connection; resolves once the server has fully closed.
function closeServer(srv) {
  return new Promise((resolve) => {
    srv.close(() => resolve());
    srv.closeAllConnections?.();
    const sockets = serverSockets.get(srv);
    if (sockets) {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
    }
  });
}
let decryptEnabled = false;
// Optional allowlist of host patterns to decrypt. Empty = decrypt every HTTPS host (once
// decryption is on); non-empty = decrypt only matching hosts, blind-tunnel the rest. Mirrors the
// "SSL proxying locations" concept in Charles/Proxyman and avoids breaking cert-pinned apps.
let decryptHosts = [];
// Whether the real upstream server's certificate is verified when decrypting. ON by default
// (the safe choice). The user can turn it off for a host whose chain Node can't build — e.g. a
// server that omits intermediates, or traffic already re-signed by antivirus / a corporate proxy.
let verifyUpstream = true;
// Device-capture mode: when ON, the proxy binds to all interfaces (0.0.0.0) so a phone on the same
// network can route through it. OFF by default — the proxy is loopback-only unless explicitly opted
// in, and it always reverts to loopback on stop. This is the single deliberate exception to the
// "localhost only" guarantee, gated behind an explicit toggle + UI warning.
let lanEnabled = false;
let state = { running: false, port: null, error: null, decrypt: false };

// First non-internal IPv4 address of this machine, for the device-capture QR/URL. null if offline.
function lanAddress() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const net_ of ifaces[name] || []) {
      if (net_.family === "IPv4" && !net_.internal) return net_.address;
    }
  }
  return null;
}
let entries = [];
let seq = 0;
let counters = { http: 0, tunnels: 0, decrypted: 0, bytesIn: 0, bytesOut: 0, startedAt: 0 };

// Session-wide ("lifetime") aggregates that survive ring-buffer eviction, so the dashboard's
// headline numbers reflect the WHOLE session, not just the last few hundred retained exchanges.
// We keep running totals + a fixed latency histogram (not the raw samples), which is bounded and
// lets the renderer estimate true session percentiles. Reset on start() and clear().
function freshLifetime() {
  return {
    transactions: 0, // non-tunnel HTTP exchanges (incl. decrypted HTTPS)
    tunnels: 0,
    errors: 0, // transactions with status >= 400 or a transport error
    bytesIn: 0,
    bytesOut: 0,
    durSum: 0,
    durMax: 0,
    status: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, err: 0 },
    latHist: new Array(LAT_EDGES.length + 1).fill(0),
    firstTs: 0,
    lastTs: 0
  };
}
let lifetime = freshLifetime();

// ---------- Breakpoints (intercept & edit) ----------
//
// When enabled, a request matching a rule is PAUSED: the proxy buffers it, emits a `beacon:breakpoint`
// event to the renderer, and waits for the user to edit & continue (or abort). Per-request model —
// only matched exchanges pause; everything else keeps streaming, so the machine's network never
// freezes. A safety hold timeout auto-continues a forgotten breakpoint so a client can't hang forever.
let breakpointsEnabled = false;
let breakpointRules = []; // { id, enabled, host, method, urlContains, stage: "request"|"response"|"both" }
let breakpointHoldMs = 5 * 60 * 1000; // auto-continue after this long with no decision (anti-hang)
let emit = null; // set by main: (channel, payload) => webContents.send(channel, payload)
const pendingBreaks = new Map(); // id -> { resolve, info, timer }
let bpSeq = 0;

function setEmitter(fn) {
  emit = typeof fn === "function" ? fn : null;
}

function normalizeRule(rule) {
  const stage = ["request", "response", "both"].includes(rule?.stage) ? rule.stage : "request";
  return {
    id: String(rule?.id || `r_${Math.random().toString(36).slice(2)}`),
    enabled: rule?.enabled !== false,
    host: String(rule?.host || "")
      .trim()
      .toLowerCase(),
    method: String(rule?.method || "")
      .trim()
      .toUpperCase(),
    urlContains: String(rule?.urlContains || "").trim(),
    stage
  };
}

function ruleMatches(rule, req) {
  if (rule.host) {
    const h = String(req.host || "").toLowerCase();
    const ok = rule.host.includes("*") ? hostMatchesPattern(h, rule.host) : h.includes(rule.host);
    if (!ok) return false;
  }
  if (rule.method && rule.method !== String(req.method || "").toUpperCase()) return false;
  if (
    rule.urlContains &&
    !String(req.url || "")
      .toLowerCase()
      .includes(rule.urlContains.toLowerCase())
  )
    return false;
  return true;
}

// Does any enabled rule for this stage match the request attributes? Both stages match on the
// SAME request attributes (host/method/url), so we can decide up front whether to buffer.
function matchBreakpoint(stage, req) {
  if (!breakpointsEnabled || !breakpointRules.length) return false;
  return breakpointRules.some(
    (r) => r.enabled && (r.stage === stage || r.stage === "both") && ruleMatches(r, req)
  );
}

// Pause: register a pending breakpoint, push it to the renderer, and resolve when the user decides
// (or when the hold timeout fires — fail-open to "continue" so traffic never wedges).
function awaitDecision(info) {
  return new Promise((resolve) => {
    const id = `bp_${++bpSeq}_${Date.now()}`;
    const timer = setTimeout(() => {
      if (pendingBreaks.has(id)) {
        pendingBreaks.delete(id);
        resolve({ action: "continue" });
      }
    }, breakpointHoldMs);
    timer.unref?.();
    pendingBreaks.set(id, { resolve, info, timer });
    if (emit) emit("beacon:breakpoint", { id, ...info });
  });
}

// Renderer's verdict for a paused exchange. decision = { action:"continue"|"abort", method?, url?,
// reqHeaders?, reqBody?, status?, resHeaders?, resBody? }.
function resolveBreakpoint(id, decision) {
  const p = pendingBreaks.get(String(id || ""));
  if (!p) return { ok: false, error: "No such breakpoint (it may have already continued)." };
  clearTimeout(p.timer);
  pendingBreaks.delete(String(id));
  p.resolve(decision && typeof decision === "object" ? decision : { action: "continue" });
  return { ok: true };
}

// Release every paused exchange with one verdict (used on disable/stop so nothing hangs).
function flushPending(action) {
  for (const [, p] of pendingBreaks) {
    clearTimeout(p.timer);
    p.resolve({ action });
  }
  pendingBreaks.clear();
}

function pendingList() {
  return [...pendingBreaks.entries()].map(([id, p]) => ({ id, ...p.info }));
}

function setBreakpointsEnabled(on) {
  breakpointsEnabled = Boolean(on);
  if (!breakpointsEnabled) flushPending("continue"); // turning the feature off releases held traffic
  return getState();
}

function setBreakpointRules(list) {
  breakpointRules = (Array.isArray(list) ? list : []).slice(0, 100).map(normalizeRule);
  return getState();
}

// ---------- Chaos Mode (fault injection) ----------
//
// Optional fault injection: a rule can inject latency, force an error status, drop the
// connection, or corrupt/truncate a response body for traffic matching it — so a user can verify
// their own client handles real-world failure modes without a separate tool (Toxiproxy/Chaos
// Monkey). Off by default and NEVER auto-resumes across a restart: only rule DEFINITIONS persist
// (electron/main.cjs), the enabled flag always starts false (see setChaosEnabled).
//
// Chaos rules reuse breakpoints' matching primitive (ruleMatches) but different precedence: a
// breakpoint match always wins over chaos for a given exchange (checked first at the onRequest/
// onDecryptedRequest call sites), and among chaos rules the FIRST enabled match in array order wins
// (only one fault can sensibly apply to one exchange) — unlike breakpoints' "any rule matches" OR.
let chaosEnabled = false; // never persisted; always false on process start (safety)
let chaosRules = []; // { id, enabled, host, method, urlContains, probabilityPct, action }

const CHAOS_ACTION_TYPES = new Set(["latency", "error", "drop", "corrupt"]);

function clampNum(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function normalizeChaosAction(action) {
  const type = CHAOS_ACTION_TYPES.has(action?.type) ? action.type : "latency";
  if (type === "latency") {
    return {
      type,
      delayMs: clampNum(action?.delayMs, 0, 60000, 1000),
      jitterMs: clampNum(action?.jitterMs, 0, 60000, 0)
    };
  }
  if (type === "error") {
    return {
      type,
      status: clampNum(action?.status, 100, 599, 500),
      body: typeof action?.body === "string" ? action.body.slice(0, 64 * 1024) : ""
    };
  }
  if (type === "corrupt") {
    const mode = action?.mode === "flip" ? "flip" : "truncate";
    return {
      type,
      mode,
      bytes: clampNum(action?.bytes, 0, MAX_BODY_CAP, 32),
      percent: clampNum(action?.percent, 0, 100, 10)
    };
  }
  return { type: "drop" };
}

function normalizeChaosRule(rule) {
  return {
    id: String(rule?.id || `c_${Math.random().toString(36).slice(2)}`),
    enabled: rule?.enabled !== false,
    host: String(rule?.host || "")
      .trim()
      .toLowerCase(),
    method: String(rule?.method || "")
      .trim()
      .toUpperCase(),
    urlContains: String(rule?.urlContains || "").trim(),
    probabilityPct: clampNum(rule?.probabilityPct, 0, 100, 100),
    action: normalizeChaosAction(rule?.action)
  };
}

function setChaosEnabled(on) {
  chaosEnabled = Boolean(on);
  return getState();
}

function setChaosRules(list) {
  chaosRules = (Array.isArray(list) ? list : []).slice(0, 100).map(normalizeChaosRule);
  return getState();
}

// First enabled, structurally-matching rule wins (array order = priority).
function matchChaosRule(req) {
  if (!chaosEnabled || !chaosRules.length) return null;
  for (const r of chaosRules) {
    if (r.enabled && ruleMatches(r, req)) return r;
  }
  return null;
}

// Structural match + probability roll, so intermittent/partial failure can be simulated (real chaos
// tools apply faults probabilistically, not "always break this endpoint"). `randFn` is injectable
// so tests can be deterministic.
function rollChaos(req, randFn = Math.random) {
  const rule = matchChaosRule(req);
  if (!rule) return null;
  if (rule.probabilityPct >= 100) return rule;
  if (rule.probabilityPct <= 0) return null;
  return randFn() * 100 < rule.probabilityPct ? rule : null;
}

function truncateBody(buf, bytes) {
  if (!buf || !buf.length) return Buffer.alloc(0);
  return buf.subarray(0, Math.max(0, Math.min(bytes, buf.length)));
}

function flipBytes(buf, percent, randFn = Math.random) {
  if (!buf || !buf.length || percent <= 0) return Buffer.from(buf || []);
  const out = Buffer.from(buf);
  const count = Math.max(1, Math.round((out.length * percent) / 100));
  for (let i = 0; i < count; i++) {
    const idx = Math.floor(randFn() * out.length);
    out[idx] = out[idx] ^ 0xff;
  }
  return out;
}

function jitteredDelay(delayMs, jitterMs, randFn = Math.random) {
  if (!jitterMs) return Math.max(0, delayMs);
  return Math.max(0, Math.round(delayMs + (randFn() * 2 - 1) * jitterMs));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// The buffered pipeline always hands us an already-DECODED body (sendUpstreamBuffered decompresses
// gzip/br/deflate before we ever see it — same convention forwardCaptureBuffered's write-back step
// already relies on), so the stale content-encoding/content-length from upstream no longer describe
// what we're about to send. Strip both; Node computes a correct fresh Content-Length from the actual
// buffer passed to .end() as long as neither header is set.
function stripContentHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lk = k.toLowerCase();
    if (lk === "content-encoding" || lk === "content-length") continue;
    out[k] = v;
  }
  return out;
}

function statusClassKey(entry) {
  if (entry.error || !entry.status) return "err";
  if (entry.status >= 500) return "5xx";
  if (entry.status >= 400) return "4xx";
  if (entry.status >= 300) return "3xx";
  return "2xx";
}

function latBucket(ms) {
  for (let i = 0; i < LAT_EDGES.length; i++) if (ms < LAT_EDGES[i]) return i;
  return LAT_EDGES.length;
}

function accumulateLifetime(entry) {
  if (entry.ts) {
    if (!lifetime.firstTs || entry.ts < lifetime.firstTs) lifetime.firstTs = entry.ts;
    if (entry.ts > lifetime.lastTs) lifetime.lastTs = entry.ts;
  }
  if (entry.tunnel) {
    lifetime.tunnels++;
    lifetime.bytesIn += entry.resBytes || 0;
    lifetime.bytesOut += entry.reqBytes || 0;
    return;
  }
  lifetime.transactions++;
  if (!entry.ok) lifetime.errors++;
  lifetime.durSum += entry.durationMs || 0;
  if ((entry.durationMs || 0) > lifetime.durMax) lifetime.durMax = entry.durationMs || 0;
  lifetime.status[statusClassKey(entry)]++;
  lifetime.latHist[latBucket(entry.durationMs || 0)]++;
  lifetime.bytesIn += entry.resBytes || 0;
  lifetime.bytesOut += entry.reqBytes || 0;
}

// ---------- pure helpers (exported for tests) ----------

function isHopByHop(name) {
  return HOP_BY_HOP.has(String(name || "").toLowerCase());
}

/** Copy a header bag, dropping hop-by-hop headers. Used on both the request and response legs. */
function filterHeaders(headers) {
  const out = {};
  let size = 0;
  for (const [key, value] of Object.entries(headers || {})) {
    if (isHopByHop(key)) continue;
    size += key.length + String(value).length;
    if (size > HEADER_TRUNC) break; // pathological header block — stop recording, never forward more
    out[key] = value;
  }
  return out;
}

/** Append a chunk to a bounded buffer accumulator. Returns true once the cap has been exceeded. */
function appendBounded(acc, chunk, cap = bodyCap) {
  if (acc.truncated) return true;
  if (acc.length >= cap) {
    acc.truncated = true;
    return true;
  }
  const room = cap - acc.length;
  acc.chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
  acc.length += chunk.length;
  if (acc.length >= cap) acc.truncated = true;
  return acc.truncated;
}

function newAcc() {
  return { chunks: [], length: 0, truncated: false };
}

// Match a host against a pattern: exact ("api.example.com") or wildcard ("*.example.com").
function hostMatchesPattern(host, pattern) {
  const p = String(pattern || "")
    .trim()
    .toLowerCase();
  const h = String(host || "")
    .toLowerCase()
    .replace(/:\d+$/, "");
  if (!p) return false;
  if (p === h) return true;
  if (p.startsWith("*.")) {
    const base = p.slice(2);
    return h === base || h.endsWith(`.${base}`);
  }
  return false;
}

// Should this host be decrypted? Empty allowlist = decrypt all; otherwise only matching hosts.
function shouldDecryptHost(host) {
  if (!decryptHosts.length) return true;
  return decryptHosts.some((pattern) => hostMatchesPattern(host, pattern));
}

// TLS/cert verification failures get an actionable message pointing at the upstream-verify toggle.
const TLS_VERIFY_CODES = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_GET_ISSUER_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "CERT_UNTRUSTED",
  "CERT_HAS_EXPIRED"
]);

function upstreamErrorMessage(err) {
  const code = err.code || err.message || "error";
  if (TLS_VERIFY_CODES.has(code) || /ERR_TLS|CERT|SSL/i.test(code)) {
    return `${code} — the real server's TLS certificate couldn't be verified (often a missing intermediate, antivirus, or a corporate proxy). If you trust this host, switch off “Verify upstream certificates” in Beacon.`;
  }
  return code;
}

// ---------- AIA intermediate fetching (what browsers do) ----------
//
// Many servers misconfigure their chain by sending only the leaf certificate. Node won't fetch the
// missing intermediate, so verification fails with UNABLE_TO_VERIFY_LEAF_SIGNATURE even though the
// certificate is legitimate. We resolve it the way browsers do: read the leaf's "CA Issuers" URL
// (the AIA extension), download the intermediate, and add it to the CA list for that host so the
// REAL connection can build a complete chain and verify normally.
//
// This never weakens security: the supplied intermediate must still chain to a genuinely trusted
// root (rejectUnauthorized stays true). Supplying a bogus intermediate can't make a forged leaf
// verify, so a best-effort/failed fetch can only fail to help — never falsely accept.
const aiaCache = new Map(); // "host:port" -> array of intermediate PEMs ([] = resolved, none found)
const aiaInflight = new Map();
const AIA_CAP = 256;

function caListFor(key) {
  const extra = aiaCache.get(key);
  return extra && extra.length ? [...tls.rootCertificates, ...extra] : undefined;
}

function derToPem(der) {
  const b64 = der.toString("base64").match(/.{1,64}/g);
  return `-----BEGIN CERTIFICATE-----\n${(b64 || []).join("\n")}\n-----END CERTIFICATE-----\n`;
}

function aiaUriFromPeer(cert) {
  const list = cert && cert.infoAccess && cert.infoAccess["CA Issuers - URI"];
  return Array.isArray(list) && list.length ? list[0] : null;
}

function aiaUriFromX509(x509) {
  const match = (x509.infoAccess || "").match(/CA Issuers - URI:(\S+)/);
  return match ? match[1] : null;
}

// Download a certificate (DER or PEM) from an AIA URL. Bounded + timed out; null on any problem.
function fetchCert(uri) {
  return new Promise((resolve) => {
    let mod;
    try {
      mod = uri.startsWith("https:") ? https : uri.startsWith("http:") ? http : null;
    } catch {
      mod = null;
    }
    if (!mod) {
      resolve(null);
      return;
    }
    const req = mod.get(uri, { timeout: 6000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve(null);
        return;
      }
      const chunks = [];
      let len = 0;
      res.on("data", (chunk) => {
        len += chunk.length;
        if (len <= 256 * 1024) chunks.push(chunk);
      });
      res.on("end", () => {
        let buf = Buffer.concat(chunks);
        const text = buf.toString("latin1");
        if (text.includes("-----BEGIN CERTIFICATE-----")) {
          const b64 = text.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
          try {
            buf = Buffer.from(b64, "base64");
          } catch {
            /* keep raw */
          }
        }
        resolve(buf.length ? buf : null);
      });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
  });
}

// Walk the chain the server actually sent up to its highest cert.
function topOfSentChain(peer) {
  let top = peer;
  let guard = 0;
  while (
    top.issuerCertificate &&
    top.issuerCertificate.raw &&
    top.issuerCertificate.fingerprint !== top.fingerprint &&
    guard++ < 10
  ) {
    top = top.issuerCertificate;
  }
  return top;
}

async function collectIntermediates(peer) {
  if (!peer || !peer.raw) return [];
  const top = topOfSentChain(peer);
  let topX;
  try {
    topX = new crypto.X509Certificate(top.raw);
  } catch {
    return [];
  }
  if (topX.subject === topX.issuer) return []; // chain already reaches a self-signed root — complete
  const out = [];
  let uri = aiaUriFromPeer(top);
  for (let depth = 0; uri && depth < 3; depth++) {
    const der = await fetchCert(uri);
    if (!der) break;
    let x;
    try {
      x = new crypto.X509Certificate(der);
    } catch {
      break; // not a parseable single cert (e.g. a PKCS#7 bundle) — give up gracefully
    }
    out.push(derToPem(der));
    if (x.subject === x.issuer) break; // reached the root
    uri = aiaUriFromX509(x);
  }
  return out;
}

// Resolve (once per host) any intermediates missing from the server's chain via a throwaway probe
// connection used only to read the certificate. We never send data over it and never trust it.
function resolveAia(host, port) {
  const key = `${host}:${port}`;
  if (aiaCache.has(key)) return Promise.resolve();
  if (aiaInflight.has(key)) return aiaInflight.get(key);
  const p = new Promise((resolve) => {
    let settled = false;
    const finish = (list) => {
      if (settled) return;
      settled = true;
      if (aiaCache.size >= AIA_CAP) aiaCache.delete(aiaCache.keys().next().value);
      aiaCache.set(key, list || []);
      resolve();
    };
    const socket = tls.connect(
      { host, port, servername: host, rejectUnauthorized: false, timeout: 6000 },
      async () => {
        try {
          finish(await collectIntermediates(socket.getPeerCertificate(true)));
        } catch {
          finish([]);
        } finally {
          socket.destroy();
        }
      }
    );
    socket.on("error", () => finish([]));
    socket.on("timeout", () => {
      socket.destroy();
      finish([]);
    });
  }).finally(() => aiaInflight.delete(key));
  aiaInflight.set(key, p);
  return p;
}

function requestHasBody(req) {
  const cl = req.headers["content-length"];
  if (cl && parseInt(cl, 10) > 0) return true;
  return Boolean(req.headers["transfer-encoding"]);
}

/** Lightweight row for the live list — never carries headers or bodies (those load on demand). */
function summarize(entry) {
  return {
    id: entry.id,
    seq: entry.seq,
    ts: entry.ts,
    method: entry.method,
    scheme: entry.scheme,
    host: entry.host,
    path: entry.path,
    url: entry.url,
    status: entry.status,
    ok: entry.ok,
    tunnel: entry.tunnel,
    decrypted: Boolean(entry.decrypted),
    replayed: Boolean(entry.replayed),
    breakpointed: Boolean(entry.breakpointed),
    chaos: entry.chaos || null,
    ws: Boolean(entry.ws),
    wsMessages: entry.ws ? entry.messages.length : 0,
    mime: entry.mime,
    durationMs: entry.durationMs,
    resBytes: entry.resBytes,
    error: entry.error || null,
    secrets: entry.secrets || [],
    resEncoded: Boolean(entry.resEncoded),
    cacheControl: Boolean(entry.cacheControl)
  };
}

// ---------- capture buffer ----------

// Derive lightweight per-exchange insights at capture time (so the renderer never needs the raw
// bodies for these): leaked-secret labels (via Secret Guard), and compression/cache header flags.
function deriveInsights(entry) {
  if (entry.tunnel) {
    entry.secrets = [];
    entry.resEncoded = false;
    entry.cacheControl = false;
    return;
  }
  const resHeaders = entry.resHeaders || {};
  entry.resEncoded = Boolean(resHeaders["content-encoding"]);
  entry.cacheControl = Boolean(resHeaders["cache-control"] || resHeaders["expires"]);
  // Scan URL + headers + bounded body slices for credentials/tokens/PII. Labels only — never the
  // secret value itself — so this is safe to surface and ship to the renderer.
  const findings = scanSecrets({
    url: entry.url,
    reqHeaders: entry.reqHeaders,
    resHeaders,
    reqBody: (entry.reqBody || "").slice(0, SECRET_SCAN_LIMIT),
    resBody: (entry.resBody || "").slice(0, SECRET_SCAN_LIMIT)
  });
  entry.secrets = [...new Set(findings.map((f) => f.label))];
}

function pushEntry(entry) {
  entry.seq = ++seq;
  deriveInsights(entry);
  accumulateLifetime(entry); // record into session totals BEFORE any ring-buffer eviction
  entries.push(entry);
  if (entries.length > ENTRY_CAP) entries.splice(0, entries.length - ENTRY_CAP);
}

function decodeBody(buffer, encoding) {
  if (!buffer || !buffer.length) return "";
  try {
    const enc = String(encoding || "").toLowerCase();
    let out = buffer;
    if (enc.includes("br")) out = zlib.brotliDecompressSync(buffer);
    else if (enc.includes("gzip")) out = zlib.gunzipSync(buffer);
    else if (enc.includes("deflate")) out = zlib.inflateSync(buffer);
    return out.toString("utf8");
  } catch {
    // Compressed copy was truncated (body exceeded the cap) or unknown encoding — show raw bytes.
    return buffer.toString("utf8");
  }
}

// ---------- WebSocket capture ----------
//
// WebSocket upgrades arrive as an HTTP request carrying `Upgrade: websocket`. The proxy relays the
// handshake to the upstream and then pipes the two sockets together UNCHANGED — we never modify or
// block the stream, so a parser bug can't break the connection. We additionally *sniff* a copy of
// each direction to decode frames for the capture timeline (best-effort; if parsing ever desyncs or
// a message exceeds the cap, we stop recording for that connection but keep piping).
const WS_MSG_CAP = 500; // most-recent decoded messages kept per connection
const WS_SNIFF_CAP = 2 * 1024 * 1024; // stop sniffing a direction whose buffer grows beyond this

const WS_OPCODE = { 0x0: "continuation", 0x1: "text", 0x2: "binary", 0x8: "close", 0x9: "ping", 0xa: "pong" };

// Decode as many complete WebSocket frames as possible from `buf`. Returns the decoded messages and
// the unparsed remainder (an incomplete trailing frame). Pure + unit-tested. Handles client masking,
// 7/16/64-bit lengths. Control frames are returned too (so close/ping/pong show in the log).
function parseWsFrames(buf) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const b1 = buf[offset + 1];
    const opcode = buf[offset] & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let p = offset + 2;
    if (len === 126) {
      if (p + 2 > buf.length) break;
      len = buf.readUInt16BE(p);
      p += 2;
    } else if (len === 127) {
      if (p + 8 > buf.length) break;
      const big = buf.readBigUInt64BE(p);
      p += 8;
      if (big > BigInt(Number.MAX_SAFE_INTEGER))
        return { messages, rest: buf.subarray(offset), overflow: true };
      len = Number(big);
    }
    let maskKey = null;
    if (masked) {
      if (p + 4 > buf.length) break;
      maskKey = buf.subarray(p, p + 4);
      p += 4;
    }
    if (p + len > buf.length) break; // payload not fully arrived yet
    let payload = buf.subarray(p, p + len);
    if (masked && maskKey) {
      const out = Buffer.allocUnsafe(payload.length);
      for (let i = 0; i < payload.length; i++) out[i] = payload[i] ^ maskKey[i & 3];
      payload = out;
    }
    messages.push({ opcode, kind: WS_OPCODE[opcode] || `op${opcode}`, payload });
    offset = p + len;
  }
  return { messages, rest: buf.subarray(offset) };
}

// Serialize a header bag back into raw HTTP header lines for the upstream handshake. Unlike normal
// forwarding we KEEP Upgrade/Connection (they're required for the handshake) but drop proxy-* ones.
function wsHandshakeHeaders(headers) {
  const lines = [];
  for (const [key, value] of Object.entries(headers || {})) {
    const lower = key.toLowerCase();
    if (lower === "proxy-connection" || lower === "proxy-authorization") continue;
    if (/[\r\n]/.test(key) || /[\r\n]/.test(String(value))) continue;
    lines.push(`${key}: ${value}`);
  }
  return lines.join("\r\n");
}

function makeWsEntry({ scheme, host, displayHost, reqPath, url, decrypted, reqHeaders }) {
  const startedAt = Date.now();
  const entry = {
    id: `ws_${seq + 1}_${startedAt}`,
    ts: startedAt,
    tunnel: false,
    ws: true,
    decrypted: Boolean(decrypted),
    method: "WS",
    scheme,
    host: displayHost,
    path: reqPath || "/",
    url,
    status: 101,
    ok: true,
    durationMs: 0,
    mime: "websocket",
    reqHeaders: reqHeaders || {},
    resHeaders: {},
    reqBody: "",
    resBody: "",
    reqTruncated: false,
    resTruncated: false,
    reqBytes: 0,
    resBytes: 0,
    messages: []
  };
  pushEntry(entry);
  return entry;
}

// Sniff one direction of a WS connection, decoding frames into entry.messages (bounded).
function makeWsSniffer(entry, dir) {
  let acc = Buffer.alloc(0);
  let stopped = false;
  return (chunk) => {
    if (dir === "up") entry.reqBytes += chunk.length;
    else entry.resBytes += chunk.length;
    if (stopped) return;
    acc = acc.length ? Buffer.concat([acc, chunk]) : chunk;
    if (acc.length > WS_SNIFF_CAP) {
      stopped = true; // runaway/huge frame — stop decoding, keep piping
      acc = Buffer.alloc(0);
      return;
    }
    let parsed;
    try {
      parsed = parseWsFrames(acc);
    } catch {
      stopped = true;
      return;
    }
    if (parsed.overflow) {
      stopped = true;
      return;
    }
    acc = parsed.rest;
    for (const msg of parsed.messages) {
      if (entry.messages.length >= WS_MSG_CAP) entry.messages.shift();
      const isText = msg.opcode === 0x1;
      entry.messages.push({
        dir,
        kind: msg.kind,
        ts: Date.now(),
        bytes: msg.payload.length,
        text: isText
          ? msg.payload.toString("utf8").slice(0, 64 * 1024)
          : msg.kind === "close" || msg.kind === "ping" || msg.kind === "pong"
            ? msg.payload.toString("utf8").slice(0, 256)
            : `[binary ${msg.payload.length} bytes]`
      });
      entry.durationMs = Date.now() - entry.ts;
    }
  };
}

function onUpgrade(req, clientSocket, head) {
  const upgrade = String(req.headers.upgrade || "").toLowerCase();
  if (upgrade !== "websocket") {
    clientSocket.destroy();
    return;
  }
  clientSocket.on("error", () => {});
  // Resolve target: forward-proxy form carries an absolute ws/http URL; the decrypted leg is
  // origin-form (host from SNI/Host). Decryption is detected by the absence of an absolute URL.
  let scheme;
  let host;
  let port;
  let reqPath;
  let displayHost;
  let decrypted = false;
  if (/^https?:\/\//i.test(req.url || "")) {
    let target;
    try {
      target = new URL(req.url);
    } catch {
      clientSocket.destroy();
      return;
    }
    scheme = "ws";
    host = target.hostname;
    port = Number(target.port) || 80;
    reqPath = `${target.pathname}${target.search}` || "/";
    displayHost = target.host;
  } else {
    decrypted = true;
    scheme = "wss";
    const sni = clientSocket.servername || req.socket.servername || "";
    const hostHeader = req.headers.host || sni;
    const colon = hostHeader.lastIndexOf(":");
    port = colon > 0 ? parseInt(hostHeader.slice(colon + 1), 10) || 443 : 443;
    host = sni || (colon > 0 ? hostHeader.slice(0, colon) : hostHeader);
    reqPath = req.url || "/";
    displayHost = hostHeader || host;
  }

  const url = `${scheme}://${displayHost}${reqPath}`;
  const entry = makeWsEntry({
    scheme,
    host,
    displayHost,
    reqPath,
    url,
    decrypted,
    reqHeaders: filterHeaders(req.headers)
  });

  const connectOpts = { host, port };
  const transport = scheme === "wss" ? tls : net;
  if (scheme === "wss") {
    connectOpts.servername = host;
    connectOpts.rejectUnauthorized = verifyUpstream;
    const caList = caListFor(`${host}:${port}`);
    if (caList) connectOpts.ca = caList;
  }
  const upstream = transport.connect(connectOpts, () => {
    const handshake = `GET ${reqPath} HTTP/1.1\r\n${wsHandshakeHeaders(req.headers)}\r\n\r\n`;
    upstream.write(handshake);
    if (head && head.length) upstream.write(head);
    const sniffUp = makeWsSniffer(entry, "up");
    const sniffDown = makeWsSniffer(entry, "down");
    clientSocket.on("data", (chunk) => sniffUp(chunk));
    upstream.on("data", (chunk) => sniffDown(chunk));
    clientSocket.pipe(upstream);
    upstream.pipe(clientSocket);
  });
  const teardown = () => {
    entry.durationMs = Date.now() - entry.ts;
    clientSocket.destroy();
    upstream.destroy();
  };
  upstream.on("error", () => {
    entry.error = "WebSocket upstream connection failed";
    entry.ok = false;
    teardown();
  });
  upstream.on("close", teardown);
  clientSocket.on("close", teardown);
}

// ---------- shared forward + capture (used by HTTP and decrypted-HTTPS legs) ----------

function forwardCapture(opts) {
  const { clientReq, clientRes, transport, scheme, host, port, displayHost, reqPath, url, decrypted } = opts;
  const key = `${host}:${port}`;
  const startedAt = Date.now();
  const reqAcc = newAcc();
  const reqHeaders = filterHeaders(clientReq.headers);
  let proxyReq = null;
  let retried = false;

  const buildOptions = () => {
    const o = { host, port, method: clientReq.method, path: reqPath || "/", headers: reqHeaders };
    if (scheme === "https") {
      o.servername = host; // SNI for the real upstream
      // SECURITY: verify the genuine server's certificate by default. Only relaxed when the user
      // explicitly turns verification off (see verifyUpstream).
      o.rejectUnauthorized = verifyUpstream;
      // Add any intermediates we fetched for this host so a chain the server left incomplete can
      // still be built — without trusting anything beyond the real, default root store.
      const caList = caListFor(key);
      if (caList) o.ca = caList;
    }
    return o;
  };

  const onResponse = (proxyRes) => {
    const resAcc = newAcc();
    clientRes.writeHead(proxyRes.statusCode || 502, filterHeaders(proxyRes.headers));
    proxyRes.on("data", (chunk) => {
      appendBounded(resAcc, chunk);
      clientRes.write(chunk);
    });
    proxyRes.on("end", () => {
      clientRes.end();
      counters.http++;
      if (decrypted) counters.decrypted++;
      counters.bytesIn += resAcc.length;
      counters.bytesOut += reqAcc.length;
      pushEntry({
        id: `bx_${seq + 1}_${startedAt}`,
        ts: startedAt,
        tunnel: false,
        decrypted: Boolean(decrypted),
        method: clientReq.method,
        scheme,
        host: displayHost,
        path: reqPath || "/",
        url,
        status: proxyRes.statusCode || 0,
        ok: (proxyRes.statusCode || 0) < 400,
        durationMs: Date.now() - startedAt,
        mime: (proxyRes.headers["content-type"] || "").split(";")[0] || "",
        reqHeaders,
        resHeaders: filterHeaders(proxyRes.headers),
        reqBody: decodeBody(Buffer.concat(reqAcc.chunks), clientReq.headers["content-encoding"]),
        resBody: decodeBody(Buffer.concat(resAcc.chunks), proxyRes.headers["content-encoding"]),
        reqTruncated: reqAcc.truncated,
        resTruncated: resAcc.truncated,
        reqBytes: reqAcc.length,
        resBytes: resAcc.length
      });
    });
  };

  const recordError = (err) => {
    const message = upstreamErrorMessage(err);
    if (!clientRes.headersSent) clientRes.writeHead(502, { "content-type": "text/plain" });
    clientRes.end(`Beacon: upstream error — ${message}`);
    pushEntry({
      id: `bx_${seq + 1}_${startedAt}`,
      ts: startedAt,
      tunnel: false,
      decrypted: Boolean(decrypted),
      method: clientReq.method,
      scheme,
      host: displayHost,
      path: reqPath || "/",
      url,
      status: 0,
      ok: false,
      // An upstream TLS verification failure surfaces here — that's the protection working.
      error: message,
      durationMs: Date.now() - startedAt,
      mime: "",
      reqHeaders,
      resHeaders: {},
      reqBody: decodeBody(Buffer.concat(reqAcc.chunks), clientReq.headers["content-encoding"]),
      resBody: "",
      reqTruncated: reqAcc.truncated,
      resTruncated: false,
      reqBytes: reqAcc.length,
      resBytes: 0
    });
  };

  // A bodyless request that fails TLS verification can be safely retried once after fetching the
  // missing intermediate (no request body to replay). This transparently fixes servers that ship
  // an incomplete chain — exactly what the browser does — while keeping verification on.
  const canRetryWithAia = (err) =>
    scheme === "https" &&
    verifyUpstream &&
    !retried &&
    !aiaCache.has(key) &&
    TLS_VERIFY_CODES.has(err.code) &&
    !requestHasBody(clientReq);

  const onError = (err) => {
    if (canRetryWithAia(err)) {
      retried = true;
      resolveAia(host, port)
        .then(() => {
          if (caListFor(key)) {
            proxyReq = transport.request(buildOptions(), onResponse);
            proxyReq.on("error", recordError);
            proxyReq.end();
          } else {
            recordError(err); // nothing fetched — surface the original, with the toggle hint
          }
        })
        .catch(() => recordError(err));
      return;
    }
    recordError(err);
  };

  proxyReq = transport.request(buildOptions(), onResponse);
  proxyReq.on("error", onError);

  clientReq.on("data", (chunk) => {
    appendBounded(reqAcc, chunk);
    if (proxyReq) proxyReq.write(chunk);
  });
  clientReq.on("end", () => proxyReq && proxyReq.end());
  clientReq.on("error", () => proxyReq && proxyReq.destroy());
}

// ---------- buffered forward (used only when a breakpoint matches) ----------
//
// Unlike the streaming path above, this fully buffers the request and response so they can be
// paused and edited. Same TLS-verify + AIA-repair guarantees. Because the whole body is held in
// memory, the AIA retry can safely resend even when there IS a request body.
function sendUpstreamBuffered({ scheme, host, port, method, path: reqPath, headers, bodyBuf }) {
  return new Promise((resolve) => {
    const transport = scheme === "https" ? https : http;
    const key = `${host}:${port}`;
    let retried = false;
    let settled = false;
    const finish = (v) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    const build = () => {
      const o = { host, port, method, path: reqPath || "/", headers };
      if (scheme === "https") {
        o.servername = host;
        o.rejectUnauthorized = verifyUpstream;
        const caList = caListFor(key);
        if (caList) o.ca = caList;
      }
      return o;
    };
    const go = () => {
      let req;
      const onErr = (err) => {
        if (
          scheme === "https" &&
          verifyUpstream &&
          !retried &&
          !aiaCache.has(key) &&
          TLS_VERIFY_CODES.has(err.code)
        ) {
          retried = true;
          resolveAia(host, port)
            .then(() => (caListFor(key) ? go() : finish({ error: upstreamErrorMessage(err) })))
            .catch(() => finish({ error: upstreamErrorMessage(err) }));
          return;
        }
        finish({ error: upstreamErrorMessage(err) });
      };
      try {
        req = transport.request(build(), (res) => {
          const acc = newAcc();
          res.on("data", (chunk) => appendBounded(acc, chunk));
          res.on("end", () => {
            const buf = Buffer.concat(acc.chunks);
            finish({
              status: res.statusCode || 0,
              headers: filterHeaders(res.headers),
              body: decodeBody(buf, res.headers["content-encoding"]),
              resBytes: acc.length,
              truncated: acc.truncated
            });
          });
          res.on("error", onErr);
        });
      } catch (err) {
        onErr(err);
        return;
      }
      req.on("error", onErr);
      req.setTimeout(REPLAY_TIMEOUT_MS, () => req.destroy(new Error("Upstream timed out")));
      if (bodyBuf) req.write(bodyBuf);
      req.end();
    };
    go();
  });
}

function pathOf(url) {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return "/";
  }
}

function recordBuffered(e) {
  counters.http++;
  if (e.decrypted) counters.decrypted++;
  counters.bytesIn += e.resBytes || 0;
  counters.bytesOut += e.reqBytes || 0;
  const status = e.status || 0;
  pushEntry({
    id: `bk_${seq + 1}_${e.startedAt}`,
    ts: e.startedAt,
    tunnel: false,
    decrypted: Boolean(e.decrypted),
    // recordBuffered is shared by breakpoints (forwardCaptureBuffered) and Chaos Mode (forwardChaos)
    // — the only two callers. Breakpoints never set e.breakpointed, so it defaults true for them;
    // Chaos explicitly passes breakpointed:false so a chaos-only entry isn't mislabeled.
    breakpointed: e.breakpointed !== false,
    chaos: e.chaos || null,
    method: e.method,
    scheme: e.scheme,
    host: e.displayHost,
    path: pathOf(e.url),
    url: e.url,
    status,
    ok: !e.error && status >= 100 && status < 400,
    error: e.error || undefined,
    durationMs: Date.now() - e.startedAt,
    mime: (e.resHeaders?.["content-type"] || "").split(";")[0] || "",
    reqHeaders: e.reqHeaders || {},
    resHeaders: e.resHeaders || {},
    reqBody: (e.reqBody || "").slice(0, bodyCap),
    resBody: (e.resBody || "").slice(0, bodyCap),
    reqTruncated: Boolean(e.reqTruncated),
    resTruncated: Boolean(e.resTruncated),
    reqBytes: e.reqBytes || 0,
    resBytes: e.resBytes || 0
  });
}

async function forwardCaptureBuffered(opts) {
  const { clientReq, clientRes, scheme: scheme0, displayHost, url: url0, decrypted } = opts;
  const startedAt = Date.now();

  // 1. Buffer the whole request body (bounded).
  const reqAcc = newAcc();
  await new Promise((res) => {
    clientReq.on("data", (chunk) => appendBounded(reqAcc, chunk));
    clientReq.on("end", res);
    clientReq.on("error", res);
  });

  let method = clientReq.method;
  let url = url0;
  let reqHeaders = filterHeaders(clientReq.headers);
  let reqBody = decodeBody(Buffer.concat(reqAcc.chunks), clientReq.headers["content-encoding"]);
  const reqTruncated = reqAcc.truncated;

  // 2. Request-stage breakpoint.
  if (matchBreakpoint("request", { method, url, host: displayHost })) {
    const d = await awaitDecision({
      stage: "request",
      method,
      url,
      host: displayHost,
      reqHeaders,
      reqBody,
      decrypted: Boolean(decrypted)
    });
    if (d.action === "abort") {
      const status = Number.isInteger(d.status) ? d.status : 502;
      if (!clientRes.headersSent) clientRes.writeHead(status, { "content-type": "text/plain" });
      clientRes.end(d.resBody != null ? String(d.resBody) : "Beacon: request aborted at breakpoint.");
      recordBuffered({
        startedAt,
        method,
        url,
        scheme: scheme0,
        displayHost,
        reqHeaders,
        reqBody,
        reqBytes: reqAcc.length,
        reqTruncated,
        decrypted,
        status,
        error: "Aborted at breakpoint"
      });
      return;
    }
    if (d.method) method = String(d.method).toUpperCase();
    if (typeof d.url === "string" && d.url) url = d.url;
    if (d.reqHeaders && typeof d.reqHeaders === "object") {
      const sane = sanitizeReplayHeaders(d.reqHeaders, null);
      if (sane) reqHeaders = sane;
    }
    if (typeof d.reqBody === "string") reqBody = d.reqBody;
  }

  // Resolve the (possibly edited) target.
  let target;
  try {
    target = new URL(url);
  } catch {
    try {
      target = new URL(url0);
    } catch {
      if (!clientRes.headersSent) clientRes.writeHead(400, { "content-type": "text/plain" });
      clientRes.end("Beacon: malformed URL after edit.");
      return;
    }
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    if (!clientRes.headersSent) clientRes.writeHead(400, { "content-type": "text/plain" });
    clientRes.end("Beacon: only http(s) can be forwarded.");
    return;
  }
  const scheme = target.protocol === "https:" ? "https" : "http";
  const host = target.hostname;
  const port = Number(target.port) || (scheme === "https" ? 443 : 80);
  // The body may have changed; drop content-length so Node recomputes it and there's no mismatch.
  for (const k of Object.keys(reqHeaders)) if (k.toLowerCase() === "content-length") delete reqHeaders[k];
  const bodyBuf = reqBody ? Buffer.from(reqBody, "utf8") : null;

  // 3. Forward upstream and buffer the response.
  const up = await sendUpstreamBuffered({
    scheme,
    host,
    port,
    method,
    path: `${target.pathname}${target.search}` || "/",
    headers: reqHeaders,
    bodyBuf
  });
  if (up.error) {
    if (!clientRes.headersSent) clientRes.writeHead(502, { "content-type": "text/plain" });
    clientRes.end(`Beacon: upstream error — ${up.error}`);
    recordBuffered({
      startedAt,
      method,
      url: target.toString(),
      scheme,
      displayHost: target.host,
      reqHeaders,
      reqBody,
      reqBytes: bodyBuf ? bodyBuf.length : 0,
      reqTruncated,
      decrypted,
      status: 0,
      error: up.error
    });
    return;
  }

  let status = up.status;
  let resHeaders = up.headers;
  let resBody = up.body;
  let resTruncated = up.truncated;

  // 4. Response-stage breakpoint.
  if (matchBreakpoint("response", { method, url: target.toString(), host: target.host })) {
    const d = await awaitDecision({
      stage: "response",
      method,
      url: target.toString(),
      host: target.host,
      status,
      resHeaders,
      resBody,
      decrypted: Boolean(decrypted)
    });
    if (d.action === "abort") {
      if (!clientRes.headersSent) clientRes.writeHead(502, { "content-type": "text/plain" });
      clientRes.end("Beacon: response aborted at breakpoint.");
      recordBuffered({
        startedAt,
        method,
        url: target.toString(),
        scheme,
        displayHost: target.host,
        reqHeaders,
        reqBody,
        reqBytes: bodyBuf ? bodyBuf.length : 0,
        reqTruncated,
        decrypted,
        status: 0,
        error: "Response aborted at breakpoint",
        resHeaders,
        resBody
      });
      return;
    }
    if (Number.isInteger(d.status)) status = d.status;
    if (d.resHeaders && typeof d.resHeaders === "object") resHeaders = filterHeaders(d.resHeaders);
    if (typeof d.resBody === "string") {
      resBody = d.resBody;
      resTruncated = false;
    }
  }

  // 5. Write back to the client. We send the decoded (and possibly edited) body, so the
  //    content-encoding/length from upstream no longer apply — strip them and let Node set length.
  //    Header values are filtered for CR/LF so a hand-edited header can't split the response, and
  //    the whole write is guarded so a malformed edit can never leave the client socket hanging.
  const outHeaders = {};
  for (const [k, v] of Object.entries(resHeaders || {})) {
    const lk = k.toLowerCase();
    if (lk === "content-encoding" || lk === "content-length") continue;
    if (/[\r\n]/.test(k) || /[\r\n]/.test(String(v))) continue; // drop injection-bearing headers
    outHeaders[k] = v;
  }
  const outBuf = resBody ? Buffer.from(resBody, "utf8") : Buffer.alloc(0);
  try {
    if (!clientRes.headersSent) clientRes.writeHead(status || 502, outHeaders);
    clientRes.end(outBuf);
  } catch {
    // Malformed status/header from an edit — fail closed rather than hang the client socket.
    try {
      clientRes.destroy();
    } catch {
      /* already gone */
    }
  }

  recordBuffered({
    startedAt,
    method,
    url: target.toString(),
    scheme,
    displayHost: target.host,
    reqHeaders,
    reqBody,
    reqBytes: bodyBuf ? bodyBuf.length : 0,
    reqTruncated,
    decrypted,
    status,
    resHeaders,
    resBody,
    resBytes: outBuf.length,
    resTruncated
  });
}

// ---------- Chaos Mode forwarding (used only when a chaos rule matches) ----------
//
// A sibling to forwardCaptureBuffered rather than a modification of it: that function already
// interleaves two human breakpoint pauses with the forward logic, and Chaos's error/drop actions
// need to skip the upstream call entirely — tangling that into code that also serves the working
// breakpoint feature would raise regression risk for no benefit. This reuses the same primitives
// (newAcc/appendBounded/filterHeaders/decodeBody/sendUpstreamBuffered/recordBuffered) instead.
async function forwardChaos(opts) {
  const { clientReq, clientRes, scheme, displayHost, url, decrypted, rule } = opts;
  const startedAt = Date.now();
  const action = rule.action;
  const chaosNote = { ruleId: rule.id, action: action.type };

  // Buffer the whole request body first (bounded) — needed for capture/logging regardless of which
  // action fires, and (for keep-alive correctness) the client's request must be fully drained before
  // we respond, exactly like forwardCaptureBuffered's own first step.
  const reqAcc = newAcc();
  await new Promise((res) => {
    clientReq.on("data", (chunk) => appendBounded(reqAcc, chunk));
    clientReq.on("end", res);
    clientReq.on("error", res);
  });
  const method = clientReq.method;
  const reqHeaders = filterHeaders(clientReq.headers);
  const reqBody = decodeBody(Buffer.concat(reqAcc.chunks), clientReq.headers["content-encoding"]);
  const reqTruncated = reqAcc.truncated;

  // `drop`: never contact the real upstream — reset the connection immediately, no response ever
  // sent. Simulates the client-observed effect of a dropped connection.
  if (action.type === "drop") {
    try {
      clientReq.socket.destroy();
    } catch {
      /* already gone */
    }
    recordBuffered({
      startedAt,
      method,
      url,
      scheme,
      displayHost,
      reqHeaders,
      reqBody,
      reqBytes: reqAcc.length,
      reqTruncated,
      decrypted,
      status: 0,
      error: "Dropped by Chaos Mode",
      breakpointed: false,
      chaos: chaosNote
    });
    return;
  }

  // `error`: never contact the real upstream either — a side-effecting POST/PUT genuinely will not
  // reach the real backend when this fires (documented, intended: cheaper than calling upstream and
  // discarding the result, and correctly simulates "the service is down/erroring").
  if (action.type === "error") {
    const body = action.body || JSON.stringify({ error: "Injected by Chaos Mode", status: action.status });
    const outBuf = Buffer.from(body, "utf8");
    try {
      if (!clientRes.headersSent) clientRes.writeHead(action.status, { "content-type": "application/json" });
      clientRes.end(outBuf);
    } catch {
      try {
        clientRes.destroy();
      } catch {
        /* already gone */
      }
    }
    recordBuffered({
      startedAt,
      method,
      url,
      scheme,
      displayHost,
      reqHeaders,
      reqBody,
      reqBytes: reqAcc.length,
      reqTruncated,
      decrypted,
      status: action.status,
      resHeaders: { "content-type": "application/json" },
      resBody: body,
      resBytes: outBuf.length,
      breakpointed: false,
      chaos: chaosNote
    });
    return;
  }

  // `latency` / `corrupt`: the real response is fetched for real, then delayed or mutated.
  let target;
  try {
    target = new URL(url);
  } catch {
    if (!clientRes.headersSent) clientRes.writeHead(502, { "content-type": "text/plain" });
    clientRes.end("Beacon: malformed URL.");
    return;
  }
  const host = target.hostname;
  const port = Number(target.port) || (scheme === "https" ? 443 : 80);
  const upHeaders = { ...reqHeaders };
  for (const k of Object.keys(upHeaders)) if (k.toLowerCase() === "content-length") delete upHeaders[k];
  const bodyBuf = reqBody ? Buffer.from(reqBody, "utf8") : null;

  const up = await sendUpstreamBuffered({
    scheme,
    host,
    port,
    method,
    path: `${target.pathname}${target.search}` || "/",
    headers: upHeaders,
    bodyBuf
  });
  if (up.error) {
    if (!clientRes.headersSent) clientRes.writeHead(502, { "content-type": "text/plain" });
    clientRes.end(`Beacon: upstream error — ${up.error}`);
    recordBuffered({
      startedAt,
      method,
      url,
      scheme,
      displayHost,
      reqHeaders,
      reqBody,
      reqBytes: bodyBuf ? bodyBuf.length : 0,
      reqTruncated,
      decrypted,
      status: 0,
      error: up.error,
      breakpointed: false,
      chaos: chaosNote
    });
    return;
  }

  let status = up.status;
  let resHeaders = up.headers;
  let resBody = up.body;
  let resTruncated = up.truncated;

  if (action.type === "latency") {
    const delay = jitteredDelay(action.delayMs, action.jitterMs);
    if (delay > 0) await sleep(delay);
  } else {
    // corrupt: mutate the decoded body. NOTE — sendUpstreamBuffered already decompressed gzip/br/
    // deflate before we ever saw the bytes, so this operates on plain decoded content (a truncated/
    // garbled JSON or HTML body), not raw compressed bytes. That's a deliberate, documented choice
    // consistent with the rest of the buffered pipeline, not a bug to "fix" later.
    let buf = Buffer.from(resBody, "utf8");
    buf = action.mode === "flip" ? flipBytes(buf, action.percent) : truncateBody(buf, action.bytes);
    resBody = buf.toString("utf8");
    resTruncated = false;
  }

  const outHeaders = stripContentHeaders(resHeaders);
  const outBuf = resBody ? Buffer.from(resBody, "utf8") : Buffer.alloc(0);
  try {
    if (!clientRes.headersSent) clientRes.writeHead(status || 502, outHeaders);
    clientRes.end(outBuf);
  } catch {
    try {
      clientRes.destroy();
    } catch {
      /* already gone */
    }
  }

  recordBuffered({
    startedAt,
    method,
    url,
    scheme,
    displayHost,
    reqHeaders,
    reqBody,
    reqBytes: bodyBuf ? bodyBuf.length : 0,
    reqTruncated,
    decrypted,
    status,
    resHeaders: outHeaders,
    resBody,
    resBytes: outBuf.length,
    resTruncated,
    breakpointed: false,
    chaos: chaosNote
  });
}

// Landing page shown when someone opens the proxy port directly in a browser (an origin-form
// request, not a proxied one) — turns the cryptic 400 into a helpful explanation.
function landingPage(port) {
  const addr = `127.0.0.1:${port || "?"}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Orbittest Beacon — Proxy</title>
<style>
  :root{color-scheme:dark}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:32px;
    font:14px/1.6 -apple-system,'Segoe UI',Inter,system-ui,sans-serif;color:#dce4f2;
    background:radial-gradient(60vmax 60vmax at 70% -10%,rgba(34,211,238,.12),transparent 60%),
      radial-gradient(60vmax 60vmax at 10% 110%,rgba(139,92,246,.12),transparent 60%),#0a0d15}
  .card{width:100%;max-width:520px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.09);
    border-radius:18px;padding:30px 30px 26px;box-shadow:0 30px 80px -20px rgba(0,0,0,.6)}
  .badge{display:inline-flex;align-items:center;gap:8px;font-size:12px;font-weight:700;letter-spacing:.04em;
    text-transform:uppercase;color:#34d399;background:rgba(52,211,153,.1);border:1px solid rgba(52,211,153,.35);
    padding:5px 11px;border-radius:999px}
  .dot{width:8px;height:8px;border-radius:50%;background:#34d399;box-shadow:0 0 8px #34d399}
  h1{font-size:20px;margin:18px 0 8px;letter-spacing:-.01em}
  p{color:#9aa3b8;margin:0 0 16px}
  .addr{display:flex;align-items:center;gap:10px;font-family:'Cascadia Code',Consolas,monospace;font-size:15px;
    color:#7dd3fc;background:#0b0f19;border:1px solid rgba(255,255,255,.08);border-radius:11px;padding:11px 14px;margin-bottom:20px}
  ol{margin:0;padding-left:20px;color:#c3cbdc}
  li{margin-bottom:8px}
  b{color:#eaf0fb}
  .foot{margin-top:20px;padding-top:16px;border-top:1px solid rgba(255,255,255,.06);font-size:12px;color:#5b6478}
</style></head><body>
  <div class="card">
    <span class="badge"><span class="dot"></span>Beacon proxy is running</span>
    <h1>This is a proxy, not a web page</h1>
    <p>You opened Beacon's proxy address directly. Beacon doesn't serve pages — it captures traffic that is <b>routed through</b> it.</p>
    <div class="addr">${addr}</div>
    <ol>
      <li>In Orbittest, open <b>Beacon settings</b> and enable <b>Auto-route system traffic</b> before pressing Start — then just browse normally.</li>
      <li>Or set your browser/OS <b>HTTP proxy</b> to <b>${addr}</b>, then visit real sites (e.g. <b>https://example.com</b>).</li>
      <li>Every request your apps make will then appear live in the Beacon panel.</li>
    </ol>
    <div class="foot">Orbittest_Client · Beacon capturing proxy</div>
  </div>
</body></html>`;
}

// Plain-HTTP forward proxy: the request line carries an absolute URL. A request that isn't in
// absolute form means a browser opened the proxy port directly — show the landing page.
function onRequest(clientReq, clientRes) {
  if (!/^https?:\/\//i.test(clientReq.url || "")) {
    // Cert-download endpoint (mitm.it-style): a device pointed at the proxy can fetch the public CA
    // here to trust it. Only the PUBLIC certificate is ever served — never the private key.
    const reqPath = (clientReq.url || "/").split("?")[0];
    if (reqPath === "/cert" || reqPath === "/beacon-ca.pem" || reqPath === "/beacon-ca.crt") {
      if (!ca.exists()) {
        clientRes.writeHead(404, { "content-type": "text/plain" });
        clientRes.end("Beacon: no certificate has been generated yet (enable Decrypt HTTPS first).");
        return;
      }
      clientRes.writeHead(200, {
        "content-type": "application/x-x509-ca-cert",
        "content-disposition": 'attachment; filename="orbittest-beacon-ca.crt"',
        "cache-control": "no-store"
      });
      clientRes.end(ca.getCertPem());
      return;
    }
    clientRes.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    clientRes.end(landingPage(state.port));
    return;
  }
  let target;
  try {
    target = new URL(clientReq.url);
  } catch {
    clientRes.writeHead(400, { "content-type": "text/plain" });
    clientRes.end("Beacon: malformed proxy request URL.");
    return;
  }
  if (target.protocol !== "http:") {
    clientRes.writeHead(400, { "content-type": "text/plain" });
    clientRes.end("Beacon: only http:// is proxied on this path.");
    return;
  }
  const url = target.toString();
  const bp = { method: clientReq.method, url, host: target.host };
  if (matchBreakpoint("request", bp) || matchBreakpoint("response", bp)) {
    void forwardCaptureBuffered({
      clientReq,
      clientRes,
      scheme: "http",
      displayHost: target.host,
      url,
      decrypted: false
    });
    return;
  }
  const chaosRule = rollChaos(bp);
  if (chaosRule) {
    void forwardChaos({
      clientReq,
      clientRes,
      scheme: "http",
      displayHost: target.host,
      url,
      decrypted: false,
      rule: chaosRule
    });
    return;
  }
  forwardCapture({
    clientReq,
    clientRes,
    transport: http,
    scheme: "http",
    host: target.hostname,
    port: target.port || 80,
    displayHost: target.host,
    reqPath: `${target.pathname}${target.search}`,
    url
  });
}

// Decrypted-HTTPS leg: the request arrives over our terminated TLS, so it's an ordinary
// origin-form HTTP request. The real host comes from SNI (authoritative); the port from Host.
function onDecryptedRequest(clientReq, clientRes) {
  const sni = clientReq.socket.servername || "";
  const hostHeader = clientReq.headers.host || sni;
  const colon = hostHeader.lastIndexOf(":");
  const port = colon > 0 ? parseInt(hostHeader.slice(colon + 1), 10) || 443 : 443;
  const host = sni || (colon > 0 ? hostHeader.slice(0, colon) : hostHeader);
  const url = `https://${hostHeader || host}${clientReq.url}`;
  const bp = { method: clientReq.method, url, host: hostHeader || host };
  if (matchBreakpoint("request", bp) || matchBreakpoint("response", bp)) {
    void forwardCaptureBuffered({
      clientReq,
      clientRes,
      scheme: "https",
      displayHost: hostHeader || host,
      url,
      decrypted: true
    });
    return;
  }
  const chaosRule = rollChaos(bp);
  if (chaosRule) {
    void forwardChaos({
      clientReq,
      clientRes,
      scheme: "https",
      displayHost: hostHeader || host,
      url,
      decrypted: true,
      rule: chaosRule
    });
    return;
  }
  forwardCapture({
    clientReq,
    clientRes,
    transport: https,
    scheme: "https",
    host,
    port,
    displayHost: hostHeader || host,
    reqPath: clientReq.url,
    url,
    decrypted: true
  });
}

// ---------- HTTPS tunnel (CONNECT) ----------

function blindTunnel(req, clientSocket, head, host, port, startedAt) {
  let up = 0;
  let down = 0;
  let recorded = false;
  const record = () => {
    if (recorded) return;
    recorded = true;
    counters.tunnels++;
    counters.bytesIn += down;
    counters.bytesOut += up;
    pushEntry({
      id: `bt_${seq + 1}_${startedAt}`,
      ts: startedAt,
      tunnel: true,
      method: "CONNECT",
      scheme: "https",
      host: `${host}:${port}`,
      path: "",
      url: `https://${host}${port === 443 ? "" : `:${port}`}`,
      status: 200,
      ok: true,
      durationMs: Date.now() - startedAt,
      mime: "",
      reqHeaders: filterHeaders(req.headers),
      resHeaders: {},
      reqBody: "",
      resBody: "",
      reqTruncated: false,
      resTruncated: false,
      reqBytes: up,
      resBytes: down,
      note: "Encrypted HTTPS tunnel — turn on Decrypt HTTPS to see its contents."
    });
  };

  const serverSocket = net.connect(port, host, () => {
    clientSocket.write("HTTP/1.1 200 Connection Established\r\nProxy-Agent: Orbittest-Beacon\r\n\r\n");
    if (head && head.length) {
      up += head.length;
      serverSocket.write(head);
    }
    clientSocket.on("data", (c) => (up += c.length));
    serverSocket.on("data", (c) => (down += c.length));
    serverSocket.pipe(clientSocket);
    clientSocket.pipe(serverSocket);
  });
  const teardown = () => {
    record();
    clientSocket.destroy();
    serverSocket.destroy();
  };
  serverSocket.on("error", teardown);
  clientSocket.on("error", teardown);
  serverSocket.on("close", () => {
    record();
    clientSocket.destroy();
  });
  clientSocket.on("close", () => {
    record();
    serverSocket.destroy();
  });
}

function onConnect(req, clientSocket, head) {
  const startedAt = Date.now();
  const colon = req.url.lastIndexOf(":");
  const host = colon > 0 ? req.url.slice(0, colon) : req.url;
  const port = parseInt(req.url.slice(colon + 1), 10) || 443;
  if (!host) {
    clientSocket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return;
  }

  // Decryption ON and this host is in scope → hand the tunnel to our internal HTTPS endpoint,
  // which terminates TLS with a per-host cert minted by the trusted local CA, decrypts, captures,
  // and re-forwards upstream. Hosts outside the allowlist fall through to the blind tunnel.
  if (decryptEnabled && fakeServer && shouldDecryptHost(host)) {
    clientSocket.on("error", () => {});
    clientSocket.write("HTTP/1.1 200 Connection Established\r\nProxy-Agent: Orbittest-Beacon\r\n\r\n");
    const conn = net.connect(fakeServer.address().port, "127.0.0.1", () => {
      if (head && head.length) conn.write(head);
      clientSocket.pipe(conn);
      conn.pipe(clientSocket);
    });
    // Tear down BOTH directions whichever side ends first, so no half-open socket lingers and
    // blocks the servers from closing on stop().
    conn.on("error", () => clientSocket.destroy());
    conn.on("close", () => clientSocket.destroy());
    clientSocket.on("close", () => conn.destroy());
    return;
  }

  // Decryption OFF → blind tunnel: secure traffic passes through untouched.
  blindTunnel(req, clientSocket, head, host, port, startedAt);
}

// ---------- internal TLS-terminating endpoint (only used while decrypting) ----------

function startFakeServer() {
  return new Promise((resolve, reject) => {
    if (fakeServer) {
      resolve();
      return;
    }
    const fallback = ca.issueLeaf("localhost");
    const srv = https.createServer(
      {
        key: fallback.keyPem,
        cert: fallback.certPem,
        // Mint (and cache) a certificate per requested host, signed by the local CA.
        SNICallback: (servername, cb) => {
          try {
            const leaf = ca.issueLeaf(servername);
            cb(null, tls.createSecureContext({ key: leaf.keyPem, cert: leaf.certPem }));
          } catch (err) {
            cb(err);
          }
        }
      },
      onDecryptedRequest
    );
    trackSockets(srv);
    srv.on("upgrade", onUpgrade); // wss:// handshakes (decrypted leg)
    srv.on("clientError", (_err, socket) => {
      try {
        socket.destroy();
      } catch {
        /* gone */
      }
    });
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      fakeServer = srv;
      resolve();
    });
  });
}

async function stopFakeServer() {
  if (!fakeServer) return;
  const srv = fakeServer;
  fakeServer = null;
  await closeServer(srv);
}

// ---------- lifecycle ----------

function getState() {
  return {
    running: state.running,
    port: state.port,
    error: state.error,
    decrypt: decryptEnabled,
    verifyUpstream,
    decryptHosts: [...decryptHosts],
    bodyCap,
    lan: lanEnabled,
    lanAddress: lanEnabled && state.running ? lanAddress() : null,
    breakpoints: {
      enabled: breakpointsEnabled,
      rules: breakpointRules.map((r) => ({ ...r })),
      pending: pendingBreaks.size
    },
    chaos: {
      enabled: chaosEnabled,
      rules: chaosRules.map((r) => ({ ...r }))
    },
    captured: entries.length,
    counters: { ...counters },
    lifetime: {
      ...lifetime,
      status: { ...lifetime.status },
      latHist: [...lifetime.latHist],
      edges: [...LAT_EDGES],
      // True once older exchanges have been evicted, i.e. the live buffer is a subset of the
      // session — the renderer uses this to label charts/tables as "recent" honestly.
      capped: lifetime.transactions + lifetime.tunnels > entries.length
    }
  };
}

// Build a standard HAR 1.2 archive from the captured HTTP/decrypted exchanges (tunnels excluded —
// they have no readable request/response). Lets users take a capture into other tools, attach it
// to a bug report, or diff it later — the industry-standard interchange format.
function toHar() {
  const harEntries = [];
  for (const e of entries) {
    if (e.tunnel) continue;
    const toPairs = (obj) =>
      Object.entries(obj || {}).map(([name, value]) => ({ name, value: String(value) }));
    let queryString = [];
    try {
      queryString = [...new URL(e.url).searchParams].map(([name, value]) => ({ name, value }));
    } catch {
      /* non-absolute url — leave empty */
    }
    const reqHeaders = e.reqHeaders || {};
    const resHeaders = e.resHeaders || {};
    const request = {
      method: e.method,
      url: e.url,
      httpVersion: "HTTP/1.1",
      headers: toPairs(reqHeaders),
      queryString,
      cookies: [],
      headersSize: -1,
      bodySize: e.reqBytes || 0
    };
    if (e.reqBody) {
      request.postData = {
        mimeType: reqHeaders["content-type"] || "application/octet-stream",
        text: e.reqBody
      };
    }
    harEntries.push({
      startedDateTime: new Date(e.ts).toISOString(),
      time: e.durationMs || 0,
      request,
      response: {
        status: e.status || 0,
        statusText: "",
        httpVersion: "HTTP/1.1",
        headers: toPairs(resHeaders),
        cookies: [],
        content: { size: e.resBytes || 0, mimeType: e.mime || "", text: e.resBody || "" },
        redirectURL: resHeaders.location || "",
        headersSize: -1,
        bodySize: e.resBytes || 0
      },
      cache: {},
      timings: { send: 0, wait: e.durationMs || 0, receive: 0 },
      _decrypted: Boolean(e.decrypted),
      ...(e.error ? { _error: e.error } : {})
    });
  }
  return {
    log: { version: "1.2", creator: { name: "Orbittest Beacon", version: "1.0" }, entries: harEntries }
  };
}

// ---------- session persistence (save / reopen / diff) ----------
//
// Captured traffic is in-memory only by default. Saving is an EXPLICIT action and redacts detected
// secrets by default (Authorization/Cookie/API-key headers are dropped; bodies/URLs run through the
// same masker as Secret Guard), so a shared session file doesn't leak credentials. The user can opt
// to include secrets for their own private archive.
const SENSITIVE_HEADERS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "proxy-authorization",
  "x-api-key",
  "api-key",
  "apikey"
]);

function redactHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    out[k] = SENSITIVE_HEADERS.has(k.toLowerCase()) ? "<redacted>" : maskSecrets(String(v));
  }
  return out;
}

// Body redaction: the shared masker (Bearer/JWT/form-style) PLUS JSON-style secret fields like
// "password": "…" / "token": "…", which the form-oriented masker doesn't catch.
function maskBody(text) {
  return maskSecrets(String(text || "")).replace(
    /("(?:password|passwd|secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|client[_-]?secret)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi,
    '$1"<redacted>"'
  );
}

function exportSession(redact = true) {
  const list = entries.map((e) => ({
    id: e.id,
    ts: e.ts,
    method: e.method,
    scheme: e.scheme,
    host: e.host,
    path: e.path,
    url: redact ? maskSecrets(e.url) : e.url,
    status: e.status,
    ok: e.ok,
    tunnel: Boolean(e.tunnel),
    ws: Boolean(e.ws),
    decrypted: Boolean(e.decrypted),
    durationMs: e.durationMs,
    mime: e.mime,
    reqBytes: e.reqBytes,
    resBytes: e.resBytes,
    error: e.error || null,
    reqHeaders: redact ? redactHeaders(e.reqHeaders) : e.reqHeaders || {},
    resHeaders: redact ? redactHeaders(e.resHeaders) : e.resHeaders || {},
    reqBody: redact ? maskBody(e.reqBody) : e.reqBody || "",
    resBody: redact ? maskBody(e.resBody) : e.resBody || "",
    note: e.note || undefined,
    messages: e.ws ? e.messages : undefined
  }));
  return {
    orbittestBeaconSession: 1,
    savedAt: new Date().toISOString(),
    redacted: Boolean(redact),
    count: list.length,
    entries: list
  };
}

// Load a saved session into the buffer for viewing/diffing (replaces the current buffer). Refuses
// to clobber a live capture so an open session can't silently drop in-flight traffic.
function loadSession(session) {
  if (state.running) return { ok: false, error: "Stop capture before opening a saved session." };
  const incoming = Array.isArray(session?.entries) ? session.entries : null;
  if (!incoming) return { ok: false, error: "Not a valid Beacon session file." };
  entries = [];
  seq = 0;
  lifetime = freshLifetime();
  for (const e of incoming.slice(0, ENTRY_CAP)) {
    pushEntry({
      ...e,
      ts: e.ts || Date.now(),
      reqHeaders: e.reqHeaders || {},
      resHeaders: e.resHeaders || {},
      reqBody: e.reqBody || "",
      resBody: e.resBody || "",
      reqTruncated: false,
      resTruncated: false,
      replayed: false,
      breakpointed: false,
      messages: e.ws ? e.messages || [] : undefined,
      note: e.note
    });
  }
  return { ok: true, count: entries.length };
}

// ---------- Edit & Resend (replay) ----------
//
// Take a request the user composed (typically by editing a captured exchange) and send it again
// through the same forward-and-capture path, recording the result as a new entry flagged
// `replayed: true`. This is the "Compose / Repeat / Edit & Resend" workflow from Charles/Proxyman.
//
// Security: this issues an outbound request from the main process, so it is treated with the same
// care as the proxy itself —
//   1. Only http(s) URLs are allowed (no file:, data:, etc.).
//   2. Hop-by-hop headers are stripped, and any header carrying CR/LF/NUL is rejected outright so a
//      crafted value can't smuggle a second request or split the header block.
//   3. Upstream TLS is verified exactly as the proxy does (respects verifyUpstream + AIA repair).
//   4. The recorded request/response bodies are bounded by the same bodyCap.
// The renderer can already send arbitrary requests via the core API client, so replay adds no new
// capability class — it just routes through Beacon so the result lands in the capture timeline.
const REPLAY_TIMEOUT_MS = 30000;

function sanitizeReplayHeaders(raw, fallbackHost) {
  const headers = {};
  for (const [k, v] of Object.entries(raw || {})) {
    if (isHopByHop(k)) continue;
    const name = String(k);
    const value = String(v == null ? "" : v);
    // Reject control characters that could split or smuggle headers (request-splitting guard).
    if (/[\r\n\0]/.test(name) || /[\r\n\0]/.test(value)) return null;
    if (!name.trim()) continue;
    headers[name] = value;
  }
  if (fallbackHost && !Object.keys(headers).some((h) => h.toLowerCase() === "host")) {
    headers.Host = fallbackHost;
  }
  return headers;
}

function replay(opts) {
  return new Promise((resolve) => {
    const method =
      String(opts?.method || "GET")
        .toUpperCase()
        .trim() || "GET";
    if (!/^[A-Z]+$/.test(method)) {
      resolve({ ok: false, error: "Invalid HTTP method." });
      return;
    }
    let target;
    try {
      target = new URL(String(opts?.url || ""));
    } catch {
      resolve({ ok: false, error: "Invalid URL — cannot replay." });
      return;
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      resolve({ ok: false, error: "Only http:// and https:// URLs can be replayed." });
      return;
    }
    const scheme = target.protocol === "https:" ? "https" : "http";
    const transport = scheme === "https" ? https : http;
    const host = target.hostname;
    const port = Number(target.port) || (scheme === "https" ? 443 : 80);
    const reqPath = `${target.pathname}${target.search}` || "/";
    const key = `${host}:${port}`;

    const headers = sanitizeReplayHeaders(opts?.headers, target.host);
    if (!headers) {
      resolve({ ok: false, error: "A header contains illegal characters (CR, LF, or NUL)." });
      return;
    }

    const hasBody = opts?.body != null && opts.body !== "" && method !== "GET" && method !== "HEAD";
    const bodyText = hasBody ? String(opts.body) : "";
    const bodyBuf = hasBody ? Buffer.from(bodyText, "utf8") : null;
    const startedAt = Date.now();
    let retried = false;
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const buildOptions = () => {
      const o = { host, port, method, path: reqPath, headers };
      if (scheme === "https") {
        o.servername = host;
        o.rejectUnauthorized = verifyUpstream;
        const caList = caListFor(key);
        if (caList) o.ca = caList;
      }
      return o;
    };

    const record = (extra) => {
      const status = extra.status || 0;
      const id = `br_${seq + 1}_${startedAt}`;
      pushEntry({
        id,
        ts: startedAt,
        tunnel: false,
        decrypted: scheme === "https",
        replayed: true,
        method,
        scheme,
        host: target.host,
        path: reqPath,
        url: target.toString(),
        status,
        ok: !extra.error && status >= 100 && status < 400,
        error: extra.error || undefined,
        durationMs: Date.now() - startedAt,
        mime: extra.mime || "",
        reqHeaders: headers,
        resHeaders: extra.resHeaders || {},
        reqBody: bodyText.slice(0, bodyCap),
        resBody: extra.resBody || "",
        reqTruncated: bodyText.length > bodyCap,
        resTruncated: extra.resTruncated || false,
        reqBytes: bodyBuf ? bodyBuf.length : 0,
        resBytes: extra.resBytes || 0
      });
      return id;
    };

    const send = () => {
      let proxyReq;
      const onError = (err) => {
        // Same incomplete-chain repair the proxy does. Safe to replay here because the whole body
        // is buffered (not a one-shot stream), so re-sending after fetching the intermediate is fine.
        if (
          scheme === "https" &&
          verifyUpstream &&
          !retried &&
          !aiaCache.has(key) &&
          TLS_VERIFY_CODES.has(err.code)
        ) {
          retried = true;
          resolveAia(host, port)
            .then(() => {
              if (caListFor(key)) {
                send();
              } else {
                const message = upstreamErrorMessage(err);
                finish({ ok: false, id: record({ error: message }), error: message });
              }
            })
            .catch(() => {
              const message = upstreamErrorMessage(err);
              finish({ ok: false, id: record({ error: message }), error: message });
            });
          return;
        }
        const message = upstreamErrorMessage(err);
        finish({ ok: false, id: record({ error: message }), error: message });
      };
      try {
        proxyReq = transport.request(buildOptions(), (proxyRes) => {
          const resAcc = newAcc();
          proxyRes.on("data", (chunk) => appendBounded(resAcc, chunk));
          proxyRes.on("end", () => {
            counters.http++;
            counters.bytesIn += resAcc.length;
            counters.bytesOut += bodyBuf ? bodyBuf.length : 0;
            const id = record({
              status: proxyRes.statusCode || 0,
              mime: (proxyRes.headers["content-type"] || "").split(";")[0] || "",
              resHeaders: filterHeaders(proxyRes.headers),
              resBody: decodeBody(Buffer.concat(resAcc.chunks), proxyRes.headers["content-encoding"]),
              resTruncated: resAcc.truncated,
              resBytes: resAcc.length
            });
            finish({ ok: true, id, status: proxyRes.statusCode || 0 });
          });
          proxyRes.on("error", onError);
        });
      } catch (err) {
        // http.request throws synchronously on a malformed header name/value — treat as a failure.
        onError(err);
        return;
      }
      proxyReq.on("error", onError);
      proxyReq.setTimeout(REPLAY_TIMEOUT_MS, () => proxyReq.destroy(new Error("Replay timed out")));
      if (bodyBuf) proxyReq.write(bodyBuf);
      proxyReq.end();
    };
    send();
  });
}

/** Incremental list: rows with seq > sinceSeq (newest last), plus current state. */
function list(sinceSeq = 0) {
  const rows = [];
  for (const entry of entries) if (entry.seq > sinceSeq) rows.push(summarize(entry));
  return { ...getState(), rows };
}

/** Full detail (headers + bodies) for one captured exchange. */
function detail(id) {
  const entry = entries.find((item) => item.id === id);
  if (!entry) return null;
  return {
    ...summarize(entry),
    reqHeaders: entry.reqHeaders || {},
    resHeaders: entry.resHeaders || {},
    reqBody: entry.reqBody || "",
    resBody: entry.resBody || "",
    reqTruncated: entry.reqTruncated,
    resTruncated: entry.resTruncated,
    reqBytes: entry.reqBytes,
    note: entry.note || null,
    messages: entry.ws ? entry.messages.slice(-WS_MSG_CAP) : undefined
  };
}

function clear() {
  entries = [];
  seq = 0;
  lifetime = freshLifetime();
  return { ok: true };
}

function setBodyCap(bytes) {
  const n = Number(bytes);
  if (Number.isFinite(n) && n > 0) bodyCap = Math.min(MAX_BODY_CAP, Math.max(MIN_BODY_CAP, Math.round(n)));
  return getState();
}

function setDecryptHosts(list) {
  decryptHosts = (Array.isArray(list) ? list : [])
    .map((item) =>
      String(item || "")
        .trim()
        .toLowerCase()
    )
    .filter(Boolean)
    .slice(0, 200);
  return getState();
}

async function start(options) {
  if (typeof options?.verifyUpstream === "boolean") verifyUpstream = options.verifyUpstream;
  if (options?.bodyCap != null) setBodyCap(options.bodyCap);
  if (options?.decryptHosts != null) setDecryptHosts(options.decryptHosts);
  lanEnabled = Boolean(options?.lan); // opt-in device capture; defaults off every start
  if (server) {
    // Already running — allow toggling decryption without a restart.
    await setDecrypt(Boolean(options?.decrypt));
    return getState();
  }
  state.error = null;
  // Bring up decryption first so it's ready before the first CONNECT arrives.
  if (options?.decrypt) {
    try {
      ca.ensureCA();
      await startFakeServer();
      decryptEnabled = true;
    } catch (err) {
      decryptEnabled = false;
      return {
        running: false,
        port: null,
        error: `Could not start HTTPS decryption: ${err.message}`,
        decrypt: false
      };
    }
  } else {
    decryptEnabled = false;
  }

  return new Promise((resolve) => {
    server = http.createServer(onRequest);
    trackSockets(server);
    server.on("connect", onConnect);
    server.on("upgrade", onUpgrade); // plain ws:// handshakes
    server.on("clientError", (_err, socket) => {
      try {
        socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      } catch {
        /* socket already gone */
      }
    });
    server.once("error", (err) => {
      server = null;
      void stopFakeServer();
      decryptEnabled = false;
      state = { running: false, port: null, error: err.message, decrypt: false };
      resolve(getState());
    });
    // SECURITY: loopback by default. Bind to all interfaces ONLY when device capture is explicitly
    // opted in (lanEnabled) — that's the single, user-gated exception, reverted to loopback on stop.
    const bindHost = lanEnabled ? "0.0.0.0" : "127.0.0.1";
    server.listen(0, bindHost, () => {
      counters = { http: 0, tunnels: 0, decrypted: 0, bytesIn: 0, bytesOut: 0, startedAt: Date.now() };
      lifetime = freshLifetime();
      state = { running: true, port: server.address().port, error: null, decrypt: decryptEnabled };
      resolve(getState());
    });
  });
}

// Toggle decryption on a running proxy (no restart needed).
async function setDecrypt(on) {
  if (on && !decryptEnabled) {
    ca.ensureCA();
    await startFakeServer();
    decryptEnabled = true;
  } else if (!on && decryptEnabled) {
    decryptEnabled = false;
    await stopFakeServer();
  }
  state.decrypt = decryptEnabled;
  return getState();
}

function setVerifyUpstream(on) {
  verifyUpstream = Boolean(on);
  return getState();
}

async function stop() {
  flushPending("abort"); // release any paused exchanges so no client socket lingers
  await stopFakeServer();
  decryptEnabled = false;
  lanEnabled = false; // always revert to loopback-only when capture stops
  const srv = server;
  server = null;
  state = { running: false, port: null, error: null, decrypt: false };
  if (srv) await closeServer(srv);
  return getState();
}

module.exports = {
  start,
  stop,
  setDecrypt,
  setVerifyUpstream,
  setBodyCap,
  setDecryptHosts,
  getState,
  list,
  detail,
  clear,
  toHar,
  exportSession,
  loadSession,
  replay,
  setEmitter,
  setBreakpointsEnabled,
  setBreakpointRules,
  resolveBreakpoint,
  pendingList,
  setChaosEnabled,
  setChaosRules,
  // exported for unit tests
  matchBreakpoint,
  normalizeRule,
  ruleMatches,
  matchChaosRule,
  normalizeChaosRule,
  normalizeChaosAction,
  rollChaos,
  truncateBody,
  flipBytes,
  jitteredDelay,
  stripContentHeaders,
  isHopByHop,
  filterHeaders,
  appendBounded,
  newAcc,
  summarize,
  decodeBody,
  collectIntermediates,
  derToPem,
  fetchCert,
  requestHasBody,
  hostMatchesPattern,
  shouldDecryptHost,
  sanitizeReplayHeaders,
  parseWsFrames,
  wsHandshakeHeaders,
  BODY_CAP: DEFAULT_BODY_CAP,
  ENTRY_CAP
};
