## Orbittest_Client v1.3.1

A bug-fix release for v1.3.0.

### 🐛 Fixed

- **Requests no longer fail with "Cannot find module 'undici'".** In v1.3.0, sending a request through a proxy, with a client certificate, or with SSL verification turned off failed with this error, and Surge load tests couldn't run at all.
- **Windows:** on computers that had also run Orbittest_Client from its source code, the taskbar could show the Electron logo instead of the Orbittest icon.
- **Proxy:** with a proxy set in Settings, plain `http://` requests now reach it as normal requests. Before, they went through an encrypted tunnel, so Beacon or Charles couldn't show them, and some proxies refused them.
- **Performance:** the network check now uses the port in a `host:port` target.
- **CLI:** `-o` creates the report folder if it's missing, and a fatal error exits with code 2 instead of crashing on Windows.

### 🔧 Improved

- **macOS (Apple Silicon) and Linux** builds are attached to every release, and the README now lists them next to Windows.
- Updated dependencies.

---

The app **auto-updates**: installed copies download and apply this release in the background.
