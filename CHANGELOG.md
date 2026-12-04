# Changelog

All notable changes to **Orbittest_Client**, version by version.
Each release lists **Features Added** and **Bugs Fixed**.

---

## Unreleased

_Nothing yet._

---

## v1.3.1 — 2026-12-04

### ✨ Features Added

- The README lists the new macOS (Apple Silicon) and Linux downloads next to Windows.
- Dependencies updated: lucide-react 1.87, electron-builder 26.18, and the CI actions `checkout` and `setup-node` v7.
- The whole codebase is formatted with Prettier, and CI now checks formatting.

### 🐛 Bugs Fixed

**Installed app — "Cannot find module 'undici'"**
- `undici` is the HTTP library behind proxies, client certificates, "skip TLS verification", and Surge. It was only installed in development, through other packages, so the installer left it out. In the installed app, sending a request with any of those options failed with `Cannot find module 'undici'`, and no Surge load test could run. It's now a declared dependency, and the smoke test fails if the main process ever loads a package that isn't declared.

**Windows — Electron logo in the taskbar**
- Development runs used the same Windows app ID as the installed app. A Start-menu shortcut created for a development run could then replace the installed app's taskbar icon and name with Electron's. Development runs now use their own app ID.

**Proxy — plain-HTTP requests were tunneled**
- With a proxy set in Settings → Proxy, the app and Surge wrapped plain `http://` requests in a CONNECT tunnel, which is undici's default. A capturing proxy such as Beacon or Charles saw only an encrypted tunnel instead of the request, and proxies that allow CONNECT only to port 443 refused it. Plain-HTTP requests now go to the proxy as ordinary requests, as browsers send them. HTTPS still uses a tunnel.

**Performance — network check ignored the port**
- A target written as `host:port`, or as a URL with a port, was looked up as a host name that included the port and failed with `ENOTFOUND`. The port is now used.

**CLI — report folder and error exit**
- `-o <dir>` now creates the folder if it doesn't exist. Before, the JSON and JUnit reporters failed with `ENOENT`.
- A fatal error after a run now exits with code 2. On Windows it could instead abort the process with a libuv assertion while the run's connections were closing.

---

## v1.3.0 — 2026-12-04

### ✨ Features Added

**Orbittest_Client is now open source — and every feature is free**

- The project is now released under the **MIT License**, with the full source on GitHub. Anyone can use, study, modify, and redistribute it.
- **The Free / Pro tiers and license keys are gone.** Everything that used to need a Pro key is now available to everyone: **HTML / JSON run reports**, the **Ghost mock server**, **Beacon Chaos Mode**, **unlimited Beacon capture sessions** (no more 30-minute limit that cleared your capture), and **unlimited collections** (the 3-collection cap is removed).
- **Surge** now allows up to **500 virtual users and 10 minutes per run for everyone.** This stays as a fixed safety limit, not a paywall: it keeps a typo from turning a local test into an accidental flood.
- **Settings → License** has been removed. **Settings → About** now shows the license (MIT) and links to the source code. An existing key does nothing and can be ignored; the app no longer reads it.
- New community docs: [Contributing guide](CONTRIBUTING.md), [Code of Conduct](CODE_OF_CONDUCT.md), [Security policy](SECURITY.md), and GitHub issue / pull-request templates.
- CI hardening for a public repo: read-only workflow token, **CodeQL** security scanning, Node 24 in CI, and an `.nvmrc` / `.editorconfig` / `.gitattributes` so contributors on any OS get the same setup.

**Surge — local load & stress testing**

A new activity-bar section (lightning bolt) that fires one saved request from many simulated clients at once and reports how the target held up. Entirely local; one run at a time app-wide.

