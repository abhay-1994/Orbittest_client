# Orbittest_Client — User Guide

A friendly, step-by-step guide to using Orbittest_Client. No prior experience with API tools needed. If you can fill in a web form, you can use this.

---

## 1. What Orbittest_Client is (in plain words)

An **API** is how one program talks to another over the internet. When an app loads your profile, it quietly asks a server: *"give me user 42's details."* That request and the server's reply are what Orbittest_Client lets you send and inspect by hand.

Orbittest_Client is a desktop app for **sending those requests and reading the replies** — useful when you're building or testing software and want to check that a server behaves the way you expect. Think of it as a control panel for talking to servers.

Everything stays **on your computer**. There's no account, no login, no cloud. Your work is saved to a single file in your Documents folder.

A few words you'll see a lot:

| Word | Means |
| --- | --- |
| **Request** | A message you send to a server (e.g. "get user 42"). |
| **Response** | The server's reply (the data + a status code). |
| **Method** | The *kind* of action: GET (read), POST (create), PUT/PATCH (update), DELETE (remove). |
| **URL** | The address you're sending to, like `https://api.example.com/users/42`. |
| **Header** | Extra info attached to a request (e.g. what format you want back). |
| **Body** | The data you send *with* a request, usually when creating or updating something. |
| **Status code** | A number in the reply: `200` = OK, `404` = not found, `500` = server error. |
| **JSON** | The most common text format for API data — `{ "name": "Jane" }`. |

---

## 2. Starting the app

- **If you have the installed app:** open **Orbittest_Client** from your Start menu like any other program.
- **If you're running from source:** open a terminal in the project folder and run `npm run dev`. The window opens automatically.

The first time it launches, Orbittest_Client creates a sample workspace with a few example requests so you have something to click around in.

---

## 3. A tour of the screen

The window has five main areas. Here's what each one is for:

```
┌──────────────────────────────────────────────────────────────────────┐
│  [logo] Orbittest_Client   [Workspace ▾]        [ Search  Ctrl K ]           │  ← Title bar
├───┬──────────────┬─────────────────────────────────────┬─────────────┤
│ A │  Collections │   Request tabs                       │  Insights   │
│ c │   (sidebar)  │   ────────────────────────────       │  (right     │
│ t │              │   [GET ▾] [ URL.............] [Send]  │   panel)    │
│ i │   ▸ folders  │   Params Headers Auth Body ...        │             │
│ v │   ▸ requests │   ───────────────────────────         │  Orbit      │
│ i │              │   Response  Headers  Cookies ...      │  Score      │
│ t │              │   ───────────────────────────         │  Drift      │
│ y │  [Ghost ⚪]   │   Code panel + Tools                  │  Recorder   │
├───┴──────────────┴─────────────────────────────────────┴─────────────┤
│  ● Online                          Timeout 60s   Ctrl+Enter  Ctrl+S   │  ← Status bar
└──────────────────────────────────────────────────────────────────────┘
```

1. **Activity bar** (far left, thin column of icons) — jumps between features: Collections, Environments, History, Flight Recorder, Ghost Server, Drift Radar, **Beacon**, **Pulsar**, **Surge**, **Performance**, **Terminal**, Secret Guard, Insights, Source Control, Settings. It shows icons only — **hover any icon to see its name** in a tooltip.
2. **Sidebar** — your saved requests, grouped into collections and folders. The **+** at the top creates or imports collections; the **Ghost Mock Server** card sits at the bottom.
3. **Center** — where you build a request (top) and read the response (bottom). Tabs let you have several requests open at once.
4. **Insights panel** (right) — automatic health checks on your responses: Orbit Score, Drift Radar, Secret Guard, and the Flight Recorder.
5. **Status bar** (bottom) — online/offline indicator and shortcut reminders.

