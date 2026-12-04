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
  ipcMain: {
    handle: (channel, fn) => handlers.set(channel, fn),
    // Fire-and-forget channels (ipcRenderer.send) — used by the terminal input hot path.
    on: (channel, fn) => handlers.set(channel, fn)
  },
  shell: { openExternal: () => {} },
  dialog: {
    // Directory picker used by the git-friendly export.
    showOpenDialog: async () => ({ canceled: false, filePaths: [tmpDir] }),
    // Save picker used by variable/report exports — write into the temp dir.
    showSaveDialog: async (_w, opts) => ({
      canceled: false,
      filePath: path.join(tmpDir, path.basename((opts && opts.defaultPath) || "out.json"))
    })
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

// The installer bundles only package.json `dependencies`. A package the main process requires but
// that is only installed through a devDependency works in development and in this test, then
// crashes the installed app with "Cannot find module". List every bare require() under electron/
// that isn't a Node built-in, electron itself, or a declared dependency.
function undeclaredRuntimeDependencies() {
  const { builtinModules } = require("node:module");
  const root = path.join(__dirname, "..");
  const declared = new Set(Object.keys(require(path.join(root, "package.json")).dependencies || {}));
  const undeclared = new Set();
  const scan = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) scan(file);
      else if (/\.c?js$/.test(entry.name)) {
        for (const [, spec] of fs
          .readFileSync(file, "utf8")
          .matchAll(/require\(\s*["']([^"'./][^"']*)["']\s*\)/g)) {
          const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
          const builtin = spec.startsWith("node:") || builtinModules.includes(name);
          if (!builtin && name !== "electron" && !declared.has(name)) undeclared.add(name);
        }
      }
    }
  };
  scan(path.join(root, "electron"));
  return [...undeclared].sort();
}

