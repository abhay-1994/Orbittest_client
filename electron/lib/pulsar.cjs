const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");

// Pulsar run-result store: append-only NDJSON, one file per monitor, kept OUTSIDE the
// workspace (machine-specific, can grow). Bounded to the most recent MAX_RUNS lines so a
// long-lived monitor never grows without limit. Pure file I/O — scheduling lives in the
// renderer (Tier 1), but the same store is reused by the headless CLI runner (Tier 2).

const MAX_RUNS = 2000;

let baseDir = null;

function configure({ dir }) {
  baseDir = dir;
}

// Best-effort guess of the running app's pulsar store directory, for the headless CLI (Tier 2)
// when no explicit --store is given. Mirrors Electron's userData layout. NOTE: the reliable path
// is the explicit --store the app bakes into the generated schedule command (it knows its real
// userData); this default assumes the packaged app name and can drift in a dev build.
function resolveStoreDir(appName = "Orbittest_Client") {
  const home = os.homedir();
  let base;
  if (process.platform === "win32") base = process.env.APPDATA || path.join(home, "AppData", "Roaming");
  else if (process.platform === "darwin") base = path.join(home, "Library", "Application Support");
  else base = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return path.join(base, appName, "pulsar");
}

// Monitor ids are app-generated (`pulsar-<uuid>`), but never trust an id as a path component.
function fileFor(pulsarId) {
  const safe = String(pulsarId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe) throw new Error("Invalid pulsar id");
  return path.join(baseDir, `${safe}.ndjson`);
}

async function readRuns(pulsarId) {
  try {
    const raw = await fs.readFile(fileFor(pulsarId), "utf8");
    return raw
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function append(pulsarId, run) {
  if (!baseDir) return { ok: false, error: "store not configured" };
  try {
    await fs.mkdir(baseDir, { recursive: true });
    const runs = await readRuns(pulsarId);
    runs.push({ ...run, pulsarId });
    const trimmed = runs.slice(-MAX_RUNS);
    const tmp = `${fileFor(pulsarId)}.tmp`;
    await fs.writeFile(tmp, trimmed.map((r) => JSON.stringify(r)).join("\n") + "\n");
    await fs.rename(tmp, fileFor(pulsarId));
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

async function history(pulsarId, limit) {
  const runs = await readRuns(pulsarId);
  const n = Number(limit) || 0;
  return n > 0 ? runs.slice(-n) : runs;
}

async function clear(pulsarId) {
  try {
    await fs.unlink(fileFor(pulsarId));
  } catch {
    /* already gone */
  }
  return { ok: true };
}

module.exports = { configure, resolveStoreDir, append, history, clear, MAX_RUNS };
