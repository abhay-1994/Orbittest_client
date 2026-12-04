/**
 * System proxy control (main process) — lets Beacon point the OS at itself with one switch,
 * so the user never opens Windows settings.
 *
 * Safety is the whole point of this module:
 *   - Before changing anything, the CURRENT proxy settings are snapshotted to a backup file on
 *     disk (backupPath). Only then are the new values written.
 *   - disable() restores from that snapshot and deletes it. If the app crashes while the proxy
 *     is enabled, the snapshot survives, so restoreStaleOnStartup() can put the user's settings
 *     back on the next launch — the user is never left with a dead proxy and no internet.
 *   - Every external call is wrapped; a failure resolves to { ok:false, error } and never throws,
 *     so a misbehaving environment can't take down the app. Beacon still captures for clients
 *     that point at 127.0.0.1:<port> manually even if the OS handoff fails.
 *
 * Windows only for now (registry + WinINET). On other platforms enable/disable are graceful
 * no-ops that report unsupported, leaving manual proxy configuration as the path.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const REG_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
const PS_REG = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

let backupPath = null;
function configure(deps) {
  backupPath = (deps && deps.backupPath) || null;
}

function isWindows() {
  return process.platform === "win32";
}

function exec(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 8000 }, (err, stdout, stderr) => {
      resolve({ err, stdout: stdout || "", stderr: stderr || "" });
    });
  });
}

// Run a PowerShell snippet. `-NoProfile` keeps it fast and predictable; the script is a fixed
// literal here (only a numeric port is interpolated), so there is no untrusted input to inject.
function powershell(script) {
  return exec("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    script
  ]);
}

// ---------- read current settings ----------

async function readCurrent() {
  if (!isWindows()) return null;
  const enable = await exec("reg", ["query", REG_KEY, "/v", "ProxyEnable"]);
  const server = await exec("reg", ["query", REG_KEY, "/v", "ProxyServer"]);
  const override = await exec("reg", ["query", REG_KEY, "/v", "ProxyOverride"]);
  const matchDword = (out) => {
    const m = out.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/);
    return m ? parseInt(m[1], 16) : 0;
  };
  const matchSz = (out, name) => {
    const m = out.match(new RegExp(`${name}\\s+REG_SZ\\s+(.*)`));
    return m ? m[1].trim() : "";
  };
  return {
    enable: matchDword(enable.stdout),
    server: matchSz(server.stdout, "ProxyServer"),
    override: matchSz(override.stdout, "ProxyOverride")
  };
}

// WinINET notification so Chrome/Edge/WinINET apps pick up the change immediately (no logoff).
const REFRESH_SNIPPET = [
  "$sig='[DllImport(\"wininet.dll\",SetLastError=true)] public static extern bool InternetSetOption(IntPtr h,int o,IntPtr b,int l);';",
  "$w=Add-Type -MemberDefinition $sig -Name WinINetApi -Namespace Orbit -PassThru;",
  "[void]$w::InternetSetOption([IntPtr]::Zero,39,[IntPtr]::Zero,0);",
  "[void]$w::InternetSetOption([IntPtr]::Zero,37,[IntPtr]::Zero,0);"
].join("");

function writeBackup(record) {
  if (!backupPath) return;
  try {
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.writeFileSync(backupPath, JSON.stringify(record));
  } catch {
    /* backup is best-effort; never block on it */
  }
}

function readBackup() {
  if (!backupPath) return null;
  try {
    return JSON.parse(fs.readFileSync(backupPath, "utf8"));
  } catch {
    return null;
  }
}

function deleteBackup() {
  if (!backupPath) return;
  try {
    fs.rmSync(backupPath, { force: true });
  } catch {
    /* ignore */
  }
}

// ---------- apply ----------

// Escape a value for a PowerShell single-quoted string literal (double any embedded quote).
// Values flow in from the registry on restore; this keeps a stray quote from breaking out of
// the literal, even though they are the user's own settings and not an external input.
function psLiteral(value) {
  return String(value || "").replace(/'/g, "''");
}

async function applySettings(enable, server, override) {
  const reg = PS_REG;
  const lines = [`$ErrorActionPreference='Stop';`, `$r='${reg}';`];
  if (enable) {
    lines.push(`Set-ItemProperty -Path $r -Name ProxyServer -Value '${psLiteral(server)}';`);
    lines.push(`Set-ItemProperty -Path $r -Name ProxyEnable -Value 1 -Type DWord;`);
    lines.push(`Set-ItemProperty -Path $r -Name ProxyOverride -Value '${psLiteral(override || "<local>")}';`);
  } else {
    lines.push(`Set-ItemProperty -Path $r -Name ProxyEnable -Value 0 -Type DWord;`);
    if (server) lines.push(`Set-ItemProperty -Path $r -Name ProxyServer -Value '${psLiteral(server)}';`);
    if (override)
      lines.push(`Set-ItemProperty -Path $r -Name ProxyOverride -Value '${psLiteral(override)}';`);
  }
  lines.push(REFRESH_SNIPPET);
  const { err, stderr } = await powershell(lines.join(""));
  if (err) return { ok: false, error: stderr || err.message };
  return { ok: true };
}

/** Point the system proxy at 127.0.0.1:port, snapshotting the previous settings first. */
async function enable(port) {
  if (!isWindows())
    return {
      ok: false,
      error:
        "Automatic system-proxy is only supported on Windows. Point your client at 127.0.0.1:" +
        port +
        " manually.",
      unsupported: true
    };
  const safePort = parseInt(port, 10);
  if (!Number.isInteger(safePort) || safePort <= 0 || safePort > 65535)
    return { ok: false, error: "Invalid proxy port." };

  // Snapshot BEFORE touching anything — unless a snapshot already exists (a prior enable that
  // wasn't cleanly torn down), in which case we keep the original so restore stays accurate.
  if (!readBackup()) {
    const current = await readCurrent();
    writeBackup(current || { enable: 0, server: "", override: "" });
  }
  const result = await applySettings(true, `127.0.0.1:${safePort}`, "<local>");
  if (!result.ok) {
    // Couldn't apply — drop the snapshot so we don't later "restore" over settings we never changed.
    deleteBackup();
  }
  return result;
}

/** Restore the snapshotted settings (or simply disable) and clear the snapshot. */
async function disable() {
  if (!isWindows()) return { ok: true, unsupported: true };
  const backup = readBackup();
  const result = await applySettings(
    Boolean(backup && backup.enable),
    backup ? backup.server : "",
    backup ? backup.override : ""
  );
  deleteBackup();
  return result;
}

/**
 * Called once at app startup. If a snapshot exists, the previous run set the system proxy and
 * never cleanly restored it (crash / kill). Our proxy isn't running yet, so that pointer is dead
 * — restore the user's original settings immediately.
 */
async function restoreStaleOnStartup() {
  if (!isWindows()) return { ok: true };
  if (!readBackup()) return { ok: true, nothingToDo: true };
  return disable();
}

module.exports = { configure, enable, disable, restoreStaleOnStartup, readCurrent };