> **Tip:** Every divider between these areas can be dragged to resize. See [section 18](#18-resizing-the-layout). Zoom the whole UI with **Ctrl/Cmd + / − / 0**.

---

## 4. Your first request (start here)

Let's read a real piece of data from a free public API.

1. In the sidebar, click the example request named **Health Check** (or click the **+** on a collection to make a new one).
2. In the center, you'll see a method dropdown set to **GET** and a URL box. Make sure the URL reads:
   ```
   https://jsonplaceholder.typicode.com/users/1
   ```
3. Click the green **Send** button (or press **Ctrl+Enter**).
4. In a moment the **Response** area at the bottom fills in. You'll see:
   - A green **`200 OK`** badge — the request succeeded.
   - How long it took and how big the reply was.
   - The data itself, neatly formatted with colors and line numbers.

🎉 That's a complete request. Everything else in this guide builds on these same steps.

---

## 5. Building requests in detail

The center top is the **request builder**. Set the method, type the URL, then use the row of tabs to fill in the details.

### The method and URL
- **Method dropdown** — pick GET, POST, PUT, PATCH, DELETE, HEAD, or OPTIONS. The color tells you the kind at a glance (green = GET, yellow = POST, and so on).
- **URL box** — paste or type the full address. You can use variables here like `{{baseUrl}}/users` (see [Environments](#8-environments-and-variables)).

### The tabs under the URL

**Params** — query parameters. These are the `?page=1&limit=20` bits at the end of a URL. Instead of typing them into the URL by hand, add them as rows here:
- Each row has a checkbox (turn it off to disable without deleting), a **Key**, a **Value**, and an optional **Description**.
- Start typing in the empty bottom row and a new blank row appears automatically.

**Headers** — extra instructions for the server, same row layout as Params. A common one is `Accept: application/json` (meaning "please reply in JSON").

**Auth** — how you prove who you are. Pick a type from the dropdown:
- **No Auth** — nothing attached.
- **Bearer Token** — paste a token; Orbittest_Client sends it as `Authorization: Bearer <token>`.
- **Basic Auth** — a username and password.
- **API Key** — a key/value pair you can put in either a header or the query string.

**Body** — the data you send along (used for POST/PUT/PATCH, not GET). Choose a type:
- **None** — no body.
- **JSON** — type JSON like `{ "name": "Jane" }`. The **wand icon** auto-formats it neatly, and Orbittest_Client warns you in red if the JSON is invalid.
- **Text** — any raw text.
- **Form URL-encoded** — key/value pairs sent as a form.

**Pre-Run** and **Post-Run** — small scripts that run before and after the request. Covered in [section 9](#9-pre-run-and-post-run-scripts).

**Settings** — per-request options: rename the request, put it in a **Folder**, set a **Timeout**, toggle **Follow redirects**, toggle **Skip TLS verification (insecure)**, and add **Notes**.

> **Skip TLS verification** ignores HTTPS certificate errors *for that one request* — useful when a server has a misconfigured or self-signed certificate (see the TLS row in [Troubleshooting](#18-troubleshooting)). It removes protection against impersonation, so only use it for testing, never for real/sensitive endpoints.

> **Save your work:** press **Ctrl+S** or the **save icon**. A small dot on the request's tab means there are unsaved changes.

---

## 6. Reading the response

After you hit Send, the bottom half shows the reply. The tabs across it:

- **Response** — the body of the reply. Three view modes:
  - **Pretty** — formatted and color-coded (best for JSON).
  - **Raw** — exactly what the server sent, untouched.
  - **Preview** — renders HTML replies as a web page.
  - Use the copy and download icons to grab the body.
- **Headers** — the metadata the server sent back.
- **Cookies** — any cookies the server set.
- **Timeline** — how the time was split between waiting and downloading.
- **Tests** — pass/fail results from your Post-Run script (see [section 9](#9-pre-run-and-post-run-scripts)).
- **Drift Radar** — whether the response's shape changed since last time (see [section 11](#11-the-insights-panel-automatic-checks)).

On the right of the Response view is the **Schema panel**, which shows the inferred *shape* of the data (which fields exist and their types) plus quick **Actions** like "Copy as cURL."

The **status badge** color tells you the outcome instantly: green (2xx success), blue (3xx redirect), amber (4xx — you did something wrong, like a bad URL), red (5xx — the server errored, or a network problem).

---

## 7. Collections and folders (staying organized)

The sidebar holds your saved requests:

- A **Collection** is a top-level group (e.g. "Orbit CRM API"). Click **+** at the top of the sidebar to make one.
- Inside a collection, requests can be grouped into **Folders** (e.g. "Authentication", "Users"). Set a request's folder in its **Settings** tab.
- **Add a request:** hover a collection and click its **+**, or press the **+** on the tab bar.
- **Move a request:** **drag and drop** it — onto another **collection** (lands at its root), onto a **folder** (lands inside it), or onto another **request** (lands beside it). The drop spot highlights as you hover, and holding the drag over a collapsed collection springs it open. This also works inside one collection, as a quick way to re-file a request into a folder without opening its Settings tab.
- **Rename a collection:** double-click its name.
- **Duplicate / delete a request:** hover it and use the copy / trash icons.
- **Search:** type in the sidebar's search box to filter by name, URL, or folder.

**Open multiple requests at once** — each one opens in its own tab across the top. Middle-click a tab (or use its ✕) to close it; **Ctrl+W** closes the active tab. **Right-click a tab** for **Close**, **Close Others**, and **Close All**.

**Jump anywhere fast** — press **Ctrl+K** to open the command palette, type a few letters of any request's name, URL, or folder, and press Enter to open it.

---

## 8. Variables and environments

Variables let you avoid repeating yourself and switch between, say, your local server and the live one without editing every request. A **variable** is written `{{name}}` and can be used in the URL, headers, params, body, and auth fields. For example, set `baseUrl` once, then every request can use `{{baseUrl}}/users`.

### The four scopes

Orbittest_Client has four variable scopes, from broadest to narrowest:

| Scope | Available in | Use it for |
| --- | --- | --- |
| **Global** | every request, everywhere | values shared across all projects (e.g. `apiVersion`) |
| **Collection** | every request in one collection | values for one API (e.g. a default `resource`) |
| **Environment** | whichever environment is active | values that change per environment — Dev vs QA vs Production (e.g. `baseUrl`, `password`) |
| **Local** | a single send / script run | throwaway values staged by a script |

**Precedence** when the same name exists in more than one scope (narrowest wins):

```
Local  >  Environment  >  Collection  >  Global
```

So a `baseUrl` defined in your active environment overrides a `baseUrl` in the collection, which overrides one in globals. This is what lets you keep one `baseUrl` name everywhere and just switch environments.

### Managing variables

Open the **Variables** manager — click the **Environments** icon in the activity bar, the **gear** next to the environment dropdown (top-right), or **Environment Variables** in the Tools grid. It has three tabs:

- **Globals** — global variables (key/value rows).
- **Environments** — create as many environments as you like (e.g. **Dev**, **QA**, **Production**) with **New environment**, give each its own variables, and tick **Use as active environment**. Delete with the trash icon.
- **Collections** — pick a collection and edit its collection-scoped variables.

### Switching environments

Pick the active environment from the **dropdown at the top of the Insights panel** (top-right), or tick "Use as active environment" in the modal. When you send a request, Orbittest_Client merges all scopes by precedence and swaps every `{{name}}` for its resolved value.

**Local variables** come from scripts: `ot.setVar("key", value)` in a Pre-Run script stages a value for that one send (see [section 9](#9-pre-run-and-post-run-scripts)). Scripts can also write to the other scopes with `ot.setEnvVar`, `ot.setCollectionVar`, and `ot.setGlobalVar`.

### Secret variables

In the Variables manager, click the **key icon** on any row to mark it **secret**. Its value is shown as `••••••` (click the eye to reveal), hidden from the autocomplete preview, and — importantly — **stripped from exports and Git pushes**, so credentials never leave your machine in a shared file.

Three safety nets keep script-captured credentials covered too:

- **Scripts can mark secrets** — pass `{ secret: true }` as the third argument to `ot.setEnvVar` / `ot.setCollectionVar` / `ot.setGlobalVar` and the variable is stored already flagged (see [section 9](#9-pre-run-and-post-run-scripts)).
- **Auto-detection** — when a script creates a *new* variable and the value looks like a credential (a JWT, bearer token, AWS key, or a password/apiKey-style name with a long opaque value), Orbittest flags it secret automatically. A variable you deliberately left unflagged is never changed behind your back.
- **Export & push audit** — before an **Export Workspace** or a **Source Control push**, Orbittest scans all variables one last time; if any *unflagged* value still looks like a secret, it lists them (names only, never values) and asks before continuing.

### Dynamic variables

Some variables are generated fresh every time you send — no need to define them:

| Token | Becomes |
| --- | --- |
| `{{$randomUUID}}` / `{{$guid}}` | a new UUID v4 |
| `{{$timestamp}}` | current Unix time (seconds) |
| `{{$isoTimestamp}}` | current ISO-8601 timestamp |
| `{{$randomInt}}` | a random integer (0–1000) |
| `{{$randomEmail}}` | a random `user@example.com` |

They appear in autocomplete (with a `$` badge) and a variable you define with the same name always wins.

### Unresolved-variable warning

If a request references a `{{name}}` that no scope defines, the editor shows an amber banner — *"N unresolved variables — sent as empty"* — listing them, so you catch a missing variable **before** sending rather than debugging an empty value afterward.

---

## 9. Pre-Run and Post-Run scripts

These are small pieces of **JavaScript** that run automatically around your request. You don't have to write them from scratch — each section has a **snippets rail on the left**; click a snippet to drop ready-made code into the editor, then tweak it.

### Pre-Run — runs *before* the request is sent
Use it to prepare values. Available helpers:
- `ot.setVar("key", "value")` — set a variable used in this send (referenced as `{{key}}`).
- `ot.env.get("key")` — read an environment variable.
- `ot.uuid()` — a unique id. `ot.timestamp()` — the current time in milliseconds.

**Example** (also available as a snippet):
```js
ot.setVar("requestId", ot.uuid());
```

Ten ready-made Pre-Run snippets are included: set a variable, generate a request id, timestamps, random numbers/emails, build auth headers, future dates, and more.

### Post-Run — runs *after* the response arrives
Use it to **validate** the response. Results show up in the **Tests** tab as green (pass) or red (fail). Helpers:
- `ot.test("name", () => { ... })` — one check.
- `ot.expect(value)` with matchers: `.toBe()`, `.toEqual()`, `.toContain()`, `.toBeLessThan()`, `.toBeGreaterThan()`, `.toBeDefined()`, `.toBeTruthy()`, `.toMatch()`.
- `ot.response` — the reply: `{ status, ok, headers, json, text, durationMs, sizeBytes }`.
- `ot.setVar("key", value)` — save a value back to the active environment (great for capturing a login token and reusing it later).

**Example** (a snippet):
```js
ot.test("status is 200", () => {
  ot.expect(ot.response.status).toBe(200);
});

ot.test("responds within 500ms", () => {
  ot.expect(ot.response.durationMs).toBeLessThan(500);
});
```

Ten ready-made Post-Run validation snippets are included: status checks, response-time budgets, JSON content-type, field existence and types, non-empty arrays, and saving a token to a variable.

> **Real-world combo:** in a *Login* request's Post-Run, capture the token —
> ```js
> ot.test("got token", () => {
>   ot.expect(ot.response.json.token).toBeDefined();
>   // { secret: true } persists it to the active environment as a SECRET variable:
>   // masked in the UI and redacted from exports and Git pushes.
>   ot.setEnvVar("token", ot.response.json.token, { secret: true });
> });
> ```
> Then in other requests set **Auth → Bearer Token** to `{{token}}`. The token flows automatically — and never leaves your machine in a shared file.

**Writing to a specific scope from a script** (see [section 8](#8-environments-and-variables) for what each scope means):

| Call | Saves to | Lives… |
| --- | --- | --- |
| `ot.setVar(k, v)` | **Local** | this send only (pre-run) — gone afterward |
| `ot.setEnvVar(k, v)` | **Environment** | the active environment, persisted |
| `ot.setCollectionVar(k, v)` | **Collection** | the current collection, persisted |
| `ot.setGlobalVar(k, v)` | **Global** | everywhere, persisted |

`ot.env.get(k)` (or `ot.get(k)`) reads the merged value, honoring precedence.

The three **persisted** setters accept an optional third argument, `{ secret: true }`, which stores the variable flagged **secret** — masked in the UI and redacted from exports and Git pushes. Use it whenever the value is a credential. As a backstop, a *new* variable whose value already looks like a credential (JWT, bearer token, AWS key…) is flagged automatically (see [Secret variables](#8-variables-and-environments)).

---

## 10. Code generation (use your request elsewhere)

The **Code** panel near the bottom turns your current request into copy-paste code in:
- **cURL** (command line),
- **JavaScript (fetch)**,
- **Axios**,
- **Python (requests)**.

Pick a tab, click the copy icon, and paste it into your own project. It always matches what you'd actually send, including your active environment's variable values.

---

## 11. The Insights panel (automatic checks)

The right-hand panel analyzes your responses for you. Nothing to configure — it just works as you send requests.

- **Orbit Score** — a single 0–100 health grade for your workspace, blending **Reliability** (how often requests succeed, 50%), **Schema Stability** (how often the response shape stays the same, 30%), and **Speed** (average response time, 20%). Click "See scoring details" for the breakdown.
- **Contract Drift Radar** — compares this response's *shape* to the previous run of the same request and flags fields that were **Added**, **Removed**, or **Modified**. Catches a server quietly changing its data format.
- **Secret Guard** — scans each response, its headers, and the URL for leaked secrets (bearer tokens, JWTs, AWS keys, private keys, password-like values) and warns you. Stored URLs are masked automatically.
- **Flight Recorder** — a running log of every request you've sent. Click any entry to re-open that exact response. "View All History" opens the full searchable list.

You can hide the whole panel with the **Insights** icon in the activity bar if you want more room.

---

## 12. Ghost Mock Server (fake a server from your replies)

Sometimes you want a stand-in server — for example, so a teammate's app can keep working while the real server is down. Ghost turns your **recorded responses** into a live local server.

1. Send each request you want to mock at least once (Ghost replays what it recorded).
2. Flip the **Ghost Mock Server** toggle in the sidebar card.
3. Ghost starts at `http://127.0.0.1:4090`. Point your app at it and it'll get back the recorded replies.
4. Click **Open Dashboard** to see a live page of every mocked route and how many times each was hit (it lives at `/__orbit__`).

Flip the toggle off to stop it — that fully releases the port, so the address is **the same every time** you start Ghost. Only if another program is already using port 4090 does Ghost pick a temporary free port instead (the start toast tells you when that happens).

### Dynamic routes (one recording serves many ids)

You don't have to record every single id. If a recorded path ends in (or contains) an **id-like segment** — a number, a UUID, or a 24-character hex/ObjectId — Ghost turns it into a **dynamic route**. So recording `GET /users/1` once means Ghost also answers `/users/2`, `/users/42`, and so on. The dashboard shows such routes with a `:id` chip (e.g. `/users/:id`), and it works for several ids in one path too (e.g. `/users/:id/posts/:id2`).

- **Id echo** — the requested id is reflected back into the reply, so calling `/users/2` returns a body that reads as user 2 rather than a copy of the recorded user 1.
- **Exact still wins** — a path you recorded literally (like `/users/me`) is always matched before the `:id` pattern, so special routes keep working.

### Latency (make the mock feel real)

The **Latency** control on the Ghost card decides how fast replies come back:

- **Instant** — replies immediately (0 ms).
- **Realistic** *(default)* — replays each request's **recorded** response time, so the mock feels like the real server.
- **Slow** — recorded time **+ 2 seconds**, handy for testing loading spinners and timeout handling.

Changing the mode while Ghost is running restarts it automatically so the new timing takes effect.

---

## 12b. Settings

Open **Settings** from the bottom of the activity bar. It's a window with a left-hand menu:

- **General → Request** — app-wide request behavior:
  - **Request timeout** (ms) — how long to wait for a response; **0 = never time out**. A request's own timeout (Settings tab) overrides this when set.
  - **Max response size** (MB) — bodies larger than this are truncated; **0 = unlimited**.
  - **SSL certificate verification** — global on/off for verifying HTTPS certificates (a request's "Skip TLS verification" overrides it for that request).
  - **Disable cookies** — don't capture `Set-Cookie` headers.
  - **Response format detection** — **Auto** parses JSON-looking bodies; **JSON** always tries to parse as JSON.
- **Themes** — pick a theme (Orbit Dark, Midnight, Slate, Graphite) and an accent color; changes apply instantly and persist. Also set the **UI scale** here to zoom the whole interface (or use **Ctrl/Cmd + / − / 0** anywhere in the app).
- **Shortcuts** — the keyboard shortcuts reference.
- **Data** — show the workspace file in your file manager, open the Variables manager, export/import, and clear history.
- **Certificates** — TLS verification controls and notes.
- **Proxy** — route all requests through an HTTP/HTTPS proxy (`http://host:port`, or with `user:pass@`). Leave blank to connect directly.
- **About** — version and build info, the license (MIT), and a link to the source code.

Settings are global (they apply to every workspace) and are saved automatically.

---

## 13. Beacon — capture & inspect live traffic

**Beacon** (the **Beacon** icon in the activity bar) is a built-in capturing proxy — like Charles or Fiddler, but inside Orbittest. It records the HTTP(S) traffic leaving your machine so you can see exactly what your apps send and receive.

1. Click **Start**. Beacon points your system proxy at itself automatically (and restores it when you stop — even if the app crashes).
2. Use your browser/app as normal; every request appears in the live list with method, host, status, size, and timing.
3. **Plain HTTP** is captured fully. For **HTTPS**, flip **Decrypt HTTPS** on (in the gear/settings drawer) and install Beacon's certificate once — then you see decrypted request/response bodies too. Decryption is opt-in and uses a certificate generated only on *your* machine.
4. Switch to the **Dashboard** view for a live, APM-style **Service Health** page: throughput, error rate, latency percentiles (p50–p99), Apdex, a status donut, a service map, a honeycomb health grid, top hosts/endpoints, bandwidth, third-party calls, a compression/cache audit, and an **Exposed secrets** panel. Filter by time window or by a specific **site**, set alert thresholds, and **export a HAR** file.

> Capture sessions have no time limit. Beacon never sends your traffic anywhere — it all stays local.

---

## 14. Pulsar — scheduled monitoring

**Pulsar** (the **Pulsar** icon) turns a collection into a **scheduled monitor** — a local alternative to cloud uptime/API monitors.

1. Click **New Pulsar**, pick a **collection** (and optionally a folder), an **environment**, and a **schedule** (every 1 min … daily).
2. Choose **alerts**: on failure, on error-rate or p95-latency thresholds, on **response schema drift** (the API's shape changed), or on a **secret leaking** into a response. Send alerts to a **desktop notification** and/or a **Slack-compatible webhook**, and debounce with "alert only after N consecutive failures".
3. Optionally set an **SLO** (e.g. 99% uptime over 24h) to track error-budget burn, attach a **data file** to run once per row, or set a per-monitor timeout / skip-TLS / stop-on-failure.
4. Enable it. While Orbittest is open it runs on schedule; each run feeds a dashboard with **uptime, test pass-rate, error rate, p95**, and a run history. Click any run for a full **request breakdown** (All / Passed / Failed / Errors / Console Log).
5. **Always-on:** to keep monitoring even when the app is closed, the built-in **CLI** can run a monitor headlessly — `orbittest pulsar schedule <id> --workspace <file>` prints the exact OS command (Task Scheduler / cron) to register it.

**Managing a monitor:** hover any monitor in the left list and click its **⋮** menu for quick **Edit**, **Pause / Enable**, and **Delete** actions. Deleting always **asks you to confirm** first (it also clears that monitor's run history) so you can't remove one by accident.

You can also **export a static status page** (self-contained HTML) from your monitors' history to host anywhere.

---

## 14b. Surge — load & stress testing

**Surge** (the **lightning-bolt** icon) takes one saved request and fires it at your target **over and over, from many simulated clients at once**, then explains in plain English how the target held up. It's the local, no-account equivalent of k6 / JMeter / a cloud performance run.

Everything happens on your machine, against a target you pick. Nothing is uploaded anywhere.

> ⚠️ **Only run Surge against systems you own or are authorized to test.** Thousands of requests arriving at once is indistinguishable from an attack, and shared or free-tier APIs will rate-limit or ban you. Surge makes you confirm before any run that uses more than 50 virtual users or points at a non-local address.

### The one idea you need: a virtual user

A **virtual user** (**VU**) is a simulated client running one simple loop:

> send the request → wait for the **complete** reply → send it again immediately → repeat

That's all it is. **Virtual users: 100** starts 100 of those loops side by side. Two things follow from the definition:

- **A VU never has two requests in flight.** Your VU number *is* the concurrency — 100 VUs means at most 100 requests are being processed at any instant.
- **VUs never pause.** A real person reads the screen for a few seconds between clicks; a VU fires again the millisecond the reply lands.

**So 100 VUs is not "100 users" — it's much heavier.** To convert real users into VUs:

```
VUs ≈ real users × response time ÷ (response time + think time)
```

1,000 people clicking every 5 seconds against a 200 ms endpoint ≈ **38 VUs**. Running that test with 500 VUs simulates something closer to 13,000 people.

### How many requests will it send?

In **duration** mode you don't choose the number — it's an *outcome*:

```
total requests ≈ virtual users × (duration ÷ response time)
requests per second ≈ virtual users ÷ response time
```

With **100 VUs for 30 seconds**:

| If the endpoint replies in… | Each VU manages | Total requests |
| --- | --- | --- |
| 50 ms | 600 | ~60,000 |
| 200 ms | 150 | ~15,000 |
| 1 s | 30 | ~3,000 |
| 5 s | 6 | ~600 |

**A slower target produces fewer requests, not more.** The same settings can give you 138 requests against one API and 16,000 against another — that difference *is* the measurement.

In **fixed number of requests** mode you get exactly the number you typed, **in total, shared across all VUs** — but it's a *shared budget*, so with 10 VUs and 100 requests the fastest VUs take more than their tenth. It bounds the total; it doesn't give each user an equal share.

In **iterations per user** mode each VU fires exactly the number you typed and then stops, so the total is always `virtual users × iterations`. **Iterations = 1 with ramp-up 0 is a single simultaneous wave** — 50 VUs means 50 requests leaving at the same moment, one per user, and the run ends when the last response lands. That's the mode to use for "what happens if 50 people click at once"; use duration mode for sustained load.

### Setting up a run

| Field | What it does |
| --- | --- |
| **Collection** / **Request** | The one saved request every virtual user will fire. Save it and send it successfully **once** before load testing it. |
| **Environment** | Which environment's variables to resolve with. **Active environment** uses whatever is selected in the title bar. |
| **Virtual users** | How many simulated clients run at once (up to 500). |
| **Ramp-up, seconds** | Start the VUs gradually instead of all at once. VU *n* waits `(n ÷ total VUs) × ramp` before its first request — with 100 VUs and a 10 s ramp, the first starts immediately, the last at ~9.9 s. |
| **Run for a duration** | Stop after N seconds (up to 600). Every VU keeps re-firing until then. |
| **Run a fixed number of requests** | Stop after N requests in total, shared across all VUs. |
| **Each user fires a fixed number of times** | Stop once every VU has fired N times. Total = VUs × N. Set N to **1** for a single simultaneous burst. |

**For sustained-load runs, use a ramp-up.** With ramp 0, every connection opens in the same millisecond, which tests your target's cold-start and connection-accept path more than its steady-state capacity. A ramp also makes the report's breaking-point analysis meaningful, because load climbs gradually instead of arriving as a wall. **Burst runs are the exception** — for `iterations = 1` the simultaneous arrival *is* the thing you're measuring, so leave the ramp at 0.

### Target preview

The right-hand **Target preview** shows the *exact* request Surge is about to fire — final URL, headers, and body, with secrets masked — plus any warnings (unresolved `{{variables}}`, missing auth, and so on). It's the same pre-flight check the Send button uses, so you can catch a broken request **before** you send ten thousand copies of it. **Edit request** opens it in the normal editor.

### Starting a run

Click **Start Surge**. If the run is large (more than 50 VUs) or the target isn't a local address, Surge shows an in-page confirmation naming the URL and the VU count before anything is sent — read it, then **Start anyway** or **Cancel**.

Only **one Surge run happens at a time** across the whole app. The run lives in the app's background, so you can switch to Collections, the Terminal, or anywhere else while it runs; the lightning-bolt icon keeps its running indicator.

### While it runs

Five live tiles (hover any of them for a plain-language explanation):

| Tile | Meaning |
| --- | --- |
| **Virtual users** | Currently active / target — climbs during ramp-up, drops to 0 as the run winds down. |
| **RPS (live)** | Requests per second right now, measured over the last 300 ms. |
| **p95 latency** | 95% of replies so far were faster than this; 5% were slower. |
| **Error rate** | Share of requests that got **no reply at all** (timeout, refused, dropped). See the caveat below. |
| **Requests** | Completed / sent — the gap is what's currently in flight. |

**Stop** ends the run immediately. Requests cut off by Stop are deliberately **not** counted as errors, so stopping never fabricates an error spike.

### Reading the report

When the run settles, a **What this means** panel appears above the charts. It states a one-line verdict, then explains the numbers:

- **Speed** — what the typical and slowest-5% response times were, and whether that feels instant, acceptable, or past the point where people give up.
- **Reliability** — how many replies were successful, and for the rest, *why* they weren't: 5xx (the server broke while handling it), 4xx (the server refused it — usually a problem with the request, not with load), or no reply at all (timeout/refused/dropped — the classic sign of a target at its limit).
- **Throughput** — requests per second and per minute, for the VU count and run length.
- **About that error rate** — appears when it matters, because **the Error rate tile counts only requests that got no reply**. A run where every single response is a `500` still shows `0.0%` there. This line tells you the real share that didn't work.
- **What to try next** — concrete next steps for *this* result: send the request once by hand when 4xx dominates, halve the VUs when the target ran out of capacity, raise them when nothing broke.

Below that, two automatic findings:

- **Breaking point** — the moment latency inflected sharply above the run's own healthy baseline, or errors started appearing consistently (not a single blip), reported as "around N req/s, ~Xs in". That number is your target's practical ceiling for this test. "No degradation detected" means it held steady throughout.
- **vs your last run** — the same request's previous run is found automatically and compared: p95, error rate, and throughput, with a better/worse/similar verdict. Thresholds are deliberately conservative (±15% on latency, 2 points of error rate) so normal run-to-run noise doesn't cry wolf.

Then the visuals:

- **Throughput (requests/sec)** and **Latency (p95)** over time — hover for values at any moment.
- **Latency distribution** — how many requests landed in each speed bucket (`<10ms`, `10–25ms`, … `10000ms+`). Percentiles hide shapes that this reveals — a bimodal spread (two humps) usually means something like a cold connection pool or a cache that only sometimes hits.
- **Status chips** — `2xx` `3xx` `4xx` `5xx` `err`. Hover each for what it means. `err` is "no reply at all", which is why it's separate from `5xx`.

### After a run

| Button | Does |
| --- | --- |
| **Edit run** | Reopens the setup form pre-filled with **this run's** settings (VUs, stop mode, duration/count/iterations, ramp, and the request) so you can change one number and go again. |
| **Export report** | Saves the whole report as a **`.otc`** file you can send to someone else. See below. |
| **New run** | Back to the setup form as it currently stands. |
| **History** | Every completed run, newest first. Click one to see its full report — including its own vs-previous-run comparison — or **Edit run** / **Export** from there. The eraser clears the history. |

### Sharing a report

A run's results normally live only in this machine's local history, which makes "send me the load test" impossible without screenshots. **Export report** (on a finished run, or on any History entry) offers three formats — pick by who's reading it:

| Format | For | What you get |
| --- | --- | --- |
| **HTML report** | A person who doesn't have Orbittest | A single self-contained `.html` file. Opens in any browser by double-clicking it — offline, no install, no internet. |
| **JSON data** | A script, dashboard, or CI check | Every number in a flat, labelled document with ISO timestamps and the totals pre-derived. |
| **Orbittest report (`.otc`)** | A colleague who *does* have Orbittest | Re-opens here in the full interactive report view. |

Default filenames say what they are: `surge-report-post-checkout-20260109-1405.html`.

**The HTML report is written to be understood by someone who wasn't there.** It leads with a plain-English verdict, then explains every number rather than just printing it — what p95 means and whether that wait feels acceptable, why each kind of failure happened, whether the target started to struggle and where, and what to change before running it again. It ends with a glossary. Charts are drawn as inline SVG, so there is nothing to load and nothing to break.

**The JSON report** is shaped for whoever consumes it, not for a round trip: `totals.failed` and `totals.failedPct` are already calculated (including the 4xx/5xx-vs-no-response distinction that trips people up), unused stop modes are `null` so the active one is unambiguous, and `analysis` carries the same verdict, breaking point, and next steps the app shows.

#### Importing an `.otc` report

**Import report** in the **History** tab opens a `.otc` file. It renders on the **same report screen** the person who ran it saw — identical charts, histogram, breaking-point analysis, and summary — and is added to History, so it's still there after a restart. Nothing is recomputed or approximated.

| | |
| --- | --- |
| **The format** | Plain JSON behind an identifying header — readable in any editor and diffable in git, despite the extension. One file can hold several runs. |
| **Re-importing** | Runs are de-duplicated by id, so importing the same file twice adds nothing rather than piling up copies. |
| **HTML / JSON** | One-way exports. They're finished documents, not records Orbittest reads back — use `.otc` if you want the report to re-open here. |

Imported runs carry an **Imported** badge in History and are **excluded from vs-your-last-run comparison** in both directions — a colleague's run was measured on their machine, their network, and possibly their own copy of the target, so treating it as your baseline would compare two different experiments. Read it as evidence; it won't quietly redefine what "normal" means for your runs.

**What's in an exported file.** Results only — the run's numbers, plus the request's **name, method, and URL**. Request bodies, headers, and auth are never recorded, so a report can't leak a token from any of those.

The URL is the one place a secret could hide, because the run stores it **fully resolved** — a request with `?api_key={{apiKey}}` has the real key in it. So **query-string values are masked in all three export formats**: `…/orders?api_key=***&page=***`. Parameter names survive (they're part of reading the report), values don't, and any `#fragment` is dropped. Your local History entry keeps the real URL — only the exported copy is masked.

Nothing masks the **hostname and path**, so treat a report naming an internal host the way you'd treat that hostname anywhere else.

### What Surge does with your request (the fine print)

- **Dynamic variables re-roll every single request.** `{{$randomUUID}}`, `{{$timestamp}}` and friends are fresh per request, so you're not hammering one cached row. *Exception:* in **multipart/form-data** bodies the whole body (including file contents and text fields) is built **once** for the whole run, so dynamic values there resolve a single time.
- **OAuth 2.0 is resolved once, before the run starts**, and flattened into a plain header — 500 VUs can't trigger a token-refresh storm. If the token would expire mid-run, Surge warns you when it starts, because it will **not** refresh it (later requests would then fail with 401).
- **Per-request timeout** is the request's own Settings value, or 30 seconds if it has none. A timed-out request lands in `err`.
- **Proxy, client certificates (mTLS), TLS-verification skipping, and redirect-following** all come from the same app/request settings the Send button uses.
- **Connections:** Surge keeps a keep-alive connection pool sized to your VU count (minimum 4, maximum 512), so VUs reuse connections rather than reconnecting every time.
- Surge tests **one request** — not a whole collection. For multi-request flows, use the Runner or Pulsar.

### Limits, and how a run ends

| Virtual users | Duration |
| --- | --- |
| up to 500 | up to 600 s (10 min) |

These are safety limits, not a paywall: they keep a typo (50 000 VUs) from turning a local test into an accidental flood. They're enforced by the app's core, not by the form, so the numbers you see in the fields are already clamped.

| The report says "Finished —" | Meaning |
| --- | --- |
| **duration** | The time you set elapsed. |
| **count** | The requested number of requests was sent. |
| **manual** | You pressed **Stop**. |
| **ceiling** | A safety backstop fired: the maximum duration (600 s) + 5 seconds, regardless of settings. ⚠️ **This applies to fixed-count runs too** — a slow target can hit the ceiling before your request count is reached, and the run ends with fewer requests than you asked for. |

The deadline is checked **between** requests, so a run finishes slightly after the time you set: whatever is already in flight is allowed to complete (or is cut off by the backstop).

### Choosing numbers: a recipe

1. **1 VU, 10 seconds** — does it even work? Every reply should be `2xx`. If not, fix the request first; load testing a broken request only measures how fast it can fail.
2. **10 VUs, 30 seconds, 5 s ramp** — your baseline. Note the p95 and the RPS.
3. **Double the VUs** and run again. Compare with the automatic vs-last-run line:
   - RPS doubled, p95 flat → the target has headroom. Double again.
   - RPS flat, p95 doubled → **saturation**. Requests are queuing. The RPS just before this is your real capacity.
   - RPS flat, errors appearing → past the limit; it's dropping work rather than queuing it.
4. Keep the winning settings and re-run them after each change to the server — the vs-last-run comparison then does the regression-spotting for you.

### Surge troubleshooting

| Symptom | What it usually means |
| --- | --- |
| **Error rate is 0% but nothing worked** | Only no-reply failures count there. Check the `4xx`/`5xx` chips and the "About that error rate" line. |
| **Lots of 4xx, especially at high VU counts** | Often rate-limiting (`429`) or auth expiring — not a capacity problem. Send the request once by hand to check. |
| **RPS is far below `VUs ÷ p95`** | The VUs are spending time somewhere the latency numbers don't measure: connection/TLS setup, DNS, rate-limit backoff, or your own machine's limits. At very high VU counts you can end up measuring your client, not the server. |
| **"A Surge run is already active"** | Only one run at a time app-wide. Stop the current one first. |
| **"Request not found"** | The request must be **saved in a collection** — an unsaved tab can't be load tested. |
| **Everything is `err`** | Nothing is answering: wrong URL/port, server down, or a proxy/TLS setting blocking every connection. Send it once by hand. |

Run history is kept **outside your workspace file** (in the app's own data folder, `surge/runs.ndjson`), the last 200 runs, so a load test never bloats or dirties the workspace you sync to Git.

---

## 14c. Performance — monitor the app & your connection

The **Performance** icon opens a live, Task-Manager-style dashboard. A category rail on the left lets you switch between four views, each with a small live graph:

- **CPU** — how much processor the app is using over time, plus your CPU model, number of logical processors, base speed, and how long the app has been running.
- **Memory** — the app's memory use over time, with your system's total and available memory.
- **Network** — live **connection latency** ("ping") to a server: how long a round-trip takes. Lower is better. Pick a server with the one-click **Cloudflare** / **Google** buttons or type your own (e.g. `api.example.com`). A colored badge rates it **Excellent / Good / Fair / Poor**, or **Offline** if the server doesn't answer, alongside Average / Best / Worst and a dropped-checks percentage. Handy for spotting a flaky internet connection.
- **Processes** — a list of every process the app is running (name, PID, CPU, memory).

Nothing here leaves your machine; it's read-only diagnostics that update once a second.

---

## 14d. Terminal — a real command line inside the app

The **Terminal** opens like the Console: a panel that slides up from the bottom, **over whatever you're doing** — so you can run commands while looking at a request, a Beacon dashboard, or anything else. Inside it is a real command line — the same PowerShell / Command Prompt / Git Bash you'd use in a separate window — opened directly in your **workspace folder** (`Documents/Orbittest`), so commands act on your collection files right away.

Open and close it three ways: the **Terminal** button in the status bar (next to **Console**), the **Terminal** icon in the activity bar, or **Ctrl+`** from anywhere. Drag its **top edge** to make it taller or shorter (the size is remembered). The Terminal and the Console share the spot above the status bar, so opening one closes the other.

- **Tabs** — run several sessions side by side. **+** opens another tab with your default shell; the **▾** next to it picks a specific shell (PowerShell 7, Windows PowerShell, Command Prompt, Git Bash, WSL — whatever is installed; zsh/bash on macOS and Linux).
- **It keeps running** — closing the drawer or moving around the app never interrupts the terminal. Open it again (even after a window reload) and your session, output, and running programs are exactly where you left them.
- **Copy & paste** — paste with **Ctrl+V**; select text and press **Ctrl+C** to copy it. With nothing selected, Ctrl+C still interrupts the running command, as usual.
- **Clickable links** — URLs printed in the terminal open in your browser.
- **When a session ends** (you typed `exit`, or the program finished), the tab stays so you can read the last output, with **Restart** and **Close** buttons.

**Use it with the Orbittest CLI:** `orbittest` commands (run collections, Pulsar monitors…) work here just like in any terminal.

**Use it with Claude Code (AI):** if the [Claude Code CLI](https://claude.com/claude-code) is installed, the Terminal shows a small **Claude Code** badge — type `claude` and ask it, in plain English, to edit, test, or fix the collections in your workspace: *"add an auth header to every request in the Payments collection"*, *"run the smoke collection with the orbittest CLI and fix whatever fails"*. Because the terminal already sits in your workspace folder, Claude sees your collection files immediately. If a collection changes on disk, re-open the workspace (title bar ▾ → recent) to reload it.

The terminal is a local shell exactly like your system one — nothing about it talks to any server by itself.

---

## 15. Source Control — push your workspace to GitHub

The **Source Control** icon opens a full Git panel that commits and pushes your workspace to a **GitHub** repository — no external Git client needed.

1. In its **Settings** tab, set the **repository URL**, **branch**, your author name/email, and a **Personal Access Token** (stored OS-encrypted; never shown again).
2. In **Changes**, you get real Git **staging**: stage/unstage individual files or all, write a commit message, then **Commit**, **Push**, or one-click **Commit & Push**. You can also push a **single collection** from the Collections tab.
3. Click any changed file to see an inline **diff**; the **History** tab lists previous commits.

Pushing fetches the remote first, so it works against repositories that already have commits (e.g. one created with a README). Secret variables are redacted before anything is pushed — and if any *unflagged* variable still looks like a secret, Orbittest lists it (name only, never the value) and asks before the push goes out.

---

## 16. Importing and exporting

Create or bring in collections from the **+** button at the top of the Collections sidebar:

- **New collection** — start an empty collection.
- **Open from file** — a Postman v2.1 or Orbittest collection `.json` (folders preserved).
- **Import from URL** — fetch a collection JSON straight from a link.
- **Import from GitHub / Git repository** — paste a repo URL (with an optional branch and token for private repos); Orbittest clones it and imports **every** collection it finds, including its **variables and environments** — works with both Postman and Orbittest exports.

Other import/export tools live in the **Tools** grid (and **Settings → Data**):

- **Import cURL** — paste a `curl ...` command and turn it into a request.
- **Export Workspace** — save your whole workspace to a `.json` file to back up or share (history is left out). Secret variables are redacted, and if any unflagged variable looks like a secret you're warned before the file is written.
- **Source Control** — push collections to GitHub (see [section 15](#15-source-control--push-your-workspace-to-github)).

---

## 17. Workspaces (switching projects)

A **workspace** is one `.json` file holding all your collections, environments, and history. By default it lives at `Documents/Orbittest/workspace.json`.

Click the **workspace name** (next to the logo in the title bar) for a menu to:
- **Open workspace file…** — load a different workspace `.json` you saved or received.
- **New workspace…** — create a fresh, empty one wherever you choose.
- Switch between **recent** workspaces in one click.
- **Use default workspace** — jump back to the standard one.

Orbittest_Client remembers the last workspace you used and reopens it next launch.

---

## 18. Resizing the layout

Every section can be made bigger or smaller — hover the thin divider between two areas until the cursor changes, then **drag**:
- Sidebar ↔ center
- Request builder ↕ response
- Response ↕ code panel
- Response body ↔ schema panel
- Center ↔ insights panel

Your sizes are remembered between sessions. The code panel can also be collapsed entirely with the chevron on its header.

---

## 19. Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| **Ctrl + Enter** | Send the current request |
| **Ctrl + S** | Save the current request |
| **Ctrl + K** | Open the search / command palette |
| **Ctrl + W** | Close the current tab |
| **Ctrl + `** | Show / hide the Terminal |
| **Ctrl + / − / 0** | Zoom the UI in / out / reset |
| **Esc** | Close an open menu or dialog |

---

## 20. Where your data lives

- **Default workspace:** `Documents/Orbittest/workspace.json`
- It's a plain JSON file written safely (so a crash mid-save won't corrupt it).
- **Run histories live outside it**, in the app's own data folder: Pulsar monitor runs and Surge load-test runs (`surge/runs.ndjson`, last 200 runs). That keeps high-volume results out of the file you export and sync.
- No data ever leaves your machine. Back it up by copying the file or using **Export Workspace**.

---

## 21. Troubleshooting

| Symptom | What it usually means / what to do |
| --- | --- |
| **"Could not resolve host"** | The URL's domain is wrong, or you're offline. Check spelling and the **● Online** indicator. |
| **"Connection refused"** | Nothing is listening at that address. If it's a local server, make sure it's running. |
| **Request "timed out"** | The server took longer than your timeout (default 60s). Raise it in the request's **Settings** tab. |
| **"TLS certificate problem"** | The server's HTTPS certificate couldn't be verified — usually a self-signed or misconfigured (missing intermediate) cert, even if it works in your browser. To test anyway, turn on **Skip TLS verification (insecure)** in the request's **Settings** tab. |
| **Red `4xx` status** | The *request* was wrong — bad URL path, missing auth, or malformed body. Check those tabs. |
| **Red `5xx` status** | The *server* failed. Usually not your fault; try again or check the server. |
| **A `{{variable}}` came through literally** | No active environment, or the variable isn't defined there. Open **Environments** and check. |
| **Body shows "not valid JSON"** | Fix the JSON (matching quotes/braces) or use the wand icon to format and spot the error. |
| **Secret Guard warning** | A token or key appeared in the response — expected if you're testing auth; a heads-up otherwise. |

---

## 22. A complete example, start to finish

Let's create a user, then verify it.

1. **New request:** click **+** on a collection. In **Settings**, name it "Create User" and set folder "Users".
2. **Method & URL:** choose **POST**, URL `https://jsonplaceholder.typicode.com/users`.
3. **Body:** pick **JSON** and enter:
   ```json
   { "name": "Jane Cooper", "email": "jane@example.test", "role": "admin" }
   ```
4. **Post-Run:** open the tab, click the **"Status is one of"** snippet, and adjust it:
   ```js
   ot.test("created", () => {
     ot.expect([200, 201]).toContain(ot.response.status);
   });
   ```
5. **Send** (Ctrl+Enter). You should see a `201 Created` reply, the new user echoed back in the Response, and a green **pass** in the Tests tab.
6. **Save** (Ctrl+S). The request is now in your sidebar to reuse anytime.

That's the whole loop: build → send → read → validate → save. From here, explore environments, Ghost, and the Insights panel as you need them.

---

Questions or something not behaving? Check the [README](README.md) for the developer-side details, or the Troubleshooting table above.
