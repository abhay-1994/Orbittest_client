import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Terminal, Trash2, X } from "lucide-react";
import { methodClass, methodShort, statusClass } from "../lib/model";
import type { ConsoleEntry } from "../lib/console-log";

type Filter = "all" | "request" | "script" | "error";

type Props = {
  entries: ConsoleEntry[];
  onClear: () => void;
  onClose: () => void;
};

const time = (ts: number) =>
  new Date(ts).toLocaleTimeString([], { hour12: false }) + "." + String(ts % 1000).padStart(3, "0");

function headerRows(headers?: Record<string, string>) {
  const keys = Object.keys(headers || {});
  if (!keys.length) return <div className="con-empty-line">— none —</div>;
  return (
    <table className="con-headers">
      <tbody>
        {keys.map((k) => (
          <tr key={k}>
            <td>{k}</td>
            <td>{headers![k]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function pretty(body?: string | null) {
  if (body == null || body === "") return "";
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function RequestRow({ entry }: { entry: ConsoleEntry }) {
  const [open, setOpen] = useState(false);
  const failed = entry.error || entry.ok === false;
  return (
    <div className={`con-row ${failed ? "err" : ""}`}>
      <button className="con-row-head" onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span className="con-time">{time(entry.ts)}</span>
        <span className={`method-badge ${methodClass(entry.method || "")}`}>
          {methodShort(entry.method || "")}
        </span>
        {entry.iteration != null && <span className="con-iter">#{entry.iteration}</span>}
        {entry.error ? (
          <span className="con-status err">ERR</span>
        ) : (
          <span className={`con-status ${statusClass(entry.status || 0)}`}>{entry.status}</span>
        )}
        <span className="con-url">{entry.url}</span>
        <span className="con-meta">
          {entry.durationMs != null ? `${entry.durationMs} ms` : ""}
          {entry.sizeBytes != null ? ` · ${entry.sizeBytes} B` : ""}
        </span>
      </button>
      {open && (
        <div className="con-detail">
          {entry.error && <div className="con-error-line">{entry.error}</div>}
          <div className="con-sec">Request headers</div>
          {headerRows(entry.reqHeaders)}
          {entry.reqBody ? (
            <>
              <div className="con-sec">Request body</div>
              <pre className="con-body">{pretty(entry.reqBody)}</pre>
            </>
          ) : null}
          <div className="con-sec">Response headers</div>
          {headerRows(entry.resHeaders)}
          {entry.resBody ? (
            <>
              <div className="con-sec">Response body</div>
              <pre className="con-body">{pretty(entry.resBody)}</pre>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

function ScriptRow({ entry }: { entry: ConsoleEntry }) {
  return (
    <div className="con-row script">
      <div className="con-row-head static">
        <Terminal size={12} />
        <span className="con-time">{time(entry.ts)}</span>
        <span className="con-script-tag">{entry.source === "pre" ? "pre-request" : "test"}</span>
        {entry.iteration != null && <span className="con-iter">#{entry.iteration}</span>}
        <span className="con-url muted">{entry.requestName}</span>
      </div>
      <div className="con-detail">
        {(entry.lines || []).map((line, i) => (
          <pre
            key={i}
            className={`con-log-line ${line.startsWith("[error]") ? "err" : line.startsWith("[warn]") ? "warn" : ""}`}
          >
            {line}
          </pre>
        ))}
      </div>
    </div>
  );
}

function SimpleRow({ entry }: { entry: ConsoleEntry }) {
  return (
    <div className={`con-row ${entry.kind === "error" ? "err" : ""}`}>
      <div className="con-row-head static">
        <span className="con-time">{time(entry.ts)}</span>
        <span className={`con-tag ${entry.kind}`}>{entry.kind}</span>
        <span className="con-url">{entry.message}</span>
      </div>
    </div>
  );
}

export function ConsolePanel({ entries, onClear, onClose }: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (filter === "request" && e.kind !== "request") return false;
      if (filter === "script" && e.kind !== "script") return false;
      if (filter === "error" && !(e.kind === "error" || e.error || e.ok === false)) return false;
      if (!q) return true;
      return `${e.url || ""} ${e.message || ""} ${e.requestName || ""} ${(e.lines || []).join(" ")}`
        .toLowerCase()
        .includes(q);
    });
  }, [entries, filter, query]);

  // Keep the newest entry in view as logs stream in.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [filtered.length]);

  const FILTERS: Filter[] = ["all", "request", "script", "error"];

  return (
    <div className="console-panel">
      <header className="console-head">
        <Terminal size={14} />
        <strong>Console</strong>
        <div className="console-filters">
          {FILTERS.map((f) => (
            <button
              key={f}
              className={`console-filter ${filter === f ? "active" : ""}`}
              onClick={() => setFilter(f)}
            >
              {f}
            </button>
          ))}
        </div>
        <input
          className="console-search"
          placeholder="Filter…"
          value={query}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="console-count">{filtered.length}</span>
        <button className="icon-btn" onClick={onClear} title="Clear console">
          <Trash2 size={14} />
        </button>
        <button className="icon-btn" onClick={onClose} title="Close console">
          <X size={15} />
        </button>
      </header>
      <div className="console-body" ref={scrollRef}>
        {filtered.length === 0 ? (
          <div className="console-empty">
            <Terminal size={22} />
            <span>
              No log entries yet. Send a request or run a collection — requests, responses, and your script{" "}
              <code>console.log</code> output appear here.
            </span>
          </div>
        ) : (
          filtered.map((entry) =>
            entry.kind === "request" ? (
              <RequestRow key={entry.id} entry={entry} />
            ) : entry.kind === "script" ? (
              <ScriptRow key={entry.id} entry={entry} />
            ) : (
              <SimpleRow key={entry.id} entry={entry} />
            )
          )
        )}
      </div>
    </div>
  );
}
