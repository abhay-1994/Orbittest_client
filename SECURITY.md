# Security Policy

Orbittest_Client handles sensitive material: API tokens, OAuth credentials, client certificates, decrypted HTTPS traffic, and a locally generated certificate authority. We take security reports seriously and appreciate the work of anyone who helps keep users safe.

## Supported versions

Security fixes are released for the **latest published version** only. The in-app auto-updater installs new versions automatically, so most users get fixes without doing anything.

| Version | Supported |
| --- | --- |
| Latest release | ✅ |
| Any older release | ❌ (please update) |

## Reporting a vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Report them privately through GitHub's private vulnerability reporting:

**👉 [Report a vulnerability](https://github.com/abhay-1994/Orbittest_client/security/advisories/new)**

Only the maintainers can see the report. Please include as much of the following as you can:

- The type of issue (for example sandbox escape, IPC injection, secret disclosure, path traversal)
- The app version and your operating system
- Step-by-step instructions to reproduce it
- A proof of concept, if you have one
- What an attacker could achieve by exploiting it

## What to expect

- **Acknowledgement** within 5 business days.
- **An initial assessment** (whether we can reproduce it, and how severe we think it is) within 10 business days.
- **Regular updates** while we work on a fix.
- **Coordinated disclosure.** We will agree a disclosure date with you, publish a GitHub Security Advisory when the fixed version is released, and credit you there unless you prefer to stay anonymous.

This is a community project maintained in spare time, so these are targets rather than guarantees. If you haven't heard back within the acknowledgement window, please follow up on the same report.

## Scope

These areas are especially security-sensitive, and reports about them are particularly welcome:

- **Renderer isolation and the IPC bridge.** Ways for web content or a response body to reach Node.js, or to call privileged IPC channels with crafted arguments.
- **The script sandbox.** Escapes from the Pre-Run / Post-Run script worker (network access, DOM access, or reaching the bridge).
- **Beacon (capturing proxy).** Exposure of the local CA private key, certificate-installation flaws, upstream TLS verification bypasses, or unintended exposure when device-capture (LAN) mode is on.
- **Ghost mock server.** Ways for other machines or web pages to reach or abuse the local mock server.
- **Secret handling.** Credentials leaking into the workspace file, exports, Git pushes, logs, or reports despite being marked secret.
- **Source Control and OAuth.** Token disclosure, or redirect/callback handling flaws.
- **Updates.** Anything that could make the auto-updater install an untrusted build.
- **The integrated terminal.** Ways for untrusted content to run commands in a terminal session.

### Out of scope

- Attacks that need physical access to an unlocked machine, or an already compromised operating system or user account.
- Behaviour that is intended: for example, a user-written script reading the variables it was given, or the **Skip TLS verification** option skipping TLS verification.
- Vulnerabilities in third-party dependencies without a demonstrated impact on Orbittest_Client. Please report those to the upstream project. (We do want to know if a dependency issue is actually exploitable through the app.)
- Load-testing or denial-of-service against systems you don't own. Surge must only be pointed at systems you are authorized to test.

## Safe harbor

We will not pursue or support legal action against anyone who researches and reports vulnerabilities in good faith under this policy. That means making a reasonable effort to avoid privacy violations, data destruction, and service disruption; testing only against your own installation and systems you own; and giving us reasonable time to fix the issue before disclosing it publicly.
