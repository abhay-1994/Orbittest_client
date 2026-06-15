import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowDownAZ,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FolderClosed,
  FolderOpen,
  Globe,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Satellite,
  Search,
  Trash2
} from "lucide-react";
import type { ApiRequest, Collection, GhostState, Workspace } from "../vite-env";
import { methodClass, methodShort } from "../lib/model";

type Props = {
  workspace: Workspace;
  selectedRequestId: string;
  filter: string;
  ghost: GhostState;
  ghostBusy: boolean;
  onFilter: (value: string) => void;
  onSelectRequest: (collectionId: string, request: ApiRequest) => void;
  onAddRequest: (collectionId: string) => void;
  onAddCollection: () => void;
  onRenameCollection: (collectionId: string, name: string) => void;
  onDeleteCollection: (collection: Collection) => void;
  onDuplicateCollection: (collection: Collection) => void;
  onSortCollection: (collectionId: string) => void;
  onRenameRequest: (collectionId: string, requestId: string, name: string) => void;
  onDuplicateRequest: (collectionId: string, request: ApiRequest) => void;
  onDeleteRequest: (collectionId: string, request: ApiRequest) => void;
  onRunCollection: (collectionId: string, folder?: string) => void;
  onToggleGhost: () => void;
  onOpenGhostDashboard: () => void;
};

type Renaming = { id: string; kind: "collection" | "request"; collectionId: string };

type FolderGroup = { name: string; requests: ApiRequest[] };

function groupByFolder(requests: ApiRequest[]): { folders: FolderGroup[]; loose: ApiRequest[] } {
  const folders = new Map<string, ApiRequest[]>();
  const loose: ApiRequest[] = [];
  for (const request of requests) {
    const folder = (request.folder || "").trim();
    if (!folder) {
      loose.push(request);
      continue;
    }
    if (!folders.has(folder)) folders.set(folder, []);
    folders.get(folder)!.push(request);
  }
  return { folders: [...folders.entries()].map(([name, items]) => ({ name, requests: items })), loose };
}

