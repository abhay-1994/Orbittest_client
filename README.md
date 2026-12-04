<div align="center">

<img src="assets/orbLogo.png" alt="Orbittest_Client" width="104" height="104" />

# Orbittest_Client

### Your APIs, under control.

**The free, open-source, local-first API testing workstation — send requests, inspect responses, catch schema drift, mock APIs, and run data-driven suites. All on your machine. No account. No cloud.**

<br/>

<!-- Tech stack -->
[![Electron](https://img.shields.io/badge/Electron-47848F?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-5FA04E?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)

<!-- Project / release -->
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](LICENSE)
[![Version](https://img.shields.io/github/v/release/abhay-1994/Orbittest_client?style=flat-square&label=release&color=22c55e)](https://github.com/abhay-1994/Orbittest_client/releases)
[![Downloads](https://img.shields.io/github/downloads/abhay-1994/Orbittest_client/total?style=flat-square&label=downloads&color=2563eb)](https://github.com/abhay-1994/Orbittest_client/releases)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D6?style=flat-square&logo=windows&logoColor=white)](#-download)
[![CI](https://img.shields.io/github/actions/workflow/status/abhay-1994/Orbittest_client/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/abhay-1994/Orbittest_client/actions/workflows/ci.yml)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-a855f7?style=flat-square)](CONTRIBUTING.md)

<br/>

[**🌐 orbittest.dev**](https://orbittest.dev) &nbsp;·&nbsp; [**⬇️ Download**](#-download) &nbsp;·&nbsp; [**✨ Features**](#-features) &nbsp;·&nbsp; [**📖 User Guide**](USER_GUIDE.md) &nbsp;·&nbsp; [**🤝 Contributing**](#-contributing)

</div>

---

<div align="center">
  <img src="docs/screenshots/hero.png" alt="Orbittest_Client main window" width="100%" />
  <em>One workspace: request builder, live response, inferred schema, code generation, and the Insights rail.</em>
</div>

---

## ✨ Features

| | |
|---|---|
| 🚀 **Request workbench** | Full method/URL/params/headers/auth/body editor with GraphQL, form, and raw support — organize with collections & folders and **drag-and-drop requests between them**. |
| 💾 **Download any response** | Responses that are files — PDFs, images, archives, spreadsheets, and more — get a dedicated file card (with inline image preview) and a one-click **Download**, filename pulled from `Content-Disposition` or inferred from content-type. A **Send and Download** option next to Send saves the response straight to disk the moment it arrives — ideal for endpoints that return a generated file from a multipart upload. |
| 🔑 **OAuth 2.0 auth** | Built-in **OAuth 2.0** token flow — request, store, and attach access tokens right from the auth editor. |
| ✍️ **Syntax-highlighted editor** | A real **code editor** with JavaScript syntax highlighting for scripts and request bodies. |
| 💡 **Variables, leveled up** | `{{variable}}` autocomplete by scope, **secret variables** (masked + redacted from exports and pushes — scripts can capture them with `{ secret: true }`, credential-looking values are **auto-flagged**, and an **export/push audit** warns before an unflagged secret leaves the machine), **dynamic** values (`{{$randomUUID}}`, `{{$timestamp}}`…), and an unresolved-variable warning. |
| 📡 **Beacon — capturing proxy** | A built-in **traffic-capture proxy** (Charles/Fiddler style): HTTP capture + opt-in **HTTPS decryption** via a per-machine CA, with one-click system-proxy handoff. |
| 📊 **Beacon Service Health** | An **APM-style dashboard** over captured traffic — throughput, error rate, latency percentiles, Apdex, service map, honeycomb health, exposed-secrets, and **HAR export**. |
| 🛰️ **Pulsar — scheduled monitors** | Run a collection on a **schedule** with uptime/latency/test dashboards, **schema-drift & secret-leak alerts**, SLOs, Slack/desktop notifications, and **always-on CLI** monitoring. |
| ⚡ **Surge — load & stress testing** | Fire a saved request from up to **500 virtual users** with ramp-up, duration or fixed-count stop, and a live throughput/latency dashboard. The report is written in **plain English** — verdict, what each number means, and what to try next — with automatic **breaking-point detection**, a **vs-last-run** regression comparison, and a latency histogram. |
| 📈 **Performance monitor** | A **Task-Manager-style** live view — CPU, memory, per-process breakdown, and **network latency/ping** to any server with a plain-language health rating. |
| 💻 **Integrated terminal** | A real tabbed **terminal** (PowerShell, cmd, Git Bash, WSL, zsh…) in a Console-style **bottom drawer** — opens in your workspace folder, keeps running when closed, and pairs with **Claude Code** for AI-assisted collection editing. |
| 🔀 **Source Control (GitHub)** | **Commit & push** your workspace to GitHub from inside the app — real staging, history, diffs, and per-collection push (PAT stored OS-encrypted). |
| 📥 **Import from anywhere** | Create, open, or **import collections from File, URL, GitHub, or any Git repository** — Postman and Orbittest formats, variables and environments included. |
| 🖱️ **Command-line runner** | **CLI** to run collections, requests, and Pulsar monitors from the terminal — human / JSON / **JUnit** reporters with stable `Collection/Folder/Request` test identities for CI dashboards. |
| 🧠 **Insights rail** | A live **Orbit Score**, response timeline, and at-a-glance reliability — without leaving the response. |
| 📡 **Contract Drift Radar** | Automatically diffs each response's **schema** against the last good one and flags breaking changes. |
| 🛡️ **Secret Guard** | Scans responses, headers, and URLs for leaked tokens and credentials before you share them. |
| 📊 **Data-driven runs** | Drive a collection from a **CSV / JSON** file, iterate rows, and expose them to scripts as `ot.data`. |
| 📄 **Beautiful run reports** | Export a self-contained **HTML / JSON** report — headers, payloads, timings, logo, the lot. |
| 👻 **Ghost mock server** | Replays your recorded responses as a local mock API in one click. |
| 🖥️ **In-app Console** | Postman-style console: every request/response **plus** your script `console.log` output. |
| 🧪 **Pre-request & test scripts** | Run JS assertions in a **network-isolated sandbox worker** (no DOM, no bridge, hard timeout). |
| 🆓 **Free & open source** | Every feature is free for everyone under the **MIT license** — no account, no sign-in, no license keys, no telemetry. |
| 🔁 **mTLS · proxy · cookies** | Client certificates, HTTP/HTTPS proxy, cookie control, and per-request TLS overrides. |
| 🎨 **Themeable + UI scale** | Multiple themes, accent colors, and an **adjustable UI scale** (zoom the whole app). Local-first, no telemetry. |

<div align="center">
  <br/>
  <img src="docs/screenshots/console.png" alt="In-app Console" width="70%" />
  <br/>
  <em>The in-app Console streams requests, responses, and script logs.</em>
</div>

---

## ⬇️ Download

Grab the latest installer from the [**Releases**](https://github.com/abhay-1994/Orbittest_client/releases) page.

| Platform | File | |
|---|---|---|
| 🪟 **Windows** | `orbittest_client.exe` | [Download ⬇️](https://github.com/abhay-1994/Orbittest_client/releases/latest/download/orbittest_client.exe) |
| 🍎 **macOS** (Apple Silicon) | `Orbittest_Client-<version>-arm64.dmg` | [Latest release ⬇️](https://github.com/abhay-1994/Orbittest_client/releases/latest) |
| 🐧 **Linux** | `Orbittest_Client-<version>.AppImage` | [Latest release ⬇️](https://github.com/abhay-1994/Orbittest_client/releases/latest) |

> **macOS:** the app isn't signed with an Apple Developer ID yet, so macOS blocks the first launch. Open **System Settings → Privacy & Security** and click **Open Anyway**. If macOS says the app "is damaged", run `xattr -cr /Applications/Orbittest_Client.app` once. On an Intel Mac, [build from source](#-build-from-source).
>
> **Linux:** make the AppImage executable (`chmod +x Orbittest_Client-*.AppImage`), then run it.

> The app **auto-updates** on Windows and Linux: it checks GitHub Releases and installs new versions in the background. On macOS, auto-update needs a signed app, so download new versions from the Releases page for now.

---

## 🚀 Build from source

```bash
# 1. Clone and install dependencies
git clone https://github.com/abhay-1994/Orbittest_client.git
cd Orbittest_client
npm ci

# 2. Run in development (Vite + Electron, hot reload)
npm run dev

# 3. Type-check, lint, and test
npm run lint          # tsc --noEmit
npm run lint:eslint   # eslint .
npm test              # backend smoke test
npm run test:unit     # vitest unit tests

# 4. Build a distributable installer for your platform
npm run dist          # vite build + electron-builder → release/
```

**Requirements:** Node.js 22.12+ (CI uses 24 — see [`.nvmrc`](.nvmrc)) and npm. No C++ toolchain is needed. Building on Windows from a folder under `Documents`? See the note in [CONTRIBUTING.md](CONTRIBUTING.md#building-an-installer-on-windows).

---

## 🧱 Tech stack

- **Shell:** Electron (main / preload / renderer, `contextIsolation`, hardened CSP)
- **UI:** React 19 + Vite + TypeScript (strict)
- **Engine:** `undici` fetch with dispatcher pooling, mTLS, and proxy support
- **Scripts:** Blob-URL Web Worker sandbox (no DOM, no network, no bridge)
- **Secrets at rest:** Electron `safeStorage` (DPAPI on Windows, Keychain on macOS, libsecret on Linux)
- **Packaging:** `electron-builder` + `electron-updater` (GitHub Releases)
- **Quality:** Vitest, ESLint, Prettier, GitHub Actions CI

---

## 📦 Project structure

```
electron/        Main process, preload bridge, and pure lib/ modules (request engine, Beacon, Ghost, Surge, Pulsar, Git…)
src/             React renderer — components/ and lib/ (hooks, codegen, reports, script sandbox)
cli/             The `orbittest` command-line runner and its reporters
scripts/         Smoke test, dev launcher, pitch-deck generator
assets/          App icon and brand assets
docs/            Screenshots used by this README
```

---

## 🤝 Contributing

Contributions are welcome — bug reports, ideas, docs fixes, and pull requests alike.

- Read the [**Contributing guide**](CONTRIBUTING.md) for setup, checks, and the pull-request process.
- Browse [**open issues**](https://github.com/abhay-1994/Orbittest_client/issues) — `good first issue` is a good place to start.
- Questions and ideas go in [**Discussions**](https://github.com/abhay-1994/Orbittest_client/discussions).
- Everyone taking part follows the [**Code of Conduct**](CODE_OF_CONDUCT.md).

## 🔒 Security

Please **don't** report vulnerabilities in public issues. See [**SECURITY.md**](SECURITY.md) to report one privately.

---

## ⚖️ License

Orbittest_Client is free and open-source software, released under the [**MIT License**](LICENSE).

> **Name and logo.** The MIT license covers the code, not the Orbittest name or logo. If you distribute a modified version, please give it a different name and icon so users can tell it apart from the official app.

© 2026 Abhay Kumar and Orbittest_Client contributors.

---

## 👤 Author

**Abhay Kumar** — QA & Engineering

[![Website](https://img.shields.io/badge/orbittest.dev-22c55e?style=flat-square&logo=googlechrome&logoColor=white)](https://orbittest.dev)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-0A66C2?style=flat-square&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/abhay-kumar-qa/)

<div align="center">
  <br/>
  <sub>Built with ♥ for engineers who care about their APIs · Open source · Local-first · No account · No cloud · No telemetry.</sub>
</div>
