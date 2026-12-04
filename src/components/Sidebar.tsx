import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownAZ,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Cloud,
  ExternalLink,
  FilePlus2,
  FolderClosed,
  FolderOpen,
  GitBranch,
  Globe,
  Link2,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Satellite,
  Search,
  Trash2
} from "lucide-react";
import type { ApiRequest, Collection, GhostLatencyMode, GhostState, Workspace } from "../vite-env";
import { methodClass, methodShort } from "../lib/model";
import type { MoveTarget } from "../lib/move-request";

type Props = {
  workspace: Workspace;
  selectedRequestId: string;
  filter: string;
  ghost: GhostState;
  ghostBusy: boolean;
  ghostLatency: GhostLatencyMode;
  onSetGhostLatency: (mode: GhostLatencyMode) => void;
  onFilter: (value: string) => void;
  onSelectRequest: (collectionId: string, request: ApiRequest) => void;
  onAddRequest: (collectionId: string) => void;
  onAddCollection: () => void;
  onOpenCollectionFile: () => void;
  onImportFrom: (kind: "url" | "github" | "git") => void;
  onRenameCollection: (collectionId: string, name: string) => void;
  onDeleteCollection: (collection: Collection) => void;
  onDuplicateCollection: (collection: Collection) => void;
  onExportCollection: (collectionId: string) => void;
  onSortCollection: (collectionId: string) => void;
  onRenameRequest: (collectionId: string, requestId: string, name: string) => void;
  onDuplicateRequest: (collectionId: string, request: ApiRequest) => void;
  onDeleteRequest: (collectionId: string, request: ApiRequest) => void;
  onMoveRequest: (sourceCollectionId: string, requestId: string, target: MoveTarget) => void;
  onRunCollection: (collectionId: string, folder?: string) => void;
  onToggleGhost: () => void;
  onOpenGhostDashboard: () => void;
};

type Renaming = { id: string; kind: "collection" | "request"; collectionId: string };

type FolderGroup = { name: string; requests: ApiRequest[] };

