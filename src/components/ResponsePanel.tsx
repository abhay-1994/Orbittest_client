import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileDown,
  Info,
  Loader2,
  Rocket,
  XCircle
} from "lucide-react";
import type { ApiRequest, Environment, HistoryItem, SchemaNode } from "../vite-env";
import type { TestResult } from "../lib/tests";
import type { VarInfo } from "../lib/variable-scan";
import { toCurl } from "../lib/codegen";
import { analyzePreflight } from "../lib/preflight";
import { formatBytes, formatClock, formatJson, statusClass } from "../lib/model";
import { saveResponseToFile, suggestedFileName } from "../lib/download";
import { JsonView } from "./JsonView";
import { PreflightPanel } from "./PreflightPanel";

export type ResponseTab =
  | "response"
  | "headers"
  | "cookies"
  | "timeline"
  | "tests"
  | "schema"
  | "drift"
  | "actions"
  | "request";
type ViewMode = "pretty" | "raw" | "preview";

type Props = {
  response: HistoryItem | null;
  draft: ApiRequest;
  environment: Environment | null;
  variables: VarInfo[];
  sending: boolean;
  activeTab: ResponseTab;
  onTab: (tab: ResponseTab) => void;
  testResults: TestResult[];
  onNotify: (message: string, kind?: "info" | "error" | "success") => void;
};

function parseCookie(setCookie: string) {
  const [pair, ...attrs] = setCookie.split(";");
  const eq = pair.indexOf("=");
  return {
    name: eq >= 0 ? pair.slice(0, eq).trim() : pair.trim(),
    value: eq >= 0 ? pair.slice(eq + 1).trim() : "",
    attrs: attrs.map((attr) => attr.trim()).join("; ")
  };
}

function countLeaves(node: SchemaNode | null | undefined): number {
  if (!node) return 0;
  if (node.type === "object") {
    const fields = Object.values(node.fields || {});
    return fields.length ? fields.reduce((acc, child) => acc + countLeaves(child), 0) : 1;
  }
  if (node.type === "array") return Math.max(1, countLeaves(node.item));
  return 1;
}

// Plain-text rendering of the inferred schema, mirroring the tree, for the "Copy schema" button.
function schemaToText(node: SchemaNode, name?: string, depth = 0): string {
  const indent = "  ".repeat(depth);
  const label = name !== undefined ? `${name}: ` : "";
  const isBranch = node.type === "object" || node.type === "array";
  if (!isBranch) return `${indent}${label}${node.type}`;
  const summary =
    node.type === "array"
      ? `array${node.item && node.item.type !== "unknown" ? ` [${node.item.type}]` : ""}`
      : "object";
  const lines = [`${indent}${label}${summary}`];
  const fields =
    node.type === "object" ? node.fields : node.item?.type === "object" ? node.item.fields : null;
  if (fields)
    for (const [key, child] of Object.entries(fields)) lines.push(schemaToText(child, key, depth + 1));
  return lines.join("\n");
}

function SchemaTree({ node, name, depth }: { node: SchemaNode; name?: string; depth: number }) {
  const [open, setOpen] = useState(depth < 4);
  const isBranch = node.type === "object" || node.type === "array";

  if (!isBranch) {
    return (
      <div className="schema-row" style={{ paddingLeft: depth * 14 }}>
        {name !== undefined && <span className="schema-key">{name}:</span>}
        <span className={`schema-type t-${node.type}`}>{node.type}</span>
      </div>
    );
  }

  const summary =
    node.type === "array"
      ? `array ${node.item && node.item.type !== "unknown" ? `[${node.item.type}]` : ""}`
      : "object";

  return (
    <div>
      <button
        className="schema-row branch"
        style={{ paddingLeft: depth * 14 }}
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        {name !== undefined && <span className="schema-key">{name}:</span>}
        <span className={`schema-type t-${node.type}`}>{summary}</span>
      </button>
      {open &&
        node.type === "object" &&
        Object.entries(node.fields || {}).map(([key, child]) => (
          <SchemaTree key={key} node={child} name={key} depth={depth + 1} />
        ))}
      {open &&
        node.type === "array" &&
        node.item &&
        node.item.type === "object" &&
        Object.entries(node.item.fields || {}).map(([key, child]) => (
          <SchemaTree key={key} node={child} name={key} depth={depth + 1} />
        ))}
    </div>
  );
}

