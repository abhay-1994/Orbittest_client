// Auto-update is meaningful only for packaged, published builds. In dev or an unpackaged
// run there is no update metadata, so we no-op instead of throwing.
function updatesEnabled(app, isDev) {
  return !isDev && app.isPackaged;
}

// Accessed lazily: electron-updater's `autoUpdater` getter instantiates on first read and
// expects a real Electron `app`. Touching it at module load would break unpackaged/test runs
// where Electron is stubbed, so we only reach for it behind the updatesEnabled() guard.
function getAutoUpdater() {
  return require("electron-updater").autoUpdater;
}

// Normalise release notes into plain text. Providers hand back either a string (GitHub release
// body) or an array of { version, note }; we never render it as HTML, so a string is enough.
function normalizeNotes(notes) {
  if (!notes) return undefined;
  if (typeof notes === "string") return notes.replace(/<[^>]+>/g, "").trim() || undefined;
  if (Array.isArray(notes)) {
    return (
      notes
        .map((entry) =>
          typeof entry === "string"
            ? entry
            : `${entry.version ? `${entry.version}\n` : ""}${entry.note || ""}`
        )
        .join("\n\n")
        .replace(/<[^>]+>/g, "")
        .trim() || undefined
    );
  }
  return undefined;
}

function releaseMeta(info) {
  return {
    version: info && info.version,
    releaseName: info && info.releaseName ? String(info.releaseName) : undefined,
    releaseDate: info && info.releaseDate ? String(info.releaseDate) : undefined,
    releaseNotes: normalizeNotes(info && info.releaseNotes)
  };
}

/**
 * Wires electron-updater to the renderer: forwards lifecycle events on the "update:status"
 * channel and kicks off one background check shortly after launch. Safe to call always;
 * it returns early when updates are not applicable.
 */
function initAutoUpdater(app, getWindow, isDev) {
  if (!updatesEnabled(app, isDev)) return;

  const autoUpdater = getAutoUpdater();
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  const send = (payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send("update:status", payload);
  };

  autoUpdater.on("checking-for-update", () => send({ state: "checking" }));
  autoUpdater.on("update-available", (info) => send({ state: "available", ...releaseMeta(info) }));
  autoUpdater.on("update-not-available", () => send({ state: "none" }));
  autoUpdater.on("download-progress", (p) => send({ state: "downloading", percent: Math.round(p.percent) }));
  autoUpdater.on("update-downloaded", (info) => send({ state: "downloaded", ...releaseMeta(info) }));
  autoUpdater.on("error", (err) =>
    send({ state: "error", message: err && err.message ? err.message : String(err) })
  );

  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(() => {
      /* surfaced via the error event */
    });
  }, 3000);
}

/** Manual "check for updates" trigger from the UI. */
async function checkForUpdates(app, isDev) {
  if (!updatesEnabled(app, isDev)) {
    return { ok: false, reason: "unsupported", message: "Updates are only available in installed builds." };
  }
  try {
    const result = await getAutoUpdater().checkForUpdates();
    return { ok: true, version: result && result.updateInfo ? result.updateInfo.version : undefined };
  } catch (error) {
    return { ok: false, message: error && error.message ? error.message : String(error) };
  }
}

/** Quit and install a downloaded update. */
function quitAndInstall() {
  getAutoUpdater().quitAndInstall();
}

module.exports = { initAutoUpdater, checkForUpdates, quitAndInstall };
