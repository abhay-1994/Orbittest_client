"use strict";
/**
 * Integrated terminal backend — real PTY sessions owned by the main process.
 *
 * Uses @lydell/node-pty (prebuilt N-API binaries: no node-gyp, no electron-rebuild),
 * loaded lazily so a missing/broken binary can never take the app down — the Terminal
 * page just reports "engine unavailable" and everything else keeps working.
 *
 * Sessions live here, not in the renderer, so they survive page switches and even a
 * full renderer reload. Each session keeps a rolling replay buffer of recent output
 * that the UI writes back into a fresh xterm on re-attach. Output is micro-batched
 * (one IPC message per ~5 ms burst) so busy commands don't flood the channel with
 * per-chunk messages.
 */

const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");

const MAX_SESSIONS = 12;
const REPLAY_BUFFER_CHARS = 512 * 1024; // per session; trimmed on whole-chunk boundaries
const MAX_INPUT_CHARS = 64 * 1024; // cap for a single input (keystroke/paste) message
const FLUSH_MS = 5;
const MIN_COLS = 2;
const MAX_COLS = 1000;
const MIN_ROWS = 1;
const MAX_ROWS = 1000;

// Wired up by configure() at app start; safe no-op defaults keep the module usable in
// non-app contexts (e.g. the backend smoke test never calls configure()).
let send = () => {};
let defaultCwd = () => os.homedir();

/** id -> { proc, shell, cwd, cols, rows, chunks, chunkChars, pending, flushTimer, exited, exitCode } */
const sessions = new Map();

let ptyModule = null;
let ptyLoadError = null;
function loadPty() {
  if (!ptyModule && !ptyLoadError) {
    try {
      ptyModule = require("@lydell/node-pty");
    } catch (error) {
      ptyLoadError = error;
    }
  }
  return ptyModule;
}

function configure(options) {
  if (options && typeof options.send === "function") send = options.send;
  if (options && typeof options.defaultCwd === "function") defaultCwd = options.defaultCwd;
}

