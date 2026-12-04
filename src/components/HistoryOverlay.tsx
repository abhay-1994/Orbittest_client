import React, { useMemo, useState } from "react";
import { Search, Trash2, X } from "lucide-react";
import type { HistoryItem } from "../vite-env";
import { formatBytes, formatStamp, methodClass, methodShort, statusClass } from "../lib/model";

type Props = {
  history: HistoryItem[];
  onPick: (item: HistoryItem) => void;
  onClear: () => void;
  onClose: () => void;
};

export function HistoryOverlay({ history, onPick, onClear, onClose }: Props) {
  const [filter, setFilter] = useState("");

  const items = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return history;
    return history.filter(
      (item) =>
        item.requestName.toLowerCase().includes(needle) ||
        item.url.toLowerCase().includes(needle) ||
        String(item.status).includes(needle)
    );
  }, [history, filter]);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="modal history-modal">
        <header>
          <strong>Flight Recorder — {history.length} recorded request(s)</strong>
          <div className="modal-head-actions">
            <button className="icon-btn danger" onClick={onClear} title="Clear all history">
              <Trash2 size={14} />
            </button>
            <button className="icon-btn" onClick={onClose} title="Close">
              <X size={16} />
            </button>
          </div>
        </header>
        <label className="sidebar-search history-search">
          <Search size={13} />
          <input
            autoFocus
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter by name, URL, or status…"
          />
        </label>
        <div className="history-list">
          {items.map((item) => (
            <button key={item.id} className="history-row" onClick={() => onPick(item)} title={item.url}>
              <span className={`method-badge ${methodClass(item.method)}`}>{methodShort(item.method)}</span>
              <span className="history-name">{item.requestName}</span>
              <span className="history-url">{item.url}</span>
              <span className={`recorder-status ${statusClass(item.status)}`}>{item.status || "ERR"}</span>
              <span className="recorder-ms">{item.durationMs} ms</span>
              <span className="recorder-ms">{formatBytes(item.sizeBytes)}</span>
              <span className="history-stamp">{formatStamp(item.createdAt)}</span>
            </button>
          ))}
          {!items.length && <p className="muted pad">Nothing here yet.</p>}
        </div>
      </div>
    </div>
  );
}
