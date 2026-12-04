import React, { useEffect, useState } from "react";
import { SquareTerminal, Terminal, X } from "lucide-react";

type Props = {
  timeoutMs: number;
  sending: boolean;
  consoleOpen: boolean;
  consoleCount: number;
  onToggleConsole: () => void;
  terminalOpen: boolean;
  onToggleTerminal: () => void;
  onCancel: () => void;
  onSend: () => void;
  onSave: () => void;
};

export function StatusBar({
  timeoutMs,
  sending,
  consoleOpen,
  consoleCount,
  onToggleConsole,
  terminalOpen,
  onToggleTerminal,
  onCancel,
  onSend,
  onSave
}: Props) {
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  return (
    <footer className="status-bar">
      <span className={`net-state ${online ? "online" : "offline"}`}>
        <span className="net-dot" />
        {online ? "Online" : "Offline"}
      </span>
      <button
        className={`status-action console-toggle ${consoleOpen ? "active" : ""}`}
        onClick={onToggleConsole}
        title="Toggle the Console (requests, responses, script logs)"
      >
        <Terminal size={12} />
        Console
        {consoleCount > 0 && (
          <span className="console-badge">{consoleCount > 999 ? "999+" : consoleCount}</span>
        )}
      </button>
      <button
        className={`status-action console-toggle ${terminalOpen ? "active" : ""}`}
        onClick={onToggleTerminal}
        title="Toggle the integrated Terminal (Ctrl+`)"
      >
        <SquareTerminal size={12} />
        Terminal
      </button>
      <div className="status-right">
        <span className="status-hint">Timeout: {Math.round(timeoutMs / 1000)}s</span>
        <button className="status-action" onClick={onCancel} disabled={!sending}>
          <X size={12} />
          Cancel
        </button>
        <button className="status-action kbd-action" onClick={onSend}>
          <kbd>Ctrl+Enter</kbd> Send
        </button>
        <button className="status-action kbd-action" onClick={onSave}>
          <kbd>Ctrl+S</kbd> Save
        </button>
      </div>
    </footer>
  );
}