function clampInt(value, min, max, fallback) {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function pushIfExists(list, shell) {
  try {
    if (shell.path && fs.existsSync(shell.path)) list.push(shell);
  } catch {
    /* inaccessible path — skip */
  }
}

/** Enumerate shells actually present on this machine, best first. */
function detectShells() {
  const list = [];
  if (process.platform === "win32") {
    const systemRoot = process.env.SystemRoot || "C:\\Windows";
    const sys32 = path.join(systemRoot, "System32");
    const programFiles = process.env.ProgramFiles || "C:\\Program Files";
    pushIfExists(list, {
      id: "pwsh",
      label: "PowerShell 7",
      path: path.join(programFiles, "PowerShell", "7", "pwsh.exe"),
      args: []
    });
    pushIfExists(list, {
      id: "powershell",
      label: "Windows PowerShell",
      path: path.join(sys32, "WindowsPowerShell", "v1.0", "powershell.exe"),
      args: []
    });
    pushIfExists(list, { id: "cmd", label: "Command Prompt", path: path.join(sys32, "cmd.exe"), args: [] });
    const gitBases = [
      programFiles,
      process.env["ProgramFiles(x86)"],
      process.env.LocalAppData ? path.join(process.env.LocalAppData, "Programs") : ""
    ];
    for (const base of gitBases) {
      if (!base || list.some((item) => item.id === "git-bash")) continue;
      pushIfExists(list, {
        id: "git-bash",
        label: "Git Bash",
        path: path.join(base, "Git", "bin", "bash.exe"),
        args: ["--login", "-i"]
      });
    }
    pushIfExists(list, { id: "wsl", label: "WSL", path: path.join(sys32, "wsl.exe"), args: [] });
  } else {
    // Login shells so the user's real PATH (nvm, homebrew, ~/.local/bin — where CLIs like
    // claude live) is loaded, same as a standalone terminal app would.
    const userShell = process.env.SHELL;
    if (userShell)
      pushIfExists(list, { id: "default", label: path.basename(userShell), path: userShell, args: ["-l"] });
    for (const [id, file] of [
      ["zsh", "/bin/zsh"],
      ["bash", "/bin/bash"]
    ]) {
      if (!list.some((item) => item.path === file))
        pushIfExists(list, { id, label: id, path: file, args: ["-l"] });
    }
  }
  return list;
}

// One-time async probe for the Claude Code CLI, so the UI can hint at AI-assisted
// workflows ("type claude") only when it would actually work.
let claudePromise = null;
function detectClaude() {
  if (!claudePromise) {
    claudePromise = new Promise((resolve) => {
      execFile(
        process.platform === "win32" ? "where" : "which",
        ["claude"],
        { windowsHide: true, timeout: 5000 },
        (error, stdout) => resolve(Boolean(!error && String(stdout || "").trim()))
      );
    }).catch(() => false);
  }
  return claudePromise;
}

async function shells() {
  const available = detectShells();
  return {
    ok: available.length > 0,
    shells: available.map(({ id, label, path: file }) => ({ id, label, path: file })),
    defaultShellId: available[0] ? available[0].id : null,
    defaultCwd: defaultCwd(),
    claude: await detectClaude()
  };
}

function describe(session) {
  return {
    id: session.id,
    shellId: session.shell.id,
    title: session.shell.label,
    cwd: session.cwd,
    cols: session.cols,
    rows: session.rows,
    exited: session.exited,
    exitCode: session.exitCode
  };
}

function appendReplay(session, data) {
  session.chunks.push(data);
  session.chunkChars += data.length;
  while (session.chunkChars > REPLAY_BUFFER_CHARS && session.chunks.length > 1) {
    session.chunkChars -= session.chunks.shift().length;
  }
}

function flush(session) {
  if (session.flushTimer) {
    clearTimeout(session.flushTimer);
    session.flushTimer = null;
  }
  if (!session.pending) return;
  const data = session.pending;
  session.pending = "";
  send("terminal:data", { id: session.id, data });
}

function create(options = {}) {
  const pty = loadPty();
  if (!pty) {
    const detail = ptyLoadError && ptyLoadError.message ? `: ${ptyLoadError.message}` : "";
    return { ok: false, error: `Terminal engine failed to load${detail}` };
  }
  if (sessions.size >= MAX_SESSIONS)
    return { ok: false, error: `Terminal limit reached (${MAX_SESSIONS} sessions).` };
  const available = detectShells();
  if (!available.length) return { ok: false, error: "No shell was found on this system." };
  const shell = available.find((item) => item.id === options.shellId) || available[0];

  let cwd = typeof options.cwd === "string" && options.cwd ? options.cwd : defaultCwd();
  try {
    if (!fs.statSync(cwd).isDirectory()) cwd = os.homedir();
  } catch {
    cwd = os.homedir();
  }

  const cols = clampInt(options.cols, MIN_COLS, MAX_COLS, 80);
  const rows = clampInt(options.rows, MIN_ROWS, MAX_ROWS, 24);

  const env = {
    ...process.env,
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    TERM_PROGRAM: "Orbittest_Client"
  };
  delete env.ELECTRON_RUN_AS_NODE;

  let proc;
  try {
    proc = pty.spawn(shell.path, shell.args, { name: "xterm-256color", cols, rows, cwd, env });
  } catch (error) {
    return { ok: false, error: `Could not start ${shell.label}: ${error.message || error}` };
  }

  const session = {
    id: crypto.randomUUID(),
    proc,
    shell,
    cwd,
    cols,
    rows,
    chunks: [],
    chunkChars: 0,
    pending: "",
    flushTimer: null,
    exited: false,
    exitCode: null
  };

  proc.onData((data) => {
    appendReplay(session, data);
    session.pending += data;
    if (!session.flushTimer) session.flushTimer = setTimeout(() => flush(session), FLUSH_MS);
  });
  // The session object outlives the process on purpose: the tab stays visible (with its
  // scrollback) until the user closes it, so exit output is never yanked away.
  proc.onExit(({ exitCode }) => {
    session.exited = true;
    session.exitCode = typeof exitCode === "number" ? exitCode : null;
    flush(session);
    send("terminal:exit", { id: session.id, exitCode: session.exitCode });
  });

  sessions.set(session.id, session);
  return { ok: true, session: describe(session) };
}

function write(id, data) {
  const session = sessions.get(id);
  if (!session || session.exited || typeof data !== "string" || !data) return;
  session.proc.write(data.length > MAX_INPUT_CHARS ? data.slice(0, MAX_INPUT_CHARS) : data);
}

function resize(id, cols, rows) {
  const session = sessions.get(id);
  if (!session || session.exited) return { ok: false };
  session.cols = clampInt(cols, MIN_COLS, MAX_COLS, session.cols);
  session.rows = clampInt(rows, MIN_ROWS, MAX_ROWS, session.rows);
  try {
    session.proc.resize(session.cols, session.rows);
  } catch {
    return { ok: false };
  }
  return { ok: true };
}

function kill(id) {
  const session = sessions.get(id);
  if (!session) return { ok: true };
  sessions.delete(id);
  if (session.flushTimer) {
    clearTimeout(session.flushTimer);
    session.flushTimer = null;
  }
  try {
    session.proc.kill();
  } catch {
    /* already dead */
  }
  return { ok: true };
}

/** Recent output for re-attach (page switches, renderer reloads). */
function buffer(id) {
  const session = sessions.get(id);
  if (!session) return { ok: false, error: "No such terminal session." };
  return { ok: true, data: session.chunks.join(""), session: describe(session) };
}

function list() {
  return { ok: true, sessions: [...sessions.values()].map(describe) };
}

function disposeAll() {
  for (const id of [...sessions.keys()]) kill(id);
}

module.exports = { configure, shells, create, write, resize, kill, buffer, list, disposeAll };
