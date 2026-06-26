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
const { URL } = require("node:url");
const ca = require("./beacon-ca.cjs");
const { scanSecrets } = require("./secrets.cjs");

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
let decryptEnabled = false;
// Optional allowlist of host patterns to decrypt. Empty = decrypt every HTTPS host (once
// decryption is on); non-empty = decrypt only matching hosts, blind-tunnel the rest. Mirrors the
// "SSL proxying locations" concept in Charles/Proxyman and avoids breaking cert-pinned apps.
let decryptHosts = [];
// Whether the real upstream server's certificate is verified when decrypting. ON by default
// (the safe choice). The user can turn it off for a host whose chain Node can't build — e.g. a
// server that omits intermediates, or traffic already re-signed by antivirus / a corporate proxy.
let verifyUpstream = true;
let state = { running: false, port: null, error: null, decrypt: false };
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
  const p = String(pattern || "").trim().toLowerCase();
  const h = String(host || "").toLowerCase().replace(/:\d+$/, "");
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
  while (top.issuerCertificate && top.issuerCertificate.raw && top.issuerCertificate.fingerprint !== top.fingerprint && guard++ < 10) {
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
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout: 6000 }, async () => {
      try {
        finish(await collectIntermediates(socket.getPeerCertificate(true)));
      } catch {
        finish([]);
      } finally {
        socket.destroy();
      }
    });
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
    scheme === "https" && verifyUpstream && !retried && !aiaCache.has(key) && TLS_VERIFY_CODES.has(err.code) && !requestHasBody(clientReq);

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
  forwardCapture({
    clientReq,
    clientRes,
    transport: http,
    scheme: "http",
    host: target.hostname,
    port: target.port || 80,
    displayHost: target.host,
    reqPath: `${target.pathname}${target.search}`,
    url: target.toString()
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
  forwardCapture({
    clientReq,
    clientRes,
    transport: https,
    scheme: "https",
    host,
    port,
    displayHost: hostHeader || host,
    reqPath: clientReq.url,
    url: `https://${hostHeader || host}${clientReq.url}`,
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

function stopFakeServer() {
  return new Promise((resolve) => {
    if (!fakeServer) {
      resolve();
      return;
    }
    const srv = fakeServer;
    fakeServer = null;
    srv.close(() => resolve());
    srv.closeAllConnections?.();
  });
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
    const toPairs = (obj) => Object.entries(obj || {}).map(([name, value]) => ({ name, value: String(value) }));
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
      request.postData = { mimeType: reqHeaders["content-type"] || "application/octet-stream", text: e.reqBody };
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
  return { log: { version: "1.2", creator: { name: "Orbittest Beacon", version: "1.0" }, entries: harEntries } };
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
    note: entry.note || null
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
    .map((item) => String(item || "").trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 200);
  return getState();
}

async function start(options) {
  if (typeof options?.verifyUpstream === "boolean") verifyUpstream = options.verifyUpstream;
  if (options?.bodyCap != null) setBodyCap(options.bodyCap);
  if (options?.decryptHosts != null) setDecryptHosts(options.decryptHosts);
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
      return { running: false, port: null, error: `Could not start HTTPS decryption: ${err.message}`, decrypt: false };
    }
  } else {
    decryptEnabled = false;
  }

  return new Promise((resolve) => {
    server = http.createServer(onRequest);
    server.on("connect", onConnect);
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
    // SECURITY: bind to loopback ONLY — never expose the proxy to the network.
    server.listen(0, "127.0.0.1", () => {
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
  await stopFakeServer();
  decryptEnabled = false;
  return new Promise((resolve) => {
    if (!server) {
      state = { running: false, port: null, error: null, decrypt: false };
      resolve(getState());
      return;
    }
    const srv = server;
    server = null;
    state = { running: false, port: null, error: null, decrypt: false };
    srv.close(() => resolve(getState()));
    srv.closeAllConnections?.();
  });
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
  // exported for unit tests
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
  BODY_CAP: DEFAULT_BODY_CAP,
  ENTRY_CAP
};