/** The request being dragged; `folder` is its current (normalized) folder for no-op checks. */
type DragSource = { collectionId: string; requestId: string; folder: string };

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
  const [menu, setMenu] = useState<{ collectionId: string; requestId?: string; x: number; y: number } | null>(
    null
  );
  const [addMenu, setAddMenu] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const [dragSource, setDragSource] = useState<DragSource | null>(null);
  const [dropTarget, setDropTarget] = useState<MoveTarget | null>(null);
  // Pending "hovered a collapsed collection long enough → expand it" timer, one at a time.
  const expandTimer = useRef<{ collectionId: string; timer: number } | null>(null);

  useEffect(() => {
    if (!addMenu) return;
    const close = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) setAddMenu(false);
    };
    const onEsc = (e: KeyboardEvent) => e.key === "Escape" && setAddMenu(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onEsc);
    };
  }, [addMenu]);
  // When the inline editor was opened — used to ignore a focus-steal blur on slow re-renders.
  const renameOpenedAt = useRef(0);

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

  // ---------- drag & drop (move a request between collections / folders) ----------

  const sameTarget = (a: MoveTarget | null, b: MoveTarget) =>
    a !== null && a.collectionId === b.collectionId && (a.folder || "") === (b.folder || "");

  /** True when dropping here would be a no-op (the request already lives exactly there). */
  const isSourceSpot = (target: MoveTarget) =>
    dragSource !== null &&
    dragSource.collectionId === target.collectionId &&
    dragSource.folder === (target.folder || "");

  function cancelExpand() {
    if (expandTimer.current) {
      window.clearTimeout(expandTimer.current.timer);
      expandTimer.current = null;
    }
  }

  /** Hovering a collapsed collection for a beat springs it open so you can drop into its folders. */
  function scheduleExpand(collectionId: string, isOpen: boolean) {
    if (isOpen) {
      if (expandTimer.current?.collectionId === collectionId) cancelExpand();
      return;
    }
    if (expandTimer.current?.collectionId === collectionId) return;
    cancelExpand();
    expandTimer.current = {
      collectionId,
      timer: window.setTimeout(() => {
        setCollapsed((prev) => ({ ...prev, [collectionId]: false }));
        expandTimer.current = null;
      }, 500)
    };
  }

  function endDrag() {
    setDragSource(null);
    setDropTarget(null);
    cancelExpand();
  }

  /** Drop-zone handlers for one target spot. Attached to collection, folder, and request rows. */
  function dropZone(
    target: MoveTarget
  ): Pick<React.HTMLAttributes<HTMLDivElement>, "onDragOver" | "onDrop" | "onDragLeave"> {
    return {
      onDragOver: (event) => {
        if (!dragSource) return; // only request drags, not e.g. files from the OS
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = isSourceSpot(target) ? "none" : "move";
        setDropTarget((prev) => (sameTarget(prev, target) ? prev : target));
      },
      onDrop: (event) => {
        if (!dragSource) return;
        event.preventDefault();
        event.stopPropagation();
        if (!isSourceSpot(target)) props.onMoveRequest(dragSource.collectionId, dragSource.requestId, target);
        endDrag();
      },
      onDragLeave: (event) => {
        // Ignore leave events caused by entering one of our own children.
        const into = event.relatedTarget as Node | null;
        if (into && event.currentTarget.contains(into)) return;
        setDropTarget((prev) => (sameTarget(prev, target) ? null : prev));
      }
    };
  }

  const dropClass = (target: MoveTarget) =>
    sameTarget(dropTarget, target) && !isSourceSpot(target) ? " drop-target" : "";

  function startRename(kind: Renaming["kind"], collectionId: string, id: string, currentName: string) {
    renameOpenedAt.current = Date.now();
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
        onBlur={(event) => {
          // A re-render from the click that opened this editor (collection toggle / request
          // open) can momentarily pull focus away. Within that window, re-grab focus instead
          // of committing and closing — otherwise the editor vanishes before you can type.
          if (Date.now() - renameOpenedAt.current < 300) {
            event.target.focus();
            return;
          }
          commitRename();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") commitRename();
          if (event.key === "Escape") setRenaming(null);
        }}
      />
    );
  }

  function requestRow(collectionId: string, request: ApiRequest, indent: boolean) {
    const isRenaming = renaming?.kind === "request" && renaming.id === request.id;
    const homeFolder = (request.folder || "").trim();
    return (
      <div
        key={request.id}
        className={`tree-request ${indent ? "indent" : ""} ${request.id === props.selectedRequestId ? "active" : ""}${
          dragSource?.requestId === request.id ? " dragging" : ""
        }`}
        draggable={!isRenaming}
        onDragStart={(event) => {
          // Chromium needs data set for the drag to start; the real payload is React state.
          event.dataTransfer.setData("text/plain", request.name || "request");
          event.dataTransfer.effectAllowed = "move";
          setDragSource({ collectionId, requestId: request.id, folder: homeFolder });
        }}
        onDragEnd={endDrag}
        // Dropping onto a request lands the drag next to it (same collection + folder).
        {...dropZone({ collectionId, folder: homeFolder || undefined })}
        onClick={() => !isRenaming && props.onSelectRequest(collectionId, request)}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setMenu({ collectionId, requestId: request.id, x: event.clientX, y: event.clientY });
        }}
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
        <div className="sidebar-head-actions" ref={addMenuRef}>
          <button className="icon-btn" onClick={() => setAddMenu((v) => !v)} title="Add collection">
            <Plus size={15} />
          </button>
          {addMenu && (
            <div className="add-menu" role="menu">
              <button
                onClick={() => {
                  setAddMenu(false);
                  props.onAddCollection();
                }}
              >
                <FilePlus2 size={14} /> New collection
              </button>
              <button
                onClick={() => {
                  setAddMenu(false);
                  props.onOpenCollectionFile();
                }}
              >
                <FolderOpen size={14} /> Open from file…
              </button>
              <div className="add-menu-sep">Import from</div>
              <button
                onClick={() => {
                  setAddMenu(false);
                  props.onImportFrom("url");
                }}
              >
                <Link2 size={14} /> URL
              </button>
              <button
                onClick={() => {
                  setAddMenu(false);
                  props.onImportFrom("github");
                }}
              >
                <Cloud size={14} /> GitHub
              </button>
              <button
                onClick={() => {
                  setAddMenu(false);
                  props.onImportFrom("git");
                }}
              >
                <GitBranch size={14} /> Git repository
              </button>
            </div>
          )}
        </div>
      </div>

      <label className="sidebar-search">
        <Search size={13} />
        <input
          value={filter}
          onChange={(event) => props.onFilter(event.target.value)}
          placeholder="Search collections..."
          spellCheck={false}
        />
      </label>

      <div className="sidebar-tree">
        {visibleCollections.map((collection) => {
          const open = !collapsed[collection.id] || Boolean(query);
          const { folders, loose } = groupByFolder(collection.requests);
          // Anything dropped on the collection block itself (header, empty space) lands at its
          // root; folder/request rows inside stop propagation and claim the drop first.
          const rootZone = dropZone({ collectionId: collection.id });
          return (
            <div
              key={collection.id}
              className="tree-collection"
              {...rootZone}
              onDragOver={(event) => {
                rootZone.onDragOver?.(event);
                if (dragSource) scheduleExpand(collection.id, open);
              }}
            >
              <div
                className={`tree-collection-row${dropClass({ collectionId: collection.id })}`}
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
                        <div
                          className={`tree-folder-row${dropClass({ collectionId: collection.id, folder: group.name })}`}
                          {...dropZone({ collectionId: collection.id, folder: group.name })}
                          onClick={() => toggle(folderKey)}
                        >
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
                        {folderOpen &&
                          group.requests.map((request) => requestRow(collection.id, request, true))}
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
        <div className="ghost-latency" role="group" aria-label="Latency simulation">
          <span className="ghost-latency-lbl">Latency</span>
          {(
            [
              ["off", "Instant", "Respond instantly (0 ms)"],
              ["real", "Realistic", "Replay each request's recorded response time"],
              ["slow", "Slow", "Recorded time + 2s — exercise loading & timeout states"]
            ] as [GhostLatencyMode, string, string][]
          ).map(([mode, label, tip]) => (
            <button
              key={mode}
              className={`ghost-lat-btn ${props.ghostLatency === mode ? "on" : ""}`}
              disabled={props.ghostBusy}
              title={tip}
              onClick={() => props.onSetGhostLatency(mode)}
            >
              {label}
            </button>
          ))}
        </div>
        {ghost.running ? (
          <>
            <div className="ghost-url" title="Base URL — point your app or scripts here">
              <Globe size={12} />
              <span className="ghost-url-text">{ghost.url}</span>
              <button
                className="ghost-copy"
                title="Copy base URL"
                onClick={() => ghost.url && void navigator.clipboard.writeText(ghost.url)}
              >
                <Copy size={11} />
              </button>
            </div>
            <div className="ghost-meta">
              {ghost.routes?.length || 0} endpoints · {ghost.responsesServed || 0} responses served
            </div>
            <button className="ghost-dashboard" onClick={props.onOpenGhostDashboard}>
              Open Dashboard & Docs
              <ExternalLink size={12} />
            </button>
          </>
        ) : (
          <div className="ghost-meta">
            Off — serves your recorded responses as a live local mock API. Send a request first, then flip
            this on.
          </div>
        )}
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
          // Keep the menu inside the viewport: clamp left, and flip/shift up when it would
          // overflow the bottom (so the Delete item at the end is always reachable).
          const estHeight = (menu.requestId ? 4 : 7) * 32 + 2 * 9 + 12;
          const style = {
            left: Math.min(menu.x, window.innerWidth - 210),
            top: Math.max(8, Math.min(menu.y, window.innerHeight - estHeight - 8))
          };
          if (menu.requestId) {
            const req = col.requests.find((r) => r.id === menu.requestId);
            if (!req) return null;
            return (
              <div className="ctx-menu" style={style} onClick={(event) => event.stopPropagation()}>
                <button className="ctx-item" onClick={act(() => props.onSelectRequest(col.id, req))}>
                  <Play size={13} /> Open
                </button>
                <div className="ctx-sep" />
                <button
                  className="ctx-item"
                  onClick={act(() => startRename("request", col.id, req.id, req.name))}
                >
                  <Pencil size={13} /> Rename
                </button>
                <button className="ctx-item" onClick={act(() => props.onDuplicateRequest(col.id, req))}>
                  <Copy size={13} /> Duplicate
                </button>
                <div className="ctx-sep" />
                <button className="ctx-item danger" onClick={act(() => props.onDeleteRequest(col.id, req))}>
                  <Trash2 size={13} /> Delete
                </button>
              </div>
            );
          }
          return (
            <div className="ctx-menu" style={style} onClick={(event) => event.stopPropagation()}>
              <button className="ctx-item" onClick={act(() => props.onRunCollection(col.id))}>
                <Play size={13} /> Run
              </button>
              <button className="ctx-item" onClick={act(() => props.onAddRequest(col.id))}>
                <Plus size={13} /> Add request
              </button>
              <div className="ctx-sep" />
              <button
                className="ctx-item"
                onClick={act(() => startRename("collection", col.id, col.id, col.name))}
              >
                <Pencil size={13} /> Rename
              </button>
              <button className="ctx-item" onClick={act(() => props.onDuplicateCollection(col))}>
                <Copy size={13} /> Duplicate
              </button>
              <button className="ctx-item" onClick={act(() => props.onExportCollection(col.id))}>
                <Download size={13} /> Export collection…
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
