const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

// Ghost Mock Server: replays recorded responses as a live local HTTP server with a
// hit-count dashboard at /__orbit__. Self-contained — it owns its server and state so
// main.cjs only needs the start/stop/status surface below.

let server = null;
let state = { running: false, port: null, routes: [] };

// Ghost binds this fixed local port so the base URL survives restarts — stopping fully closes
// the listener (and drops keep-alive connections), freeing the port for the next start. Only
// when another process already holds it do we fall back to an OS-assigned free port.
const PREFERRED_PORT = 4090;

// App logo, read once and cached, served at /__orbit__/logo.png for the dashboard.
let logoCache;
function getLogo() {
  if (logoCache !== undefined) return logoCache;
  try {
    logoCache = fs.readFileSync(path.join(__dirname, "..", "..", "assets", "orbLogo.png"));
  } catch {
    logoCache = null;
  }
  return logoCache;
}

/** Current ghost state (running flag, port, url, routes with hit counts). */
function getGhostState() {
  return state;
}

const LOG_CAP = 60;

/** Record a served request in the rolling activity log the dashboard streams. */
function recordHit(entry) {
  if (!state.log) state.log = [];
  state.log.unshift(entry);
  if (state.log.length > LOG_CAP) state.log.length = LOG_CAP;
}

/**
 * Split a `/users/:id` pattern into its segments for matching, or return null for static paths
 * (no `:param` segment) so callers can skip them. Segment matching is used instead of a compiled
 * RegExp so untrusted request paths can never trigger regex backtracking (ReDoS) and literal
 * segments containing regex metacharacters (e.g. /files/a.b(c)) are compared verbatim.
 */
function patternSegments(pattern) {
  if (!pattern || pattern.indexOf(":") === -1) return null;
  return pattern.split("/");
}

/**
 * Match a request pathname against pattern segments: `:param` matches any single non-empty
 * segment, every other segment must match verbatim. Trailing slashes are ignored. O(segments),
 * no regex engine involved.
 */
function matchSegments(segs, pathname) {
  if (!segs) return false;
  const parts = pathname.replace(/\/+$/, "").split("/");
  if (parts.length !== segs.length) return false;
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].startsWith(":")) {
      if (parts[i] === "") return false;
    } else if (segs[i] !== parts[i]) {
      return false;
    }
  }
  return true;
}

/** Pull the param values out of a pathname using its pattern: ("/users/:id","/users/7") -> ["7"]. */
function extractParams(pattern, pathname) {
  const ps = pattern.split("/");
  const us = pathname.replace(/\/+$/, "").split("/");
  if (ps.length !== us.length) return [];
  const vals = [];
  for (let i = 0; i < ps.length; i++) {
    if (ps[i].startsWith(":")) {
      let raw = us[i] || "";
      try {
        raw = decodeURIComponent(raw);
      } catch {
        /* keep the raw segment if it isn't valid percent-encoding */
      }
      vals.push(raw);
    }
  }
  return vals;
}

/**
 * Echo the requested id back into the recorded body: if /users/1 was recorded and /users/2 is
 * called, replace the value 1 with 2 wherever it appears (matching whole primitive values, not
 * substrings, so 1 never corrupts 100). Returns the body unchanged when nothing differs.
 */
function echoParams(body, fromVals, toVals) {
  const map = new Map();
  const n = Math.min(fromVals.length, toVals.length);
  for (let i = 0; i < n; i++) {
    if (fromVals[i] !== toVals[i]) map.set(fromVals[i], toVals[i]);
  }
  if (!map.size || body == null || typeof body !== "object") return body;
  const asNumber = (s) => (s.trim() !== "" && String(Number(s)) === s ? Number(s) : null);
  const walk = (value) => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object") {
      const out = {};
      for (const key of Object.keys(value)) {
        // Skip prototype-polluting keys outright rather than copying them through.
        if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
        out[key] = walk(value[key]);
      }
      return out;
    }
    if (typeof value === "string" && map.has(value)) return map.get(value);
    if (typeof value === "number" && map.has(String(value))) {
      const replacement = map.get(String(value));
      const num = asNumber(replacement);
      return num === null ? replacement : num;
    }
    return value;
  };
  return walk(body);
}

