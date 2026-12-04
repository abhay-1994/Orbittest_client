import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, FileSpreadsheet, Play, X } from "lucide-react";
import { methodClass, methodShort } from "../lib/model";
import { parseDataset, type DatasetRow } from "../lib/dataset";
import type { RunConfig } from "../vite-env";

export type RunRequestItem = { id: string; name: string; method: string };

export type RunSetupResult = {
  rows: DatasetRow[];
  iterations: number;
  delayMs: number;
  stopOnFailure: boolean;
  keepVariables: boolean;
  saveResponses: boolean;
  requestIds: string[]; // enabled, in run order — what actually runs
  requestOrder: string[]; // every request id in display order — for persistence
  disabledRequestIds: string[];
  dataFilePath?: string;
  dataFileName?: string;
};

type Props = {
  title: string;
  requests: RunRequestItem[];
  initial?: RunConfig;
  onClose: () => void;
  onRun: (result: RunSetupResult) => void;
};

type Item = RunRequestItem & { enabled: boolean };

export function RunSetupModal({ title, requests, initial, onClose, onRun }: Props) {
  const [fileName, setFileName] = useState(initial?.dataFileName || "");
  const [filePath, setFilePath] = useState(initial?.dataFilePath || "");
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<DatasetRow[]>([]);
  const [dataError, setDataError] = useState("");
  const [iterations, setIterations] = useState(initial?.iterations || 1);
  const [delayMs, setDelayMs] = useState(initial?.delayMs || 0);
  const [stopOnFailure, setStopOnFailure] = useState(initial?.stopOnFailure || false);
  const [keepVariables, setKeepVariables] = useState(initial?.keepVariables ?? true);
  const [saveResponses, setSaveResponses] = useState(initial?.saveResponses ?? true);

  // Apply any saved order + disabled set to the current requests.
  const [items, setItems] = useState<Item[]>(() => {
    const order = initial?.requestOrder;
    const disabled = new Set(initial?.disabledRequestIds || []);
    const ordered = order
      ? [...requests].sort((a, b) => {
          const ia = order.indexOf(a.id);
          const ib = order.indexOf(b.id);
          return (ia < 0 ? Number.MAX_SAFE_INTEGER : ia) - (ib < 0 ? Number.MAX_SAFE_INTEGER : ib);
        })
      : requests;
    return ordered.map((r) => ({ ...r, enabled: !disabled.has(r.id) }));
  });

  const applyDataset = (content: string, name: string, path: string) => {
    const parsed = parseDataset(content, name);
    if (parsed.error) {
      setDataError(parsed.error);
      return;
    }
    setDataError("");
    setRows(parsed.rows);
    setColumns(parsed.columns);
    setFileName(name);
    setFilePath(path);
    setIterations(parsed.rows.length || 1);
  };

  useEffect(() => {
    if (!initial?.dataFilePath) return;
    void window.orbit.io.readDataFile(initial.dataFilePath).then((res) => {
      if (res.ok && res.content)
        applyDataset(res.content, initial.dataFileName || "data", initial.dataFilePath!);
      else setDataError("Previously-used data file could not be read — re-attach it.");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickFile = async () => {
    const res = await window.orbit.io.pickDataFile();
    if (res.ok && res.content != null) applyDataset(res.content, res.fileName || "data", res.path || "");
    else if (res.error) setDataError(res.error);
  };

  const clearData = () => {
    setRows([]);
    setColumns([]);
    setFileName("");
    setFilePath("");
    setDataError("");
    setIterations(1);
  };

  const toggle = (id: string) =>
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, enabled: !it.enabled } : it)));
  const setAll = (enabled: boolean) => setItems((prev) => prev.map((it) => ({ ...it, enabled })));
  const move = (index: number, dir: -1 | 1) =>
    setItems((prev) => {
      const next = [...prev];
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const hasData = rows.length > 0;
  const effectiveIterations = hasData
    ? Math.min(Math.max(1, iterations), rows.length)
    : Math.max(1, iterations);
  const selectedIds = items.filter((it) => it.enabled).map((it) => it.id);

  const run = () => {
    onRun({
      rows: hasData ? rows.slice(0, effectiveIterations) : [],
      iterations: effectiveIterations,
      delayMs: Math.max(0, delayMs),
      stopOnFailure,
      keepVariables,
      saveResponses,
      requestIds: selectedIds,
      requestOrder: items.map((it) => it.id),
      disabledRequestIds: items.filter((it) => !it.enabled).map((it) => it.id),
      dataFilePath: filePath || undefined,
      dataFileName: fileName || undefined
    });
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal runsetup-modal">
        <header>
          <strong>
            <Play size={15} /> Run setup · {title}
          </strong>
          <button className="icon-btn" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </header>

        <div className="runsetup-body">
          <p className="runsetup-meta">
            {selectedIds.length}/{items.length} request{items.length === 1 ? "" : "s"} ·{" "}
            <strong>{effectiveIterations}</strong> iteration{effectiveIterations === 1 ? "" : "s"}
            {selectedIds.length ? ` · ${selectedIds.length * effectiveIterations} sends` : ""}
          </p>

          {/* Run order + selection */}
          <section className="runsetup-section">
            <div className="runsetup-label-row">
              <label className="runsetup-label">Requests (run order)</label>
              <div>
                <button className="link-btn" onClick={() => setAll(true)}>
                  Select all
                </button>
                <button className="link-btn" onClick={() => setAll(false)}>
                  None
                </button>
              </div>
            </div>
            <div className="runsetup-reqs">
              {items.map((it, i) => (
                <div className={`runsetup-req ${it.enabled ? "" : "off"}`} key={it.id}>
                  <input type="checkbox" checked={it.enabled} onChange={() => toggle(it.id)} />
                  <span className={`method-badge ${methodClass(it.method)}`}>{methodShort(it.method)}</span>
                  <span className="runsetup-reqname">{it.name}</span>
                  <button
                    className="icon-btn tiny"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                    title="Move up"
                  >
                    <ChevronUp size={13} />
                  </button>
                  <button
                    className="icon-btn tiny"
                    disabled={i === items.length - 1}
                    onClick={() => move(i, 1)}
                    title="Move down"
                  >
                    <ChevronDown size={13} />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Data file */}
          <section className="runsetup-section">
            <label className="runsetup-label">Data file (CSV or JSON)</label>
            {hasData || fileName ? (
              <div className="runsetup-file">
                <FileSpreadsheet size={15} />
                <span className="runsetup-fname">{fileName}</span>
                <span className="runsetup-rows">
                  {rows.length} rows · {columns.length} columns
                </span>
                <button className="link-btn" onClick={() => void pickFile()}>
                  Change
                </button>
                <button className="link-btn danger" onClick={clearData}>
                  Remove
                </button>
              </div>
            ) : (
              <button className="secondary" onClick={() => void pickFile()}>
                <FileSpreadsheet size={15} /> Attach data file…
              </button>
            )}
            {dataError && <p className="runsetup-error">{dataError}</p>}
            <p className="runsetup-hint">
              Each row runs once, exposing its columns as <code>{"{{variables}}"}</code> (plus{" "}
              <code>{"{{$iteration}}"}</code> and <code>ot.data</code> in scripts).
            </p>
            {columns.length > 0 && (
              <div className="runsetup-preview">
                <table>
                  <thead>
                    <tr>
                      {columns.map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 3).map((row, i) => (
                      <tr key={i}>
                        {columns.map((c) => (
                          <td key={c}>{row[c] ?? ""}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length > 3 && <div className="runsetup-more">+{rows.length - 3} more rows</div>}
              </div>
            )}
          </section>

          {/* Options */}
          <section className="runsetup-grid">
            <div>
              <label className="runsetup-label">Iterations</label>
              <input
                type="number"
                min={1}
                max={hasData ? rows.length : undefined}
                value={iterations}
                onChange={(e) => setIterations(Number(e.target.value) || 1)}
              />
              {hasData && <span className="runsetup-sub">max {rows.length} (rows)</span>}
            </div>
            <div>
              <label className="runsetup-label">Delay between requests (ms)</label>
              <input
                type="number"
                min={0}
                value={delayMs}
                onChange={(e) => setDelayMs(Number(e.target.value) || 0)}
              />
            </div>
            <label className="runsetup-check">
              <input
                type="checkbox"
                checked={stopOnFailure}
                onChange={(e) => setStopOnFailure(e.target.checked)}
              />
              Stop run on first failure
            </label>
            <label className="runsetup-check">
              <input
                type="checkbox"
                checked={keepVariables}
                onChange={(e) => setKeepVariables(e.target.checked)}
              />
              Keep variable values (persist captured variables)
            </label>
            <label className="runsetup-check">
              <input
                type="checkbox"
                checked={saveResponses}
                onChange={(e) => setSaveResponses(e.target.checked)}
              />
              Save response bodies (for the report)
            </label>
          </section>
        </div>

        <footer>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" onClick={run} disabled={selectedIds.length === 0}>
            <Play size={15} />
            Run {hasData ? `${effectiveIterations}×` : ""}
          </button>
        </footer>
      </div>
    </div>
  );
}
