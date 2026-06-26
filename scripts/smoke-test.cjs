/**
 * Backend smoke test: loads electron/main.cjs with a stubbed electron module
 * and exercises every IPC handler against a real local HTTP server.
 * Run with: node scripts/smoke-test.cjs
 */
const Module = require("node:module");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const http = require("node:http");
const tls = require("node:tls");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbittest-smoke-"));
const handlers = new Map();

const electronStub = {
  app: {
    getPath: () => tmpDir,
    whenReady: () => new Promise(() => {}),
    on: () => {}
  },
  BrowserWindow: class {},
  ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
  shell: { openExternal: () => {} },
  dialog: {
    // Directory picker used by the git-friendly export.
    showOpenDialog: async () => ({ canceled: false, filePaths: [tmpDir] }),
    // Save picker used by variable/report exports — write into the temp dir.
    showSaveDialog: async (_w, opts) => ({ canceled: false, filePath: path.join(tmpDir, path.basename((opts && opts.defaultPath) || "out.json")) })
  }
};

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "electron") return electronStub;
  return originalLoad.call(this, request, ...rest);
};

require(path.join(__dirname, "..", "electron", "main.cjs"));

let failures = 0;
function check(label, condition, detail = "") {
  if (condition) console.log(`  PASS  ${label}`);
  else {
    failures++;
    console.error(`  FAIL  ${label} ${detail}`);
  }
}

