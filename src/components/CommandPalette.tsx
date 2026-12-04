import React, { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Search } from "lucide-react";
import type { ApiRequest, Workspace } from "../vite-env";
import { methodClass, methodShort } from "../lib/model";

type Entry = { collectionId: string; collectionName: string; request: ApiRequest };

type Props = {
  workspace: Workspace;
  onPick: (collectionId: string, request: ApiRequest) => void;
  onClose: () => void;
};

export function CommandPalette({ workspace, onPick, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const entries = useMemo<Entry[]>(() => {
    const all: Entry[] = workspace.collections.flatMap((collection) =>
      collection.requests.map((request) => ({
        collectionId: collection.id,
        collectionName: collection.name,
        request
      }))
    );
    const needle = query.trim().toLowerCase();
    if (!needle) return all.slice(0, 12);
    return all
      .filter(
        (entry) =>
          entry.request.name.toLowerCase().includes(needle) ||
          entry.request.url.toLowerCase().includes(needle) ||
          (entry.request.folder || "").toLowerCase().includes(needle) ||
          entry.collectionName.toLowerCase().includes(needle)
      )
      .slice(0, 12);
  }, [workspace, query]);

  useEffect(() => setCursor(0), [query]);

  useEffect(() => {
    listRef.current?.children[cursor]?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setCursor((value) => Math.min(value + 1, entries.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setCursor((value) => Math.max(value - 1, 0));
    } else if (event.key === "Enter" && entries[cursor]) {
      onPick(entries[cursor].collectionId, entries[cursor].request);
    } else if (event.key === "Escape") {
      onClose();
    }
  }

  return (
    <div
      className="modal-backdrop palette-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="palette">
        <label className="palette-input">
          <Search size={15} />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Jump to a request by name, URL, or folder…"
            spellCheck={false}
          />
          <kbd>esc</kbd>
        </label>
        <div className="palette-list" ref={listRef}>
          {entries.map((entry, index) => (
            <button
              key={entry.request.id}
              className={`palette-row ${index === cursor ? "active" : ""}`}
              onMouseEnter={() => setCursor(index)}
              onClick={() => onPick(entry.collectionId, entry.request)}
            >
              <span className={`method-badge ${methodClass(entry.request.method)}`}>
                {methodShort(entry.request.method)}
              </span>
              <span className="palette-name">{entry.request.name || "Untitled"}</span>
              <span className="palette-path">
                {entry.collectionName}
                {entry.request.folder ? ` / ${entry.request.folder}` : ""}
              </span>
              {index === cursor && <CornerDownLeft size={13} className="palette-enter" />}
            </button>
          ))}
          {!entries.length && <div className="palette-empty">No requests match “{query}”.</div>}
        </div>
      </div>
    </div>
  );
}
