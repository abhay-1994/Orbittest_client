import React, { useMemo, useRef, useState } from "react";
import { PanelLeftClose, PanelLeftOpen, Plus, Trash2, WandSparkles } from "lucide-react";
import type { ApiRequest, AuthType, BodyType, KeyValueRow } from "../vite-env";
import { emptyRow } from "../lib/model";
import { SNIPPETS } from "../lib/snippets";

export type RequestSection = "params" | "headers" | "auth" | "body" | "prerequest" | "tests" | "settings";

/** Compact key/value editor used by the environment modal. */
export function KVEditor({
  title,
  rows,
  onChange,
  keyPlaceholder = "Key",
  valuePlaceholder = "Value"
}: {
  title?: string;
  rows: KeyValueRow[];
  onChange: (rows: KeyValueRow[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
}) {
  const update = (rowId: string, patch: Partial<KeyValueRow>) => {
    onChange(rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
  };
  return (
    <div className="kv-editor">
      {title && (
        <div className="kv-title">
          {title}
          <button title={`Add ${title.toLowerCase()} row`} onClick={() => onChange([...rows, emptyRow()])}>
            <Plus size={14} />
          </button>
        </div>
      )}
      {rows.map((row) => (
        <div className="kv-row" key={row.id}>
          <input
            type="checkbox"
            checked={row.enabled !== false}
            onChange={(event) => update(row.id, { enabled: event.target.checked })}
            title="Enabled"
          />
          <input value={row.key} onChange={(event) => update(row.id, { key: event.target.value })} placeholder={keyPlaceholder} spellCheck={false} />
          <input value={row.value} onChange={(event) => update(row.id, { value: event.target.value })} placeholder={valuePlaceholder} spellCheck={false} />
          <button className="icon-btn danger" title="Remove row" onClick={() => onChange(rows.filter((item) => item.id !== row.id))}>
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      {!title && (
        <button className="kv-add" onClick={() => onChange([...rows, emptyRow()])}>
          <Plus size={14} /> Add row
        </button>
      )}
    </div>
  );
}

/** Table-style editor with Key / Value / Description columns and a phantom row that appends on type. */
function KVTable({
  label,
  rows,
  onChange
}: {
  label: string;
  rows: KeyValueRow[];
  onChange: (rows: KeyValueRow[]) => void;
}) {
  const [focusTarget, setFocusTarget] = useState<{ id: string; field: "key" | "value" | "description" } | null>(null);

  const update = (rowId: string, patch: Partial<KeyValueRow>) => {
    onChange(rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
  };
  const appendWith = (patch: Partial<KeyValueRow>, focusField: "key" | "value" | "description" = "key") => {
    const row = { ...emptyRow(), ...patch };
    setFocusTarget({ id: row.id, field: focusField });
    onChange([...rows, row]);
  };

  return (
    <div className="kv-table">
      <div className="kv-table-head">
        <span className="kv-cell-check" />
        <span>Key</span>
        <span>Value</span>
        <span>Description</span>
        <span className="kv-cell-del" />
      </div>
      {rows.map((row) => (
        <div className={`kv-table-row ${row.enabled === false ? "disabled" : ""}`} key={row.id}>
          <span className="kv-cell-check">
            <input
              type="checkbox"
              checked={row.enabled !== false}
              onChange={(event) => update(row.id, { enabled: event.target.checked })}
              title="Enabled"
            />
          </span>
          <input
            autoFocus={focusTarget?.id === row.id && focusTarget.field === "key"}
            value={row.key}
            onChange={(event) => update(row.id, { key: event.target.value })}
            placeholder="Key"
            spellCheck={false}
          />
          <input
            autoFocus={focusTarget?.id === row.id && focusTarget.field === "value"}
            value={row.value}
            onChange={(event) => update(row.id, { value: event.target.value })}
            placeholder="Value"
            spellCheck={false}
          />
          <input
            autoFocus={focusTarget?.id === row.id && focusTarget.field === "description"}
            value={row.description || ""}
            onChange={(event) => update(row.id, { description: event.target.value })}
            placeholder="Description"
            spellCheck={false}
          />
          <span className="kv-cell-del">
            <button className="icon-btn danger" title="Remove row" onClick={() => onChange(rows.filter((item) => item.id !== row.id))}>
              <Trash2 size={13} />
            </button>
          </span>
        </div>
      ))}
      <div className="kv-table-row phantom">
        <span className="kv-cell-check" />
        <input placeholder="Key" value="" onChange={(event) => appendWith({ key: event.target.value }, "key")} spellCheck={false} />
        <input placeholder="Value" value="" onChange={(event) => appendWith({ value: event.target.value }, "value")} spellCheck={false} />
        <input
          placeholder="Description"
          value=""
          onChange={(event) => appendWith({ description: event.target.value }, "description")}
          spellCheck={false}
        />
        <span className="kv-cell-del" />
      </div>
      <button className="kv-add" onClick={() => appendWith({})}>
        <Plus size={13} /> Add {label}
      </button>
    </div>
  );
}

function AuthEditor({ draft, onChange }: { draft: ApiRequest; onChange: (draft: ApiRequest) => void }) {
  const auth = draft.auth || { type: "none" as AuthType, addTo: "header" as const };
  const patch = (next: Partial<ApiRequest["auth"]>) => onChange({ ...draft, auth: { ...auth, ...next } });
  return (
    <div className="auth-editor">
      <label className="field-label">
        Type
        <select value={auth.type} onChange={(event) => patch({ type: event.target.value as AuthType })}>
          <option value="none">No Auth</option>
          <option value="bearer">Bearer Token</option>
          <option value="basic">Basic Auth</option>
          <option value="apikey">API Key</option>
        </select>
      </label>
      {auth.type === "none" && <p className="muted">No authorization is attached to this request.</p>}
      {auth.type === "bearer" && (
        <label className="field-label">
          Token
          <input
            value={auth.token || ""}
            onChange={(event) => patch({ token: event.target.value })}
            placeholder="Token or {{variable}}"
            spellCheck={false}
          />
        </label>
      )}
      {auth.type === "basic" && (
        <div className="auth-grid">
          <label className="field-label">
            Username
            <input value={auth.username || ""} onChange={(event) => patch({ username: event.target.value })} spellCheck={false} />
          </label>
          <label className="field-label">
            Password
            <input type="password" value={auth.password || ""} onChange={(event) => patch({ password: event.target.value })} />
          </label>
        </div>
      )}
      {auth.type === "apikey" && (
        <div className="auth-grid three">
          <label className="field-label">
            Key
            <input value={auth.key || ""} onChange={(event) => patch({ key: event.target.value })} placeholder="X-Api-Key" spellCheck={false} />
          </label>
          <label className="field-label">
            Value
            <input value={auth.value || ""} onChange={(event) => patch({ value: event.target.value })} spellCheck={false} />
          </label>
          <label className="field-label">
            Add to
            <select value={auth.addTo || "header"} onChange={(event) => patch({ addTo: event.target.value as "header" | "query" })}>
              <option value="header">Header</option>
              <option value="query">Query</option>
            </select>
          </label>
        </div>
      )}
    </div>
  );
}

type ScriptKind = "prerequest" | "tests";

const SCRIPT_HINTS: Record<ScriptKind, string> = {
  prerequest: `// Pre-Run script — runs before the request is sent.\n//   ot.setVar("key", "value")  — stage a variable for this send ({{key}})\n//   ot.env.get("key")          — read an environment variable\n//   ot.uuid(), ot.timestamp()\n//\n// Pick a snippet on the left, or write your own JavaScript here.`,
  tests: `// Post-Run script — runs after the response arrives.\n//   ot.test(name, fn)          — register an assertion (pass/fail shows in the Tests tab)\n//   ot.expect(value).toBe / .toEqual / .toContain / .toBeLessThan /\n//     .toBeGreaterThan / .toBeDefined / .toBeTruthy / .toMatch\n//   ot.response = { status, ok, headers, json, text, durationMs, sizeBytes }\n//   ot.setVar("key", value)    — save a value to the active environment\n//\n// Pick a validation snippet on the left, or write your own JavaScript here.`
};

function ScriptEditor({ kind, value, onChange }: { kind: ScriptKind; value: string; onChange: (next: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [railOpen, setRailOpen] = useState(true);
  const snippets = SNIPPETS[kind];

  function insertSnippet(code: string) {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    // Drop the snippet on its own line when appending to existing content.
    const atBlankSpot = start === 0 || /\n\s*$/.test(value.slice(0, start)) || value.slice(0, start).trim() === "";
    const block = atBlankSpot ? code : `\n\n${code}`;
    const next = value.slice(0, start) + block + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el?.focus();
      const caret = start + block.length;
      el?.setSelectionRange(caret, caret);
    });
  }

  return (
    <div className="script-pane">
      {railOpen ? (
        <div className="snippet-rail">
          <div className="snippet-rail-head">
            <span>{kind === "prerequest" ? "Pre-Run snippets" : "Validation snippets"}</span>
            <button className="icon-btn" onClick={() => setRailOpen(false)} title="Hide snippets">
              <PanelLeftClose size={14} />
            </button>
          </div>
          <div className="snippet-list">
            {snippets.map((snippet) => (
              <button key={snippet.label} className="snippet-item" title={`${snippet.description}\n\n${snippet.code}`} onClick={() => insertSnippet(snippet.code)}>
                <Plus size={12} />
                <span>{snippet.label}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="script-main">
        <div className="script-bar">
          {!railOpen && (
            <button className="icon-btn" onClick={() => setRailOpen(true)} title="Show snippets">
              <PanelLeftOpen size={14} />
            </button>
          )}
          <span className="script-hint">
            {kind === "prerequest" ? "Runs before the request is sent" : "Runs after the response — assertions & validation"}
          </span>
          {value.trim() && (
            <button className="script-clear" onClick={() => onChange("")} title="Clear script">
              Clear
            </button>
          )}
        </div>
        <textarea
          ref={ref}
          className="code-input script"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={SCRIPT_HINTS[kind]}
          spellCheck={false}
        />
      </div>
    </div>
  );
}

type Props = {
  draft: ApiRequest;
  onChange: (draft: ApiRequest) => void;
};

export function RequestEditor({ draft, onChange }: Props) {
  const [section, setSection] = useState<RequestSection>("params");
  const bodyType = draft.bodyType || "none";

  const counts = useMemo(
    () => ({
      params: draft.query.filter((row) => row.key).length,
      headers: draft.headers.filter((row) => row.key).length
    }),
    [draft.query, draft.headers]
  );

  const bodyIsInvalidJson = bodyType === "json" && draft.body.trim() !== "" && !isValidJson(draft.body);

  function prettifyBody() {
    try {
      onChange({ ...draft, body: JSON.stringify(JSON.parse(draft.body), null, 2) });
    } catch {
      /* invalid JSON — leave untouched */
    }
  }

  const sections: Array<{ id: RequestSection; label: string; badge?: number; dot?: boolean }> = [
    { id: "params", label: "Params", badge: counts.params },
    { id: "headers", label: "Headers", badge: counts.headers },
    { id: "auth", label: "Auth", dot: draft.auth?.type !== "none" },
    { id: "body", label: "Body", dot: bodyType !== "none" },
    { id: "prerequest", label: "Pre-Run", dot: Boolean(draft.preRequestScript?.trim()) },
    { id: "tests", label: "Post-Run", dot: Boolean(draft.testScript?.trim()) },
    { id: "settings", label: "Settings" }
  ];

  return (
    <div className="request-editor">
      <div className="section-tabs">
        {sections.map((item) => (
          <button key={item.id} className={`section-tab ${section === item.id ? "active" : ""}`} onClick={() => setSection(item.id)}>
            {item.label}
            {item.badge ? <span className="tab-count">{item.badge}</span> : null}
            {item.dot ? <span className="tab-dot" /> : null}
          </button>
        ))}
      </div>

      <div className="section-body">
        {section === "params" && (
          <>
            <div className="section-caption">Query Params</div>
            <KVTable label="param" rows={draft.query} onChange={(query) => onChange({ ...draft, query })} />
          </>
        )}
        {section === "headers" && (
          <>
            <div className="section-caption">Headers</div>
            <KVTable label="header" rows={draft.headers} onChange={(headers) => onChange({ ...draft, headers })} />
          </>
        )}
        {section === "auth" && <AuthEditor draft={draft} onChange={onChange} />}
        {section === "body" && (
          <div className="body-editor">
            <div className="body-controls">
              <select
                value={bodyType}
                onChange={(event) => {
                  const nextType = event.target.value as BodyType;
                  // GraphQL is always POST — bump the method so the request actually sends a body.
                  const patch: Partial<ApiRequest> = { bodyType: nextType };
                  if (nextType === "graphql" && ["GET", "HEAD"].includes(draft.method)) patch.method = "POST";
                  onChange({ ...draft, ...patch });
                }}
              >
                <option value="none">None</option>
                <option value="json">JSON</option>
                <option value="text">Text</option>
                <option value="form">Form URL-encoded</option>
                <option value="graphql">GraphQL</option>
              </select>
              {bodyType === "json" && (
                <button className="icon-btn" title="Format JSON" onClick={prettifyBody}>
                  <WandSparkles size={14} />
                </button>
              )}
              {bodyIsInvalidJson && <span className="field-error">Body is not valid JSON.</span>}
            </div>
            {bodyType === "form" && <KVTable label="field" rows={draft.formRows || []} onChange={(formRows) => onChange({ ...draft, formRows })} />}
            {bodyType === "graphql" && (
              <div className="graphql-editor">
                <label className="graphql-field">
                  <span>Query</span>
                  <textarea
                    className="code-input"
                    value={draft.graphql?.query || ""}
                    onChange={(event) => onChange({ ...draft, graphql: { variables: draft.graphql?.variables || "", query: event.target.value } })}
                    placeholder={"query {\n  users {\n    id\n    name\n  }\n}"}
                    spellCheck={false}
                  />
                </label>
                <label className="graphql-field">
                  <span>Variables (JSON)</span>
                  <textarea
                    className="code-input graphql-vars"
                    value={draft.graphql?.variables || ""}
                    onChange={(event) => onChange({ ...draft, graphql: { query: draft.graphql?.query || "", variables: event.target.value } })}
                    placeholder={'{ "id": 1 }'}
                    spellCheck={false}
                  />
                </label>
              </div>
            )}
            {(bodyType === "json" || bodyType === "text") && (
              <textarea
                className={`code-input ${bodyIsInvalidJson ? "invalid" : ""}`}
                value={draft.body}
                onChange={(event) => onChange({ ...draft, body: event.target.value })}
                placeholder={bodyType === "json" ? '{ "hello": "orbit" }' : "Raw body text"}
                spellCheck={false}
              />
            )}
            {bodyType === "none" && <p className="muted">This request has no body.</p>}
          </div>
        )}
        {section === "prerequest" && (
          <ScriptEditor kind="prerequest" value={draft.preRequestScript || ""} onChange={(next) => onChange({ ...draft, preRequestScript: next })} />
        )}
        {section === "tests" && (
          <ScriptEditor kind="tests" value={draft.testScript || ""} onChange={(next) => onChange({ ...draft, testScript: next })} />
        )}
        {section === "settings" && (
          <div className="request-settings">
            <label className="field-label">
              Name
              <input
                value={draft.name}
                onChange={(event) => onChange({ ...draft, name: event.target.value })}
                placeholder="Request name"
                spellCheck={false}
              />
            </label>
            <label className="field-label">
              Folder
              <input
                value={draft.folder || ""}
                onChange={(event) => onChange({ ...draft, folder: event.target.value })}
                placeholder="Group in the sidebar, e.g. Users"
                spellCheck={false}
              />
            </label>
            <label className="field-label">
              Timeout (ms)
              <input
                type="number"
                min={1000}
                step={1000}
                value={draft.settings?.timeoutMs ?? 60000}
                onChange={(event) =>
                  onChange({
                    ...draft,
                    settings: { followRedirects: true, ...draft.settings, timeoutMs: Number(event.target.value) || 60000 }
                  })
                }
              />
            </label>
            <label className="field-check">
              <input
                type="checkbox"
                checked={draft.settings?.followRedirects !== false}
                onChange={(event) =>
                  onChange({
                    ...draft,
                    settings: { timeoutMs: 60000, ...draft.settings, followRedirects: event.target.checked }
                  })
                }
              />
              Follow redirects
            </label>
            <label className={`field-check ${draft.settings?.insecureTLS ? "danger-check" : ""}`}>
              <input
                type="checkbox"
                checked={draft.settings?.insecureTLS === true}
                onChange={(event) =>
                  onChange({
                    ...draft,
                    settings: { timeoutMs: 60000, followRedirects: true, ...draft.settings, insecureTLS: event.target.checked }
                  })
                }
              />
              Skip TLS verification (insecure)
            </label>
            {draft.settings?.insecureTLS && (
              <p className="field-warning">
                ⚠ Certificate errors are ignored for this request only. Use just for testing — it removes protection against
                impersonation. Never enable for sensitive endpoints.
              </p>
            )}
            <label className="field-label">
              Notes
              <textarea
                className="notes-input"
                value={draft.notes || ""}
                onChange={(event) => onChange({ ...draft, notes: event.target.value })}
                placeholder="What does this request do?"
              />
            </label>
          </div>
        )}
      </div>
    </div>
  );
}

function isValidJson(text: string) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