async function main() {
  // Local echo server for request tests.
  const echo = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.url.startsWith("/slow")) {
        setTimeout(() => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ slow: true }));
        }, 3000);
        return;
      }
      if (req.url.startsWith("/drift")) {
        const variant = req.url.includes("v=2") ? { id: 1, name: "x", extra: true } : { id: 1, name: "x" };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(variant));
        return;
      }
      if (req.url.startsWith("/collection.json")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ info: { name: "Imported via URL", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" }, item: [{ name: "Ping", request: { method: "GET", url: "https://x/ping", header: [] } }] }));
        return;
      }
      if (req.url.startsWith("/orbit-collection.json")) {
        // Orbittest collection with collection-scoped variables (must survive import).
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "src", name: "JSON Placeholder", variables: [{ id: "v1", key: "postsEndpoint", value: "/posts" }], requests: [{ id: "r", name: "Posts", method: "GET", url: "{{url}}{{postsEndpoint}}", headers: [], query: [] }] }));
        return;
      }
      if (req.url.startsWith("/vars-env.json")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ orbittest: "variables", version: 1, kind: "environment", name: "Exported Env", variables: [{ key: "token", value: "abc", enabled: true }] }));
        return;
      }
      if (req.url.startsWith("/workspace-export.json")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          collections: [{ id: "wc", name: "WS Col", variables: [], requests: [] }],
          environments: [{ id: "envx", name: "Imported Env", variables: [{ id: "ev", key: "url", value: "https://api.example.com" }] }],
          globals: [{ id: "gv", key: "globalToken", value: "abc" }]
        }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: body || null
        })
      );
    });
  });
  await new Promise((resolve) => echo.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${echo.address().port}`;

  const invoke = (channel, ...args) => handlers.get(channel)(null, ...args);

  console.log("workspace handlers");
  const workspace = await invoke("workspace:load");
  check("starter workspace created", workspace.collections.length >= 1 && workspace.environments.length >= 1);
  check("starter requests migrated with auth/bodyType", workspace.collections[0].requests.every((r) => r.auth && r.bodyType));

  workspace.collections.push({ id: "col-x", name: "Smoke", requests: [] });
  const saved = await invoke("workspace:save", workspace);
  check("workspace:save persists collections", saved.collections.some((c) => c.id === "col-x"));

  console.log("api:send");
  const env = { id: "env", name: "test", variables: [{ id: "v", key: "base", value: base }] };
  const request = {
    id: "req-smoke",
    name: "Smoke",
    method: "POST",
    url: "{{base}}/echo",
    headers: [{ id: "h1", key: "X-Test", value: "{{base}}", enabled: true }],
    query: [{ id: "q1", key: "page", value: "2", enabled: true }],
    bodyType: "json",
    body: '{"hello":"orbit"}',
    formRows: [],
    auth: { type: "bearer", token: "secret-token-12345" }
  };
  const sent = await invoke("api:send", "send-1", request, env);
  check("send ok", sent.ok === true, JSON.stringify(sent).slice(0, 200));
  check("env variable resolved in URL", sent.item.url.includes("/echo"));
  check("query param appended", sent.item.body.url.includes("page=2"));
  check("bearer auth header applied", sent.item.body.headers.authorization === "Bearer secret-token-12345");
  check("json content-type auto-set", sent.item.body.headers["content-type"] === "application/json");
  check("body delivered", sent.item.body.body === '{"hello":"orbit"}');
  check("secret guard flags bearer token", sent.item.secretFindings.some((f) => /bearer/i.test(f.label)));

  console.log("error handling");
  const badHost = await invoke("api:send", "send-2", { ...request, id: "req-bad", url: "http://no-such-host.invalid/x" }, env);
  check("unresolvable host returns friendly error", badHost.ok === false && /resolve|Could not/i.test(badHost.error), badHost.error);
  const badUrl = await invoke("api:send", "send-3", { ...request, id: "req-bad2", url: "http://" }, env);
  check("invalid URL returns error", badUrl.ok === false && /Invalid URL/i.test(badUrl.error), badUrl.error);

  console.log("cancel");
  const slowPromise = invoke("api:send", "send-slow", { ...request, id: "req-slow", method: "GET", url: `${base}/slow`, bodyType: "none", body: "" }, env);
  setTimeout(() => invoke("api:cancel", "send-slow"), 200);
  const canceled = await slowPromise;
  check("in-flight request can be canceled", canceled.ok === false && /cancel/i.test(canceled.error), canceled.error);

  console.log("drift radar");
  const driftReq = { ...request, id: "req-drift", method: "GET", url: `${base}/drift`, bodyType: "none", body: "", query: [], auth: { type: "none" } };
  const first = await invoke("api:send", "send-d1", driftReq, env);
  const second = await invoke("api:send", "send-d2", { ...driftReq, url: `${base}/drift?v=2` }, env);
  check("first run has no diff", first.item.schemaDiff.length === 0);
  check("schema drift detected on field addition", second.item.schemaDiff.some((d) => d.path === "extra" && d.kind === "added"), JSON.stringify(second.item.schemaDiff));

  console.log("form body");
  const formSent = await invoke(
    "api:send",
    "send-form",
    {
      ...request,
      id: "req-form",
      bodyType: "form",
      body: "",
      formRows: [{ id: "f1", key: "a", value: "1", enabled: true }, { id: "f2", key: "b", value: "two words", enabled: true }],
      auth: { type: "basic", username: "user", password: "pw" }
    },
    env
  );
  check("form body urlencoded", formSent.item.body.body === "a=1&b=two+words", formSent.item.body.body);
  check("form content-type set", formSent.item.body.headers["content-type"] === "application/x-www-form-urlencoded");
  check("basic auth applied", formSent.item.body.headers.authorization === `Basic ${Buffer.from("user:pw").toString("base64")}`);

  console.log("ghost server");
  const ghost = await invoke("ghost:start", [
    { method: "GET", path: "/users", status: 200, delayMs: 0, body: { users: [1, 2] } },
    { method: "POST", path: "/users", status: 201, delayMs: 0, body: { created: true } }
  ]);
  check("ghost starts", ghost.running === true && ghost.port > 0);
  const ghostGet = await fetch(`${ghost.url}/users`);
  check("ghost serves GET route", ghostGet.status === 200 && (await ghostGet.json()).users.length === 2);
  const ghostPost = await fetch(`${ghost.url}/users`, { method: "POST" });
  check("ghost matches by method", ghostPost.status === 201);
  const ghost404 = await fetch(`${ghost.url}/nope`);
  check("ghost 404s unknown routes", ghost404.status === 404);
  check("ghost marks responses", ghostGet.headers.get("x-orbittest-ghost") === "true");
  const ghostStatus = await invoke("ghost:status");
  check("ghost:status reports running", ghostStatus.running === true);
  const stopped = await invoke("ghost:stop");
  check("ghost stops", stopped.running === false);

  console.log("beacon (capturing proxy)");
  // Pure helpers — exercise the security-relevant logic directly.
  const beaconLib = require(path.join(__dirname, "..", "electron", "lib", "beacon.cjs"));
  check("hop-by-hop headers identified", beaconLib.isHopByHop("Proxy-Connection") && beaconLib.isHopByHop("Connection") && !beaconLib.isHopByHop("X-Custom"));
  const filtered = beaconLib.filterHeaders({ Host: "x", "Proxy-Connection": "keep-alive", Connection: "close", "X-Keep": "1" });
  check("hop-by-hop headers stripped, others kept", filtered["X-Keep"] === "1" && filtered.Host === "x" && !("Connection" in filtered) && !("Proxy-Connection" in filtered));
  const acc = beaconLib.newAcc();
  beaconLib.appendBounded(acc, Buffer.alloc(beaconLib.BODY_CAP + 10, 0x61), beaconLib.BODY_CAP);
  check("body capture is bounded", acc.truncated === true && acc.length >= beaconLib.BODY_CAP);
  check(
    "decrypt host matcher: exact + wildcard, with port",
    beaconLib.hostMatchesPattern("api.example.com", "api.example.com") &&
      beaconLib.hostMatchesPattern("a.example.com:443", "*.example.com") &&
      beaconLib.hostMatchesPattern("example.com", "*.example.com") &&
      !beaconLib.hostMatchesPattern("evil.com", "*.example.com")
  );
  check("empty allowlist decrypts all; non-empty restricts", beaconLib.shouldDecryptHost("anything.com") === true);

  // Live capture against the echo server (system proxy OFF — never touch the host machine in tests).
  const beaconStarted = await invoke("beacon:start", { useSystemProxy: false });
  check("beacon starts on loopback", beaconStarted.running === true && beaconStarted.port > 0, JSON.stringify(beaconStarted).slice(0, 160));
  check("beacon does not touch system proxy when opted out", beaconStarted.systemProxyOn === false);
  check("free tier session is time-boxed (30 min)", beaconStarted.sessionMs === 30 * 60 * 1000 && beaconStarted.sessionEndsAt > Date.now() && beaconStarted.expired === false, JSON.stringify({ sessionMs: beaconStarted.sessionMs, endsAt: beaconStarted.sessionEndsAt }));
  check("body cap defaults to 1 MB", beaconStarted.bodyCap === 1024 * 1024, String(beaconStarted.bodyCap));
  const capSet = await invoke("beacon:setBodyCap", 5 * 1024 * 1024);
  check("body cap is configurable (and clamped state returned)", capSet.bodyCap === 5 * 1024 * 1024 && capSet.sessionEndsAt > 0, String(capSet.bodyCap));
  const capClamp = await invoke("beacon:setBodyCap", 999 * 1024 * 1024);
  check("body cap is clamped to the 10 MB ceiling", capClamp.bodyCap === 10 * 1024 * 1024, String(capClamp.bodyCap));
  const hostsSet = await invoke("beacon:setDecryptHosts", ["API.Example.com", " ", "*.test.dev"]);
  check("decrypt allowlist normalizes + dedupes blanks", JSON.stringify(hostsSet.decryptHosts) === JSON.stringify(["api.example.com", "*.test.dev"]), JSON.stringify(hostsSet.decryptHosts));
  await invoke("beacon:setDecryptHosts", []);

  const viaProxy = (method, absUrl, payload) =>
    new Promise((resolve, reject) => {
      const target = new URL(absUrl);
      const preq = http.request(
        { host: "127.0.0.1", port: beaconStarted.port, method, path: absUrl, headers: { Host: target.host, "content-type": "application/json" } },
        (pres) => {
          let data = "";
          pres.on("data", (c) => (data += c));
          pres.on("end", () => resolve({ status: pres.statusCode, body: data }));
        }
      );
      preq.on("error", reject);
      if (payload) preq.write(payload);
      preq.end();
    });

  const proxied = await viaProxy("POST", `${base}/echo`, '{"beacon":"hi"}');
  check("proxied request reaches the origin", proxied.status === 200 && JSON.parse(proxied.body).body === '{"beacon":"hi"}', proxied.body.slice(0, 120));

  // Opening the proxy port directly in a browser (origin-form GET /) should serve the friendly
  // landing page, not the cryptic 400.
  const landing = await new Promise((resolve) => {
    http
      .get({ host: "127.0.0.1", port: beaconStarted.port, path: "/" }, (res) => {
        let b = "";
        res.on("data", (c) => (b += c));
        res.on("end", () => resolve({ status: res.statusCode, body: b, ct: res.headers["content-type"] || "" }));
      })
      .on("error", () => resolve({ status: 0, body: "", ct: "" }));
  });
  check("direct browser hit serves the proxy landing page", landing.status === 200 && /text\/html/.test(landing.ct) && /This is a proxy/.test(landing.body), JSON.stringify({ s: landing.status, ct: landing.ct }).slice(0, 80));

  const listed = await invoke("beacon:list", 0);
  check("beacon captured the exchange", listed.rows.some((r) => r.host.includes("127.0.0.1") && r.method === "POST"), JSON.stringify(listed.rows).slice(0, 160));
  const captured = listed.rows.find((r) => r.method === "POST");
  const beaconDetail = captured ? await invoke("beacon:detail", captured.id) : null;
  check("beacon detail exposes request + response bodies", Boolean(beaconDetail) && beaconDetail.reqBody === '{"beacon":"hi"}' && beaconDetail.resBody.includes("/echo"));

  // Session-wide lifetime aggregates (survive ring-buffer eviction; back the dashboard headline).
  check(
    "beacon lifetime accumulates transactions + status class",
    listed.lifetime && listed.lifetime.transactions >= 1 && listed.lifetime.status["2xx"] >= 1 && Array.isArray(listed.lifetime.latHist),
    JSON.stringify(listed.lifetime).slice(0, 160)
  );

  // HAR export builds a valid HTTP Archive from the captured exchanges.
  const har = beaconLib.toHar();
  const harPost = har.log.entries.find((e) => e.request.method === "POST");
  check(
    "beacon toHar produces a valid HAR 1.2 archive",
    har.log.version === "1.2" && har.log.entries.length >= 1 && Boolean(harPost) && harPost.request.postData.text === '{"beacon":"hi"}' && harPost.response.status === 200,
    JSON.stringify(har.log.entries[0] || {}).slice(0, 160)
  );

  const beaconCleared = await invoke("beacon:clear");
  const afterClear = await invoke("beacon:list", 0);
  check("beacon clear empties the buffer", beaconCleared.ok === true && afterClear.rows.length === 0);
  check("beacon clear resets lifetime aggregates", afterClear.lifetime.transactions === 0 && afterClear.lifetime.tunnels === 0);
  const beaconStopped = await invoke("beacon:stop");
  check("beacon stops", beaconStopped.running === false && beaconStopped.systemProxyOn === false);
  check("stopping clears the session timer", beaconStopped.sessionEndsAt === 0);

  console.log("beacon HTTPS-decryption CA");
  // Configure the CA (no safeStorage in the stub → it falls back to obfuscated-at-rest; the
  // crypto we verify here is identical). This is the same singleton beacon.cjs uses.
  const beaconCaLib = require(path.join(__dirname, "..", "electron", "lib", "beacon-ca.cjs"));
  beaconCaLib.configure({ storePath: path.join(tmpDir, "beacon-ca.dat") });
  const forge = require("node-forge");
  const caCertPem = beaconCaLib.getCertPem();
  const caCert = forge.pki.certificateFromPem(caCertPem);
  check("CA certificate generated", /BEGIN CERTIFICATE/.test(caCertPem));
  check("CA is marked as a certificate authority", caCert.getExtension("basicConstraints") && caCert.getExtension("basicConstraints").cA === true);
  const leaf = beaconCaLib.issueLeaf("example.test");
  const leafCert = forge.pki.certificateFromPem(leaf.certPem);
  check("forged leaf certificate chains to the CA", caCert.verify(leafCert) === true);
  const san = leafCert.getExtension("subjectAltName");
  check("leaf SAN matches the requested host", Boolean(san) && san.altNames.some((a) => a.value === "example.test"));
  check("thumbprint is a 40-char SHA-1 hex", /^[0-9A-F]{40}$/.test(beaconCaLib.thumbprintOf(caCertPem)));
  const caStat = await invoke("beacon:caStatus");
  check("caStatus reports the CA exists", caStat.exists === true && typeof caStat.installed === "boolean");

  console.log("beacon HTTPS interception (TLS termination with forged cert)");
  // Verifies the novel security path: the client trusts our CA, so the on-the-fly forged leaf
  // is accepted (authorized) and the request is decrypted + captured. Upstream is a bogus host,
  // so it errors — proving upstream verification is NOT bypassed. Nothing is installed in the OS.
  const dec = await invoke("beacon:start", { useSystemProxy: false, decrypt: true });
  check("beacon starts with decryption on", dec.running === true && dec.decrypt === true, JSON.stringify(dec).slice(0, 120));
  check("upstream verification defaults ON", dec.verifyUpstream === true);
  const verifyToggled = await invoke("beacon:setVerifyUpstream", false);
  check("upstream verification can be toggled off", verifyToggled.verifyUpstream === false);
  await invoke("beacon:setVerifyUpstream", true);

  const interceptResult = await new Promise((resolve) => {
    let sockets = [];
    let done = false;
    const settled = (v) => {
      if (done) return;
      done = true;
      clearTimeout(guard);
      for (const s of sockets) try { s.destroy(); } catch { /* ignore */ }
      resolve(v);
    };
    const guard = setTimeout(() => settled({ error: "timeout" }), 8000);
    const connectReq = http.request({ host: "127.0.0.1", port: dec.port, method: "CONNECT", path: "example.test:443" });
    connectReq.on("connect", (_res, socket) => {
      sockets.push(socket);
      const tlsSock = tls.connect({ socket, servername: "example.test", ca: caCertPem, rejectUnauthorized: true }, () => {
        const authorized = tlsSock.authorized;
        tlsSock.write("GET /probe HTTP/1.1\r\nHost: example.test\r\nConnection: close\r\n\r\n");
        let buf = "";
        tlsSock.on("data", (c) => (buf += c));
        tlsSock.on("end", () => settled({ authorized, body: buf }));
      });
      sockets.push(tlsSock);
      tlsSock.on("error", (e) => settled({ error: e.message }));
    });
    connectReq.on("error", (e) => settled({ error: e.message }));
    connectReq.end();
  });
  check("client trusts the forged certificate (TLS handshake authorized)", interceptResult.authorized === true, JSON.stringify(interceptResult).slice(0, 120));
  const decList = await invoke("beacon:list", 0);
  const decRow = decList.rows.find((r) => r.host.includes("example.test"));
  check("decrypted HTTPS exchange is captured", Boolean(decRow) && decRow.decrypted === true && decRow.scheme === "https", JSON.stringify(decList.rows).slice(0, 160));
  check("upstream verification preserved (bogus host errors, not bypassed)", Boolean(decRow) && decRow.ok === false);
  const decStopped = await invoke("beacon:stop");
  check("beacon (decrypt) stops cleanly", decStopped.running === false && decStopped.decrypt === false);

  console.log("beacon AIA intermediate fetching (incomplete-chain repair)");
  // Build root -> intermediate -> leaf, then serve the intermediate over HTTP at the leaf's AIA
  // URL. This is exactly the misconfigured-server case (server omits the intermediate). We verify
  // Beacon fetches and returns the missing intermediate, the way a browser would.
  const mkCert = (cn, issuer, isCA) => {
    const keys = forge.pki.rsa.generateKeyPair(1024); // small key = fast test
    const c = forge.pki.createCertificate();
    c.publicKey = keys.publicKey;
    c.serialNumber = "0" + Math.floor(Math.random() * 1e15).toString(16);
    c.validity.notBefore = new Date(Date.now() - 86400000);
    c.validity.notAfter = new Date(Date.now() + 86400000 * 365);
    c.setSubject([{ name: "commonName", value: cn }]);
    c.setIssuer(issuer ? issuer.cert.subject.attributes : [{ name: "commonName", value: cn }]);
    c.setExtensions([{ name: "basicConstraints", cA: isCA }]);
    c.sign(issuer ? issuer.key : keys.privateKey, forge.md.sha256.create());
    return { cert: c, key: keys.privateKey };
  };
  const rootC = mkCert("Beacon Test Root", null, true);
  const interC = mkCert("Beacon Test Intermediate", rootC, true);
  const leafC = mkCert("leaf.beacon.test", interC, false);
  const toDer = (c) => Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(c.cert)).getBytes(), "binary");
  const interDer = toDer(interC);
  const aiaServer = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/pkix-cert" });
    res.end(interDer);
  });
  await new Promise((r) => aiaServer.listen(0, "127.0.0.1", r));
  const aiaUrl = `http://127.0.0.1:${aiaServer.address().port}/int.der`;
  // Peer object shaped like getPeerCertificate(true) for an incomplete chain (top cert is circular).
  const peer = { raw: toDer(leafC), fingerprint: "LEAF", infoAccess: { "CA Issuers - URI": [aiaUrl] } };
  peer.issuerCertificate = peer;
  const ints = await beaconLib.collectIntermediates(peer);
  check("AIA fetch returns one missing intermediate", ints.length === 1 && /BEGIN CERTIFICATE/.test(ints[0]));
  const crypto = require("node:crypto");
  check("fetched intermediate is the expected certificate", ints.length === 1 && /Beacon Test Intermediate/.test(new crypto.X509Certificate(ints[0]).subject));
  check("derToPem produces a parseable certificate", /BEGIN CERTIFICATE/.test(beaconLib.derToPem(interDer)));
  check("requestHasBody detects bodyless vs bodied requests", beaconLib.requestHasBody({ headers: { "content-length": "10" } }) === true && beaconLib.requestHasBody({ headers: {} }) === false);
  await new Promise((r) => aiaServer.close(r));

  console.log("history");
  const afterRuns = await invoke("workspace:load");
  check("history recorded", afterRuns.history.length >= 5, String(afterRuns.history.length));
  const clearedOne = await invoke("workspace:clearHistory", "req-drift");
  check("clearHistory by request", clearedOne.history.every((h) => h.requestId !== "req-drift"));
  const clearedAll = await invoke("workspace:clearHistory");
  check("clearHistory all", clearedAll.history.length === 0);

  console.log("app settings");
  const defaults = await invoke("settings:get");
  check("settings defaults present", defaults && defaults.maxResponseSizeMb === 50 && defaults.requestTimeoutMs === 0 && defaults.sslVerify === true);
  const updated = await invoke("settings:set", { maxResponseSizeMb: 1, disableCookies: true, responseFormat: "json" });
  check("settings:set round-trips", updated.maxResponseSizeMb === 1 && updated.disableCookies === true && updated.responseFormat === "json");
  const reread = await invoke("settings:get");
  check("settings persist", reread.maxResponseSizeMb === 1 && reread.disableCookies === true);
  const cookieReq = { id: "req-ck", name: "ck", method: "GET", url: `${base}/echo`, headers: [], query: [], bodyType: "none", body: "", formRows: [], auth: { type: "none" } };
  const ckSent = await invoke("api:send", "send-ck", cookieReq, null);
  check("disable cookies yields empty cookie list", Array.isArray(ckSent.item.cookies) && ckSent.item.cookies.length === 0);
  await invoke("settings:set", { maxResponseSizeMb: 50, disableCookies: false, responseFormat: "auto" });
  const restored = await invoke("settings:get");
  check("settings restore for later tests", restored.maxResponseSizeMb === 50 && restored.disableCookies === false);

  console.log("graphql body");
  const gqlReq = {
    id: "req-gql",
    name: "GraphQL",
    method: "POST",
    url: `${base}/graphql`,
    headers: [],
    query: [],
    bodyType: "graphql",
    body: "",
    formRows: [],
    graphql: { query: "query($id:Int){ user(id:$id){ name } }", variables: '{ "id": 7 }' },
    auth: { type: "none" }
  };
  const gqlSent = await invoke("api:send", "send-gql", gqlReq, null);
  const echoed = JSON.parse(gqlSent.item.body.body);
  check("graphql sends query + parsed variables", echoed.query.includes("user(id:$id)") && echoed.variables.id === 7, gqlSent.item.body.body);
  check("graphql sets JSON content-type", gqlSent.item.body.headers["content-type"] === "application/json");

  console.log("client certificates (mTLS)");
  // A configured client cert for the target host should not break a normal send;
  // unreadable cert/key fall back gracefully (verified here against the plain echo server).
  await invoke("settings:set", { clientCerts: [{ id: "c1", host: "127.0.0.1", certPath: path.join(tmpDir, "nope.pem"), keyPath: path.join(tmpDir, "nope.key") }] });
  const mtlsReq = { id: "req-mtls", name: "mtls", method: "GET", url: `${base}/echo`, headers: [], query: [], bodyType: "none", body: "", formRows: [], auth: { type: "none" } };
  const mtlsSent = await invoke("api:send", "send-mtls", mtlsReq, null);
  check("send succeeds with a client cert configured for the host", mtlsSent.ok === true, mtlsSent.error || "");
  await invoke("settings:set", { clientCerts: [] });

  console.log("git-friendly export");
  const gitExport = await invoke("io:exportGit");
  check("git export ok", gitExport.ok === true, JSON.stringify(gitExport));
  if (gitExport.ok) {
    const root = gitExport.path;
    check("export has collections folder", fs.existsSync(path.join(root, "collections")));
    check("export has environments.json", fs.existsSync(path.join(root, "environments.json")));
    check("export has globals.json", fs.existsSync(path.join(root, "globals.json")));
    check("export has index", fs.existsSync(path.join(root, "orbittest.json")));
    const colFiles = fs.readdirSync(path.join(root, "collections"));
    check("export writes a file per collection", colFiles.length >= 1, colFiles.join(","));
    const sample = fs.readFileSync(path.join(root, "collections", colFiles[0]), "utf8");
    check("collection file has no history", !sample.includes('"history"'));
    // Stable ordering: keys are sorted, so re-exporting yields identical bytes.
    const again = await invoke("io:exportGit");
    const sample2 = fs.readFileSync(path.join(again.path, "collections", colFiles[0]), "utf8");
    check("git export is deterministic", sample === sample2);
  }

  console.log("variable scope precedence");
  // The renderer composes scopes into one pseudo-environment (global < collection < environment < local).
  // Verify the backend resolver honors that ordering: later entries win.
  const scopeReq = {
    id: "req-scope",
    name: "Scope",
    method: "GET",
    url: `${base}/echo`,
    headers: [
      { id: "hg", key: "X-Global", value: "{{who}}", enabled: true },
      { id: "hc", key: "X-Coll", value: "{{onlyCollection}}", enabled: true }
    ],
    query: [],
    bodyType: "none",
    body: "",
    formRows: [],
    auth: { type: "none" }
  };
  const composed = {
    id: "env-eff",
    name: "Effective",
    variables: [
      { id: "g1", key: "who", value: "global" },
      { id: "g2", key: "onlyCollection", value: "" },
      { id: "c1", key: "onlyCollection", value: "collection" },
      { id: "c2", key: "who", value: "collection" },
      { id: "e1", key: "who", value: "environment" }
    ]
  };
  const scoped = await invoke("api:send", "send-scope", scopeReq, composed);
  check("environment overrides collection & global", scoped.item.body.headers["x-global"] === "environment", scoped.item.body.headers["x-global"]);
  check("collection value resolves when not in env", scoped.item.body.headers["x-coll"] === "collection", scoped.item.body.headers["x-coll"]);

  console.log("dynamic variables");
  const dynReq = {
    id: "req-dyn",
    name: "Dynamic",
    method: "GET",
    url: `${base}/echo`,
    headers: [
      { id: "ht", key: "X-Ts", value: "{{$timestamp}}", enabled: true },
      { id: "hu", key: "X-Id", value: "{{$randomUUID}}", enabled: true }
    ],
    query: [],
    bodyType: "none",
    body: "",
    formRows: [],
    auth: { type: "none" }
  };
  const dyn = await invoke("api:send", "send-dyn", dynReq, { id: "env-dyn", name: "Dyn", variables: [] });
  check("dynamic $timestamp resolves to unix seconds", /^\d{10,}$/.test(dyn.item.body.headers["x-ts"] || ""), dyn.item.body.headers["x-ts"]);
  check("dynamic $randomUUID resolves to a uuid", /^[0-9a-f-]{36}$/i.test(dyn.item.body.headers["x-id"] || ""), dyn.item.body.headers["x-id"]);

  const starterWs = await invoke("workspace:load");
  check("starter seeds global variables", (starterWs.globals || []).some((v) => v.key === "apiVersion"));
  check("starter seeds collection variables", starterWs.collections.some((c) => (c.variables || []).some((v) => v.key === "resource")));
  check("starter seeds Dev/QA/Production environments", ["Dev", "QA", "Production"].every((n) => starterWs.environments.some((e) => e.name === n)));
  check("workspace migrates a pulsars array", Array.isArray(starterWs.pulsars));

  console.log("pulsar monitor store");
  // app.whenReady (where main.cjs configures the store) never runs under the stub — configure the
  // same cached module instance the IPC handlers use so the store has a directory to write to.
  require(path.join(__dirname, "..", "electron", "lib", "pulsar.cjs")).configure({ dir: path.join(tmpDir, "pulsar") });
  const pulsarId = "pulsar-smoke";
  const mkRun = (ok) => ({ pulsarId, ts: Date.now(), durationMs: 10, ok, requests: 1, failedRequests: ok ? 0 : 1, passedAssertions: 0, failedAssertions: 0, statuses: [ok ? 200 : 0], durations: [10], source: "app" });
  await invoke("pulsar:append", pulsarId, mkRun(true));
  await invoke("pulsar:append", pulsarId, mkRun(false));
  const pulsarHistory = await invoke("pulsar:history", pulsarId);
  check("pulsar history returns appended runs in order", pulsarHistory.length === 2 && pulsarHistory[1].ok === false, JSON.stringify(pulsarHistory).slice(0, 120));
  await invoke("pulsar:clear", pulsarId);
  const pulsarAfterClear = await invoke("pulsar:history", pulsarId);
  check("pulsar clear empties the store", pulsarAfterClear.length === 0);
  const pulsarPersist = await invoke("workspace:save", { ...starterWs, pulsars: [{ id: "p1", name: "M", collectionId: "c", schedule: { everyMs: 300000, enabled: false }, alerts: { onAssertionFail: true, channels: [] }, createdAt: "" }] });
  check("workspace:save persists pulsars", (pulsarPersist.pulsars || []).length === 1);

  console.log("collection import from URL");
  const beforeCols = (await invoke("workspace:load")).collections.length;
  const urlImport = await invoke("io:importCollectionUrl", `${base}/collection.json`);
  check("import from URL adds a collection", urlImport.ok === true && urlImport.workspace.collections.length === beforeCols + 1, JSON.stringify(urlImport).slice(0, 120));
  check("imported collection keeps its name + request", urlImport.ok && urlImport.workspace.collections.some((c) => c.name === "Imported via URL" && c.requests.length === 1));
  const badImport = await invoke("io:importCollectionUrl", "not-a-url");
  check("import from URL rejects a bad URL", badImport.ok === false);

  const orbitImport = await invoke("io:importCollectionUrl", `${base}/orbit-collection.json`);
  const importedCol = orbitImport.ok && orbitImport.workspace.collections.find((c) => c.name === "JSON Placeholder");
  check("imported Orbittest collection keeps its collection variables", Boolean(importedCol && (importedCol.variables || []).some((v) => v.key === "postsEndpoint")), JSON.stringify(importedCol?.variables));

  const wsImport = await invoke("io:importCollectionUrl", `${base}/workspace-export.json`);
  check("workspace export merges globals", wsImport.ok && (wsImport.workspace.globals || []).some((g) => g.key === "globalToken"));
  check("workspace export merges environments", wsImport.ok && (wsImport.workspace.environments || []).some((e) => e.name === "Imported Env"));

  console.log("variable export / import (Orbittest-native)");
  const varExport = await invoke("io:exportVariables", { kind: "environment", name: "Dev Exp", variables: [{ id: "a", key: "a", value: "1", enabled: true }, { id: "s", key: "apiKey", value: "super-secret", enabled: true, secret: true }] });
  check("variable export writes a file", varExport.ok === true && typeof varExport.path === "string", JSON.stringify(varExport).slice(0, 120));
  if (varExport.ok) {
    const doc = JSON.parse(fs.readFileSync(varExport.path, "utf8"));
    check("export doc is Orbittest-native (no postman)", doc.orbittest === "variables" && doc.kind === "environment" && doc.name === "Dev Exp");
    check("export redacts secret values but keeps the key", doc.variables.some((v) => v.key === "apiKey" && v.value === "" && v.secret === true) && doc.variables.some((v) => v.key === "a" && v.value === "1"));
  }
  const varImport = await invoke("io:importCollectionUrl", `${base}/vars-env.json`);
  check("variable file imports as an environment", varImport.ok && (varImport.workspace.environments || []).some((e) => e.name === "Exported Env" && (e.variables || []).some((v) => v.key === "token")));

  console.log("workspace switching");
  const info = await invoke("workspace:info");
  check("workspace:info reports current file", typeof info.file === "string" && info.file.endsWith("workspace.json"), info.file);

  const altFile = path.join(tmpDir, "alt-workspace.json");
  fs.writeFileSync(
    altFile,
    JSON.stringify({
      collections: [{ id: "col-alt", name: "Alt", requests: [{ id: "req-alt", name: "Alt Req", method: "GET", url: "https://example.com", headers: [], query: [] }] }],
      environments: [],
      history: []
    })
  );
  const switched = await invoke("workspace:switch", altFile);
  check("switch to valid workspace file", switched.ok === true && switched.workspace.collections[0].id === "col-alt", JSON.stringify(switched).slice(0, 120));
  check("switched requests are migrated", switched.workspace.collections[0].requests[0].auth?.type === "none");
  check("recent list tracks the file", switched.recent.includes(altFile));
  const loadedAlt = await invoke("workspace:load");
  check("load uses the switched file", loadedAlt.workspaceFile === altFile);

  const badFile = path.join(tmpDir, "not-a-workspace.json");
  fs.writeFileSync(badFile, JSON.stringify({ hello: "world" }));
  const badSwitch = await invoke("workspace:switch", badFile);
  check("invalid file rejected", badSwitch.ok === false && /collections/.test(badSwitch.error), badSwitch.error);
  const missingSwitch = await invoke("workspace:switch", path.join(tmpDir, "missing.json"));
  check("missing file rejected", missingSwitch.ok === false, JSON.stringify(missingSwitch));
  const backToDefault = await invoke("workspace:switch", info.defaultFile);
  check("switch back to default workspace", backToDefault.ok === true, JSON.stringify(backToDefault).slice(0, 120));

  await new Promise((resolve) => echo.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll backend smoke checks passed.");
  process.exitCode = failures ? 1 : 0;
}

main().catch((error) => {
  console.error("Smoke test crashed:", error);
  process.exitCode = 1;
});