- **The run:** pick a collection + request + environment, set **virtual users**, an optional **ramp-up**, and stop **after a duration**, **after a fixed number of requests**, or once **each user has fired a fixed number of times**. A *virtual user* is one loop that sends the request, waits for the whole reply, and immediately sends again — so the VU count *is* the concurrency, and the request total in duration mode is an outcome (`VUs × duration ÷ response time`), not a setting. Ramp-up staggers each VU's start by `(index ÷ VUs) × ramp`.
- **Burst mode — one simultaneous wave:** the third stop mode is a **per-VU iteration count** (JMeter's loop count), so the total is always `VUs × iterations`, evenly divided — unlike *fixed number of requests*, which is one shared budget the fastest VUs eat unevenly. Set **iterations = 1** with ramp-up 0 and 50 VUs means exactly 50 requests leaving at the same moment, one per user, with the run ending when the last response lands. That's the "what happens if 50 people click at once" test; the report words a single wave as a burst rather than as sustained load, and the results screen names why the run ended in plain language instead of an internal reason code.
- **Safety limits:** up to 500 VUs / 10 min per run — clamped in the main process, so the renderer can't exceed them. An absolute safety backstop (max duration + 5s) ends any run that somehow outlives its deadline, including fixed-count and iteration runs, which have no deadline of their own.
- **Before it fires:** a **Target preview** shows the exact resolved request (URL, headers, body, secrets masked) using the same pre-flight analysis the Send button uses, and any run over 50 VUs or aimed at a non-local address requires an in-page confirmation naming the URL and VU count.
- **Live dashboard:** active VUs, live RPS, p95, error rate, and completed/sent, plus throughput and p95-latency charts, updated on a throttled 300 ms cadence independent of actual request rate. **Stop** aborts in flight requests without counting them as errors, so stopping never fabricates an error spike.
- **Plain-English report** (new, for anyone who doesn't read load tests for a living): a **What this means** panel with a one-line verdict and per-metric explanations — speed (what p95 actually means, and how that wait feels), reliability (why each failure kind happened: 5xx vs 4xx vs no-reply-at-all), throughput, and a **What to try next** list tailored to the result. It explicitly calls out that the **Error rate tile counts only requests that got no response**, so a run of pure 500s can't read as "0.0% errors" unchallenged. Stat tiles, status chips, and chart panels all carry plain-language hints.
- **Automatic analysis:** **breaking-point detection** (the first point where latency inflects sharply above the run's own healthy baseline, or errors become sustained rather than a blip — reported as "around N req/s, ~Xs in"), a **vs-your-last-run** comparison against the most recent prior run of the same request (p95 / error rate / throughput, with conservative thresholds so noise doesn't cry wolf), and a **latency distribution histogram** that reveals shapes percentiles hide.
- **After the run:** **Edit run** reopens the setup form pre-filled with that run's settings (VUs, stop mode, duration/count/iterations, ramp, request) so you can change one number and go again — from the results screen or from any entry in **History**. **Edit request** (on the setup form) jumps to the request in the normal editor.
- **Share a report — HTML, JSON, or `.otc`:** **Export report** offers three formats, labelled by who's reading them. **HTML** is a single self-contained file that opens in any browser by double-clicking it — offline, no install, no internet, charts drawn as inline SVG. It's written for someone who wasn't there: a plain-English verdict up front, then every number *explained* rather than printed (what p95 means and whether that wait is acceptable, why each failure kind happened, whether the target started to struggle and where, what to change next), ending in a glossary. **JSON** is shaped for a script, dashboard, or CI gate — flat and labelled, ISO timestamps, totals pre-derived (including the 4xx/5xx-vs-no-response distinction), unused stop modes `null` so the active one is unambiguous, and the same verdict/breaking-point/next-steps the app shows. Both reuse the app's own analysis, so a shared report can never disagree with what the runner saw.
- **Share a report — `.otc` export / import:** **Export report** writes a finished run to a portable `.otc` file (complete config, latency percentiles + histogram, status breakdown, and the full time series); **Import report** in the History tab opens one. An imported report renders on the *same* report screen the person who ran it saw — identical charts, breaking-point analysis, and plain-English summary, nothing recomputed — and is added to History so it survives a restart. The format is plain JSON behind an identifying header, so it's readable in an editor and diffable in git; a file can carry several runs, and runs are de-duplicated by id so re-importing adds nothing. **Query-string values are masked in all three export formats** (`?api_key=***`) because a run stores its fully *resolved* URL — the local History entry keeps the real one. Imported runs carry an **Imported** badge and are excluded from vs-your-last-run comparison in both directions: another machine, network, and target is not a valid baseline for yours.
- **History:** the last 200 completed runs are stored as NDJSON in the app's data folder — deliberately **outside the workspace file**, so load tests never bloat or dirty the workspace you export and push. Clearable from the History tab.
- **How the request is treated:** dynamic variables (`{{$randomUUID}}`…) re-roll on every fire; **multipart** bodies are built once for the whole run (file reads don't repeat, so dynamic values in text fields resolve once — documented trade-off); **OAuth 2.0** is resolved once up front and flattened into a plain header, making a refresh storm structurally impossible, with a warning when the token would expire mid-run; per-request timeout, proxy, mTLS, TLS-skip, and redirect settings are the same ones the Send button uses; the keep-alive connection pool is sized to the VU count (4–512).
- Documented in full in the User Guide (§14b) — including how to convert real users into VUs, how to pick a VU number, and how to read saturation.

**Response downloads — save any response, including files, straight to disk**
- New **Send and Download** option in the **Send** button's dropdown (next to *Send (Ctrl+Enter)* and *Save & Send*): sends the request and immediately opens a native **Save As** dialog for the response body — no need to open the Response tab first. Built for endpoints that return a generated file (PDF export, image conversion, report generation, a zipped export, …) from a request that's often itself a **multipart/form-data** upload.
- Binary/file responses (PDF, images, archives, spreadsheets, audio, …) now render as a dedicated **file card** in the Response tab — a file icon (or an inline preview for images), the filename, content-type, and size — with a **Download file** button, instead of dumping raw bytes as unreadable text. The **Pretty / Raw / Preview** toggle and **Copy body** button are hidden for these, since there's nothing textual to show.
- The download filename is taken from the response's **`Content-Disposition`** header when the server provides one (e.g. `attachment; filename="report.pdf"`); otherwise a sensible extension is inferred from **`Content-Type`** (pdf, zip, png, jpg, svg, docx, xlsx, xls, doc, mp3, …), falling back to the content subtype for anything not in the built-in table.
- Every response download — the existing Response-panel **Download** button, the **Actions** tab, and the new dropdown option — now goes through a native **Save As** dialog defaulting to the OS Downloads folder, consistent with how the app already saves run reports and exported collections, instead of a silent browser-style auto-download to a hidden default location.

**Sidebar — move requests with drag & drop**
- Requests can now be **dragged between collections** directly in the sidebar: drop on a **collection** to move the request to its root, on a **folder row** to file it inside that folder, or on another **request** to land beside it (same collection + folder). It works within one collection too — dragging onto a folder is now the fastest way to re-file a request without opening its Settings tab.
- Live feedback while dragging: the row being moved dims, the drop target (collection header or folder row) highlights, dropping a request back where it already lives is a harmless no-op, and holding the drag over a **collapsed collection for half a second springs it open** so its folders become reachable. Drags that didn't start from a request row (e.g. a file from the OS) are ignored.
- The request **keeps its identity** across the move — its open tab, unsaved draft, and history all follow it; an open draft's folder field is synced so a later **Ctrl+S** can't quietly undo the move. A toast confirms the destination (e.g. *Moved "Login" to CRM / Auth*).

**Secret-safe script variables — captured credentials can no longer leak in clear text**

Post-Run scripts commonly capture a login token with `ot.setEnvVar("token", …)` — but until now the variable that created was stored *unflagged*, meaning its plain-text value rode along in **Export Workspace** files and **Source Control pushes** (redaction only covers variables marked secret). Three layers now close that gap:

- **`{ secret: true }` in scripts** — the persisted setters (`ot.setEnvVar`, `ot.setCollectionVar`, `ot.setGlobalVar`, and `ot.env.set`) accept an optional third argument: `ot.setEnvVar("token", token, { secret: true })` stores the variable already flagged **secret** — masked in the UI, hidden from autocomplete previews, and redacted from exports and Git pushes. An explicit mark also upgrades an existing unflagged row; a user's manual secret flag is never cleared by a script write. The flag is a no-op on `ot.setVar` (local writes never persist). Works in single sends and in the collection Runner (marks accumulate across the whole run); CLI scripts accept the argument too, though CLI runs never write variables back to the workspace file.
- **Auto-flagging of credential-looking values** — when a script creates a **new** variable whose value matches a Secret Guard pattern (JWT, `Bearer …` token, AWS access key, private-key block, or a password/apiKey-style **name** paired with a long opaque value), it is flagged secret automatically — no script change needed, so the long-documented token-capture pattern is safe retroactively. Variables that already exist unflagged are deliberately **not** auto-upgraded (the user made that choice); the audit below is the safety net there.
- **Export & push audit** — before **Export Workspace**, the **git-friendly export**, a **single-collection export**, and every **Source Control push** (Push, Commit & Push, and per-collection push — scoped to just that collection, plus shared scopes when included), all variable values are scanned one final time. Any *unflagged* secret-looking variable is listed — **names and pattern labels only, values are never shown** — with a confirm/cancel prompt, so nothing credential-shaped leaves the machine without a deliberate yes. Disabled (unchecked) rows are audited too, since their values still land in the exported file.
- The **"Save token to environment"** snippet and the User Guide's token-capture example now use `{ secret: true }`; the snippet rail documents the new argument.

**CLI — stable JUnit test identities (`classname` is now the request's path)**

- The JUnit reporter's `classname` attribute changed from `METHOD Request Name` (e.g. `GET Get User`) to the request's stable path **`Collection/Folder/Request Name`** (e.g. `Smoke/Users/Get User`; the folder segment is omitted when the request isn't filed in one, and multi-iteration runs keep their ` #N` suffix).
- **Why:** CI dashboards (GitHub / GitLab / Jenkins) group tests and track pass/fail **history by `classname`**. The old form broke that history whenever a request changed method, and two same-named requests in different folders were indistinguishable. The path form is the identity users actually organize by, and it survives a request moving hosts or changing verbs.
- ⚠️ **Breaking for report parsers:** pipelines that parse `classname` out of `orbittest-junit.xml` and expect `METHOD Name` must switch to the `Collection/Folder/Request Name` format.
- The JSON reporter (and `RunReport`) now includes `collection` and `folder` on every request result — additive, existing fields unchanged.

**Terminal — integrated command line (with Claude Code support)**
- New **Terminal** that opens **Console-style**: a resizable bottom drawer above the status bar, floating over whatever view is active (drag its top edge to resize; Terminal and Console share the spot, so opening one closes the other). Real PTY-backed shell sessions rendered with xterm.js — PowerShell 7 / Windows PowerShell / Command Prompt / Git Bash / WSL on Windows, zsh/bash (login shells) on macOS/Linux, with a **tab strip** and a per-tab **shell picker**.
- Sessions open in the **workspace folder**, so `orbittest`, `git`, and `claude` act on your collections immediately.
- Sessions are owned by the main process and **survive closing the drawer — and even a renderer reload**: recent output (512 KB rolling buffer) is replayed on re-attach, and running TUIs are never interrupted.
- **Claude Code aware** — when the `claude` CLI is on PATH, a "type `claude`" badge appears in the drawer header. Interactive TUIs (Claude Code, vim, top) work because sessions are real ConPTY/PTY, not pipes.
- Terminal colors follow the app **theme and accent** live (separate ANSI ramps for dark and light backgrounds); URLs in output are **clickable** (open in the OS browser).
- Open it from the **status bar button** (next to Console), the **activity bar icon**, or **Ctrl+`** from anywhere; **Ctrl+V** pastes, select + **Ctrl+C** copies (with no selection Ctrl+C still interrupts, as usual); app shortcuts (Ctrl+Enter/S/K/W) are never hijacked while typing in a shell.
- Exited sessions keep their output on screen with **Restart / Close** actions; sessions are capped at 12 and fully torn down on app quit.
- Performance/robustness: PTY output is micro-batched (~5 ms) over IPC so busy commands stay smooth; keystrokes take a fire-and-forget fast path; the PTY engine (`@lydell/node-pty`, prebuilt N-API binaries — no node-gyp or electron-rebuild) is loaded lazily so a broken native module can never prevent the app from starting.

**Request tabs — right-click menu**
- Right-click any request tab for **Close**, **Close Others**, and **Close All** (Close Others is greyed out when it's the only tab). Right-clicking no longer switches to the tab.

**Ghost Mock Server — dynamic routes**
- Recorded paths with id-like segments (integers, UUIDs, or 24-char hex/ObjectIds) are now served as **dynamic routes**: a single recorded `GET /users/1` also answers `/users/2`, `/users/42`, etc. (pattern shown as `/users/:id`). Works for multiple params too (`/users/:id/posts/:id2`).
- **Id echo** — when a dynamic route is matched, the requested id is reflected back into the response body (so `/users/2` reads as user 2, not a copy of recorded user 1). Replacement matches whole primitive values, so an id of `1` never corrupts an unrelated `100`; value types are preserved.
- Routes that differ only by an id segment are **collapsed into one** `:id` route; exact recorded paths still win over a pattern (e.g. `/users/me` is matched literally).
- The dashboard shows a `:id` chip next to dynamic endpoints.

**Ghost Mock Server — stable fixed port**
- Ghost now always starts on **port 4090** instead of a fresh random port each time, so `http://127.0.0.1:4090` can be hard-coded in the apps and scripts you point at it. Stopping Ghost fully releases the port (open keep-alive connections are dropped), so the next start reuses it.
- If another program already occupies 4090, Ghost falls back to a free OS-assigned port instead of failing to start — the start toast and the dashboard's Quick-start panel both say when that happened.

**Ghost Mock Server — latency simulation**
- New **Latency** control on the Ghost card with three modes: **Instant** (0 ms), **Realistic** (replays each request's recorded response time), and **Slow** (recorded time + 2 s, to exercise loading/timeout states). Default is Realistic.
- Changing the mode while Ghost is live restarts it automatically so new delays take effect. Delays are clamped to 0–60 s.

### 🐛 Bugs Fixed

**Release pipeline — no more partial releases**
- Every platform build used to create its own draft release, so uploads were split across several drafts and published releases ended up with only the Windows installer. The pipeline now creates **one** draft, every platform uploads into it, and it's published only once the Windows installer and its auto-update manifest are in place. Missing macOS or Linux builds are reported instead of silently dropped.
- Signing secrets that aren't configured are no longer passed to electron-builder as empty strings (an empty `CSC_LINK` was read as a path and could fail the macOS build). macOS builds now also produce the `zip` that the auto-updater needs.
- The release workflow checks that the pushed tag matches the version in `package.json` before building anything.
- Releases are now published on this repository's Releases page instead of the separate `orbittest-client-releases` repository, and the auto-updater reads them from here. The workflow uses the built-in `GITHUB_TOKEN`, so it no longer depends on a personal access token that can expire.

**Beacon — stopping capture could hang**
- **Stop** could wait forever while a WebSocket or HTTPS tunnel was still open. Node's `closeAllConnections()` doesn't reach sockets that have been handed off to a tunnel or an upgrade, yet the server keeps waiting for them to close. Beacon now tracks every connection it accepts and closes all of them on stop. This also made the backend smoke test hang on Linux CI.

**Surge — run history writes could collide**
- A run finishing at the same moment as a report import (or a history clear) could make one of them fail with `ENOENT`, or silently drop a run, because each write rewrote the whole history file through the same temporary file. Changes to the history store now run one at a time.

**CI**
- The smoke test now exits on its own once every check has run, and reports any handle still open instead of waiting on it. CI and release jobs have time limits, so a hung step fails the run in minutes instead of holding a runner for hours.

**Beacon dashboard and script editor — React rendering issues**
- The Beacon dashboard's endpoint table defined its sortable column headers as components *inside* the render function, so React rebuilt them on every render. They are now regular top-level components. The status donut no longer mutates a variable from inside a render-time callback, and the Pre-Run / Post-Run code editor no longer uses memoization that the React compiler had to skip. All three were flagged by ESLint, which now passes with no errors.

**Response body — binary responses were silently corrupted**
- Response bodies were always decoded as **UTF-8 text** before being handed to the renderer. For any response whose bytes weren't valid UTF-8 — PDFs, images, zip archives, and most other binary files — that decoding replaced unrepresentable bytes with `�`, so downloading such a response produced a corrupted file that wouldn't open. Response bytes are now round-tripped through UTF-8 first; a body that doesn't survive intact (content-type agnostic — no reliance on the server's declared `Content-Type`) is instead carried as base64, so both the new file-card preview and every download path reproduce the exact bytes the server sent.

**Console**
- The Console drawer stopped 30 px above the window's bottom edge, so slivers of the sidebar and Insights rail showed through on either side of the (center-column) status bar. Both the Console and the new Terminal drawer now reach the bottom edge, with a built-in full-width strip that continues the status bar; the real status bar paints above it and its buttons stay clickable.

**Ghost Mock Server**
- The sidebar **toggle now turns green** when Ghost is running (with a soft glow), instead of following the accent color — matching the card's green "live" border. In the **light theme** the toggle never showed any on-color at all (a theme override forced the gray track even when on) — that override now only applies to the off state, which also fixes Settings toggles staying gray when enabled in light mode.
- Per-route latency was **captured but always sent as 0 ms** — Ghost now applies the recorded/selected delay (the `delayMs` field is no longer ignored).
- **Crash hardening** — a malformed request (e.g. bad percent-encoding in the path) could throw in the request handler and take down the mock server (and the app). The handler now fails soft with a `500`, and the delayed-response write is guarded separately.
- **Stored XSS** in the Ghost dashboard — a recorded path containing `</script>` could break out of the dashboard's inline `<script>` data block. The seed now escapes `<`, neutralising the breakout.
- **Path matching hardened** — route matching no longer compiles request paths into a RegExp; it compares path segments directly. This removes any regex-backtracking (ReDoS) exposure and means literal segments containing regex metacharacters (e.g. `/files/a.b(c)`) are matched verbatim instead of as wildcards.
- Skipped prototype-polluting keys (`__proto__`/`constructor`/`prototype`) when reshaping echoed response bodies; clamped the response delay to a sane 0–60 s.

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