export function Sidebar(props: Props) {
  const { workspace, filter, ghost } = props;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState<Renaming | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [menu, setMenu] = useState<{ collectionId: string; x: number; y: number } | null>(null);

  // Close the context menu on any outside click, another context-menu, or Escape.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const query = filter.trim().toLowerCase();

  const visibleCollections = useMemo(() => {
    if (!query) return workspace.collections;
    return workspace.collections
      .map((collection) => ({
        ...collection,
        requests: collection.requests.filter(
          (request) =>
            request.name.toLowerCase().includes(query) ||
            request.url.toLowerCase().includes(query) ||
            (request.folder || "").toLowerCase().includes(query)
        )
      }))
      .filter((collection) => collection.requests.length || collection.name.toLowerCase().includes(query));
  }, [workspace.collections, query]);

  const toggle = (key: string) => setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));

  function startRename(kind: Renaming["kind"], collectionId: string, id: string, currentName: string) {
    setRenaming({ id, kind, collectionId });
    setRenameValue(currentName);
  }

  function commitRename() {
    if (!renaming) return;
    const value = renameValue.trim();
    if (value) {
      if (renaming.kind === "collection") props.onRenameCollection(renaming.id, value);
      else props.onRenameRequest(renaming.collectionId, renaming.id, value);
    }
    setRenaming(null);
  }

  function renameInput(placeholder: string) {
    return (
      <input
        autoFocus
        className="rename-input"
        value={renameValue}
        placeholder={placeholder}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onChange={(event) => setRenameValue(event.target.value)}
        onBlur={commitRename}
        onKeyDown={(event) => {
          if (event.key === "Enter") commitRename();
          if (event.key === "Escape") setRenaming(null);
        }}
      />
    );
  }

  function requestRow(collectionId: string, request: ApiRequest, indent: boolean) {
    const isRenaming = renaming?.kind === "request" && renaming.id === request.id;
    return (
      <div
        key={request.id}
        className={`tree-request ${indent ? "indent" : ""} ${request.id === props.selectedRequestId ? "active" : ""}`}
        onClick={() => !isRenaming && props.onSelectRequest(collectionId, request)}
      >
        <span className={`method-badge ${methodClass(request.method)}`}>{methodShort(request.method)}</span>
        {isRenaming ? (
          renameInput("Request name")
        ) : (
          <span
            className="tree-request-name"
            title="Double-click to rename"
            onDoubleClick={(event) => {
              event.stopPropagation();
              startRename("request", collectionId, request.id, request.name);
            }}
          >
            {request.name || "Untitled"}
          </span>
        )}
        {!isRenaming && (
          <span className="tree-actions">
            <button
              className="icon-btn"
              title="Rename request"
              onClick={(event) => {
                event.stopPropagation();
                startRename("request", collectionId, request.id, request.name);
              }}
            >
              <Pencil size={12} />
            </button>
            <button
              className="icon-btn"
              title="Duplicate request"
              onClick={(event) => {
                event.stopPropagation();
                props.onDuplicateRequest(collectionId, request);
              }}
            >
              <Copy size={12} />
            </button>
            <button
              className="icon-btn danger"
              title="Delete request"
              onClick={(event) => {
                event.stopPropagation();
                props.onDeleteRequest(collectionId, request);
              }}
            >
              <Trash2 size={12} />
            </button>
          </span>
        )}
      </div>
    );
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <span>Collections</span>
        <div className="sidebar-head-actions">
          <button className="icon-btn" onClick={props.onAddCollection} title="New collection">
            <Plus size={15} />
          </button>
        </div>
      </div>

      <label className="sidebar-search">
        <Search size={13} />
        <input value={filter} onChange={(event) => props.onFilter(event.target.value)} placeholder="Search collections..." spellCheck={false} />
      </label>

      <div className="sidebar-tree">
        {visibleCollections.map((collection) => {
          const open = !collapsed[collection.id] || Boolean(query);
          const { folders, loose } = groupByFolder(collection.requests);
          return (
            <div key={collection.id} className="tree-collection">
              <div
                className="tree-collection-row"
                onClick={() => toggle(collection.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setMenu({ collectionId: collection.id, x: event.clientX, y: event.clientY });
                }}
              >
                {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <Satellite size={14} className="tree-collection-icon" />
                {renaming?.kind === "collection" && renaming.id === collection.id ? (
                  renameInput("Collection name")
                ) : (
                  <span
                    className="tree-collection-name"
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      startRename("collection", collection.id, collection.id, collection.name);
                    }}
                    title="Double-click to rename"
                  >
                    {collection.name}
                  </span>
                )}
                <span className="tree-count">{collection.requests.length} requests</span>
                <span className="tree-actions">
                  <button
                    className="icon-btn"
                    title="Add request"
                    onClick={(event) => {
                      event.stopPropagation();
                      props.onAddRequest(collection.id);
                    }}
                  >
                    <Plus size={13} />
                  </button>
                  <button
                    className="icon-btn"
                    title="More actions"
                    onClick={(event) => {
                      event.stopPropagation();
                      const r = (event.currentTarget as HTMLElement).getBoundingClientRect();
                      setMenu({ collectionId: collection.id, x: r.right, y: r.bottom + 4 });
                    }}
                  >
                    <MoreHorizontal size={14} />
                  </button>
                </span>
              </div>
              {open && (
                <div className="tree-children">
                  {folders.map((group) => {
                    const folderKey = `${collection.id}/${group.name}`;
                    const folderOpen = !collapsed[folderKey] || Boolean(query);
                    return (
                      <div key={folderKey}>
                        <div className="tree-folder-row" onClick={() => toggle(folderKey)}>
                          {folderOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          {folderOpen ? <FolderOpen size={13} /> : <FolderClosed size={13} />}
                          <span className="tree-folder-name">{group.name}</span>
                          <span className="tree-actions">
                            <button
                              className="icon-btn"
                              title="Run folder"
                              onClick={(event) => {
                                event.stopPropagation();
                                props.onRunCollection(collection.id, group.name);
                              }}
                            >
                              <Play size={11} />
                            </button>
                          </span>
                        </div>
                        {folderOpen && group.requests.map((request) => requestRow(collection.id, request, true))}
                      </div>
                    );
                  })}
                  {loose.map((request) => requestRow(collection.id, request, false))}
                  {!collection.requests.length && <div className="tree-empty">Empty — add a request</div>}
                </div>
              )}
            </div>
          );
        })}
        {!visibleCollections.length && <div className="tree-empty">No matches for “{filter}”.</div>}
      </div>

      <div className={`ghost-card ${ghost.running ? "live" : ""}`}>
        <div className="ghost-card-head">
          <span>Ghost Mock Server</span>
          <button
            className={`switch ${ghost.running ? "on" : ""}`}
            onClick={props.onToggleGhost}
            disabled={props.ghostBusy}
            title={ghost.running ? "Stop ghost server" : "Start ghost server from recorded responses"}
          >
            <span className="switch-knob" />
          </button>
        </div>
        {ghost.running ? (
          <>
            <div className="ghost-url">
              <Globe size={12} />
              {ghost.url}
            </div>
            <div className="ghost-meta">
              {ghost.routes?.length || 0} endpoints · {ghost.responsesServed || 0} responses
            </div>
            <button className="ghost-dashboard" onClick={props.onOpenGhostDashboard}>
              Open Dashboard
              <ExternalLink size={12} />
            </button>
          </>
        ) : (
          <div className="ghost-meta">Off — replays recorded responses as a local mock API.</div>
        )}
      </div>

      <div className="sidebar-foot" title={workspace.workspaceFile || workspace.workspacePath}>
        <span>Workspace</span>
        <small>{workspace.workspaceFile || workspace.workspacePath}</small>
      </div>

      {menu &&
        (() => {
          const col = workspace.collections.find((c) => c.id === menu.collectionId);
          if (!col) return null;
          const act = (fn: () => void) => (event: React.MouseEvent) => {
            event.stopPropagation();
            setMenu(null);
            fn();
          };
          return (
            <div
              className="ctx-menu"
              style={{ left: Math.min(menu.x, window.innerWidth - 210), top: menu.y }}
              onClick={(event) => event.stopPropagation()}
            >
              <button className="ctx-item" onClick={act(() => props.onRunCollection(col.id))}>
                <Play size={13} /> Run
              </button>
              <button className="ctx-item" onClick={act(() => props.onAddRequest(col.id))}>
                <Plus size={13} /> Add request
              </button>
              <div className="ctx-sep" />
              <button className="ctx-item" onClick={act(() => startRename("collection", col.id, col.id, col.name))}>
                <Pencil size={13} /> Rename
              </button>
              <button className="ctx-item" onClick={act(() => props.onDuplicateCollection(col))}>
                <Copy size={13} /> Duplicate
              </button>
              <button className="ctx-item" onClick={act(() => props.onSortCollection(col.id))}>
                <ArrowDownAZ size={13} /> Sort requests A–Z
              </button>
              <div className="ctx-sep" />
              <button className="ctx-item danger" onClick={act(() => props.onDeleteCollection(col))}>
                <Trash2 size={13} /> Delete
              </button>
            </div>
          );
        })()}
    </aside>
  );
}