function DriftList({ response }: { response: HistoryItem }) {
  if (!response.schemaDiff?.length) {
    return (
      <div className="drift-empty">
        <CheckCircle2 size={18} />
        No schema drift — the response shape matches the previous run.
      </div>
    );
  }
  return (
    <div className="drift-list">
      {response.schemaDiff.map((entry, index) => (
        <div key={index} className={`drift-entry k-${entry.kind}`}>
          <span className="drift-kind">{entry.kind}</span>
          <code className="drift-path">{entry.path}</code>
          <span className="drift-detail">
            {entry.kind === "type"
              ? `${entry.before} → ${entry.after}`
              : entry.kind === "added"
                ? entry.after
                : entry.before}
          </span>
        </div>
      ))}
    </div>
  );
}

export function ResponsePanel({
  response,
  draft,
  environment,
  variables,
  sending,
  activeTab,
  onTab,
  testResults,
  onNotify
}: Props) {
  const [view, setView] = useState<ViewMode>("pretty");

  const preflight = useMemo(
    () => analyzePreflight(draft, environment, variables),
    [draft, environment, variables]
  );

  const bodyText = useMemo(() => (response ? formatJson(response.body) : ""), [response]);
  const schemaText = useMemo(() => (response?.schema ? schemaToText(response.schema) : ""), [response]);
  const cookies = useMemo(() => (response?.cookies || []).map(parseCookie), [response]);
  const contentType = response?.headers["content-type"] || "";
  const isHtml = contentType.includes("text/html");
  // Bodies that couldn't survive a utf8 round trip in the main process (PDFs, images, archives, ...)
  // arrive base64-encoded — there's nothing readable to pretty-print, so we show a download card instead.
  const isBinary = response?.bodyEncoding === "base64";
  const isImagePreview = isBinary && contentType.startsWith("image/");
  const fileName = useMemo(() => (response ? suggestedFileName(response) : ""), [response]);

  const matchedPct = useMemo(() => {
    if (!response?.schema) return null;
    const leaves = countLeaves(response.schema);
    const diffs = response.schemaDiff?.length || 0;
    return Math.max(0, Math.min(100, Math.round(100 - (diffs / Math.max(1, leaves)) * 100)));
  }, [response]);

  async function copyText(text: string, label: string) {
    await navigator.clipboard.writeText(text);
    onNotify(`${label} copied to clipboard`, "success");
  }

  async function downloadBody() {
    if (!response) return;
    const result = await saveResponseToFile(response, fileName);
    if (result.canceled) return;
    if (!result.ok) {
      onNotify(result.error || "Could not save the response.", "error");
      return;
    }
    onNotify(`Saved to ${result.path}`, "success");
  }

  const failedTests = testResults.filter((result) => !result.passed).length;

  const preflightDot = preflight.findings.some((f) => f.severity === "danger")
    ? "fail"
    : preflight.findings.length
      ? "warn"
      : "ok";

  const tabs: Array<{ id: ResponseTab; label: string; badge?: number; dot?: "ok" | "warn" | "fail" }> = [
    { id: "response", label: "Response" },
    { id: "request", label: "Request", dot: response ? preflightDot : undefined },
    { id: "headers", label: "Headers", badge: response ? Object.keys(response.headers).length : 0 },
    { id: "cookies", label: "Cookies", badge: cookies.length },
    { id: "timeline", label: "Timeline" },
    {
      id: "tests",
      label: "Tests",
      badge: testResults.length,
      dot: testResults.length ? (failedTests ? "fail" : "ok") : undefined
    },
    { id: "schema", label: "Schema" },
    {
      id: "drift",
      label: "Drift Radar",
      dot: response ? (response.schemaDiff?.length ? "warn" : "ok") : undefined
    },
    { id: "actions", label: "Actions" }
  ];

  return (
    <div className="response-pane">
      <div className="response-tabs">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            className={`section-tab ${activeTab === tab.id ? "active" : ""}`}
            onClick={() => onTab(tab.id)}
          >
            {tab.label}
            {tab.badge ? <span className="tab-count">{tab.badge}</span> : null}
            {tab.dot ? <span className={`tab-dot ${tab.dot}`} /> : null}
          </button>
        ))}
      </div>

      {response && (
        <div className="response-summary">
          <span className={`status-pill ${statusClass(response.status)}`}>
            {response.status > 0 ? `${response.status} ${response.statusText}` : "Network Error"}
          </span>
          <span className="summary-item">{response.durationMs} ms</span>
          <span className="summary-item">{formatBytes(response.sizeBytes)}</span>
          <span className="summary-item dim">{formatClock(response.createdAt)}</span>
          <span
            className="summary-item dim req-id"
            title={response.id}
            onClick={() => copyText(response.id, "Request ID")}
          >
            Request ID: req_{response.id.slice(0, 8)}…
          </span>
          {response.truncated && <span className="summary-item warn">body truncated at 5 MB</span>}
        </div>
      )}

      <div className="response-body">
        {sending && (
          <div className="response-overlay">
            <Loader2 className="spin" size={22} />
            Sending request…
          </div>
        )}

        {!response && !sending && (
          <div className="empty-state">
            <Rocket size={26} />
            <strong>No response yet</strong>
            <span>Hit Send (Ctrl+Enter) to launch this request.</span>
          </div>
        )}

        {response && activeTab === "response" && (
          <div className="response-main">
            <div className="view-toolbar">
              {!isBinary &&
                (["pretty", "raw", "preview"] as ViewMode[]).map((mode) => (
                  <button
                    key={mode}
                    className={`view-mode ${view === mode ? "active" : ""}`}
                    onClick={() => setView(mode)}
                  >
                    {mode[0].toUpperCase() + mode.slice(1)}
                  </button>
                ))}
              <span className="view-format">
                {isBinary
                  ? contentType || "File"
                  : isHtml
                    ? "HTML"
                    : typeof response.body === "object" && response.body !== null
                      ? "JSON"
                      : "Text"}
              </span>
              {!isBinary && (
                <button
                  className="icon-btn"
                  title="Copy body"
                  onClick={() => copyText(view === "raw" ? response.rawBody : bodyText, "Body")}
                >
                  <Copy size={13} />
                </button>
              )}
              <button className="icon-btn" title="Download body" onClick={downloadBody}>
                <Download size={13} />
              </button>
            </div>
            {response.error ? (
              <div className="response-error">
                <XCircle size={16} />
                {response.error}
              </div>
            ) : isBinary ? (
              <div className="file-response">
                {isImagePreview ? (
                  <img
                    className="file-response-image"
                    src={`data:${contentType};base64,${response.rawBody}`}
                    alt={fileName}
                  />
                ) : (
                  <FileDown size={30} />
                )}
                <strong>{fileName}</strong>
                <span className="muted">
                  {(contentType || "application/octet-stream").split(";")[0]} ·{" "}
                  {formatBytes(response.sizeBytes)}
                </span>
                <button className="action-btn" onClick={downloadBody}>
                  <Download size={13} /> Download file
                </button>
              </div>
            ) : view === "preview" ? (
              isHtml ? (
                <iframe
                  className="preview-frame"
                  sandbox=""
                  srcDoc={response.rawBody}
                  title="Response preview"
                />
              ) : (
                <JsonView text={bodyText} highlight={false} />
              )
            ) : view === "raw" ? (
              <JsonView text={response.rawBody} highlight={false} />
            ) : (
              <JsonView text={bodyText} />
            )}
          </div>
        )}

        {response &&
          activeTab === "schema" &&
          (response.schema ? (
            <>
              <div className="schema-content selectable">
                <div className="schema-caption-row">
                  <span className="schema-caption">Inferred Schema</span>
                  <button
                    className="icon-btn"
                    title="Copy schema"
                    onClick={() => copyText(schemaText, "Schema")}
                  >
                    <Copy size={13} />
                  </button>
                </div>
                <SchemaTree node={response.schema} depth={0} />
              </div>
              <div className="schema-foot">
                <span className={`matched ${matchedPct !== null && matchedPct < 100 ? "warn" : ""}`}>
                  Matched {matchedPct}%
                </span>
                <span>Scan: {formatClock(response.createdAt)}</span>
              </div>
            </>
          ) : (
            <p className="muted pad">No JSON schema — response body is not JSON.</p>
          ))}

        {response && activeTab === "request" && (
          <div className="preflight-tab">
            <PreflightPanel result={preflight} />
          </div>
        )}

        {response && activeTab === "actions" && (
          <div className="schema-actions pad">
            <button className="action-btn" onClick={() => copyText(bodyText, "Body")}>
              <Copy size={13} /> Copy body
            </button>
            <button className="action-btn" onClick={() => copyText(toCurl(draft, environment), "cURL")}>
              <Copy size={13} /> Copy as cURL
            </button>
            <button className="action-btn" onClick={downloadBody}>
              <Download size={13} /> Download body
            </button>
            <button
              className="action-btn"
              onClick={() => copyText(JSON.stringify(response.headers, null, 2), "Headers")}
            >
              <Copy size={13} /> Copy headers
            </button>
          </div>
        )}

        {response && activeTab === "headers" && (
          <div className="detail-table">
            {Object.entries(response.headers).map(([key, value]) => (
              <div className="detail-row" key={key}>
                <span className="detail-key">{key}</span>
                <span className="detail-value">{value}</span>
              </div>
            ))}
            {!Object.keys(response.headers).length && (
              <p className="muted pad">No response headers recorded.</p>
            )}
          </div>
        )}

        {response && activeTab === "cookies" && (
          <div className="detail-table">
            {cookies.map((cookie, index) => (
              <div className="detail-row" key={index}>
                <span className="detail-key">{cookie.name}</span>
                <span className="detail-value">
                  {cookie.value}
                  {cookie.attrs && <small className="cookie-attrs">{cookie.attrs}</small>}
                </span>
              </div>
            ))}
            {!cookies.length && <p className="muted pad">No cookies were set by this response.</p>}
          </div>
        )}

        {response && activeTab === "timeline" && (
          <div className="timeline">
            {response.timings ? (
              <>
                <TimelineBar
                  label="Waiting (TTFB)"
                  hint="Time to First Byte — from sending the request until the first byte of the response arrives. Includes DNS lookup, TCP/TLS connection setup, and the server's processing time."
                  ms={response.timings.ttfbMs}
                  totalMs={response.durationMs}
                  color="#f59e0b"
                />
                <TimelineBar
                  label="Download"
                  hint="Time spent downloading the response body after the first byte arrived. Larger payloads and slower connections increase this."
                  ms={response.timings.downloadMs}
                  totalMs={response.durationMs}
                  color="#22c55e"
                />
                <div className="timeline-total">
                  Total: {response.durationMs} ms · {formatBytes(response.sizeBytes)}
                </div>
              </>
            ) : (
              <p className="muted pad">
                No timing data for this run{response.error ? ` — request failed (${response.error})` : ""}.
              </p>
            )}
          </div>
        )}

        {response && activeTab === "tests" && (
          <div className="test-results">
            {!draft.testScript?.trim() && (
              <p className="muted pad">
                No assertions yet. Add them under the request's Post-Run tab (snippets included).
              </p>
            )}
            {Boolean(draft.testScript?.trim()) && !testResults.length && (
              <p className="muted pad">Tests run automatically on the next send.</p>
            )}
            {testResults.map((result) => (
              <div key={result.id} className={`test-row ${result.passed ? "pass" : "fail"}`}>
                {result.passed ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                <span className="test-name">{result.name}</span>
                {result.error && <span className="test-error">{result.error}</span>}
              </div>
            ))}
          </div>
        )}

        {response && activeTab === "drift" && (
          <div className="drift-pane">
            <DriftList response={response} />
          </div>
        )}
      </div>
    </div>
  );
}

function TimelineBar({
  label,
  hint,
  ms,
  totalMs,
  color
}: {
  label: string;
  hint?: string;
  ms: number;
  totalMs: number;
  color: string;
}) {
  const pct = totalMs > 0 ? Math.max(2, Math.round((ms / totalMs) * 100)) : 0;
  return (
    <div className="timeline-row">
      <span className="timeline-label">
        {label}
        {hint && (
          <span className="timeline-info" title={hint} tabIndex={0} role="img" aria-label={hint}>
            <Info size={12} />
          </span>
        )}
      </span>
      <div className="timeline-track">
        <div className="timeline-fill" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="timeline-ms">{ms} ms</span>
    </div>
  );
}
