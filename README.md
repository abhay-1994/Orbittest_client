<div align="center">

<img src="assets/orbLogo.png" alt="Orbittest_Client" width="104" height="104" />

# Orbittest_Client

### Your APIs, under control.

**The local-first API testing workstation — send requests, inspect responses, catch schema drift, mock APIs, and run data-driven suites. All on your machine. No account. No cloud.**

<br/>

<!-- Tech stack -->
[![Electron](https://img.shields.io/badge/Electron-47848F?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-5FA04E?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)

<!-- Project / release -->
[![License](https://img.shields.io/badge/license-Proprietary-red?style=flat-square)](LICENSE)
[![Version](https://img.shields.io/github/v/release/abhay-1994/Orbittest_client?style=flat-square&label=release&color=22c55e)](https://github.com/abhay-1994/Orbittest_client/releases)
[![Downloads](https://img.shields.io/github/downloads/abhay-1994/Orbittest_client/total?style=flat-square&label=downloads&color=2563eb)](https://github.com/abhay-1994/Orbittest_client/releases)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D6?style=flat-square&logo=windows&logoColor=white)](#-download)
[![Build](https://img.shields.io/github/actions/workflow/status/abhay-1994/Orbittest_client/ci.yml?style=flat-square&label=build)](https://github.com/abhay-1994/Orbittest_client/actions)
[![Made with ♥](https://img.shields.io/badge/made_with-%E2%99%A5-ff4d6d?style=flat-square)](#-author)

<br/>

[**🌐 orbittest.dev**](https://orbittest.dev) &nbsp;·&nbsp; [**⬇️ Download**](#-download) &nbsp;·&nbsp; [**✨ Features**](#-features) &nbsp;·&nbsp; [**📖 User Guide**](USER_GUIDE.md) &nbsp;·&nbsp; [**🔑 Licensing**](#-licensing)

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
| 🚀 **Request workbench** | Full method/URL/params/headers/auth/body editor with GraphQL, form, and raw support. |
| 🔑 **OAuth 2.0 auth** | Built-in **OAuth 2.0** token flow — request, store, and attach access tokens right from the auth editor. |
| ✍️ **Syntax-highlighted editor** | A real **code editor** with JavaScript syntax highlighting for scripts and request bodies. |
| 💡 **Variables, leveled up** | `{{variable}}` autocomplete by scope, **secret variables** (masked + redacted from exports), **dynamic** values (`{{$randomUUID}}`, `{{$timestamp}}`…), and an unresolved-variable warning. |
| 📡 **Beacon — capturing proxy** | A built-in **traffic-capture proxy** (Charles/Fiddler style): HTTP capture + opt-in **HTTPS decryption** via a per-machine CA, with one-click system-proxy handoff. |
| 📊 **Beacon Service Health** | An **APM-style dashboard** over captured traffic — throughput, error rate, latency percentiles, Apdex, service map, honeycomb health, exposed-secrets, and **HAR export**. |
| 🛰️ **Pulsar — scheduled monitors** | Run a collection on a **schedule** with uptime/latency/test dashboards, **schema-drift & secret-leak alerts**, SLOs, Slack/desktop notifications, and **always-on CLI** monitoring. |
| 📈 **Performance monitor** | A **Task-Manager-style** live view — CPU, memory, per-process breakdown, and **network latency/ping** to any server with a plain-language health rating. |
| 🔀 **Source Control (GitHub)** | **Commit & push** your workspace to GitHub from inside the app — real staging, history, diffs, and per-collection push (PAT stored OS-encrypted). |
| 📥 **Import from anywhere** | Create, open, or **import collections from File, URL, GitHub, or any Git repository** — Postman and Orbittest formats, variables and environments included. |
| 🖱️ **Command-line runner** | **CLI** to run collections, requests, and Pulsar monitors from the terminal — scriptable and CI-friendly. |
| 🧠 **Insights rail** | A live **Orbit Score**, response timeline, and at-a-glance reliability — without leaving the response. |
| 📡 **Contract Drift Radar** | Automatically diffs each response's **schema** against the last good one and flags breaking changes. |
| 🛡️ **Secret Guard** | Scans responses, headers, and URLs for leaked tokens and credentials before you share them. |
| 📊 **Data-driven runs** | Drive a collection from a **CSV / JSON** file, iterate rows, and expose them to scripts as `ot.data`. |
| 📄 **Beautiful run reports** | Export a self-contained **HTML / JSON** report — headers, payloads, timings, logo, the lot. |
| 👻 **Ghost mock server** | Replays your recorded responses as a local mock API in one click. |
| 🖥️ **In-app Console** | Postman-style console: every request/response **plus** your script `console.log` output. |
| 🧪 **Pre-request & test scripts** | Run JS assertions in a **network-isolated sandbox worker** (no DOM, no bridge, hard timeout). |
| 🔐 **Offline licensing** | Ed25519-signed, **machine-locked** keys with tamper-proof storage — verified entirely offline. |
| 🔁 **mTLS · proxy · cookies** | Client certificates, HTTP/HTTPS proxy, cookie control, and per-request TLS overrides. |
| 🎨 **Themeable + UI scale** | Multiple themes, accent colors, and an **adjustable UI scale** (zoom the whole app). Local-first, no telemetry. |

<div align="center">
  <br/>
  <img src="docs/screenshots/console.png" alt="In-app Console" width="49%" />
  <img src="docs/screenshots/license.png" alt="License manager" width="49%" />
  <br/>
  <em>Left: the Console streams requests, responses, and script logs. &nbsp; Right: offline, machine-locked licensing.</em>
</div>

---

## ⬇️ Download

Grab the latest signed installer from the [**Releases**](https://github.com/abhay-1994/Orbittest_client/releases) page.

| Platform | File | |
|---|---|---|
| 🪟 **Windows** | `Orbittest_Client-Setup-x.y.z.exe` | [Download ⬇️](https://github.com/abhay-1994/Orbittest_client/releases/latest) |

> The app **auto-updates** — once installed, it checks GitHub Releases and installs new versions in the background.

---

## 🚀 Quick start

```bash
# 1. Install dependencies
npm install

# 2. Run in development (Vite + Electron, hot reload)
npm run dev

# 3. Type-check, lint, and test
npm run lint          # tsc --noEmit
npm run lint:eslint   # eslint .
npm run test          # backend smoke test
npm run test:unit     # vitest unit tests

# 4. Build a distributable installer
npm run dist          # vite build + electron-builder
```

**Requirements:** Node.js 20+ and npm.

---

## 🧱 Tech stack

- **Shell:** Electron (main / preload / renderer, `contextIsolation`, hardened CSP)
- **UI:** React 19 + Vite + TypeScript (strict)
- **Engine:** `undici` fetch with dispatcher pooling, mTLS, and proxy support
- **Scripts:** Blob-URL Web Worker sandbox (no DOM, no network, no bridge)
- **Licensing:** Node `crypto` Ed25519 + Electron `safeStorage` (DPAPI)
- **Packaging:** `electron-builder` + `electron-updater` (GitHub Releases)
- **Quality:** Vitest, ESLint, Prettier, GitHub Actions CI

---

## 🔑 Licensing

Orbittest_Client uses an **offline, machine-locked** license system. Keys are **Ed25519-signed** (unforgeable), **bound to one computer**, stored with **OS-level encryption**, and verified **without any server or internet**.

| Capability | Free | Pro |
|---|:---:|:---:|
| Request workbench, history, environments, variables | ✅ | ✅ |
| Data-driven runs (CSV / JSON) | ✅ | ✅ |
| In-app Console & schema drift | ✅ | ✅ |
| Source Control (GitHub sync) & collection import | ✅ | ✅ |
| Beacon capturing proxy + Service Health dashboard | ⏱️ time-boxed | ♾️ unlimited |
| Pulsar scheduled monitors | ✅ | ✅ |
| Collections | up to 3 | ♾️ unlimited |
| HTML / JSON run reports | — | ✅ |
| Ghost mock server | — | ✅ |

Expired keys gracefully **drop to Free** — the app never stops working. Activate a key in-app under **Settings → License**.

---

## 📦 Project structure

```
electron/        Main process, preload bridge, and pure lib/ modules (request, schema, license…)
src/             React renderer — components/ and lib/ (hooks, codegen, reports, sandbox)
scripts/         Smoke test, key issuer (make-license.cjs), keypair generator
tools/           License Studio (offline, in-browser key generator)
assets/          App icon and brand assets
docs/            Screenshots and documentation
```

---

## ⚖️ License & Trademark

This is **proprietary, commercial software** — see [**LICENSE**](LICENSE).
All rights reserved. You may not copy, modify, redistribute, resell, reverse-engineer, or circumvent the licensing of this Software without written permission.

> **™ Trademark.** "Orbittest", "Orbittest_Client", the Orbittest logo, and related marks are trademarks of the Author. Use of these marks without prior written permission is prohibited.

© 2026 Abhay Kumar. All rights reserved.

---

## 👤 Author

**Abhay Kumar** — QA & Engineering

[![Website](https://img.shields.io/badge/orbittest.dev-22c55e?style=flat-square&logo=googlechrome&logoColor=white)](https://orbittest.dev)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-0A66C2?style=flat-square&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/abhay-kumar-qa/)

<div align="center">
  <br/>
  <sub>Built with ♥ for engineers who care about their APIs · Local-first · No account · No cloud · No telemetry.</sub>
</div>