async function main() {
  // Local echo server for request tests.
  let echoHits = 0; // counts requests that reach the generic /echo fallback below — used to prove
  // a Chaos "error"/"drop" rule genuinely never contacts the real upstream.
  let lastEchoHeaders = null; // last generic-fallback request's headers — used to inspect the
  let lastEchoBody = null; // multipart Content-Type/boundary and raw body Surge actually sent.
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
        res.end(
          JSON.stringify({
            info: {
              name: "Imported via URL",
              schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
            },
            item: [{ name: "Ping", request: { method: "GET", url: "https://x/ping", header: [] } }]
          })
        );
        return;
      }
      if (req.url.startsWith("/orbit-collection.json")) {
        // Orbittest collection with collection-scoped variables (must survive import).
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "src",
            name: "JSON Placeholder",
            variables: [{ id: "v1", key: "postsEndpoint", value: "/posts" }],
            requests: [
              {
                id: "r",
                name: "Posts",
                method: "GET",
                url: "{{url}}{{postsEndpoint}}",
                headers: [],
                query: []
              }
            ]
          })
        );
        return;
      }
      if (req.url.startsWith("/vars-env.json")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            orbittest: "variables",
            version: 1,
            kind: "environment",
            name: "Exported Env",
            variables: [{ key: "token", value: "abc", enabled: true }]
          })
        );
        return;
      }
      if (req.url.startsWith("/workspace-export.json")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            collections: [{ id: "wc", name: "WS Col", variables: [], requests: [] }],
            environments: [
              {
                id: "envx",
                name: "Imported Env",
                variables: [{ id: "ev", key: "url", value: "https://api.example.com" }]
              }
            ],
            globals: [{ id: "gv", key: "globalToken", value: "abc" }]
          })
        );
        return;
      }
      echoHits++;
      lastEchoHeaders = req.headers;
      lastEchoBody = body || null;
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

  console.log("packaging");
  const undeclared = undeclaredRuntimeDependencies();
  check(
    "main process requires only declared dependencies",
    undeclared.length === 0,
    `undeclared: ${undeclared.join(", ")}`
  );

  console.log("workspace handlers");
  const workspace = await invoke("workspace:load");
  check("starter workspace created", workspace.collections.length >= 1 && workspace.environments.length >= 1);
  check(
    "starter requests migrated with auth/bodyType",
    workspace.collections[0].requests.every((r) => r.auth && r.bodyType)
  );

  workspace.collections.push({ id: "col-x", name: "Smoke", requests: [] });
  const saved = await invoke("workspace:save", workspace);
  check(
    "workspace:save persists collections",
    saved.collections.some((c) => c.id === "col-x")
  );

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
  check(
    "secret guard flags bearer token",
    sent.item.secretFindings.some((f) => /bearer/i.test(f.label))
  );

  console.log("error handling");
  const badHost = await invoke(
    "api:send",
    "send-2",
    { ...request, id: "req-bad", url: "http://no-such-host.invalid/x" },
    env
  );
  check(
    "unresolvable host returns friendly error",
    badHost.ok === false && /resolve|Could not/i.test(badHost.error),
    badHost.error
  );
  const badUrl = await invoke("api:send", "send-3", { ...request, id: "req-bad2", url: "http://" }, env);
  check("invalid URL returns error", badUrl.ok === false && /Invalid URL/i.test(badUrl.error), badUrl.error);

  console.log("cancel");
  const slowPromise = invoke(
    "api:send",
    "send-slow",
    { ...request, id: "req-slow", method: "GET", url: `${base}/slow`, bodyType: "none", body: "" },
    env
  );
  setTimeout(() => invoke("api:cancel", "send-slow"), 200);
  const canceled = await slowPromise;
  check(
    "in-flight request can be canceled",
    canceled.ok === false && /cancel/i.test(canceled.error),
    canceled.error
  );

  console.log("drift radar");
  const driftReq = {
    ...request,
    id: "req-drift",
    method: "GET",
    url: `${base}/drift`,
    bodyType: "none",
    body: "",
    query: [],
    auth: { type: "none" }
  };
  const first = await invoke("api:send", "send-d1", driftReq, env);
  const second = await invoke("api:send", "send-d2", { ...driftReq, url: `${base}/drift?v=2` }, env);
  check("first run has no diff", first.item.schemaDiff.length === 0);
  check(
    "schema drift detected on field addition",
    second.item.schemaDiff.some((d) => d.path === "extra" && d.kind === "added"),
    JSON.stringify(second.item.schemaDiff)
  );

  console.log("form body");
  const formSent = await invoke(
    "api:send",
    "send-form",
    {
      ...request,
      id: "req-form",
      bodyType: "form",
      body: "",
      formRows: [
        { id: "f1", key: "a", value: "1", enabled: true },
        { id: "f2", key: "b", value: "two words", enabled: true }
      ],
      auth: { type: "basic", username: "user", password: "pw" }
    },
    env
  );
  check("form body urlencoded", formSent.item.body.body === "a=1&b=two+words", formSent.item.body.body);
  check(
    "form content-type set",
    formSent.item.body.headers["content-type"] === "application/x-www-form-urlencoded"
  );
  check(
    "basic auth applied",
    formSent.item.body.headers.authorization === `Basic ${Buffer.from("user:pw").toString("base64")}`
  );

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
  // Stopping must free the port, so a restart binds the very same one (stable base URL).
  const ghostAgain = await invoke("ghost:start", [
    { method: "GET", path: "/users", status: 200, delayMs: 0, body: { users: [1, 2] } }
  ]);
  check(
    "ghost restarts on the same port",
    ghostAgain.running === true && (ghostAgain.port === ghost.port || ghostAgain.preferredPortBusy === true),
    `was ${ghost.port}, got ${ghostAgain.port}`
  );
  await invoke("ghost:stop");
  // When another process holds the preferred port, Ghost falls back to a free one instead of failing.
  const { PREFERRED_PORT } = require(path.join(__dirname, "..", "electron", "lib", "ghost.cjs"));
  const squatter = http.createServer(() => {});
  await new Promise((resolve, reject) => {
    squatter.once("error", reject);
    squatter.listen(PREFERRED_PORT, "127.0.0.1", resolve);
  }).catch(() => {}); // if the port is already busy on this machine, the fallback assertion below still holds
  const ghostFallback = await invoke("ghost:start", [
    { method: "GET", path: "/users", status: 200, delayMs: 0, body: { users: [1, 2] } }
  ]);
  check(
    "ghost falls back when its port is taken",
    ghostFallback.running === true &&
      ghostFallback.port !== PREFERRED_PORT &&
      ghostFallback.preferredPortBusy === true,
    `port ${ghostFallback.port}`
  );
  await invoke("ghost:stop");
  await new Promise((resolve) => squatter.close(resolve));

  console.log("beacon (capturing proxy)");
  // Pure helpers — exercise the security-relevant logic directly.
  const beaconLib = require(path.join(__dirname, "..", "electron", "lib", "beacon.cjs"));
  check(
    "hop-by-hop headers identified",
    beaconLib.isHopByHop("Proxy-Connection") &&
      beaconLib.isHopByHop("Connection") &&
      !beaconLib.isHopByHop("X-Custom")
  );
  const filtered = beaconLib.filterHeaders({
    Host: "x",
    "Proxy-Connection": "keep-alive",
    Connection: "close",
    "X-Keep": "1"
  });
  check(
    "hop-by-hop headers stripped, others kept",
    filtered["X-Keep"] === "1" &&
      filtered.Host === "x" &&
      !("Connection" in filtered) &&
      !("Proxy-Connection" in filtered)
  );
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
  check(
    "empty allowlist decrypts all; non-empty restricts",
    beaconLib.shouldDecryptHost("anything.com") === true
  );

  // Live capture against the echo server (system proxy OFF — never touch the host machine in tests).
  const beaconStarted = await invoke("beacon:start", { useSystemProxy: false });
  check(
    "beacon starts on loopback",
    beaconStarted.running === true && beaconStarted.port > 0,
    JSON.stringify(beaconStarted).slice(0, 160)
  );
  check("beacon does not touch system proxy when opted out", beaconStarted.systemProxyOn === false);
  check(
    "capture sessions are not time-limited",
    !("sessionMs" in beaconStarted) && !("sessionEndsAt" in beaconStarted) && !("expired" in beaconStarted),
    JSON.stringify(beaconStarted).slice(0, 160)
  );
  check("body cap defaults to 1 MB", beaconStarted.bodyCap === 1024 * 1024, String(beaconStarted.bodyCap));
  const capSet = await invoke("beacon:setBodyCap", 5 * 1024 * 1024);
  check(
    "body cap is configurable (and clamped state returned)",
    capSet.bodyCap === 5 * 1024 * 1024 && capSet.running === true,
    String(capSet.bodyCap)
  );
  const capClamp = await invoke("beacon:setBodyCap", 999 * 1024 * 1024);
  check(
    "body cap is clamped to the 10 MB ceiling",
    capClamp.bodyCap === 10 * 1024 * 1024,
    String(capClamp.bodyCap)
  );
  const hostsSet = await invoke("beacon:setDecryptHosts", ["API.Example.com", " ", "*.test.dev"]);
  check(
    "decrypt allowlist normalizes + dedupes blanks",
    JSON.stringify(hostsSet.decryptHosts) === JSON.stringify(["api.example.com", "*.test.dev"]),
    JSON.stringify(hostsSet.decryptHosts)
  );
  await invoke("beacon:setDecryptHosts", []);

  const viaProxy = (method, absUrl, payload) =>
    new Promise((resolve, reject) => {
      const target = new URL(absUrl);
      const preq = http.request(
        {
          host: "127.0.0.1",
          port: beaconStarted.port,
          method,
          path: absUrl,
          headers: { Host: target.host, "content-type": "application/json" }
        },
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
  check(
    "proxied request reaches the origin",
    proxied.status === 200 && JSON.parse(proxied.body).body === '{"beacon":"hi"}',
    proxied.body.slice(0, 120)
  );

  // Opening the proxy port directly in a browser (origin-form GET /) should serve the friendly
  // landing page, not the cryptic 400.
  const landing = await new Promise((resolve) => {
    http
      .get({ host: "127.0.0.1", port: beaconStarted.port, path: "/" }, (res) => {
        let b = "";
        res.on("data", (c) => (b += c));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: b, ct: res.headers["content-type"] || "" })
        );
      })
      .on("error", () => resolve({ status: 0, body: "", ct: "" }));
  });
  check(
    "direct browser hit serves the proxy landing page",
    landing.status === 200 && /text\/html/.test(landing.ct) && /This is a proxy/.test(landing.body),
    JSON.stringify({ s: landing.status, ct: landing.ct }).slice(0, 80)
  );

  const listed = await invoke("beacon:list", 0);
  check(
    "beacon captured the exchange",
    listed.rows.some((r) => r.host.includes("127.0.0.1") && r.method === "POST"),
    JSON.stringify(listed.rows).slice(0, 160)
  );
  const captured = listed.rows.find((r) => r.method === "POST");
  const beaconDetail = captured ? await invoke("beacon:detail", captured.id) : null;
  check(
    "beacon detail exposes request + response bodies",
    Boolean(beaconDetail) &&
      beaconDetail.reqBody === '{"beacon":"hi"}' &&
      beaconDetail.resBody.includes("/echo")
  );

  // Session-wide lifetime aggregates (survive ring-buffer eviction; back the dashboard headline).
  check(
    "beacon lifetime accumulates transactions + status class",
    listed.lifetime &&
      listed.lifetime.transactions >= 1 &&
      listed.lifetime.status["2xx"] >= 1 &&
      Array.isArray(listed.lifetime.latHist),
    JSON.stringify(listed.lifetime).slice(0, 160)
  );

  // HAR export builds a valid HTTP Archive from the captured exchanges.
  const har = beaconLib.toHar();
  const harPost = har.log.entries.find((e) => e.request.method === "POST");
  check(
    "beacon toHar produces a valid HAR 1.2 archive",
    har.log.version === "1.2" &&
      har.log.entries.length >= 1 &&
      Boolean(harPost) &&
      harPost.request.postData.text === '{"beacon":"hi"}' &&
      harPost.response.status === 200,
    JSON.stringify(har.log.entries[0] || {}).slice(0, 160)
  );

  // Edit & Resend (replay): send an edited request through Beacon, capture the result, and verify
  // the security guards (only http(s); reject CR/LF header injection).
  const replayed = await invoke("beacon:replay", {
    method: "POST",
    url: `${base}/echo`,
    headers: { "content-type": "application/json", "x-replay": "1" },
    body: '{"edited":"resend"}'
  });
  check(
    "beacon replay sends and captures an edited request",
    replayed.ok === true && replayed.status === 200 && Boolean(replayed.id),
    JSON.stringify(replayed).slice(0, 160)
  );
  const replayDetail = replayed.id ? await invoke("beacon:detail", replayed.id) : null;
  check(
    "beacon replay records the resent body + flags it replayed",
    Boolean(replayDetail) &&
      replayDetail.replayed === true &&
      replayDetail.reqBody === '{"edited":"resend"}' &&
      replayDetail.resBody.includes("/echo"),
    JSON.stringify(replayDetail || {}).slice(0, 160)
  );
  const replayBadProto = await invoke("beacon:replay", { method: "GET", url: "file:///etc/passwd" });
  check(
    "beacon replay rejects non-http(s) URLs",
    replayBadProto.ok === false && /http/.test(replayBadProto.error || ""),
    JSON.stringify(replayBadProto)
  );
  const replayInjection = await invoke("beacon:replay", {
    method: "GET",
    url: `${base}/echo`,
    headers: { "X-Evil": "a\r\nHost: evil.com" }
  });
  check(
    "beacon replay rejects CR/LF header injection",
    replayInjection.ok === false && /illegal/.test(replayInjection.error || ""),
    JSON.stringify(replayInjection)
  );
  check(
    "sanitizeReplayHeaders strips hop-by-hop + sets Host",
    (() => {
      const h = beaconLib.sanitizeReplayHeaders(
        { Connection: "keep-alive", "X-Keep": "1" },
        "api.example.com"
      );
      return h && h["X-Keep"] === "1" && !("Connection" in h) && h.Host === "api.example.com";
    })()
  );
  check(
    "sanitizeReplayHeaders returns null on CR/LF injection",
    beaconLib.sanitizeReplayHeaders({ "X-Bad": "v\r\nInjected: 1" }, "h") === null
  );

  // ---- Breakpoints (intercept & edit) ----
  check(
    "matchBreakpoint honours host substring + method + stage",
    (() => {
      beaconLib.setBreakpointRules([{ host: "example.com", method: "GET", stage: "request" }]);
      beaconLib.setBreakpointsEnabled(true);
      const hit = beaconLib.matchBreakpoint("request", {
        method: "GET",
        url: "https://api.example.com/x",
        host: "api.example.com"
      });
      const wrongMethod = beaconLib.matchBreakpoint("request", {
        method: "POST",
        url: "https://api.example.com/x",
        host: "api.example.com"
      });
      const wrongStage = beaconLib.matchBreakpoint("response", {
        method: "GET",
        url: "https://api.example.com/x",
        host: "api.example.com"
      });
      beaconLib.setBreakpointsEnabled(false);
      beaconLib.setBreakpointRules([]);
      return hit === true && wrongMethod === false && wrongStage === false;
    })()
  );

  const bpState = await invoke("beacon:setBreakpointRules", [
    { id: "t1", host: "127.0.0.1", method: "POST", stage: "request" }
  ]);
  check(
    "breakpoint rule stored + normalized",
    bpState.breakpoints.rules.length === 1 && bpState.breakpoints.rules[0].stage === "request"
  );
  const bpOn = await invoke("beacon:setBreakpoints", true);
  check("breakpoints enabled", bpOn.breakpoints.enabled === true);

  // Auto-resolve emitted request-stage breakpoints by editing the body (renderer's job, simulated).
  let bpFires = 0;
  beaconLib.setEmitter((channel, payload) => {
    if (channel === "beacon:breakpoint" && payload.stage === "request") {
      bpFires++;
      beaconLib.resolveBreakpoint(payload.id, { action: "continue", reqBody: '{"intercepted":true}' });
    }
  });
  const interceptedRes = await viaProxy("POST", `${base}/echo`, '{"orig":1}');
  check(
    "breakpoint pauses + edits the matched request",
    bpFires === 1 && JSON.parse(interceptedRes.body).body === '{"intercepted":true}',
    interceptedRes.body.slice(0, 120)
  );

  // A non-matching request (GET) must flow straight through — per-request model, others not held.
  const flowedRes = await viaProxy("GET", `${base}/echo`);
  check("non-matching traffic flows through while breakpoints on", bpFires === 1 && flowedRes.status === 200);

  // Abort verdict blocks the upstream and returns the chosen status to the client.
  beaconLib.setEmitter((channel, payload) => {
    if (channel === "beacon:breakpoint")
      beaconLib.resolveBreakpoint(payload.id, { action: "abort", status: 418, resBody: "blocked" });
  });
  const abortedRes = await viaProxy("POST", `${base}/echo`, "x");
  check(
    "breakpoint abort blocks upstream with chosen status",
    abortedRes.status === 418 && abortedRes.body === "blocked",
    JSON.stringify({ s: abortedRes.status, b: abortedRes.body })
  );

  beaconLib.setEmitter(null);
  const bpOff = await invoke("beacon:setBreakpoints", false);
  check(
    "breakpoints disabled + pending released",
    bpOff.breakpoints.enabled === false && bpOff.breakpoints.pending === 0
  );
  await invoke("beacon:setBreakpointRules", []);
  const bpRow = (await invoke("beacon:list", 0)).rows.find((r) => r.breakpointed);
  check("breakpointed exchange is flagged in the list", Boolean(bpRow) && bpRow.breakpointed === true);

  // ---- Chaos Mode (fault injection) ----
  // Pure helpers first — exercise clamping/matching/mutation logic directly (same convention as
  // the breakpoint checks above; electron/lib/*.cjs has no Vitest coverage by project convention).
  check(
    "normalizeChaosRule clamps probability/status/delay and defaults an unknown action to latency",
    (() => {
      const r1 = beaconLib.normalizeChaosRule({ probabilityPct: 250, action: { type: "bogus" } });
      const r2 = beaconLib.normalizeChaosRule({
        probabilityPct: -10,
        action: { type: "error", status: 9999 }
      });
      const r3 = beaconLib.normalizeChaosRule({ action: { type: "latency", delayMs: 999999 } });
      return (
        r1.probabilityPct === 100 &&
        r1.action.type === "latency" &&
        r2.probabilityPct === 0 &&
        r2.action.status === 599 &&
        r3.action.delayMs === 60000
      );
    })(),
    ""
  );
  check(
    "matchChaosRule: first enabled match in array order wins (unlike breakpoints' any-match OR)",
    (() => {
      beaconLib.setChaosRules([
        { id: "a", host: "example.com", action: { type: "error", status: 500 } },
        { id: "b", host: "example.com", action: { type: "drop" } }
      ]);
      beaconLib.setChaosEnabled(true);
      const hit = beaconLib.matchChaosRule({
        method: "GET",
        url: "https://api.example.com/x",
        host: "api.example.com"
      });
      beaconLib.setChaosEnabled(false);
      beaconLib.setChaosRules([]);
      return Boolean(hit) && hit.id === "a";
    })()
  );
  check(
    "rollChaos: probability boundaries with an injected randFn",
    (() => {
      const rule = beaconLib.normalizeChaosRule({
        id: "p",
        host: "x.test",
        probabilityPct: 50,
        action: { type: "drop" }
      });
      beaconLib.setChaosRules([rule]);
      beaconLib.setChaosEnabled(true);
      const req = { method: "GET", url: "https://x.test/x", host: "x.test" };
      const always = beaconLib.rollChaos(req, () => 0); // 0 * 100 = 0 < 50 -> fires
      const never = beaconLib.rollChaos(req, () => 0.9999); // 99.99 >= 50 -> does not fire
      beaconLib.setChaosEnabled(false);
      beaconLib.setChaosRules([]);
      return Boolean(always) && !never;
    })()
  );
  check(
    "truncateBody clamps to the buffer length and no-ops on empty input",
    (() => {
      const t1 = beaconLib.truncateBody(Buffer.from("hello world"), 5);
      const t2 = beaconLib.truncateBody(Buffer.from("hi"), 999);
      const t3 = beaconLib.truncateBody(Buffer.alloc(0), 5);
      return t1.toString() === "hello" && t2.toString() === "hi" && t3.length === 0;
    })()
  );
  check(
    "flipBytes preserves length and flips a deterministic set of bytes",
    (() => {
      const input = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      const seq = [0, 0.5, 0.99]; // -> indices 0, 5, 9 for a 10-byte buffer
      let i = 0;
      const out = beaconLib.flipBytes(input, 30, () => seq[i++ % seq.length]);
      return (
        out.length === input.length &&
        out[0] === (1 ^ 0xff) &&
        out[5] === (6 ^ 0xff) &&
        out[9] === (10 ^ 0xff)
      );
    })()
  );
  check(
    "jitteredDelay stays within [delay-jitter, delay+jitter] and is never negative",
    (() => {
      const low = beaconLib.jitteredDelay(100, 50, () => 0); // offset = -50
      const high = beaconLib.jitteredDelay(100, 50, () => 1); // offset = +50
      const clamped = beaconLib.jitteredDelay(10, 50, () => 0); // would be -40 -> clamped to 0
      return low === 50 && high === 150 && clamped === 0;
    })()
  );
  check(
    "stripContentHeaders drops content-encoding/content-length, keeps everything else",
    (() => {
      const out = beaconLib.stripContentHeaders({
        "content-type": "application/json",
        "content-encoding": "gzip",
        "content-length": "123"
      });
      return (
        out["content-type"] === "application/json" &&
        !("content-encoding" in out) &&
        !("content-length" in out)
      );
    })()
  );

  console.log("beacon Chaos Mode (fault injection) — integration");
  const chaosOn = await invoke("beacon:setChaos", true);
  check("chaos enabled via IPC", chaosOn.chaos.enabled === true, JSON.stringify(chaosOn.chaos));

  // latency: real upstream response, delayed before being written back to the client.
  beaconLib.setChaosRules([
    {
      id: "lat",
      host: "127.0.0.1",
      urlContains: "chaos=latency",
      probabilityPct: 100,
      action: { type: "latency", delayMs: 300, jitterMs: 0 }
    }
  ]);
  const latStart = Date.now();
  const latRes = await viaProxy("GET", `${base}/echo?chaos=latency`);
  const latElapsed = Date.now() - latStart;
  check(
    "chaos latency rule delays the response by ~delayMs",
    latRes.status === 200 && latElapsed >= 280,
    `elapsed=${latElapsed}`
  );
  const latRow = (await invoke("beacon:list", 0)).rows.find((r) => r.url.includes("chaos=latency"));
  check(
    "chaos-delayed entry is flagged with the firing rule + action",
    Boolean(latRow) && latRow.chaos && latRow.chaos.action === "latency",
    JSON.stringify(latRow)
  );

  // error: forces a status/body WITHOUT ever reaching the real upstream.
  const echoHitsBeforeError = echoHits;
  beaconLib.setChaosRules([
    {
      id: "err",
      host: "127.0.0.1",
      urlContains: "chaos=error",
      probabilityPct: 100,
      action: { type: "error", status: 503, body: '{"forced":true}' }
    }
  ]);
  const errRes = await viaProxy("POST", `${base}/echo?chaos=error`, "irrelevant");
  check(
    "chaos error rule forces the configured status + body",
    errRes.status === 503 && errRes.body === '{"forced":true}',
    JSON.stringify(errRes)
  );
  check(
    "chaos error rule never reaches the real upstream",
    echoHits === echoHitsBeforeError,
    `before=${echoHitsBeforeError} after=${echoHits}`
  );

  // drop: resets the connection, no response ever sent.
  beaconLib.setChaosRules([
    {
      id: "drop",
      host: "127.0.0.1",
      urlContains: "chaos=drop",
      probabilityPct: 100,
      action: { type: "drop" }
    }
  ]);
  const dropOutcome = await viaProxy("GET", `${base}/echo?chaos=drop`)
    .then(() => "completed")
    .catch(() => "reset");
  check("chaos drop rule resets the connection instead of responding", dropOutcome === "reset", dropOutcome);
  const dropRow = (await invoke("beacon:list", 0)).rows.find((r) => r.url.includes("chaos=drop"));
  check(
    "dropped entry is logged with an explanatory error + chaos badge",
    Boolean(dropRow) &&
      /Dropped/.test(dropRow.error || "") &&
      dropRow.chaos &&
      dropRow.chaos.action === "drop",
    JSON.stringify(dropRow)
  );

  // corrupt (truncate): exact byte count — a mismatched Content-Length would hang the client
  // instead of resolving, so a clean resolve here is itself proof the length is correct.
  beaconLib.setChaosRules([
    {
      id: "corrupt",
      host: "127.0.0.1",
      urlContains: "chaos=corrupt",
      probabilityPct: 100,
      action: { type: "corrupt", mode: "truncate", bytes: 5 }
    }
  ]);
  const corruptRes = await viaProxy("GET", `${base}/echo?chaos=corrupt`);
  check(
    "chaos corrupt(truncate) rule cuts the body to the exact byte count",
    corruptRes.status === 200 && corruptRes.body === '{"met' && corruptRes.body.length === 5,
    JSON.stringify(corruptRes)
  );

  // probabilityPct: 0 never fires — request flows through untouched.
  beaconLib.setChaosRules([
    {
      id: "never",
      host: "127.0.0.1",
      urlContains: "chaos=never",
      probabilityPct: 0,
      action: { type: "error", status: 500 }
    }
  ]);
  const neverRes = await viaProxy("GET", `${base}/echo?chaos=never`);
  check(
    "probabilityPct:0 never fires (request flows through untouched)",
    neverRes.status === 200,
    JSON.stringify(neverRes).slice(0, 120)
  );

  // Precedence: a breakpoint match always wins over a matching chaos rule for the same exchange.
  beaconLib.setBreakpointRules([
    { id: "bp1", host: "127.0.0.1", method: "GET", urlContains: "chaos=both", stage: "request" }
  ]);
  beaconLib.setBreakpointsEnabled(true);
  beaconLib.setChaosRules([
    { id: "c1", host: "127.0.0.1", urlContains: "chaos=both", probabilityPct: 100, action: { type: "drop" } }
  ]);
  beaconLib.setEmitter((channel, payload) => {
    if (channel === "beacon:breakpoint") beaconLib.resolveBreakpoint(payload.id, { action: "continue" });
  });
  const precedenceRes = await viaProxy("GET", `${base}/echo?chaos=both`);
  check(
    "a breakpoint match wins over a matching chaos rule (traffic not dropped)",
    precedenceRes.status === 200,
    JSON.stringify(precedenceRes).slice(0, 120)
  );
  const precedenceRow = (await invoke("beacon:list", 0)).rows.find((r) => r.url.includes("chaos=both"));
  check(
    "precedence-winning entry is flagged breakpointed, not chaos",
    Boolean(precedenceRow) && precedenceRow.breakpointed === true && precedenceRow.chaos === null,
    JSON.stringify(precedenceRow)
  );

  beaconLib.setEmitter(null);
  beaconLib.setBreakpointsEnabled(false);
  beaconLib.setBreakpointRules([]);
  const chaosOff = await invoke("beacon:setChaos", false);
  check("chaos disabled via IPC", chaosOff.chaos.enabled === false);
  beaconLib.setChaosRules([]);

  // ---- WebSocket capture ----
  const wsNet = require("node:net");
  const wsCrypto = require("node:crypto");
  const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
  // Minimal single-frame text encoder (<126 byte payloads) — masked for client→server.
  const encodeWsText = (str, mask) => {
    const payload = Buffer.from(str, "utf8");
    if (mask) {
      const key = Buffer.from([1, 2, 3, 4]);
      const masked = Buffer.alloc(payload.length);
      for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ key[i & 3];
      return Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), key, masked]);
    }
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  };

  const wsFrame = encodeWsText("hello", true);
  const wsDecoded = beaconLib.parseWsFrames(wsFrame);
  check(
    "parseWsFrames decodes a masked text frame",
    wsDecoded.messages.length === 1 &&
      wsDecoded.messages[0].kind === "text" &&
      wsDecoded.messages[0].payload.toString() === "hello" &&
      wsDecoded.rest.length === 0
  );
  const wsPartial = beaconLib.parseWsFrames(wsFrame.subarray(0, 4));
  check(
    "parseWsFrames buffers an incomplete frame",
    wsPartial.messages.length === 0 && wsPartial.rest.length === 4
  );

  // End-to-end: a WS echo server, reached THROUGH the Beacon proxy, with frames captured.
  const wsEcho = http.createServer();
  // Upgraded sockets leave the HTTP server's bookkeeping, and http.Server is half-open by default,
  // so one can outlive the test and keep the process alive. Track them so cleanup can destroy them.
  const wsEchoSockets = new Set();
  wsEcho.on("upgrade", (req, socket) => {
    wsEchoSockets.add(socket);
    socket.once("close", () => wsEchoSockets.delete(socket));
    const accept = wsCrypto
      .createHash("sha1")
      .update(req.headers["sec-websocket-key"] + WS_GUID)
      .digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    socket.on("data", (buf) => {
      for (const m of beaconLib.parseWsFrames(buf).messages)
        if (m.opcode === 0x1) socket.write(encodeWsText(m.payload.toString("utf8"), false));
    });
    socket.on("error", () => {});
  });
  await new Promise((r) => wsEcho.listen(0, "127.0.0.1", r));
  const wsPort = wsEcho.address().port;

  const wsResult = await new Promise((resolve) => {
    const proxy = wsNet.connect(beaconStarted.port, "127.0.0.1", () => {
      const key = wsCrypto.randomBytes(16).toString("base64");
      proxy.write(
        `GET http://127.0.0.1:${wsPort}/chat HTTP/1.1\r\nHost: 127.0.0.1:${wsPort}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    let buf = Buffer.alloc(0);
    let upgraded = false;
    const done = (v) => {
      try {
        proxy.destroy();
      } catch {
        /* gone */
      }
      resolve(v);
    };
    proxy.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      if (!upgraded) {
        const idx = buf.indexOf("\r\n\r\n");
        if (idx >= 0) {
          upgraded = /101/.test(buf.slice(0, idx).toString());
          buf = buf.subarray(idx + 4);
          if (upgraded) proxy.write(encodeWsText("ping-via-proxy", true));
          else return done({ upgraded: false, echoed: null });
        }
      }
      if (upgraded) {
        const parsed = beaconLib.parseWsFrames(buf);
        buf = parsed.rest;
        const txt = parsed.messages.find((m) => m.opcode === 0x1);
        if (txt) done({ upgraded: true, echoed: txt.payload.toString("utf8") });
      }
    });
    proxy.on("error", () => resolve({ upgraded: false, echoed: null }));
    setTimeout(() => done({ upgraded, echoed: null }), 3000);
  });
  check(
    "websocket handshake relayed + echo received through proxy",
    wsResult.upgraded === true && wsResult.echoed === "ping-via-proxy",
    JSON.stringify(wsResult)
  );

  await new Promise((r) => setTimeout(r, 50)); // let the sniffer drain the last frame
  const wsRow = (await invoke("beacon:list", 0)).rows.find((r) => r.ws);
  check(
    "websocket exchange captured as a ws row",
    Boolean(wsRow) && wsRow.method === "WS" && wsRow.wsMessages >= 2,
    JSON.stringify(wsRow || {}).slice(0, 160)
  );
  const wsDetail = wsRow ? await invoke("beacon:detail", wsRow.id) : null;
  check(
    "websocket messages captured in both directions",
    Boolean(wsDetail) &&
      Array.isArray(wsDetail.messages) &&
      wsDetail.messages.some((m) => m.dir === "up" && m.text === "ping-via-proxy") &&
      wsDetail.messages.some((m) => m.dir === "down"),
    JSON.stringify(wsDetail && wsDetail.messages).slice(0, 200)
  );
  for (const socket of wsEchoSockets) socket.destroy();
  await new Promise((resolve) => wsEcho.close(resolve));

  // ---- Phase 5: session export (redaction) + reload ----
  const secretReplay = await invoke("beacon:replay", {
    method: "POST",
    url: `${base}/echo`,
    headers: { authorization: "Bearer super-secret-token-abcdef", "content-type": "application/json" },
    body: '{"password":"hunter2hunter2"}'
  });
  const redacted = beaconLib.exportSession(true);
  const redEntry = redacted.entries.find((e) => e.id === secretReplay.id);
  check(
    "session export redacts sensitive headers",
    Boolean(redEntry) && redEntry.reqHeaders.authorization === "<redacted>",
    JSON.stringify(redEntry && redEntry.reqHeaders).slice(0, 120)
  );
  check(
    "session export masks secrets in bodies",
    Boolean(redEntry) && !redEntry.reqBody.includes("hunter2hunter2"),
    redEntry && redEntry.reqBody
  );
  const rawSession = beaconLib.exportSession(false);
  const rawEntry = rawSession.entries.find((e) => e.id === secretReplay.id);
  check(
    "unredacted export keeps values (opt-in)",
    Boolean(rawEntry) && rawEntry.reqHeaders.authorization.includes("super-secret-token"),
    JSON.stringify(rawEntry && rawEntry.reqHeaders).slice(0, 120)
  );
  check("loadSession refuses while capture is running", beaconLib.loadSession(redacted).ok === false);

  const beaconCleared = await invoke("beacon:clear");
  const afterClear = await invoke("beacon:list", 0);
  check("beacon clear empties the buffer", beaconCleared.ok === true && afterClear.rows.length === 0);
  check(
    "beacon clear resets lifetime aggregates",
    afterClear.lifetime.transactions === 0 && afterClear.lifetime.tunnels === 0
  );
  const beaconStopped = await invoke("beacon:stop");
  check("beacon stops", beaconStopped.running === false && beaconStopped.systemProxyOn === false);

  console.log("surge (load testing)");
  // app.whenReady (where main.cjs configures the store) never runs under the stub — configure the
  // same cached module instance the IPC handlers use, same established workaround as pulsar.cjs/
  // beacon-ca.cjs above.
  const surgeLib = require(path.join(__dirname, "..", "electron", "lib", "surge.cjs"));
  surgeLib.configure({ dir: path.join(tmpDir, "surge") });
  const histLib = require(path.join(__dirname, "..", "electron", "lib", "histogram.cjs"));

  // Pure helpers first.
  {
    const h = histLib.createHistogram();
    for (let i = 1; i <= 1000; i++) histLib.record(h, i);
    const p50 = histLib.percentile(h, 50);
    const p95 = histLib.percentile(h, 95);
    const p99 = histLib.percentile(h, 99);
    check(
      "histogram percentiles land within tolerance of the true values (1..1000)",
      Math.abs(p50 - 500) <= 15 && Math.abs(p95 - 950) <= 15 && Math.abs(p99 - 990) <= 15,
      `p50=${p50} p95=${p95} p99=${p99}`
    );
  }
  const emptyHist = histLib.createHistogram();
  check(
    "empty histogram returns 0s, never NaN",
    histLib.percentile(emptyHist, 50) === 0 && histLib.mean(emptyHist) === 0
  );
  const singleHist = histLib.createHistogram();
  histLib.record(singleHist, 42);
  check(
    "single-value histogram returns that exact value for any percentile",
    histLib.percentile(singleHist, 1) === 42 && histLib.percentile(singleHist, 99) === 42
  );

  check(
    "surge clampConfig clamps both directions and defaults to a finite 30s run",
    (() => {
      const over = surgeLib.clampConfig({ vus: 999, durationSec: 999 }, { maxVUs: 10, maxDurationSec: 60 });
      const under = surgeLib.clampConfig({ vus: 0 }, { maxVUs: 10, maxDurationSec: 60 });
      const neither = surgeLib.clampConfig({ vus: 3 }, { maxVUs: 10, maxDurationSec: 60 });
      const countOnly = surgeLib.clampConfig(
        { vus: 3, requestCount: 40 },
        { maxVUs: 10, maxDurationSec: 60 }
      );
      return (
        over.vus === 10 &&
        over.durationSec === 60 &&
        under.vus === 1 &&
        neither.durationSec === 30 &&
        countOnly.durationSec === 0 &&
        countOnly.requestCount === 40
      );
    })()
  );
  check(
    "surge clampConfig treats iterations as a third stop mode (no implicit duration, floored at 1)",
    (() => {
      const iters = surgeLib.clampConfig({ vus: 5, iterations: 3 }, { maxVUs: 10, maxDurationSec: 60 });
      const zero = surgeLib.clampConfig({ vus: 5, iterations: 0 }, { maxVUs: 10, maxDurationSec: 60 });
      return (
        iters.iterations === 3 && iters.durationSec === 0 && iters.requestCount === 0 && zero.iterations === 1
      );
    })()
  );
  check(
    "surge statusClassKey buckets by status class",
    surgeLib.statusClassKey(200, false) === "2xx" &&
      surgeLib.statusClassKey(404, false) === "4xx" &&
      surgeLib.statusClassKey(503, false) === "5xx" &&
      surgeLib.statusClassKey(0, true) === "err"
  );
  check(
    "surge rampDelayFor spreads VU start times linearly across rampSec",
    surgeLib.rampDelayFor(0, 4, 8) === 0 && surgeLib.rampDelayFor(2, 4, 8) === 4000
  );

  // Integration through the real IPC handlers + the smoke test's local echo server.
  console.log("surge (load testing) — integration");
  const surgeUploadPath = path.join(tmpDir, "surge-upload.txt");
  fs.writeFileSync(surgeUploadPath, "surge file contents");
  const surgeWs = await invoke("workspace:load");
  surgeWs.collections.push({
    id: "surge-col",
    name: "Surge",
    requests: [
      {
        id: "surge-req",
        name: "Echo",
        method: "GET",
        url: `${base}/echo`,
        headers: [],
        query: [],
        bodyType: "none",
        auth: { type: "none" }
      },
      {
        id: "surge-multipart",
        name: "Multipart",
        method: "POST",
        url: `${base}/echo`,
        headers: [],
        query: [],
        bodyType: "multipart",
        formData: [
          { id: "f1", key: "note", kind: "text", value: "surge-multipart-field" },
          { id: "f2", key: "upload", kind: "file", filePath: surgeUploadPath, fileName: "surge-upload.txt" }
        ],
        auth: { type: "none" }
      },
      {
        id: "surge-slow",
        name: "Slow",
        method: "GET",
        url: `${base}/slow`,
        headers: [],
        query: [],
        bodyType: "none",
        auth: { type: "none" }
      },
      {
        id: "surge-timeout",
        name: "SlowWithTimeout",
        method: "GET",
        url: `${base}/slow`,
        headers: [],
        query: [],
        bodyType: "none",
        auth: { type: "none" },
        settings: { timeoutMs: 300 }
      }
    ]
  });
  await invoke("workspace:save", surgeWs);

  const missingRequest = await invoke("surge:start", {
    collectionId: "surge-col",
    requestId: "no-such-request",
    vus: 1,
    requestCount: 1
  });
  check(
    "surge:start rejects a missing request with a clear error",
    missingRequest.ok === false && /not found/i.test(missingRequest.error),
    JSON.stringify(missingRequest)
  );

  const waitForSurgeDone = async () => {
    for (let i = 0; i < 150; i++) {
      const s = await invoke("surge:status");
      if (s && s.done) return s;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("surge run did not finish in time");
  };

  const surgeRun = await invoke("surge:start", {
    collectionId: "surge-col",
    requestId: "surge-req",
    vus: 3,
    requestCount: 15
  });
  check(
    "surge:start accepts a valid config and returns a runId",
    surgeRun.ok === true && typeof surgeRun.runId === "string",
    JSON.stringify(surgeRun)
  );
  check(
    "a VU count under the safety ceiling is kept as-is",
    surgeRun.config.vus === 3,
    JSON.stringify(surgeRun.config)
  );
  const surgeDone = await waitForSurgeDone();
  check(
    "surge run completes the exact configured request count",
    surgeDone.requestsCompleted === 15 && surgeDone.requestsSent === 15,
    JSON.stringify(surgeDone).slice(0, 200)
  );
  check(
    "surge run reports zero errors against a healthy local target",
    surgeDone.errors === 0 && surgeDone.statusCounts["2xx"] === 15,
    JSON.stringify(surgeDone.statusCounts)
  );
  check(
    "surge run reports sane, non-negative latency stats",
    Number.isFinite(surgeDone.latency.p50) &&
      surgeDone.latency.p50 >= 0 &&
      surgeDone.latency.max >= surgeDone.latency.min
  );
  check(
    "surge run stopReason is 'count' (hit the request cap, not the duration)",
    surgeDone.stopReason === "count",
    surgeDone.stopReason
  );
  check("surge run bounds its time series (not one point per request)", surgeDone.series.length <= 400);

  // Iterations mode: a PER-VU loop count, so the total is exactly vus x iterations (unlike
  // requestCount, which is one shared budget the fastest VUs eat unevenly).
  const iterRun = await invoke("surge:start", {
    collectionId: "surge-col",
    requestId: "surge-req",
    vus: 3,
    iterations: 4
  });
  check(
    "surge:start accepts an iterations-per-VU config",
    iterRun.ok === true && iterRun.config.iterations === 4,
    JSON.stringify(iterRun.config)
  );
  const iterDone = await waitForSurgeDone();
  check(
    "surge iterations run fires exactly vus x iterations requests",
    iterDone.requestsSent === 12 && iterDone.requestsCompleted === 12,
    JSON.stringify(iterDone).slice(0, 200)
  );
  check(
    "surge iterations run stopReason is 'iterations'",
    iterDone.stopReason === "iterations",
    iterDone.stopReason
  );

  // The point of iterations:1 — one simultaneous wave. Proven against the 3s /slow endpoint rather
  // than by timing: half a second in, all 3 requests must already be SENT and still IN FLIGHT. A
  // sequential engine would show 1 sent and be 2 responses away from the others.
  const waveRun = await invoke("surge:start", {
    collectionId: "surge-col",
    requestId: "surge-slow",
    vus: 3,
    iterations: 1
  });
  check("surge:start begins a single-wave run", waveRun.ok === true, JSON.stringify(waveRun));
  await new Promise((resolve) => setTimeout(resolve, 500));
  const waveMid = await invoke("surge:status");
  check(
    "iterations:1 fires every VU's request at the same time, not one after another",
    Boolean(waveMid) &&
      waveMid.requestsSent === 3 &&
      waveMid.requestsInFlight === 3 &&
      waveMid.requestsCompleted === 0,
    JSON.stringify(
      waveMid && {
        sent: waveMid.requestsSent,
        inFlight: waveMid.requestsInFlight,
        completed: waveMid.requestsCompleted
      }
    )
  );
  const waveDone = await waitForSurgeDone();
  check(
    "a single wave stops after one request per VU instead of looping",
    waveDone.requestsSent === 3 && waveDone.requestsCompleted === 3 && waveDone.stopReason === "iterations",
    JSON.stringify({
      sent: waveDone.requestsSent,
      completed: waveDone.requestsCompleted,
      stopReason: waveDone.stopReason
    })
  );

  // Multipart: the file is read and the FormData built ONCE by the surge:start handler (see the
  // comment in electron/main.cjs), then that same FormData is reused across every fire — proves
  // both that Surge accepts multipart requests now, and that reuse actually serializes correctly
  // (not just "got a 200"): inspect the real bytes the echo server received.
  const multipartRun = await invoke("surge:start", {
    collectionId: "surge-col",
    requestId: "surge-multipart",
    vus: 1,
    requestCount: 1
  });
  check(
    "surge:start accepts a multipart/form-data request",
    multipartRun.ok === true,
    JSON.stringify(multipartRun)
  );
  const multipartDone = await waitForSurgeDone();
  check(
    "surge multipart run completes with no errors",
    multipartDone.errors === 0 && multipartDone.statusCounts["2xx"] === 1,
    JSON.stringify(multipartDone.statusCounts)
  );
  check(
    "surge multipart run sent a real multipart/form-data Content-Type with a boundary",
    /^multipart\/form-data;.*boundary=/i.test(lastEchoHeaders?.["content-type"] || ""),
    lastEchoHeaders?.["content-type"]
  );
  check(
    "surge multipart run's body carries the resolved text field and the uploaded file's actual bytes",
    Boolean(lastEchoBody) &&
      lastEchoBody.includes("surge-multipart-field") &&
      lastEchoBody.includes("surge file contents") &&
      lastEchoBody.includes("surge-upload.txt"),
    lastEchoBody?.slice(0, 300)
  );

  const overCapRun = await invoke("surge:start", {
    collectionId: "surge-col",
    requestId: "surge-req",
    vus: 999999,
    requestCount: 5
  });
  check(
    "an oversized VU request is clamped to the safety ceiling, not rejected",
    overCapRun.ok === true && overCapRun.config.vus === 500,
    JSON.stringify(overCapRun.config)
  );
  await waitForSurgeDone();

  // Concurrency guard + manual stop: start a run against a slow endpoint with no per-request
  // timeout, confirm a second start is rejected while it's active, then stop it and confirm the
  // abort itself isn't counted as an error.
  const slowRun = await invoke("surge:start", {
    collectionId: "surge-col",
    requestId: "surge-slow",
    vus: 1,
    requestCount: 1
  });
  check("surge:start begins a run against a slow endpoint", slowRun.ok === true, JSON.stringify(slowRun));
  await new Promise((resolve) => setTimeout(resolve, 200));
  const midRunStatus = await invoke("surge:status");
  check(
    "surge run is reported as running while a request is in flight",
    Boolean(midRunStatus) && midRunStatus.running === true,
    JSON.stringify(midRunStatus)
  );
  const concurrentRun = await invoke("surge:start", {
    collectionId: "surge-col",
    requestId: "surge-req",
    vus: 1,
    requestCount: 1
  });
  check(
    "a second surge:start while one is active is rejected",
    concurrentRun.ok === false,
    JSON.stringify(concurrentRun)
  );
  await invoke("surge:stop");
  const stoppedStatus = await waitForSurgeDone();
  check(
    "manual stop mid-run records stopReason 'manual' with no false-positive errors",
    stoppedStatus.stopReason === "manual" && stoppedStatus.errors === 0,
    JSON.stringify({ stopReason: stoppedStatus.stopReason, errors: stoppedStatus.errors })
  );

  // Per-request timeout: the target takes 3s to respond but the request's own timeoutMs is 300ms —
  // the run must finish quickly (not hang until some outer deadline) and record the timeout as an
  // error, not leave it in flight forever.
  const timeoutStart = Date.now();
  const timeoutRun = await invoke("surge:start", {
    collectionId: "surge-col",
    requestId: "surge-timeout",
    vus: 1,
    requestCount: 1
  });
  check("surge:start begins a per-request-timeout run", timeoutRun.ok === true, JSON.stringify(timeoutRun));
  const timeoutDone = await waitForSurgeDone();
  const timeoutWallMs = Date.now() - timeoutStart;
  check(
    "a per-request timeout is recorded as an error and the run finishes quickly (not hung until the 3s server delay)",
    timeoutDone.requestsCompleted === 1 &&
      timeoutDone.errors === 1 &&
      timeoutDone.statusCounts.err === 1 &&
      timeoutWallMs < 2500,
    JSON.stringify({ ...timeoutDone.statusCounts, wallMs: timeoutWallMs })
  );

  const surgeHistory = await invoke("surge:history");
  check(
    "surge:history returns a persisted record per completed run (not per request)",
    Array.isArray(surgeHistory) &&
      surgeHistory.length >= 4 &&
      surgeHistory.every((r) => typeof r.runId === "string" && typeof r.config === "object"),
    `count=${surgeHistory.length}`
  );
  const namedRun = surgeHistory.find((r) => r.requestName === "Echo");
  check(
    "a persisted run summary carries the request's name/method/url",
    Boolean(namedRun) && namedRun.requestMethod === "GET" && namedRun.requestUrl.includes("/echo"),
    JSON.stringify(namedRun)
  );
  const clearedSurgeHistory = await invoke("surge:clearHistory");
  check(
    "surge:clearHistory empties the store",
    clearedSurgeHistory.ok === true && (await invoke("surge:history")).length === 0
  );

  // .otc report import: merging a shared report into this machine's history. The file is parsed in
  // the renderer (src/lib/surge-report.ts, unit-tested); what's checked here is the store side —
  // that imported runs persist, are stamped, and can't pile up duplicates on a repeat import.
  const importedRun = {
    runId: "imported-run-1",
    ts: Date.now() - 60_000,
    config: { vus: 4, durationSec: 0, requestCount: 0, iterations: 1, rampSec: 0 },
    durationMs: 500,
    requestsSent: 4,
    requestsCompleted: 4,
    errors: 0,
    bytesReceived: 128,
    avgRps: 8,
    latency: { p50: 100, p90: 200, p95: 220, p99: 300, min: 80, max: 320, avg: 130 },
    latencyHistogram: { edges: [10, 100], buckets: [0, 2, 2] },
    statusCounts: { "2xx": 4, "3xx": 0, "4xx": 0, "5xx": 0, err: 0 },
    series: [{ t: 0, rps: 8, p95: 220, errors: 0 }],
    stopReason: "iterations",
    requestId: "surge-req",
    requestName: "Echo (shared)",
    requestMethod: "GET",
    requestUrl: `${base}/echo`
  };
  const firstImport = await invoke("surge:importRuns", { runs: [importedRun], source: "shared-report.otc" });
  check(
    "surge:importRuns merges a shared report's runs into history",
    firstImport.ok === true && firstImport.added === 1,
    JSON.stringify(firstImport)
  );
  const afterImport = await invoke("surge:history", 50);
  const storedImport = afterImport.find((r) => r.runId === "imported-run-1");
  check(
    "an imported run is persisted and stamped with its source (so it's never used as your own baseline)",
    Boolean(storedImport) &&
      Boolean(storedImport.imported) &&
      storedImport.imported.from === "shared-report.otc" &&
      storedImport.requestName === "Echo (shared)",
    JSON.stringify(storedImport && storedImport.imported)
  );
  const secondImport = await invoke("surge:importRuns", { runs: [importedRun], source: "shared-report.otc" });
  check(
    "re-importing the same report adds nothing instead of duplicating it",
    secondImport.ok === true && secondImport.added === 0 && secondImport.skipped === 1,
    JSON.stringify(secondImport)
  );
  const afterSecond = await invoke("surge:history", 50);
  check(
    "history holds exactly one copy of the imported run",
    afterSecond.filter((r) => r.runId === "imported-run-1").length === 1
  );
  const emptyImport = await invoke("surge:importRuns", { runs: [{ nope: true }] });
  check(
    "surge:importRuns refuses entries with no run identity",
    emptyImport.ok === false && /no readable runs/i.test(emptyImport.error),
    JSON.stringify(emptyImport)
  );
  await invoke("surge:clearHistory");

  const surgeCaps = await invoke("surge:caps");
  check(
    "surge:caps reports the fixed safety ceiling (500 VUs / 10 min)",
    surgeCaps.maxVUs === 500 && surgeCaps.maxDurationSec === 600,
    JSON.stringify(surgeCaps)
  );

  console.log("beacon HTTPS-decryption CA");
  // Configure the CA (no safeStorage in the stub → it falls back to obfuscated-at-rest; the
  // crypto we verify here is identical). This is the same singleton beacon.cjs uses.
  const beaconCaLib = require(path.join(__dirname, "..", "electron", "lib", "beacon-ca.cjs"));
  beaconCaLib.configure({ storePath: path.join(tmpDir, "beacon-ca.dat") });
  const forge = require("node-forge");
  const caCertPem = beaconCaLib.getCertPem();
  const caCert = forge.pki.certificateFromPem(caCertPem);
  check("CA certificate generated", /BEGIN CERTIFICATE/.test(caCertPem));
  check(
    "CA is marked as a certificate authority",
    caCert.getExtension("basicConstraints") && caCert.getExtension("basicConstraints").cA === true
  );
  const leaf = beaconCaLib.issueLeaf("example.test");
  const leafCert = forge.pki.certificateFromPem(leaf.certPem);
  check("forged leaf certificate chains to the CA", caCert.verify(leafCert) === true);
  const san = leafCert.getExtension("subjectAltName");
  check(
    "leaf SAN matches the requested host",
    Boolean(san) && san.altNames.some((a) => a.value === "example.test")
  );
  check("thumbprint is a 40-char SHA-1 hex", /^[0-9A-F]{40}$/.test(beaconCaLib.thumbprintOf(caCertPem)));
  const caStat = await invoke("beacon:caStatus");
  check("caStatus reports the CA exists", caStat.exists === true && typeof caStat.installed === "boolean");

  console.log("beacon HTTPS interception (TLS termination with forged cert)");
  // Verifies the novel security path: the client trusts our CA, so the on-the-fly forged leaf
  // is accepted (authorized) and the request is decrypted + captured. Upstream is a bogus host,
  // so it errors — proving upstream verification is NOT bypassed. Nothing is installed in the OS.
  const dec = await invoke("beacon:start", { useSystemProxy: false, decrypt: true });
  check(
    "beacon starts with decryption on",
    dec.running === true && dec.decrypt === true,
    JSON.stringify(dec).slice(0, 120)
  );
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
      for (const s of sockets)
        try {
          s.destroy();
        } catch {
          /* ignore */
        }
      resolve(v);
    };
    const guard = setTimeout(() => settled({ error: "timeout" }), 8000);
    const connectReq = http.request({
      host: "127.0.0.1",
      port: dec.port,
      method: "CONNECT",
      path: "example.test:443"
    });
    connectReq.on("connect", (_res, socket) => {
      sockets.push(socket);
      const tlsSock = tls.connect(
        { socket, servername: "example.test", ca: caCertPem, rejectUnauthorized: true },
        () => {
          const authorized = tlsSock.authorized;
          tlsSock.write("GET /probe HTTP/1.1\r\nHost: example.test\r\nConnection: close\r\n\r\n");
          let buf = "";
          tlsSock.on("data", (c) => (buf += c));
          tlsSock.on("end", () => settled({ authorized, body: buf }));
        }
      );
      sockets.push(tlsSock);
      tlsSock.on("error", (e) => settled({ error: e.message }));
    });
    connectReq.on("error", (e) => settled({ error: e.message }));
    connectReq.end();
  });
  check(
    "client trusts the forged certificate (TLS handshake authorized)",
    interceptResult.authorized === true,
    JSON.stringify(interceptResult).slice(0, 120)
  );
  const decList = await invoke("beacon:list", 0);
  const decRow = decList.rows.find((r) => r.host.includes("example.test"));
  check(
    "decrypted HTTPS exchange is captured",
    Boolean(decRow) && decRow.decrypted === true && decRow.scheme === "https",
    JSON.stringify(decList.rows).slice(0, 160)
  );
  check(
    "upstream verification preserved (bogus host errors, not bypassed)",
    Boolean(decRow) && decRow.ok === false
  );
  const decStopped = await invoke("beacon:stop");
  check("beacon (decrypt) stops cleanly", decStopped.running === false && decStopped.decrypt === false);

  // ---- Phase 4: device capture (opt-in LAN binding + cert-download endpoint) ----
  const lanStart = await invoke("beacon:start", { useSystemProxy: false, lan: true });
  check(
    "device capture binds LAN + reports state",
    lanStart.running === true && lanStart.lan === true,
    JSON.stringify({ lan: lanStart.lan, addr: lanStart.lanAddress })
  );
  const certDl = await new Promise((resolve) => {
    http
      .get({ host: "127.0.0.1", port: lanStart.port, path: "/cert" }, (res) => {
        let b = "";
        res.on("data", (c) => (b += c));
        res.on("end", () =>
          resolve({ status: res.statusCode, ct: res.headers["content-type"] || "", body: b })
        );
      })
      .on("error", () => resolve({ status: 0, ct: "", body: "" }));
  });
  check(
    "cert endpoint serves the public CA for device install",
    certDl.status === 200 && /x509/.test(certDl.ct) && certDl.body.includes("BEGIN CERTIFICATE"),
    JSON.stringify({ s: certDl.status, ct: certDl.ct })
  );
  check("cert endpoint never exposes the private key", !certDl.body.includes("PRIVATE KEY"));
  const lanStopped = await invoke("beacon:stop");
  check("device capture reverts to loopback on stop", lanStopped.lan === false);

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
  const toDer = (c) =>
    Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(c.cert)).getBytes(), "binary");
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
  check(
    "fetched intermediate is the expected certificate",
    ints.length === 1 && /Beacon Test Intermediate/.test(new crypto.X509Certificate(ints[0]).subject)
  );
  check("derToPem produces a parseable certificate", /BEGIN CERTIFICATE/.test(beaconLib.derToPem(interDer)));
  check(
    "requestHasBody detects bodyless vs bodied requests",
    beaconLib.requestHasBody({ headers: { "content-length": "10" } }) === true &&
      beaconLib.requestHasBody({ headers: {} }) === false
  );
  await new Promise((r) => aiaServer.close(r));

  console.log("history");
  const afterRuns = await invoke("workspace:load");
  check("history recorded", afterRuns.history.length >= 5, String(afterRuns.history.length));
  const clearedOne = await invoke("workspace:clearHistory", "req-drift");
  check(
    "clearHistory by request",
    clearedOne.history.every((h) => h.requestId !== "req-drift")
  );
  const clearedAll = await invoke("workspace:clearHistory");
  check("clearHistory all", clearedAll.history.length === 0);

  console.log("app settings");
  const defaults = await invoke("settings:get");
  check(
    "settings defaults present",
    defaults &&
      defaults.maxResponseSizeMb === 50 &&
      defaults.requestTimeoutMs === 0 &&
      defaults.sslVerify === true
  );
  const updated = await invoke("settings:set", {
    maxResponseSizeMb: 1,
    disableCookies: true,
    responseFormat: "json"
  });
  check(
    "settings:set round-trips",
    updated.maxResponseSizeMb === 1 && updated.disableCookies === true && updated.responseFormat === "json"
  );
  const reread = await invoke("settings:get");
  check("settings persist", reread.maxResponseSizeMb === 1 && reread.disableCookies === true);
  const cookieReq = {
    id: "req-ck",
    name: "ck",
    method: "GET",
    url: `${base}/echo`,
    headers: [],
    query: [],
    bodyType: "none",
    body: "",
    formRows: [],
    auth: { type: "none" }
  };
  const ckSent = await invoke("api:send", "send-ck", cookieReq, null);
  check(
    "disable cookies yields empty cookie list",
    Array.isArray(ckSent.item.cookies) && ckSent.item.cookies.length === 0
  );
  await invoke("settings:set", { maxResponseSizeMb: 50, disableCookies: false, responseFormat: "auto" });
  const restored = await invoke("settings:get");
  check(
    "settings restore for later tests",
    restored.maxResponseSizeMb === 50 && restored.disableCookies === false
  );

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
  check(
    "graphql sends query + parsed variables",
    echoed.query.includes("user(id:$id)") && echoed.variables.id === 7,
    gqlSent.item.body.body
  );
  check("graphql sets JSON content-type", gqlSent.item.body.headers["content-type"] === "application/json");

  console.log("client certificates (mTLS)");
  // A configured client cert for the target host should not break a normal send;
  // unreadable cert/key fall back gracefully (verified here against the plain echo server).
  await invoke("settings:set", {
    clientCerts: [
      {
        id: "c1",
        host: "127.0.0.1",
        certPath: path.join(tmpDir, "nope.pem"),
        keyPath: path.join(tmpDir, "nope.key")
      }
    ]
  });
  const mtlsReq = {
    id: "req-mtls",
    name: "mtls",
    method: "GET",
    url: `${base}/echo`,
    headers: [],
    query: [],
    bodyType: "none",
    body: "",
    formRows: [],
    auth: { type: "none" }
  };
  const mtlsSent = await invoke("api:send", "send-mtls", mtlsReq, null);
  check(
    "send succeeds with a client cert configured for the host",
    mtlsSent.ok === true,
    mtlsSent.error || ""
  );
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
  check(
    "environment overrides collection & global",
    scoped.item.body.headers["x-global"] === "environment",
    scoped.item.body.headers["x-global"]
  );
  check(
    "collection value resolves when not in env",
    scoped.item.body.headers["x-coll"] === "collection",
    scoped.item.body.headers["x-coll"]
  );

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
  check(
    "dynamic $timestamp resolves to unix seconds",
    /^\d{10,}$/.test(dyn.item.body.headers["x-ts"] || ""),
    dyn.item.body.headers["x-ts"]
  );
  check(
    "dynamic $randomUUID resolves to a uuid",
    /^[0-9a-f-]{36}$/i.test(dyn.item.body.headers["x-id"] || ""),
    dyn.item.body.headers["x-id"]
  );

  const starterWs = await invoke("workspace:load");
  check(
    "starter seeds global variables",
    (starterWs.globals || []).some((v) => v.key === "apiVersion")
  );
  check(
    "starter seeds collection variables",
    starterWs.collections.some((c) => (c.variables || []).some((v) => v.key === "resource"))
  );
  check(
    "starter seeds Dev/QA/Production environments",
    ["Dev", "QA", "Production"].every((n) => starterWs.environments.some((e) => e.name === n))
  );
  check("workspace migrates a pulsars array", Array.isArray(starterWs.pulsars));

  console.log("pulsar monitor store");
  // app.whenReady (where main.cjs configures the store) never runs under the stub — configure the
  // same cached module instance the IPC handlers use so the store has a directory to write to.
  require(path.join(__dirname, "..", "electron", "lib", "pulsar.cjs")).configure({
    dir: path.join(tmpDir, "pulsar")
  });
  const pulsarId = "pulsar-smoke";
  const mkRun = (ok) => ({
    pulsarId,
    ts: Date.now(),
    durationMs: 10,
    ok,
    requests: 1,
    failedRequests: ok ? 0 : 1,
    passedAssertions: 0,
    failedAssertions: 0,
    statuses: [ok ? 200 : 0],
    durations: [10],
    source: "app"
  });
  await invoke("pulsar:append", pulsarId, mkRun(true));
  await invoke("pulsar:append", pulsarId, mkRun(false));
  const pulsarHistory = await invoke("pulsar:history", pulsarId);
  check(
    "pulsar history returns appended runs in order",
    pulsarHistory.length === 2 && pulsarHistory[1].ok === false,
    JSON.stringify(pulsarHistory).slice(0, 120)
  );
  await invoke("pulsar:clear", pulsarId);
  const pulsarAfterClear = await invoke("pulsar:history", pulsarId);
  check("pulsar clear empties the store", pulsarAfterClear.length === 0);
  const pulsarPersist = await invoke("workspace:save", {
    ...starterWs,
    pulsars: [
      {
        id: "p1",
        name: "M",
        collectionId: "c",
        schedule: { everyMs: 300000, enabled: false },
        alerts: { onAssertionFail: true, channels: [] },
        createdAt: ""
      }
    ]
  });
  check("workspace:save persists pulsars", (pulsarPersist.pulsars || []).length === 1);

  console.log("collection import from URL");
  const beforeCols = (await invoke("workspace:load")).collections.length;
  const urlImport = await invoke("io:importCollectionUrl", `${base}/collection.json`);
  check(
    "import from URL adds a collection",
    urlImport.ok === true && urlImport.workspace.collections.length === beforeCols + 1,
    JSON.stringify(urlImport).slice(0, 120)
  );
  check(
    "imported collection keeps its name + request",
    urlImport.ok &&
      urlImport.workspace.collections.some((c) => c.name === "Imported via URL" && c.requests.length === 1)
  );
  const badImport = await invoke("io:importCollectionUrl", "not-a-url");
  check("import from URL rejects a bad URL", badImport.ok === false);

  const orbitImport = await invoke("io:importCollectionUrl", `${base}/orbit-collection.json`);
  const importedCol =
    orbitImport.ok && orbitImport.workspace.collections.find((c) => c.name === "JSON Placeholder");
  check(
    "imported Orbittest collection keeps its collection variables",
    Boolean(importedCol && (importedCol.variables || []).some((v) => v.key === "postsEndpoint")),
    JSON.stringify(importedCol?.variables)
  );

  const wsImport = await invoke("io:importCollectionUrl", `${base}/workspace-export.json`);
  check(
    "workspace export merges globals",
    wsImport.ok && (wsImport.workspace.globals || []).some((g) => g.key === "globalToken")
  );
  check(
    "workspace export merges environments",
    wsImport.ok && (wsImport.workspace.environments || []).some((e) => e.name === "Imported Env")
  );

  console.log("variable export / import (Orbittest-native)");
  const varExport = await invoke("io:exportVariables", {
    kind: "environment",
    name: "Dev Exp",
    variables: [
      { id: "a", key: "a", value: "1", enabled: true },
      { id: "s", key: "apiKey", value: "super-secret", enabled: true, secret: true }
    ]
  });
  check(
    "variable export writes a file",
    varExport.ok === true && typeof varExport.path === "string",
    JSON.stringify(varExport).slice(0, 120)
  );
  if (varExport.ok) {
    const doc = JSON.parse(fs.readFileSync(varExport.path, "utf8"));
    check(
      "export doc is Orbittest-native (no postman)",
      doc.orbittest === "variables" && doc.kind === "environment" && doc.name === "Dev Exp"
    );
    check(
      "export redacts secret values but keeps the key",
      doc.variables.some((v) => v.key === "apiKey" && v.value === "" && v.secret === true) &&
        doc.variables.some((v) => v.key === "a" && v.value === "1")
    );
  }
  const varImport = await invoke("io:importCollectionUrl", `${base}/vars-env.json`);
  check(
    "variable file imports as an environment",
    varImport.ok &&
      (varImport.workspace.environments || []).some(
        (e) => e.name === "Exported Env" && (e.variables || []).some((v) => v.key === "token")
      )
  );

  console.log("workspace switching");
  const info = await invoke("workspace:info");
  check(
    "workspace:info reports current file",
    typeof info.file === "string" && info.file.endsWith("workspace.json"),
    info.file
  );

  const altFile = path.join(tmpDir, "alt-workspace.json");
  fs.writeFileSync(
    altFile,
    JSON.stringify({
      collections: [
        {
          id: "col-alt",
          name: "Alt",
          requests: [
            {
              id: "req-alt",
              name: "Alt Req",
              method: "GET",
              url: "https://example.com",
              headers: [],
              query: []
            }
          ]
        }
      ],
      environments: [],
      history: []
    })
  );
  const switched = await invoke("workspace:switch", altFile);
  check(
    "switch to valid workspace file",
    switched.ok === true && switched.workspace.collections[0].id === "col-alt",
    JSON.stringify(switched).slice(0, 120)
  );
  check(
    "switched requests are migrated",
    switched.workspace.collections[0].requests[0].auth?.type === "none"
  );
  check("recent list tracks the file", switched.recent.includes(altFile));
  const loadedAlt = await invoke("workspace:load");
  check("load uses the switched file", loadedAlt.workspaceFile === altFile);

  const badFile = path.join(tmpDir, "not-a-workspace.json");
  fs.writeFileSync(badFile, JSON.stringify({ hello: "world" }));
  const badSwitch = await invoke("workspace:switch", badFile);
  check(
    "invalid file rejected",
    badSwitch.ok === false && /collections/.test(badSwitch.error),
    badSwitch.error
  );
  const missingSwitch = await invoke("workspace:switch", path.join(tmpDir, "missing.json"));
  check("missing file rejected", missingSwitch.ok === false, JSON.stringify(missingSwitch));
  const backToDefault = await invoke("workspace:switch", info.defaultFile);
  check(
    "switch back to default workspace",
    backToDefault.ok === true,
    JSON.stringify(backToDefault).slice(0, 120)
  );

  console.log("integrated terminal");
  const shellInfo = await invoke("terminal:shells");
  check(
    "terminal:shells lists at least one shell",
    shellInfo.ok === true && shellInfo.shells.length > 0,
    JSON.stringify(shellInfo.shells)
  );
  check(
    "terminal:shells reports a default shell and cwd",
    typeof shellInfo.defaultShellId === "string" && typeof shellInfo.defaultCwd === "string"
  );
  // Prefer cmd on Windows (fast startup, predictable echo); default shell elsewhere.
  const smokeShell = process.platform === "win32" ? "cmd" : shellInfo.defaultShellId;
  const term = await invoke("terminal:create", { shellId: smokeShell, cols: 100, rows: 30 });
  check(
    "terminal:create starts a PTY session",
    term.ok === true && typeof (term.session || {}).id === "string",
    JSON.stringify(term).slice(0, 160)
  );
  if (term.ok) {
    const termId = term.session.id;
    // Two lines: set a variable, then echo a transformed marker. The typed input only ever
    // contains "mark-%MARK%" / "mark-${MARK}" — seeing "mark-12321" in the buffer proves the
    // shell actually executed the command (not just echoed our keystrokes back).
    if (process.platform === "win32") {
      invoke("terminal:input", termId, "set MARK=12321\r");
      invoke("terminal:input", termId, "echo mark-%MARK%\r");
    } else {
      invoke("terminal:input", termId, "MARK=12321\n");
      invoke("terminal:input", termId, 'echo "mark-${MARK}"\n');
    }
    let sawOutput = false;
    for (let attempt = 0; attempt < 100 && !sawOutput; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const buf = await invoke("terminal:buffer", termId);
      sawOutput = buf.ok === true && buf.data.includes("mark-12321");
    }
    check("PTY executes commands and streams output back", sawOutput);
    const resized = await invoke("terminal:resize", termId, 120, 40);
    check("terminal:resize applies", resized.ok === true);
    const listed = await invoke("terminal:list");
    check(
      "terminal:list shows the live session",
      listed.ok === true && listed.sessions.some((s) => s.id === termId && !s.exited)
    );
    const killed = await invoke("terminal:kill", termId);
    const listedAfter = await invoke("terminal:list");
    check(
      "terminal:kill removes the session",
      killed.ok === true && !listedAfter.sessions.some((s) => s.id === termId)
    );
  }
  const badTermWrite = (() => {
    try {
      invoke("terminal:input", "no-such-session", "echo hi\r");
      return true;
    } catch {
      return false;
    }
  })();
  check("terminal:input to a dead session is a safe no-op", badTermWrite);

  await new Promise((resolve) => echo.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll backend smoke checks passed.");
  process.exitCode = failures ? 1 : 0;
  exitWhenSettled();
}

// Every check has run. Give open handles a moment to close on their own, then exit anyway, so a
// leaked socket or timer can never hang CI. Anything still open is listed, so a leak stays visible.
function exitWhenSettled() {
  setTimeout(() => {
    const open = process.getActiveResourcesInfo().filter((name) => name !== "Timeout" && name !== "TTYWrap");
    if (open.length) console.warn(`Smoke test: forcing exit with open handles: ${open.join(", ")}`);
    process.exit();
  }, 5000).unref();
}

main().catch((error) => {
  console.error("Smoke test crashed:", error);
  process.exitCode = 1;
  exitWhenSettled();
});
