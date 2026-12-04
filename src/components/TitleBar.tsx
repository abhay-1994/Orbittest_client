import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Download,
  FilePlus2,
  FolderOpen,
  Home,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  Sparkles
} from "lucide-react";
import type { UpdateStatus } from "../vite-env";

type EnvOption = { id: string; name: string };

type Props = {
  workspaceFile: string;
  defaultFile: string;
  recent: string[];
  environments: EnvOption[];
  activeEnvironmentId: string;
  update: UpdateStatus | null;
  onOpenUpdate: () => void;
  onCheckUpdate: () => void;
  onSelectEnvironment: (id: string) => void;
  onManageEnvironments: () => void;
  onOpenPalette: () => void;
  onOpenWorkspaceFile: () => void;
  onNewWorkspace: () => void;
  onSwitchWorkspace: (file: string) => void;
};

/**
 * Always-visible update control in the title bar (beside the environment switcher).
 * Idle → "Check for updates"; while checking/downloading → progress; when a version is ready →
 * "Update available" / "Restart to update" (opens the update dialog).
 */
function UpdateButton({
  status,
  onCheck,
  onOpen
}: {
  status: UpdateStatus | null;
  onCheck: () => void;
  onOpen: () => void;
}) {
  const state = status?.state;
  if (state === "checking") {
    return (
      <button className="update-chip checking no-drag" disabled title="Checking for updates…">
        <Loader2 size={13} className="spin" />
        <span>Checking…</span>
      </button>
    );
  }
  if (state === "available") {
    return (
      <button className="update-chip available no-drag" onClick={onOpen} title="A new version is available">
        <Sparkles size={13} />
        <span>Update available</span>
      </button>
    );
  }
  if (state === "downloading") {
    return (
      <button className="update-chip downloading no-drag" onClick={onOpen} title="Downloading update">
        <Loader2 size={13} className="spin" />
        <span>{status?.percent ?? 0}%</span>
      </button>
    );
  }
  if (state === "downloaded") {
    return (
      <button
        className="update-chip ready no-drag"
        onClick={onOpen}
        title="Update downloaded — restart to install"
      >
        <Download size={13} />
        <span>Restart to update</span>
      </button>
    );
  }
  // null / "none" / "error" → manual check affordance
  return (
    <button className="update-chip check no-drag" onClick={onCheck} title="Check for updates">
      <RefreshCw size={13} />
      <span>Check for updates</span>
    </button>
  );
}

/** Always-visible active-environment dropdown in the title bar (top-right). */
function EnvSwitcher({
  environments,
  activeEnvironmentId,
  onSelect,
  onManage
}: {
  environments: EnvOption[];
  activeEnvironmentId: string;
  onSelect: (id: string) => void;
  onManage: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const active = environments.find((env) => env.id === activeEnvironmentId);

  return (
    <div className="env-switch-wrap no-drag" ref={ref}>
      <button className="env-switch" title="Active environment" onClick={() => setOpen((value) => !value)}>
        <Layers size={13} />
        <span className="env-switch-label">{active ? active.name : "No Environment"}</span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="menu env-switch-menu">
          <div className="menu-caption">Environment</div>
          <button
            onClick={() => {
              setOpen(false);
              onSelect("");
            }}
          >
            {activeEnvironmentId ? <span className="menu-indent" /> : <Check size={13} />}
            <span className="menu-grow">No Environment</span>
          </button>
          {environments.map((env) => (
            <button
              key={env.id}
              onClick={() => {
                setOpen(false);
                onSelect(env.id);
              }}
            >
              {env.id === activeEnvironmentId ? <Check size={13} /> : <span className="menu-indent" />}
              <span className="menu-grow">{env.name}</span>
            </button>
          ))}
          {!environments.length && <div className="menu-caption">No environments yet</div>}
          <div className="menu-sep" />
          <button
            onClick={() => {
              setOpen(false);
              onManage();
            }}
          >
            <Settings size={13} />
            Manage variables &amp; environments…
          </button>
        </div>
      )}
    </div>
  );
}

export function workspaceLabel(file: string): string {
  const parts = file.split(/[\\/]/).filter(Boolean);
  const name = parts[parts.length - 1] || "Workspace";
  if (name.toLowerCase() === "workspace.json") return parts[parts.length - 2] || "Workspace";
  return name.replace(/\.json$/i, "");
}

export function TitleBar({
  workspaceFile,
  defaultFile,
  recent,
  environments,
  activeEnvironmentId,
  update,
  onOpenUpdate,
  onCheckUpdate,
  onSelectEnvironment,
  onManageEnvironments,
  onOpenPalette,
  onOpenWorkspaceFile,
  onNewWorkspace,
  onSwitchWorkspace
}: Props) {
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
          <button
            className="workspace-pill"
            title={workspaceFile}
            onClick={() => setMenuOpen((value) => !value)}
          >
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
      <UpdateButton status={update} onCheck={onCheckUpdate} onOpen={onOpenUpdate} />
      <EnvSwitcher
        environments={environments}
        activeEnvironmentId={activeEnvironmentId}
        onSelect={onSelectEnvironment}
        onManage={onManageEnvironments}
      />
    </header>
  );
}
