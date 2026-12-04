import React, { useState } from "react";
import { AlertTriangle, Eye, EyeOff, ShieldCheck } from "lucide-react";
import type { PreflightResult } from "../lib/preflight";
import { methodClass } from "../lib/model";

const MASK = "••••••••";

function prettyIfJson(text: string, isJson: boolean): string {
  if (!isJson) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** Renders a resolved request (URL, headers, body) with secret values masked by default and any
 *  preflight findings surfaced up top. Pure display — the caller supplies the analysis. */
export function PreflightPanel({ result }: { result: PreflightResult }) {
  const [revealed, setRevealed] = useState(false);
  const { resolved, findings, secretHeaderKeys, bodyHasSecret } = result;
  const hasSecrets = secretHeaderKeys.size > 0 || bodyHasSecret;

  return (
    <div className="preflight">
      {findings.length > 0 ? (
        <div className="preflight-findings">
          {findings.map((finding, i) => (
            <div key={i} className={`preflight-finding ${finding.severity}`}>
              <AlertTriangle size={13} />
              <span>{finding.message}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="preflight-finding ok">
          <ShieldCheck size={13} />
          <span>No issues detected — every variable resolves and no secrets are exposed in the URL.</span>
        </div>
      )}

      <div className="preflight-line">
        <span className={`method-badge preflight-method ${methodClass(resolved.method)}`}>
          {resolved.method}
        </span>
        <code className="preflight-url">{resolved.url}</code>
      </div>

      {hasSecrets && (
        <button type="button" className="preflight-reveal" onClick={() => setRevealed((value) => !value)}>
          {revealed ? <EyeOff size={13} /> : <Eye size={13} />}
          {revealed ? "Hide secret values" : "Reveal secret values"}
        </button>
      )}

      <div className="preflight-section">
        <div className="preflight-section-title">Headers ({resolved.headers.length})</div>
        {resolved.headers.length === 0 && <p className="muted">No headers.</p>}
        {resolved.headers.map(([key, value], i) => {
          const masked = secretHeaderKeys.has(key) && !revealed;
          return (
            <div className="detail-row" key={`${key}-${i}`}>
              <span className="detail-key">{key}</span>
              <span className="detail-value">{masked ? MASK : value}</span>
            </div>
          );
        })}
      </div>

      {resolved.multipart ? (
        <div className="preflight-section">
          <div className="preflight-section-title">Form Data ({resolved.multipart.length})</div>
          {resolved.multipart.map((field, i) => (
            <div className="detail-row" key={i}>
              <span className="detail-key">{field.key}</span>
              <span className="detail-value">
                {field.kind === "file" ? field.fileName || field.filePath || "(file)" : field.value}
              </span>
            </div>
          ))}
        </div>
      ) : resolved.body !== null ? (
        <div className="preflight-section">
          <div className="preflight-section-title">Body{resolved.isJson ? " (JSON)" : ""}</div>
          {bodyHasSecret && !revealed ? (
            <p className="muted">Body contains a secret value — click "Reveal secret values" to view.</p>
          ) : (
            <pre className="preflight-body">{prettyIfJson(resolved.body, resolved.isJson)}</pre>
          )}
        </div>
      ) : (
        <div className="preflight-section">
          <div className="preflight-section-title">Body</div>
          <p className="muted">No body.</p>
        </div>
      )}
    </div>
  );
}
