/**
 * Renderer-side terminal session registry.
 *
 * Owns the xterm.js Terminal instances *outside* React: the Terminal page mounts and
 * unmounts as the user moves around the app, but terminals (scrollback, cursor state,
 * running TUIs like Claude Code) must survive. Each session keeps its own detached
 * host <div>; attach() re-parents it into the page (VS Code style), so switching views
 * never resets terminal state. The PTYs themselves live in the main process and survive
 * even a full renderer reload — sync() re-adopts them and replays the recent output.
 */
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import type { TerminalSessionInfo } from "../vite-env";
import { buildXtermTheme } from "./terminal-theme";

export type TerminalMeta = {
  id: string;
  shellId: string;
  title: string;
  cwd: string;
  exited: boolean;
  exitCode: number | null;
};

type Entry = {
  meta: TerminalMeta;
  term: Terminal;
  fit: FitAddon;
  host: HTMLDivElement;
  opened: boolean;
};

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let wired = false;
let syncPromise: Promise<void> | null = null;
// Remembered across page unmounts so returning to the Terminal page restores the last tab.
let activeId = "";

function notify() {
  for (const listener of listeners) listener();
}

/** Subscribe to session list/metadata changes. Returns the unsubscribe function. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function sessionList(): TerminalMeta[] {
  return [...entries.values()].map((entry) => entry.meta);
}

export function getActiveId(): string {
  return activeId;
}

export function setActiveId(id: string) {
  activeId = id;
}

function readVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name);
}

/** Re-read CSS variables and restyle every live terminal (theme/accent changed). */
export function refreshTheme() {
  const theme = buildXtermTheme(readVar);
  for (const entry of entries.values()) entry.term.options.theme = theme;
}

function writeExitBanner(entry: Entry) {
  const code = entry.meta.exitCode;
  entry.term.write(`\r\n\x1b[2m[process exited${code == null ? "" : ` with code ${code}`}]\x1b[0m\r\n`);
}

function ensureWired() {
  if (wired) return;
  wired = true;
  window.orbit.terminal.onData(({ id, data }) => {
    entries.get(id)?.term.write(data);
  });
  window.orbit.terminal.onExit(({ id, exitCode }) => {
    const entry = entries.get(id);
    if (!entry) return;
    entry.meta.exited = true;
    entry.meta.exitCode = exitCode;
    writeExitBanner(entry);
    notify();
  });
}

function makeEntry(info: TerminalSessionInfo): Entry {
  const term = new Terminal({
    cols: info.cols,
    rows: info.rows,
    scrollback: 8000,
    fontSize: 13,
    fontFamily: readVar("--mono").trim() || '"Cascadia Code", Consolas, "Courier New", monospace',
    cursorBlink: true,
    theme: buildXtermTheme(readVar)
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  // Clicked links go through window.open → main's setWindowOpenHandler → the OS browser.
  term.loadAddon(new WebLinksAddon());

  term.onData((data) => window.orbit.terminal.input(info.id, data));
  term.onBinary((data) => window.orbit.terminal.input(info.id, data));
  term.onResize(({ cols, rows }) => void window.orbit.terminal.resize(info.id, cols, rows));
  // Shells/TUIs set the window title via OSC 0/2 — mirror it on the tab. Windows shells
  // start with the raw exe path as the title; keep the friendly shell label for those.
  term.onTitleChange((title) => {
    const entry = entries.get(info.id);
    if (!entry) return;
    const clean = title.trim();
    if (clean && !/\.exe\s*$/i.test(clean)) entry.meta.title = clean;
    notify();
  });

  term.attachCustomKeyEventHandler((event) => {
    if (event.type !== "keydown") return true;
    const ctrl = (event.ctrlKey || event.metaKey) && !event.altKey;
    // Ctrl+` is the app-wide terminal toggle — let it bubble to the App handler.
    if (event.ctrlKey && event.key === "`") return false;
    // Ctrl(+Shift)+C copies when text is selected; plain Ctrl+C stays SIGINT otherwise.
    if (ctrl && event.key.toLowerCase() === "c" && term.hasSelection()) {
      void navigator.clipboard.writeText(term.getSelection());
      term.clearSelection();
      return false;
    }
    // Ctrl+Shift+V pastes (plain Ctrl+V already works via the native paste event).
    if (ctrl && event.shiftKey && event.key.toLowerCase() === "v") {
      void navigator.clipboard.readText().then((text) => text && term.paste(text));
      return false;
    }
    return true;
  });

  const host = document.createElement("div");
  host.className = "term-host";

  return {
    meta: {
      id: info.id,
      shellId: info.shellId,
      title: info.title,
      cwd: info.cwd,
      exited: info.exited,
      exitCode: info.exitCode
    },
    term,
    fit,
    host,
    opened: false
  };
}

/**
 * Adopt PTY sessions that already run in the main process (renderer reload, dev HMR):
 * recreate an xterm for each and replay its recent output buffer.
 */
export function sync(): Promise<void> {
  ensureWired();
  if (!syncPromise) {
    syncPromise = (async () => {
      const listed = await window.orbit.terminal.list();
      if (!listed.ok) return;
      for (const info of listed.sessions) {
        if (entries.has(info.id)) continue;
        const entry = makeEntry(info);
        entries.set(info.id, entry);
        const replay = await window.orbit.terminal.buffer(info.id);
        if (replay.ok && replay.data) entry.term.write(replay.data);
        if (info.exited) writeExitBanner(entry);
      }
      if (listed.sessions.length) notify();
    })().catch(() => {});
  }
  return syncPromise;
}

export async function createSession(
  shellId?: string
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  ensureWired();
  const result = await window.orbit.terminal.create(shellId ? { shellId } : {});
  if (!result.ok) return result;
  const entry = makeEntry(result.session);
  entries.set(result.session.id, entry);
  activeId = result.session.id;
  notify();
  return { ok: true, id: result.session.id };
}

/** Re-parent the session's host element into the page container and focus it. */
export function attach(id: string, container: HTMLElement) {
  const entry = entries.get(id);
  if (!entry) return;
  if (entry.host.parentElement !== container) container.appendChild(entry.host);
  if (!entry.opened) {
    entry.term.open(entry.host);
    entry.opened = true;
  }
  fitSession(id);
  entry.term.focus();
}

export function detach(id: string) {
  entries.get(id)?.host.remove();
}

/** Fit the terminal grid to its host size (no-op while detached/hidden). */
export function fitSession(id: string) {
  const entry = entries.get(id);
  if (!entry || !entry.opened || !entry.host.isConnected || !entry.host.clientWidth) return;
  try {
    entry.fit.fit();
  } catch {
    /* container not measurable yet */
  }
}

export function focusSession(id: string) {
  entries.get(id)?.term.focus();
}

export async function closeSession(id: string) {
  const entry = entries.get(id);
  if (!entry) return;
  entries.delete(id);
  if (activeId === id) activeId = sessionList().at(-1)?.id || "";
  try {
    await window.orbit.terminal.kill(id);
  } finally {
    entry.term.dispose();
    entry.host.remove();
    notify();
  }
}
