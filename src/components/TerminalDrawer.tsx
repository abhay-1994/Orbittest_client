import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Plus, RotateCcw, Sparkles, SquareTerminal, X } from "lucide-react";
import type { Toast } from "../lib/useToast";
import type { TerminalShellsInfo } from "../vite-env";
import { useResizable } from "../lib/useResizable";
import {
  attach,
  closeSession,
  createSession,
  detach,
  fitSession,
  getActiveId,
  sessionList,
  setActiveId,
  subscribe,
  sync,
  refreshTheme,
  type TerminalMeta
} from "../lib/terminal-manager";

// Bottom-drawer integrated terminal — opens exactly like the Console (fixed panel above
// the status bar, over whatever view is active), with a drag handle to resize. It hosts a
// tab strip of live PTY sessions over one xterm viewport. The sessions themselves are
// owned by lib/terminal-manager (renderer) + electron/lib/terminal.cjs (main), so closing
// the drawer — or even reloading the renderer — never kills a running shell.

type Props = {
  notify: (message: string, kind?: Toast["kind"]) => void;
  onClose: () => void;
};

export function TerminalDrawer({ notify, onClose }: Props) {
  const [metas, setMetas] = useState<TerminalMeta[]>(sessionList());
  const [activeId, setActiveIdState] = useState<string>(getActiveId());
  const [shellsInfo, setShellsInfo] = useState<TerminalShellsInfo | null>(null);
  const [shellMenu, setShellMenu] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [height, dragHeight] = useResizable({
    key: "terminal",
    initial: 320,
    min: 160,
    max: 640,
    axis: "y",
    invert: true
  });
  const containerRef = useRef<HTMLDivElement>(null);
  const shellMenuRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(activeId);
  useEffect(() => {
    activeRef.current = activeId;
  }, [activeId]);

  const setActive = useCallback((id: string) => {
    setActiveId(id);
    setActiveIdState(id);
  }, []);

  const createTerminal = useCallback(
    async (shellId?: string) => {
      setBusy(true);
      try {
        const result = await createSession(shellId);
        if (!result.ok) {
          setEngineError(result.error);
          notify(result.error, "error");
          return;
        }
        setEngineError(null);
        setActive(result.id);
      } finally {
        setBusy(false);
      }
    },
    [notify, setActive]
  );

  // Adopt sessions that are already running in the main process, then make sure the
  // drawer opens with a live tab (auto-start one on first open).
  useEffect(() => {
    let disposed = false;
    void (async () => {
      await sync();
      const info = await window.orbit.terminal.shells();
      if (disposed) return;
      setShellsInfo(info);
      const existing = sessionList();
      setMetas(existing);
      if (existing.length) {
        const remembered = getActiveId();
        setActive(
          existing.some((meta) => meta.id === remembered) ? remembered : existing[existing.length - 1].id
        );
      } else if (info.ok) {
        void createTerminal();
      } else {
        setEngineError("No shell was found on this system.");
      }
    })();
    return () => {
      disposed = true;
    };
  }, [createTerminal, setActive]);

  // Track registry changes (new/closed/exited sessions, tab title updates).
  useEffect(
    () =>
      subscribe(() => {
        const list = sessionList();
        setMetas([...list]);
        if (!list.some((meta) => meta.id === activeRef.current)) setActiveIdState(getActiveId());
      }),
    []
  );

  // Show the active session: re-parent its host into the container, park the others.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || !activeId) return;
    for (const meta of sessionList()) if (meta.id !== activeId) detach(meta.id);
    attach(activeId, container);
  }, [activeId, metas]);

  // Refit the PTY grid whenever the drawer is resized (debounced).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let timer = 0;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fitSession(activeRef.current), 60);
    });
    observer.observe(container);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  // Follow live theme/accent changes (Settings applies them as root CSS vars).
  useEffect(() => {
    const observer = new MutationObserver(() => refreshTheme());
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "data-theme"]
    });
    return () => observer.disconnect();
  }, []);

  // Close the shell-picker menu on outside click or Escape.
  useEffect(() => {
    if (!shellMenu) return;
    const close = (event: MouseEvent) => {
      if (shellMenuRef.current && !shellMenuRef.current.contains(event.target as Node)) setShellMenu(false);
    };
    const onEsc = (event: KeyboardEvent) => event.key === "Escape" && setShellMenu(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onEsc);
    };
  }, [shellMenu]);

  const closeTab = useCallback(async (id: string) => {
    await closeSession(id);
    setMetas([...sessionList()]);
    setActiveIdState(getActiveId());
  }, []);

  const activeMeta = metas.find((meta) => meta.id === activeId) || null;

  async function restartActive() {
    if (!activeMeta) return;
    const shellId = activeMeta.shellId;
    await closeTab(activeMeta.id);
    await createTerminal(shellId);
  }

  return (
    <div className="term-page" style={{ height }}>
      <div className="term-resize" onPointerDown={dragHeight} title="Drag to resize the terminal" />
      <header className="term-drawer-head">
        <SquareTerminal size={14} />
        <strong>Terminal</strong>
        <div className="term-tabs">
          {metas.map((meta, index) => (
            <button
              key={meta.id}
              className={`term-tab ${meta.id === activeId ? "active" : ""} ${meta.exited ? "exited" : ""}`}
              onClick={() => setActive(meta.id)}
              title={`${meta.title} — ${meta.cwd}`}
            >
              <SquareTerminal size={12} />
              <span className="term-tab-label">{meta.title || `Terminal ${index + 1}`}</span>
              {meta.exited && <span className="term-tab-exit">exited</span>}
              <span
                className="term-tab-x"
                role="button"
                aria-label="Close terminal"
                onClick={(event) => {
                  event.stopPropagation();
                  void closeTab(meta.id);
                }}
              >
                <X size={11} />
              </span>
            </button>
          ))}
        </div>
        {/* Outside the scrollable tab strip so the + / shell menu never scroll away or clip. */}
        <div className="term-new" ref={shellMenuRef}>
          <button
            className="icon-btn"
            disabled={busy || Boolean(engineError)}
            title="New terminal"
            onClick={() => void createTerminal()}
          >
            <Plus size={14} />
          </button>
          <button
            className="icon-btn"
            disabled={busy || Boolean(engineError)}
            title="New terminal with a specific shell"
            onClick={() => setShellMenu((value) => !value)}
          >
            <ChevronDown size={13} />
          </button>
          {shellMenu && shellsInfo && (
            <div className="term-shell-menu" role="menu">
              {shellsInfo.shells.map((shell) => (
                <button
                  key={shell.id}
                  onClick={() => {
                    setShellMenu(false);
                    void createTerminal(shell.id);
                  }}
                  title={shell.path}
                >
                  {shell.label}
                  {shell.id === shellsInfo.defaultShellId && (
                    <span className="term-shell-default">default</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
        {shellsInfo?.claude && (
          <span
            className="term-claude"
            title="Claude Code CLI found on PATH — run `claude` to work on your collections with AI"
          >
            <Sparkles size={12} /> Claude Code — type <code>claude</code>
          </span>
        )}
        <button className="icon-btn term-close" onClick={onClose} title="Close terminal (Ctrl+`)">
          <X size={15} />
        </button>
      </header>

      <div className="term-body">
        <div className="term-container" ref={containerRef} />
        {activeMeta?.exited && (
          <div className="term-exited">
            <span>
              Session ended{activeMeta.exitCode == null ? "" : ` (exit code ${activeMeta.exitCode})`}.
            </span>
            <button onClick={() => void restartActive()}>
              <RotateCcw size={13} /> Restart
            </button>
            <button onClick={() => void closeTab(activeMeta.id)}>
              <X size={13} /> Close
            </button>
          </div>
        )}
        {!metas.length && (
          <div className="term-empty">
            {engineError ? (
              <>
                <strong>Terminal unavailable</strong>
                <span>{engineError}</span>
              </>
            ) : (
              <>
                <strong>No terminal open</strong>
                <span>Start a shell session in {shellsInfo?.defaultCwd || "your workspace folder"}.</span>
                <button className="send-btn" disabled={busy} onClick={() => void createTerminal()}>
                  <SquareTerminal size={14} /> New Terminal
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
