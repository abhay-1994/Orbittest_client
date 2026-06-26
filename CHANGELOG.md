# Changelog

All notable changes to **Orbittest_Client**, version by version.
Each release lists **Features Added** and **Bugs Fixed**.

---

## v1.2.0 — 2026-06-26

### ✨ Features Added

**Performance — live app & connection monitor**
- A Task-Manager-style **Performance** section in the activity bar with a category rail (CPU / Memory / Network / Processes), each with a live mini-sparkline, plus a large graph and a stats grid for the selected category.
- **CPU** and **Memory** show the app's combined (all-process) usage over time, with host details (CPU model, logical processors, base speed, total/available system memory, app uptime).
- **Network** measures live connection latency (TCP-connect round-trip) to a server you pick — one-click Cloudflare / Google presets or a custom host — with a plain-language quality badge (Excellent / Good / Fair / Poor / Offline) and Average / Best / Worst / dropped-checks stats.
- **Processes** lists every app process (name, PID, CPU, memory), sorted by memory.

**Beacon — traffic-capture proxy + Service Health dashboard**
- One-click local capturing proxy with automatic system-proxy handoff (Windows) and crash-safe restore.
- HTTPS decryption via an on-the-fly, per-machine root CA (key stored OS-encrypted), with per-host allowlist and AIA intermediate fetching. Opt-in; blind-tunnel by default.
- APM-style Service Health dashboard: throughput / error rate / latency, Apdex, p50–p99, time-series charts, status donut, latency histogram, an orbit "service map" and a honeycomb health map.
- Filters (time-window, Apdex), a searchable Sites/Hosts scope picker, drill-downs (slowest / recent errors), sortable endpoint & host tables, alert thresholds + baseline compare, lifetime aggregates, and HAR export.
- Insight panels: exposed secrets in traffic, bandwidth, content types, third-party split, compression & cache audit, errors-by-endpoint, heaviest responses.

**Pulsar — scheduled monitors**
- Save a monitor (collection/folder + environment + schedule + alerts) that runs on an interval, with a dashboard reusing the Beacon charts (uptime, test pass-rate, error rate, p95, history).
- Per-run drill-down with All / Passed / Failed / Errors / Console Log tabs (method, URL, status, time, size, assertions, logs).
- Alerts: desktop notifications + Slack-compatible webhooks, error-rate & p95 thresholds, breach strip, "alert after N consecutive failures", click-to-focus the monitor.
- Schema-drift alerts (response shape changed) and secret-leak alerts (credentials in a response).
- SLO / error-budget tracking (target %, latency objective, rolling window).
- Data-driven runs (one run per CSV/JSON row); per-monitor timeout, skip-TLS, stop-on-failure.
- Always-on via CLI (`orbittest pulsar list|run|schedule`) — runs even when the app is closed, into the same result store.
- Status-page export — a self-contained static HTML status page from run history.

**Source Control (GitHub sync)**
- Commit & push the workspace to GitHub over HTTPS with a PAT (stored OS-encrypted). Staging (stage / unstage / stage-all), separate commit & push, one-click Commit & Push, per-collection push, commit history, and inline diffs.

**Collection import — multiple sources**
- Collections **+** menu: New collection, Open from file, and Import from URL / GitHub / Git repository.
- Git/GitHub import shallow-clones the repo and imports every collection it finds — both Orbittest exports and standard Postman repos (including Postman collection variables and `*.postman_environment.json` files). Globals/environments are merged and an environment is auto-activated when none is selected.

**Variables**
- Secret variables — masked value (with reveal), hidden in autocomplete, and redacted from git pushes & exports.
- Dynamic variables — `{{$randomUUID}}`, `{{$guid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`, `{{$randomEmail}}`.
- Unresolved-variable banner — warns about `{{tokens}}` that would send empty.

**Pulsar — monitor management**
- Each monitor in the list now has a **⋮ menu** with **Edit**, **Pause/Enable**, and **Delete** actions, and **deleting always asks for confirmation** (its run history is cleared too).
- New monitors are named **"New Pulsar"** and the create/edit flow uses consistent "Pulsar" wording.

**Other**
- **Icon-only activity bar** — the left rail now shows just icons; the feature name appears in a tooltip on hover, for a cleaner, more compact layout.
- Time-series charts (Pulsar, Beacon, Performance) now have a **date/time x-axis** beneath the plot.
- Adjustable UI scale — zoom the whole interface (Settings → Themes, or Ctrl/Cmd `+` `−` `0`).
- In-app auto-updater with an update notification/modal.
- Security hardening — safer external-link/navigation handling, renderer sandbox, exact OAuth redirect match, and CA key persisted only when OS encryption is available.
- About page trimmed to Platform + app version.
- Pulsar uptime now reflects availability (request success) separately from a test pass-rate metric.

### 🐛 Bugs Fixed
- **Chart tooltip** was clipped (cut off) when hovering the first/last points near a chart's edge — tooltips now stay fully inside the chart.
- **GitHub push** to a repo that already had commits (e.g. created with a README) was always rejected as a non-fast-forward — the engine now fetches and bases the commit on the remote tip so pushes fast-forward.
- **Git/GitHub import** created empty duplicate collections (mis-read the export index file) and dropped collection-scoped variables — both fixed; Postman collection/environment variables now import too.
- **Collection context menu** could overflow the window bottom, making **Delete** unreachable — it now stays inside the viewport and scrolls if needed.
- **Import / Export** was removed from the activity bar (it cluttered the rail); the same tools remain available from the Collections **+** menu, the Tools grid, and Settings → Data.

---

## v1.0.1 — 2026-06-17

### ✨ Features Added
- **OAuth 2.0** authorization (Authorization Code & Client Credentials), with tokens/secrets in an OS-encrypted store.
- **Code editor** for pre-request/test scripts with JavaScript syntax highlighting.
- **Variable autocomplete** — typing `{{` suggests variables; tokens are colored by winning scope, with unknown-variable warnings.
- **CLI runner** (`orbittest run`) to run a workspace's requests + assertions in CI (human / JSON / JUnit reporters, data-driven iterations, per-request timeouts).
- More themes and accent colors.

### 🐛 Bugs Fixed
- None recorded — feature release.

---

## v1.0.0 — 2026-06-15

Initial release — the core API client.

### ✨ Features Added
- **Collections, folders & requests** with a full request editor: method/URL, query params, headers, auth (none / bearer / basic / API key), bodies (JSON, text, form-urlencoded, multipart, GraphQL), pre-request & test scripts, and per-request settings.
- **Environments & variables** (global / collection / environment) with `{{variable}}` interpolation.
- **Send engine** (timing, size, redirects, TLS options) and a **Response panel** (body, headers, cookies, timeline, tests, schema).
- **Tests & assertions** via a sandboxed `ot.*` API; **collection runner** with iterations and data files.
- **Flight Recorder** request history.
- **Ghost** mock server — serve recorded responses as a live local mock API.
- **Drift Radar** — response-schema inference & drift detection.
- **Secret Guard** — scans responses for leaked secrets/credentials.
- **Insights** panel (Orbit Score and request analysis).
- **Import / Export** (Postman v2.1) and a git-friendly workspace export.
- **Themes** and offline machine-locked **licensing/tiering**.

### 🐛 Bugs Fixed
- None — initial release.