function ghostDashboardHtml(scenarios, port) {
  const baseUrl = `http://127.0.0.1:${port}`;
  // The page renders from this seed, then streams live state from /__orbit__/state.
  // Escape `<` so a recorded path containing `</script>` can't break out of the inline
  // <script> block — JSON.stringify alone does not neutralise that.
  const seed = JSON.stringify(
    scenarios.map((s) => ({
      method: s.method,
      path: s.path,
      pattern: s.pattern || null,
      status: s.status,
      delayMs: s.delayMs || 0,
      hits: s.hits || 0
    }))
  ).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Orbittest Ghost — Control Center</title>
<style>
  :root{
    --bg:#05070e; --panel:rgba(255,255,255,.035); --panel-2:rgba(255,255,255,.02);
    --line:rgba(255,255,255,.08); --line-2:rgba(255,255,255,.05);
    --text:#eaf0fb; --dim:#8b95ad; --faint:#5b6478;
    --cy:#22d3ee; --vi:#8b5cf6; --grad:linear-gradient(120deg,#22d3ee,#818cf8 55%,#c084fc);
    --get:#34d399; --post:#fbbf24; --put:#818cf8; --patch:#e879f9; --delete:#f87171;
    --mono:ui-monospace,'Cascadia Code','SF Mono',Menlo,monospace;
  }
  *{box-sizing:border-box}
  html,body{margin:0}
  body{
    font:14px/1.55 -apple-system,'Segoe UI',Inter,system-ui,sans-serif;
    background:var(--bg); color:var(--text); min-height:100vh; overflow-x:hidden;
    -webkit-font-smoothing:antialiased;
  }
  /* drifting aurora backdrop */
  body::before{
    content:"";position:fixed;inset:-30vmax;z-index:-1;
    background:
      radial-gradient(38vmax 38vmax at 12% 8%,rgba(34,211,238,.16),transparent 60%),
      radial-gradient(42vmax 42vmax at 88% 18%,rgba(139,92,246,.18),transparent 60%),
      radial-gradient(40vmax 40vmax at 70% 95%,rgba(192,132,252,.12),transparent 60%);
    filter:blur(6px);animation:drift 26s ease-in-out infinite alternate;
  }
  @keyframes drift{0%{transform:translate3d(-3%,-2%,0) scale(1)}100%{transform:translate3d(3%,2%,0) scale(1.08)}}
  .wrap{max-width:1180px;margin:0 auto;padding:34px 26px 60px}

  /* ---------- top bar ---------- */
  .top{display:flex;align-items:center;gap:18px;flex-wrap:wrap;margin-bottom:26px}
  .brand{display:flex;align-items:center;gap:13px}
  .logo{width:44px;height:44px;border-radius:13px;overflow:hidden;display:grid;place-items:center;
    background:linear-gradient(150deg,rgba(34,211,238,.18),rgba(139,92,246,.18));
    border:1px solid var(--line);box-shadow:0 8px 30px -10px rgba(34,211,238,.5),inset 0 0 0 1px rgba(255,255,255,.05)}
  .logo img{width:100%;height:100%;object-fit:cover;display:block}
  .brand h1{font-size:17px;margin:0;font-weight:700;letter-spacing:-.01em}
  .brand .tag{font-size:11.5px;color:var(--dim);margin-top:1px}
  .live{display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border-radius:999px;
    background:rgba(52,211,153,.1);border:1px solid rgba(52,211,153,.3);color:#6ee7b7;font-size:12px;font-weight:600}
  .live .dot{width:8px;height:8px;border-radius:50%;background:#34d399;box-shadow:0 0 0 0 rgba(52,211,153,.6);animation:beat 1.8s infinite}
  @keyframes beat{0%{box-shadow:0 0 0 0 rgba(52,211,153,.55)}70%{box-shadow:0 0 0 7px rgba(52,211,153,0)}100%{box-shadow:0 0 0 0 rgba(52,211,153,0)}}
  .spacer{flex:1}
  .urlchip{display:flex;align-items:center;gap:10px;padding:8px 8px 8px 14px;border-radius:12px;
    background:var(--panel);border:1px solid var(--line);backdrop-filter:blur(12px)}
  .urlchip .lbl{font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--faint)}
  .urlchip .u{font-family:var(--mono);font-size:13px;background:var(--grad);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;font-weight:600}

  /* ---------- buttons ---------- */
  button{font:inherit;cursor:pointer;border:none;background:none;color:inherit}
  .btn{display:inline-flex;align-items:center;gap:7px;padding:7px 13px;border-radius:10px;
    background:var(--panel);border:1px solid var(--line);color:var(--text);font-size:12.5px;font-weight:600;
    transition:transform .12s,border-color .12s,background .12s}
  .btn:hover{transform:translateY(-1px);border-color:rgba(34,211,238,.45);background:rgba(34,211,238,.08)}
  .btn:active{transform:translateY(0)}
  .btn.sm{padding:5px 11px;font-size:12px}
  .btn.primary{background:var(--grad);color:#0a0e16;border-color:transparent;box-shadow:0 8px 24px -10px rgba(129,140,248,.7)}
  .btn.copied{border-color:rgba(52,211,153,.6);color:#6ee7b7;background:rgba(52,211,153,.1)}
  .btn.docs{text-decoration:none;padding:9px 16px;font-size:13px;position:relative;overflow:hidden;
    background:linear-gradient(120deg,rgba(34,211,238,.16),rgba(139,92,246,.16));
    border-color:rgba(129,140,248,.4);color:#dbe6ff;
    box-shadow:0 8px 26px -12px rgba(129,140,248,.65),inset 0 0 0 1px rgba(255,255,255,.04)}
  .btn.docs::before{content:"";position:absolute;top:0;left:-120%;width:60%;height:100%;
    background:linear-gradient(100deg,transparent,rgba(255,255,255,.22),transparent);transform:skewX(-18deg)}
  .btn.docs:hover{transform:translateY(-1px);border-color:rgba(34,211,238,.7);
    box-shadow:0 12px 30px -10px rgba(129,140,248,.8)}
  .btn.docs:hover::before{animation:sheen .7s ease}
  @keyframes sheen{from{left:-120%}to{left:160%}}
  .btn.docs svg{width:15px;height:15px}
  .btn.docs .ext{width:12px;height:12px;opacity:.7;margin-left:-2px}

  /* ---------- KPI grid ---------- */
  .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-bottom:24px}
  .kpi{position:relative;overflow:hidden;padding:18px;border-radius:16px;background:var(--panel);
    border:1px solid var(--line);backdrop-filter:blur(14px)}
  .kpi::after{content:"";position:absolute;inset:0;border-radius:16px;padding:1px;pointer-events:none;
    background:linear-gradient(140deg,rgba(34,211,238,.4),transparent 40%);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;opacity:.5}
  .kpi .k-lbl{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--dim);display:flex;align-items:center;gap:7px}
  .kpi .k-val{font-size:30px;font-weight:750;margin-top:9px;letter-spacing:-.02em;font-variant-numeric:tabular-nums;
    background:linear-gradient(180deg,#fff,#aeb9d4);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
  .kpi .k-sub{font-size:11.5px;color:var(--faint);margin-top:3px}
  .kpi .ic{width:15px;height:15px;color:var(--cy)}

  /* ---------- layout ---------- */
  .grid{display:grid;grid-template-columns:1fr 360px;gap:20px;align-items:start}
  .panel{border-radius:18px;background:var(--panel);border:1px solid var(--line);backdrop-filter:blur(14px);overflow:hidden}
  .p-head{display:flex;align-items:center;gap:12px;padding:16px 18px;border-bottom:1px solid var(--line-2)}
  .p-head h2{font-size:13px;margin:0;font-weight:700;letter-spacing:.02em}
  .p-head .count{font-size:11px;color:var(--faint);background:var(--panel-2);border:1px solid var(--line-2);padding:2px 8px;border-radius:999px}

  /* ---------- toolbar ---------- */
  .toolbar{display:flex;gap:10px;align-items:center;padding:13px 18px;border-bottom:1px solid var(--line-2);flex-wrap:wrap}
  .search{flex:1;min-width:160px;display:flex;align-items:center;gap:8px;padding:7px 12px;border-radius:10px;
    background:var(--panel-2);border:1px solid var(--line-2)}
  .search input{flex:1;border:none;background:none;color:var(--text);font:inherit;font-size:12.5px;outline:none}
  .search input::placeholder{color:var(--faint)}
  .chips{display:flex;gap:6px;flex-wrap:wrap}
  .chip{padding:5px 11px;border-radius:999px;font-size:11.5px;font-weight:700;letter-spacing:.03em;cursor:pointer;
    background:var(--panel-2);border:1px solid var(--line-2);color:var(--dim);transition:.12s}
  .chip:hover{color:var(--text);border-color:var(--line)}
  .chip.on{background:rgba(34,211,238,.12);border-color:rgba(34,211,238,.5);color:#7dd3fc}

  /* ---------- routes ---------- */
  .routes{display:flex;flex-direction:column}
  .route{border-bottom:1px solid var(--line-2)}
  .route:last-child{border-bottom:none}
  .route.hidden{display:none}
  .r-row{display:grid;grid-template-columns:62px 1fr auto;gap:14px;align-items:center;padding:13px 18px;transition:background .12s}
  .r-row:hover{background:rgba(255,255,255,.025)}
  .m{font-family:var(--mono);font-weight:800;font-size:11px;letter-spacing:.05em;text-align:center;
    padding:4px 0;border-radius:7px;border:1px solid currentColor;opacity:.95}
  .m.get{color:var(--get)}.m.post{color:var(--post)}.m.put{color:var(--put)}.m.patch{color:var(--patch)}.m.delete{color:var(--delete)}
  .r-mid{min-width:0}
  .r-path{font-family:var(--mono);font-size:13px;color:#cfe0ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .r-meta{display:flex;gap:12px;margin-top:4px;font-size:11px;color:var(--faint)}
  .r-meta b{color:var(--dim);font-weight:600}
  .badge{font-family:var(--mono);font-size:11px;padding:1px 6px;border-radius:5px;border:1px solid var(--line)}
  .badge.ok{color:#6ee7b7;border-color:rgba(52,211,153,.35)}
  .badge.err{color:#fca5a5;border-color:rgba(248,113,113,.35)}
  .r-acts{display:flex;gap:7px;align-items:center}
  .hits-pill{font-variant-numeric:tabular-nums;font-size:12px;color:var(--dim);min-width:42px;text-align:right;font-weight:600}
  .resp{max-height:0;overflow:hidden;transition:max-height .25s ease;background:#05070d}
  .resp.show{max-height:420px}
  .resp-inner{padding:14px 18px;border-top:1px dashed var(--line-2)}
  .resp-head{display:flex;align-items:center;gap:10px;margin-bottom:9px;font-size:11.5px;color:var(--dim)}
  .resp-head .st{font-family:var(--mono);font-weight:800}
  .resp-head .st.ok{color:#6ee7b7}.resp-head .st.err{color:#fca5a5}
  .resp-head .pin{padding:1px 7px;border-radius:5px;background:rgba(34,211,238,.1);border:1px solid rgba(34,211,238,.3);color:#7dd3fc;font-size:10px;letter-spacing:.04em;text-transform:uppercase}
  pre{margin:0;max-height:300px;overflow:auto;font-family:var(--mono);font-size:12px;line-height:1.65;color:#cbd5f0;white-space:pre-wrap;word-break:break-word}
  .tok-key{color:#7dd3fc}.tok-str{color:#a5e887}.tok-num{color:#fbbf24}.tok-bool{color:#c084fc}.tok-null{color:#f472b6}

  /* ---------- side ---------- */
  .side{display:flex;flex-direction:column;gap:20px}
  .feed{display:flex;flex-direction:column;max-height:340px;overflow:auto}
  .feed-empty{padding:26px 18px;text-align:center;color:var(--faint);font-size:12.5px}
  .ev{display:grid;grid-template-columns:48px 1fr auto;gap:10px;align-items:center;padding:10px 18px;border-bottom:1px solid var(--line-2);animation:slidein .3s ease}
  .ev:last-child{border-bottom:none}
  @keyframes slidein{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
  .ev .em{font-family:var(--mono);font-size:10px;font-weight:800;text-align:center;padding:2px 0;border-radius:5px;border:1px solid currentColor}
  .ev .ep{font-family:var(--mono);font-size:12px;color:#cfe0ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ev .et{font-size:10.5px;color:var(--faint);text-align:right}
  .ev .es{font-family:var(--mono);font-size:11px}
  .ev .es.ok{color:#6ee7b7}.ev .es.err{color:#fca5a5}

  .guide{padding:16px 18px;font-size:12.5px;color:var(--dim)}
  .guide ol{margin:0 0 12px;padding-left:18px}
  .guide li{margin-bottom:7px}
  .guide b{color:var(--text)}
  .guide .pill{font-family:var(--mono);font-size:11.5px;color:#7dd3fc;background:var(--panel-2);border:1px solid var(--line-2);padding:1px 6px;border-radius:5px}
  .guide .facts{border-top:1px solid var(--line-2);margin-top:12px;padding-top:12px;line-height:1.7}
  .guide code{font-family:var(--mono);color:#7dd3fc}

  .foot{margin-top:26px;text-align:center;font-size:11.5px;color:var(--faint)}

  /* ---------- toast ---------- */
  .toasts{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;gap:8px;z-index:50}
  .toast{padding:9px 16px;border-radius:11px;background:rgba(12,16,28,.92);border:1px solid rgba(52,211,153,.4);
    color:#6ee7b7;font-size:12.5px;font-weight:600;backdrop-filter:blur(10px);box-shadow:0 12px 30px -10px rgba(0,0,0,.7);
    animation:pop .25s ease}
  @keyframes pop{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}

  @media(max-width:880px){.grid{grid-template-columns:1fr}.kpis{grid-template-columns:repeat(2,1fr)}.urlchip{order:3;width:100%}}
</style></head><body>
<div class="wrap">

  <div class="top">
    <div class="brand">
      <div class="logo"><img src="/__orbit__/logo.png" alt="Orbittest"></div>
      <div>
        <h1>Ghost Control Center</h1>
        <div class="tag">Orbittest mock server · replaying recorded responses</div>
      </div>
    </div>
    <span class="live"><span class="dot"></span>LIVE</span>
    <div class="spacer"></div>
    <div class="urlchip">
      <div><div class="lbl">Base URL</div><div class="u" id="baseUrl">${baseUrl}</div></div>
      <button class="btn sm" data-copy="${baseUrl}">Copy</button>
    </div>
    <a class="btn docs" href="https://www.orbittest.dev/docs/what-is-orbittest-client" target="_blank" rel="noopener">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
      Docs
      <svg class="ext" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M9 7h8v8"/></svg>
    </a>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="k-lbl"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h16"/></svg>Endpoints</div><div class="k-val" id="kRoutes">0</div><div class="k-sub">mocked routes</div></div>
    <div class="kpi"><div class="k-lbl"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2L3 14h7l-1 8 10-12h-7l1-8z"/></svg>Requests served</div><div class="k-val" id="kServed">0</div><div class="k-sub">since start</div></div>
    <div class="kpi"><div class="k-lbl"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>Avg latency</div><div class="k-val" id="kLat">—</div><div class="k-sub">simulated delay</div></div>
    <div class="kpi"><div class="k-lbl"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v4M12 2a10 10 0 1 0 7 3"/></svg>Uptime</div><div class="k-val" id="kUp">0s</div><div class="k-sub">server running</div></div>
  </div>

  <div class="grid">
    <div class="panel">
      <div class="p-head"><h2>Endpoints</h2><span class="count" id="rcount">0 routes</span><div class="spacer"></div></div>
      <div class="toolbar">
        <div class="search">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5b6478" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3-3"/></svg>
          <input id="q" placeholder="Filter routes by path…" autocomplete="off">
        </div>
        <div class="chips" id="chips"></div>
      </div>
      <div class="routes" id="rows"></div>
    </div>

    <div class="side">
      <div class="panel">
        <div class="p-head"><h2>Live activity</h2><span class="count" id="fcount">0</span></div>
        <div class="feed" id="feed"><div class="feed-empty">No requests yet — hit <b>Try</b> on a route, or call the base URL from your app.</div></div>
      </div>
      <div class="panel">
        <div class="p-head"><h2>Quick start</h2></div>
        <div class="guide">
          <ol>
            <li>Point your app or scripts at the <b>base URL</b> above.</li>
            <li>Call a route — <span class="pill" id="egCurl">curl ${baseUrl}/</span> — or press <b>Try</b>.</li>
            <li>You get back the exact status &amp; JSON recorded in Orbittest.</li>
          </ol>
          <div class="facts">
            &bull; CORS open (<code>Access-Control-Allow-Origin: *</code>)<br>
            &bull; Every response carries <code>x-orbittest-ghost: true</code><br>
            &bull; Unknown paths return <code>404</code> + the known route list<br>
            &bull; ${port === PREFERRED_PORT ? `Fixed port <code>${port}</code> — the base URL survives restarts` : `Usual port <code>${PREFERRED_PORT}</code> was busy — using <code>${port}</code> for this session`}
          </div>
        </div>
      </div>
    </div>
  </div>

  <div class="foot">Orbittest_Client Ghost · this page lives at <code>/__orbit__</code> · streams live from <code>/__orbit__/state</code></div>
</div>
<div class="toasts" id="toasts"></div>

<script>
  var BASE = ${JSON.stringify(baseUrl)};
  var routes = ${seed};
  var METHODS = ['ALL','GET','POST','PUT','PATCH','DELETE'];
  var curMethod = 'ALL';
  var query = '';
  var lastTs = 0;

  function $(id){return document.getElementById(id);}
  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
  function toast(msg){var t=document.createElement('div');t.className='toast';t.textContent=msg;$('toasts').appendChild(t);setTimeout(function(){t.style.opacity='0';t.style.transition='opacity .3s';setTimeout(function(){t.remove();},300);},1500);}
  function flash(btn,label){var o=btn.dataset.o||btn.textContent;btn.dataset.o=o;btn.textContent=label;btn.classList.add('copied');setTimeout(function(){btn.textContent=o;btn.classList.remove('copied');},1100);}
  function copy(text,btn){function ok(){flash(btn,'Copied');toast('Copied to clipboard');}
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(ok,function(){fallback(text);ok();});}
    else{fallback(text);ok();}}
  function fallback(text){var ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');}catch(e){}ta.remove();}

  function curlFor(r){var v=r.method&&r.method!=='GET'?'-X '+r.method+' ':'';return 'curl '+v+BASE+r.path;}
  function relTime(ts){var d=(Date.now()-ts)/1000;if(d<1)return 'now';if(d<60)return Math.floor(d)+'s ago';if(d<3600)return Math.floor(d/60)+'m ago';return Math.floor(d/3600)+'h ago';}
  function fmtUp(ms){var s=Math.floor(ms/1000);if(s<60)return s+'s';var m=Math.floor(s/60),ss=s%60;if(m<60)return m+'m '+(ss<10?'0':'')+ss+'s';var h=Math.floor(m/60);return h+'h '+((m%60)<10?'0':'')+(m%60)+'m';}

  function hl(json){return esc(json).replace(/("(\\\\u[a-zA-Z0-9]{4}|\\\\[^u]|[^\\\\"])*"(\\s*:)?|\\b(true|false|null)\\b|-?\\d+(?:\\.\\d+)?(?:[eE][+\\-]?\\d+)?)/g,function(m){var c='tok-num';if(/^"/.test(m)){c=/:$/.test(m)?'tok-key':'tok-str';}else if(/true|false/.test(m)){c='tok-bool';}else if(/null/.test(m)){c='tok-null';}return '<span class="'+c+'">'+m+'</span>';});}

  function animateNum(el,to){var from=parseFloat(el.dataset.v||'0')||0;if(from===to){el.textContent=to;return;}el.dataset.v=to;var t0=performance.now(),dur=500;function step(now){var p=Math.min(1,(now-t0)/dur);var val=Math.round(from+(to-from)*(1-Math.pow(1-p,3)));el.textContent=val;if(p<1)requestAnimationFrame(step);}requestAnimationFrame(step);}

  // ----- method chips -----
  function buildChips(){var c=$('chips');c.innerHTML='';METHODS.forEach(function(m){var b=document.createElement('button');b.className='chip'+(m===curMethod?' on':'');b.textContent=m;b.onclick=function(){curMethod=m;buildChips();applyFilter();};c.appendChild(b);});}

  function applyFilter(){
    var blocks=document.querySelectorAll('.route');var shown=0;
    blocks.forEach(function(el){var m=el.dataset.method,p=el.dataset.path;
      var ok=(curMethod==='ALL'||m===curMethod)&&(!query||p.toLowerCase().indexOf(query)>=0);
      el.classList.toggle('hidden',!ok);if(ok)shown++;});
    $('rcount').textContent=shown+' route'+(shown===1?'':'s');
  }

  // ----- routes -----
  function render(){
    var box=$('rows');box.innerHTML='';
    routes.forEach(function(r,i){
      var ok=r.status<400;
      var el=document.createElement('div');el.className='route';el.dataset.method=r.method;el.dataset.path=r.path.toLowerCase();
      el.innerHTML=
        '<div class="r-row">'+
          '<div class="m '+r.method.toLowerCase()+'">'+r.method+'</div>'+
          '<div class="r-mid"><div class="r-path">'+esc(r.path)+(r.pattern?' <span title="Dynamic route — any value matches" style="font-family:var(--mono);font-size:11px;color:var(--cy);background:rgba(34,211,238,.1);border:1px solid rgba(34,211,238,.25);padding:1px 6px;border-radius:6px;margin-left:6px">'+esc(r.pattern)+'</span>':'')+'</div>'+
            '<div class="r-meta"><span class="badge '+(ok?'ok':'err')+'">'+r.status+'</span>'+
            '<span><b>'+(r.delayMs||0)+'</b> ms delay</span></div></div>'+
          '<div class="r-acts"><span class="hits-pill" data-hits="'+i+'">'+(r.hits||0)+'</span>'+
            '<button class="btn sm primary" data-try="'+i+'">Try</button>'+
            '<button class="btn sm" data-curl="'+i+'">curl</button></div>'+
        '</div>'+
        '<div class="resp" id="resp-'+i+'"><div class="resp-inner"></div></div>';
      box.appendChild(el);
    });
    animateNum($('kRoutes'),routes.length);
    applyFilter();
  }

  function tryRoute(i){
    var r=routes[i];var cell=$('resp-'+i);var inner=cell.firstChild;
    cell.classList.add('show');inner.innerHTML='<div class="resp-head">Sending request…</div>';
    var t0=performance.now();
    fetch(BASE+r.path,{method:r.method}).then(function(res){
      return res.text().then(function(body){
        var ms=Math.round(performance.now()-t0);var ok=res.status<400;
        var pretty=body;try{pretty=JSON.stringify(JSON.parse(body),null,2);}catch(e){}
        var pin=res.headers.get('x-orbittest-ghost')?'<span class="pin">ghost</span>':'';
        inner.innerHTML='<div class="resp-head"><span class="st '+(ok?'ok':'err')+'">'+res.status+'</span><span>'+ms+' ms</span>'+pin+'</div><pre></pre>';
        inner.querySelector('pre').innerHTML=hl(pretty);
      });
    }).catch(function(err){inner.innerHTML='<div class="resp-head"><span class="st err">error</span></div><pre>'+esc(String(err))+'</pre>';});
  }

  // ----- live feed -----
  function renderFeed(log){
    var feed=$('feed');$('fcount').textContent=log.length;
    if(!log.length){feed.innerHTML='<div class="feed-empty">No requests yet — hit <b>Try</b> on a route, or call the base URL from your app.</div>';return;}
    feed.innerHTML='';
    log.forEach(function(e){
      var ok=e.status<400;var row=document.createElement('div');row.className='ev';
      row.innerHTML='<span class="em '+String(e.method||'GET').toLowerCase()+'" style="color:var(--'+mClass(e.method)+')">'+esc(e.method||'')+'</span>'+
        '<span class="ep">'+esc(e.path)+'</span>'+
        '<span style="text-align:right"><span class="es '+(ok?'ok':'err')+'">'+e.status+'</span><div class="et">'+relTime(e.ts)+'</div></span>';
      feed.appendChild(row);
    });
  }
  function mClass(m){m=(m||'').toUpperCase();return ({GET:'get',POST:'post',PUT:'put',PATCH:'patch',DELETE:'delete'})[m]||'get';}

  // ----- events -----
  document.addEventListener('click',function(e){
    var b=e.target.closest('button');if(!b)return;
    if(b.dataset.copy!=null)copy(b.dataset.copy,b);
    else if(b.dataset.try!=null)tryRoute(+b.dataset.try);
    else if(b.dataset.curl!=null)copy(curlFor(routes[+b.dataset.curl]),b);
  });
  $('q').addEventListener('input',function(e){query=e.target.value.trim().toLowerCase();applyFilter();});

  // ----- poll live state -----
  function poll(){
    fetch('/__orbit__/state').then(function(r){return r.json();}).then(function(s){
      if(!s)return;
      if(s.routes){s.routes.forEach(function(nr,i){if(routes[i]){routes[i].hits=nr.hits;var c=document.querySelector('[data-hits="'+i+'"]');if(c)c.textContent=nr.hits||0;}});}
      animateNum($('kServed'),s.responsesServed||0);
      if(s.startedAt)$('kUp').textContent=fmtUp(Date.now()-s.startedAt);
      var log=s.log||[];
      var served=log.filter(function(e){return e.status<400;});
      if(served.length){var avg=Math.round(served.reduce(function(a,e){return a+(e.ms||0);},0)/served.length);$('kLat').textContent=avg+' ms';}
      var newest=log.length?log[0].ts:0;
      if(newest!==lastTs){lastTs=newest;renderFeed(log);}
      else if(log.length){document.querySelectorAll('.ev .et').forEach(function(el,i){if(log[i])el.textContent=relTime(log[i].ts);});}
    }).catch(function(){});
  }

  buildChips();render();poll();setInterval(poll,2000);
</script>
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
  const scenarios = (routes || [])
    .filter((route) => route && route.path)
    .map((route) => ({ ...route, hits: 0, _segs: patternSegments(route.pattern) }));
  server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname === "/__orbit__") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(ghostDashboardHtml(scenarios, state.port));
        return;
      }
      if (url.pathname === "/__orbit__/logo.png") {
        const logo = getLogo();
        if (!logo) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=86400" });
        res.end(logo);
        return;
      }
      // Live state feed the dashboard polls for fresh hit counts, uptime, and activity.
      if (url.pathname === "/__orbit__/state") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            responsesServed: state.responsesServed || 0,
            startedAt: state.startedAt || Date.now(),
            log: state.log || [],
            routes: scenarios.map((s) => ({
              method: s.method,
              path: s.path,
              pattern: s.pattern || null,
              status: s.status,
              delayMs: s.delayMs || 0,
              hits: s.hits || 0
            }))
          })
        );
        return;
      }
      // Exact literal matches win; dynamic-param patterns (/users/:id) are the fallback so a
      // single recorded /users/1 also serves /users/2, /users/42, etc.
      const scenario =
        scenarios.find((item) => item.path === url.pathname && item.method === req.method) ||
        scenarios.find((item) => item.path === url.pathname) ||
        scenarios.find(
          (item) => item._segs && item.method === req.method && matchSegments(item._segs, url.pathname)
        ) ||
        scenarios.find((item) => item._segs && matchSegments(item._segs, url.pathname));
      if (!scenario) {
        recordHit({ method: req.method, path: url.pathname, status: 404, ms: 0, ts: Date.now() });
        res.writeHead(404, { "content-type": "application/json", "x-orbittest-ghost": "true" });
        res.end(
          JSON.stringify(
            {
              error: "No ghost route matches this path.",
              routes: scenarios.map((s) => `${s.method} ${s.pattern || s.path}`)
            },
            null,
            2
          )
        );
        return;
      }
      scenario.hits = (scenario.hits || 0) + 1;
      state.responsesServed = (state.responsesServed || 0) + 1;
      // Clamp the delay to a sane 0–60s so a bad value can't NaN the timer or hang a socket.
      const ms = Math.min(Math.max(Number(scenario.delayMs) || 0, 0), 60000);
      recordHit({
        method: req.method,
        path: url.pathname,
        status: scenario.status || 200,
        ms,
        ts: Date.now()
      });
      // When matched via a dynamic pattern, echo the requested id into the recorded body so
      // /users/2 reads as user 2 rather than the recorded user 1.
      let body = scenario.body ?? { message: "Orbittest_Client Ghost response" };
      if (scenario._segs && scenario.pattern && scenario.path !== url.pathname) {
        body = echoParams(
          body,
          extractParams(scenario.pattern, scenario.path),
          extractParams(scenario.pattern, url.pathname)
        );
      }
      setTimeout(() => {
        // The timer fires outside the request try/catch, so guard the write here too.
        try {
          res.writeHead(scenario.status || 200, {
            "content-type": "application/json",
            "access-control-allow-origin": "*",
            "x-orbittest-ghost": "true"
          });
          res.end(JSON.stringify(body, null, 2));
        } catch {
          try {
            res.destroy();
          } catch {
            /* socket already gone */
          }
        }
      }, ms);
    } catch (error) {
      // Never let a malformed request take the server (and the app) down — fail soft with a 500.
      try {
        res.writeHead(500, { "content-type": "application/json", "x-orbittest-ghost": "true" });
        res.end(
          JSON.stringify(
            { error: "Ghost server error", detail: String((error && error.message) || error) },
            null,
            2
          )
        );
      } catch {
        /* response already started or socket gone — nothing more to do */
      }
    }
  });
  const listenOn = (port) =>
    new Promise((resolve, reject) => {
      const onError = (error) => reject(error);
      server.once("error", onError);
      server.listen(port, "127.0.0.1", () => {
        server.removeListener("error", onError);
        resolve(server.address().port);
      });
    });
  try {
    let port;
    let preferredPortBusy = false;
    try {
      port = await listenOn(PREFERRED_PORT);
    } catch (error) {
      if (error?.code !== "EADDRINUSE" && error?.code !== "EACCES") throw error;
      preferredPortBusy = true;
      port = await listenOn(0);
    }
    state = {
      running: true,
      port,
      preferredPort: PREFERRED_PORT,
      preferredPortBusy,
      url: `http://127.0.0.1:${port}`,
      routes: scenarios,
      responsesServed: 0,
      startedAt: Date.now(),
      log: []
    };
    return state;
  } catch (error) {
    server = null;
    throw error;
  }
}

module.exports = { startGhostServer, stopGhostServer, getGhostState, PREFERRED_PORT };
