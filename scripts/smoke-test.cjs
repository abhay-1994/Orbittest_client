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
    showOpenDialog: async () => ({ canceled: false, filePaths: [tmpDir] })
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
  const starterWs = await invoke("workspace:load");
  check("starter seeds global variables", (starterWs.globals || []).some((v) => v.key === "apiVersion"));
  check("starter seeds collection variables", starterWs.collections.some((c) => (c.variables || []).some((v) => v.key === "resource")));
  check("starter seeds Dev/QA/Production environments", ["Dev", "QA", "Production"].every((n) => starterWs.environments.some((e) => e.name === n)));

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
