import React from "react";
import { CheckCircle2, FileJson, FileText, Loader2, Play, X, XCircle } from "lucide-react";
import { methodClass, methodShort, statusClass } from "../lib/model";
import { buildRunReport, runConsistency, runReportHtml, runReportJson } from "../lib/run-report";
import type { SchemaNode } from "../vite-env";

export type RunnerAssertion = { name: string; passed: boolean; error?: string };

export type RunnerEntry = {
  requestId: string;
  name: string;
  method: string;
  url?: string;
  folder?: string;
  status: number;
  statusText?: string;
  ok: boolean;
  durationMs: number;
  sizeBytes?: number;
  passed: number;
  failed: number;
  error?: string;
  tests?: RunnerAssertion[];
  reqHeaders?: [string, string][];
  reqBody?: string | null;
  resHeaders?: Record<string, string>;
  resBody?: string;
  /** 1-based... actually 0-based iteration index; undefined for single (non-data) runs. */
  iteration?: number;
  /** Inferred response schema, used by the Response Consistency Radar. */
  schema?: SchemaNode | null;
  state: "pending" | "running" | "done";
};

export type RunnerState = {
  title: string;
  running: boolean;
  entries: RunnerEntry[];
  startedAt: number;
  finishedAt: number | null;
};

type Props = {
  state: RunnerState;
  onClose: () => void;
  onRerun: () => void;
  onOpenRequest: (requestId: string) => void;
};

export function RunnerModal({ state, onClose, onRerun, onOpenRequest }: Props) {
  const done = state.entries.filter((entry) => entry.state === "done");
  const totalTests = done.reduce((acc, entry) => acc + entry.passed + entry.failed, 0);
  const failedTests = done.reduce((acc, entry) => acc + entry.failed, 0);
  const failedRequests = done.filter((entry) => !entry.ok).length;
  const elapsed = (state.finishedAt ?? Date.now()) - state.startedAt;
  const allOk = !state.running && failedRequests === 0 && failedTests === 0;

  // Response Consistency Radar summary (only meaningful for multi-iteration / data-driven runs).
  const consistency = !state.running ? runConsistency(buildRunReport(state)) : [];
  const divergentCount = consistency.filter((c) => !c.consistency.consistent).length;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && !state.running && onClose()}
    >
      <div className="modal runner-modal">
        <header>
          <strong>
            <Play size={15} /> Run · {state.title}
          </strong>
          <button className="icon-btn" onClick={onClose} title="Close" disabled={state.running}>
            <X size={16} />
          </button>
        </header>

        <div className={`runner-summary ${state.running ? "running" : allOk ? "ok" : "fail"}`}>
          {state.running ? (
            <>
              <Loader2 size={16} className="spin" />
              Running {done.length}/{state.entries.length}…
            </>
          ) : (
            <>
              {allOk ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
              <span>
                {done.length} request(s) · {failedRequests} failed
              </span>
              <span className="runner-dot">·</span>
              <span>
                {totalTests - failedTests}/{totalTests} assertions passed
              </span>
              <span className="runner-dot">·</span>
              <span>{elapsed} ms</span>
            </>
          )}
        </div>

        {consistency.length > 0 && (
          <div
            className={`runner-radar ${divergentCount ? "warn" : "ok"}`}
            title="Response Consistency Radar"
          >
            🛰️{" "}
            {divergentCount
              ? `${divergentCount} request(s) returned a different response shape across inputs — see the report`
              : `Response shapes consistent across all ${consistency.length} repeated request(s)`}
          </div>
        )}

        <div className="runner-list">
          {state.entries.map((entry, index) => {
            const showIterHead =
              entry.iteration != null &&
              (index === 0 || state.entries[index - 1]?.iteration !== entry.iteration);
            return (
              <React.Fragment key={`${entry.requestId}-${entry.iteration ?? 0}-${index}`}>
                {showIterHead && <div className="runner-iter-head">Iteration {entry.iteration! + 1}</div>}
                <button
                  className={`runner-row ${entry.state}`}
                  onClick={() => onOpenRequest(entry.requestId)}
                  title="Open request"
                >
                  <span className="runner-state-icon">
                    {entry.state === "running" ? (
                      <Loader2 size={13} className="spin" />
                    ) : entry.state === "pending" ? (
                      <span className="runner-pending-dot" />
                    ) : entry.ok && entry.failed === 0 ? (
                      <CheckCircle2 size={13} className="ok" />
                    ) : (
                      <XCircle size={13} className="fail" />
                    )}
                  </span>
                  <span className={`method-badge ${methodClass(entry.method)}`}>
                    {methodShort(entry.method)}
                  </span>
                  <span className="runner-name">{entry.name}</span>
                  {entry.state === "done" && (
                    <>
                      {entry.error ? (
                        <span className="runner-error">{entry.error}</span>
                      ) : (
                        <>
                          {entry.passed + entry.failed > 0 && (
                            <span className={`runner-tests ${entry.failed ? "fail" : "ok"}`}>
                              {entry.passed}/{entry.passed + entry.failed} tests
                            </span>
                          )}
                          <span className={`recorder-status ${statusClass(entry.status)}`}>
                            {entry.status || "ERR"}
                          </span>
                          <span className="recorder-ms">{entry.durationMs} ms</span>
                        </>
                      )}
                    </>
                  )}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        <footer>
          <button className="secondary" onClick={onClose} disabled={state.running}>
            Close
          </button>
          {!state.running && done.length > 0 && (
            <>
              <button
                className="secondary"
                onClick={() => void window.orbit.io.saveReport("json", runReportJson(state))}
                title="Save report as JSON"
              >
                <FileJson size={15} />
                JSON
              </button>
              <button
                className="secondary"
                onClick={async () => {
                  const logo = await window.orbit.app.logo().catch(() => "");
                  void window.orbit.io.openReport(runReportHtml(state, logo));
                }}
                title="Open an HTML report in your browser"
              >
                <FileText size={15} />
                HTML Report
              </button>
            </>
          )}
          <button className="primary" onClick={onRerun} disabled={state.running}>
            <Play size={15} />
            Run again
          </button>
        </footer>
      </div>
    </div>
  );
}
