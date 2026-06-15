const http = require("node:http");

// Ghost Mock Server: replays recorded responses as a live local HTTP server with a
// hit-count dashboard at /__orbit__. Self-contained — it owns its server and state so
// main.cjs only needs the start/stop/status surface below.

let server = null;
let state = { running: false, port: null, routes: [] };

/** Current ghost state (running flag, port, url, routes with hit counts). */
function getGhostState() {
  return state;
}

function ghostDashboardHtml(scenarios, port) {
  const rows = scenarios
    .map(
      (s) => `<tr>
        <td><span class="m ${s.method.toLowerCase()}">${s.method}</span></td>
        <td><code>${s.path}</code></td>
        <td>${s.status}</td>
        <td>${s.delayMs || 0} ms</td>
        <td>${s.hits || 0}</td>
      </tr>`
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Orbittest_Client Ghost — Dashboard</title>
<meta http-equiv="refresh" content="3">
<style>
  body{font:14px/1.5 -apple-system,'Segoe UI',sans-serif;background:#0a0e16;color:#dce4f2;margin:0;padding:32px}
  h1{font-size:18px;display:flex;align-items:center;gap:10px}
  h1 .dot{width:10px;height:10px;border-radius:50%;background:#22c55e;box-shadow:0 0 8px #22c55e}
  .sub{color:#8b93a7;margin-bottom:24px}
  table{border-collapse:collapse;width:100%;max-width:860px;background:#101521;border:1px solid #1d2435;border-radius:10px;overflow:hidden}
  th,td{text-align:left;padding:9px 14px;border-bottom:1px solid #1d2435;font-size:13px}
  th{color:#8b93a7;font-weight:600;text-transform:uppercase;font-size:11px;letter-spacing:.06em}
  code{color:#7dd3fc}
  .m{font-weight:700;font-size:11px;letter-spacing:.04em}
  .m.get{color:#34d399}.m.post{color:#fbbf24}.m.put{color:#818cf8}.m.patch{color:#e879f9}.m.delete{color:#f87171}
</style></head><body>
  <h1><span class="dot"></span>Orbittest_Client Ghost Mock Server</h1>
  <div class="sub">Replaying ${scenarios.length} recorded route(s) on http://127.0.0.1:${port} &middot; ${scenarios.reduce((a, s) => a + (s.hits || 0), 0)} request(s) served &middot; auto-refreshes</div>
  <table><thead><tr><th>Method</th><th>Path</th><th>Status</th><th>Delay</th><th>Hits</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`;
}

function stopGhostServer() {
  return new Promise((resolve) => {
    if (!server) {
      state = { running: false, port: null, routes: [] };
      resolve(state);
      return;
    }
    server.close(() => {
      server = null;
      state = { running: false, port: null, routes: [] };
      resolve(state);
    });
    // Drop keep-alive connections so close() completes promptly.
    server.closeAllConnections?.();
  });
}

async function startGhostServer(routes) {
  await stopGhostServer();
  const scenarios = (routes || []).filter((route) => route && route.path).map((route) => ({ ...route, hits: 0 }));
  server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/__orbit__") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(ghostDashboardHtml(scenarios, state.port));
      return;
    }
    const scenario =
      scenarios.find((item) => item.path === url.pathname && item.method === req.method) ||
      scenarios.find((item) => item.path === url.pathname);
    if (!scenario) {
      res.writeHead(404, { "content-type": "application/json", "x-orbittest-ghost": "true" });
      res.end(JSON.stringify({ error: "No ghost route matches this path.", routes: scenarios.map((s) => `${s.method} ${s.path}`) }, null, 2));
      return;
    }
    scenario.hits = (scenario.hits || 0) + 1;
    state.responsesServed = (state.responsesServed || 0) + 1;
    setTimeout(() => {
      res.writeHead(scenario.status || 200, {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
        "x-orbittest-ghost": "true"
      });
      res.end(JSON.stringify(scenario.body ?? { message: "Orbittest_Client Ghost response" }, null, 2));
    }, Number(scenario.delayMs || 0));
  });
  return new Promise((resolve, reject) => {
    server.once("error", (error) => {
      server = null;
      reject(error);
    });
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      state = { running: true, port, url: `http://127.0.0.1:${port}`, routes: scenarios, responsesServed: 0 };
      resolve(state);
    });
  });
}

module.exports = { startGhostServer, stopGhostServer, getGhostState };
