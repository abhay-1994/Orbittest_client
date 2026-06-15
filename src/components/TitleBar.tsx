import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, FilePlus2, FolderOpen, Home, Search } from "lucide-react";

type Props = {
  workspaceFile: string;
  defaultFile: string;
  recent: string[];
  onOpenPalette: () => void;
  onOpenWorkspaceFile: () => void;
  onNewWorkspace: () => void;
  onSwitchWorkspace: (file: string) => void;
};

export function workspaceLabel(file: string): string {
  const parts = file.split(/[\\/]/).filter(Boolean);
  const name = parts[parts.length - 1] || "Workspace";
  if (name.toLowerCase() === "workspace.json") return parts[parts.length - 2] || "Workspace";
  return name.replace(/\.json$/i, "");
}

export function TitleBar({ workspaceFile, defaultFile, recent, onOpenPalette, onOpenWorkspaceFile, onNewWorkspace, onSwitchWorkspace }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Close on any click/escape outside the menu — no full-screen backdrop div, which
  // could sit above the menu items and swallow their clicks.
  useEffect(() => {
    if (!menuOpen) return;
    function onDown(event: MouseEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const others = recent.filter((file) => file !== workspaceFile);
  const isDefault = workspaceFile === defaultFile;

  function pick(action: () => void) {
    setMenuOpen(false);
    action();
  }

  return (
    <header className="titlebar">
      <div className="titlebar-brand">
        <img src="./orbLogo.png" alt="Orbittest_Client" />
        <strong>Orbittest_Client</strong>
        <div className="workspace-wrap no-drag" ref={wrapRef}>
          <button className="workspace-pill" title={workspaceFile} onClick={() => setMenuOpen((value) => !value)}>
            {workspaceLabel(workspaceFile)}
            <ChevronDown size={13} />
          </button>
          {menuOpen && (
            <div className="menu workspace-menu">
              <div className="menu-caption">Current</div>
                <button title={workspaceFile}>
                  <Check size={13} />
                  <span className="menu-grow">{workspaceLabel(workspaceFile)}</span>
                  <small>{isDefault ? "default" : ""}</small>
                </button>
                {others.length > 0 && <div className="menu-caption">Recent</div>}
                {others.map((file) => (
                  <button key={file} title={file} onClick={() => pick(() => onSwitchWorkspace(file))}>
                    <span className="menu-indent" />
                    <span className="menu-grow">{workspaceLabel(file)}</span>
                  </button>
                ))}
                <div className="menu-sep" />
                <button onClick={() => pick(onOpenWorkspaceFile)}>
                  <FolderOpen size={13} />
                  Open workspace file…
                </button>
                <button onClick={() => pick(onNewWorkspace)}>
                  <FilePlus2 size={13} />
                  New workspace…
                </button>
                {!isDefault && (
                  <button onClick={() => pick(() => onSwitchWorkspace(defaultFile))}>
                    <Home size={13} />
                    Use default workspace
                  </button>
                )}
            </div>
          )}
        </div>
      </div>
      <button className="titlebar-search no-drag" onClick={onOpenPalette} title="Search requests (Ctrl+K)">
        <Search size={13} />
        <span>Search</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div className="titlebar-spacer" />
    </header>
  );
}
