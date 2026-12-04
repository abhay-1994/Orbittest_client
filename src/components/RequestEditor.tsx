import React, { useMemo, useRef, useState } from "react";
import {
  Eye,
  EyeOff,
  KeyRound,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Trash2,
  WandSparkles
} from "lucide-react";
import type {
  ApiRequest,
  AuthType,
  BodyType,
  Environment,
  KeyValueRow,
  MultipartRow,
  OAuth2Config
} from "../vite-env";
import { emptyRow, id } from "../lib/model";
import { SNIPPETS } from "../lib/snippets";
import { VariableField, type QuickVariableTarget } from "./VariableField";
import { OAuth2Editor } from "./OAuth2Editor";
import { CodeEditor } from "./CodeEditor";
import { unresolvedNames, type VarInfo } from "../lib/variable-scan";
import { requestText } from "../lib/collection-vars";
import { AlertTriangle } from "lucide-react";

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
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const update = (rowId: string, patch: Partial<KeyValueRow>) => {
    onChange(rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
  };
  const toggleReveal = (rowId: string) => setRevealed((prev) => ({ ...prev, [rowId]: !prev[rowId] }));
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
      {rows.map((row) => {
        const masked = Boolean(row.secret) && !revealed[row.id];
        return (
          <div className="kv-row" key={row.id}>
            <input
              type="checkbox"
              checked={row.enabled !== false}
              onChange={(event) => update(row.id, { enabled: event.target.checked })}
              title="Enabled"
            />
            <input
              value={row.key}
              onChange={(event) => update(row.id, { key: event.target.value })}
              placeholder={keyPlaceholder}
              spellCheck={false}
            />
            <div className="kv-value">
              <input
                type={masked ? "password" : "text"}
                value={row.value}
                onChange={(event) => update(row.id, { value: event.target.value })}
                placeholder={valuePlaceholder}
                spellCheck={false}
                autoComplete="off"
              />
              {row.secret && (
                <button
                  type="button"
                  className="kv-reveal"
                  title={masked ? "Reveal value" : "Hide value"}
                  onClick={() => toggleReveal(row.id)}
                >
                  {masked ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>
              )}
            </div>
            <button
              className={`icon-btn ${row.secret ? "active" : ""}`}
              title={row.secret ? "Secret — value is masked and stripped from exports" : "Mark as secret"}
              onClick={() => update(row.id, { secret: !row.secret })}
            >
              <KeyRound size={13} />
            </button>
            <button
              className="icon-btn danger"
              title="Remove row"
              onClick={() => onChange(rows.filter((item) => item.id !== row.id))}
            >
              <Trash2 size={13} />
            </button>
          </div>
        );
      })}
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
  onChange,
  variables,
  quickVariable
}: {
  label: string;
  rows: KeyValueRow[];
  onChange: (rows: KeyValueRow[]) => void;
  variables: VarInfo[];
  quickVariable?: QuickVariableTarget;
}) {
  const [focusTarget, setFocusTarget] = useState<{
    id: string;
    field: "key" | "value" | "description";
  } | null>(null);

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
          <VariableField
            variant="cell"
            autoFocus={focusTarget?.id === row.id && focusTarget.field === "key"}
            value={row.key}
            onChange={(key) => update(row.id, { key })}
            variables={variables}
            placeholder="Key"
            quickVariable={quickVariable}
          />
          <VariableField
            variant="cell"
            autoFocus={focusTarget?.id === row.id && focusTarget.field === "value"}
            value={row.value}
            onChange={(value) => update(row.id, { value })}
            variables={variables}
            placeholder="Value"
            quickVariable={quickVariable}
          />
          <input
            autoFocus={focusTarget?.id === row.id && focusTarget.field === "description"}
            value={row.description || ""}
            onChange={(event) => update(row.id, { description: event.target.value })}
            placeholder="Description"
            spellCheck={false}
          />
          <span className="kv-cell-del">
            <button
              className="icon-btn danger"
              title="Remove row"
              onClick={() => onChange(rows.filter((item) => item.id !== row.id))}
            >
              <Trash2 size={13} />
            </button>
          </span>
        </div>
      ))}
      <div className="kv-table-row phantom">
        <span className="kv-cell-check" />
        <input
          placeholder="Key"
          value=""
          onChange={(event) => appendWith({ key: event.target.value }, "key")}
          spellCheck={false}
        />
        <input
          placeholder="Value"
          value=""
          onChange={(event) => appendWith({ value: event.target.value }, "value")}
          spellCheck={false}
        />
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

const OAUTH2_DEFAULTS: OAuth2Config = {
  grant: "authorization_code",
  usePkce: true,
  clientAuth: "body",
  addTo: "header"
};

function newMultipartRow(): MultipartRow {
  return { id: id("mp"), key: "", kind: "text", value: "", enabled: true };
}

/** multipart/form-data editor: each row is a text value or a file picked from disk. */
function MultipartEditor({
  rows,
  onChange,
  variables,
  quickVariable
}: {
  rows: MultipartRow[];
  onChange: (rows: MultipartRow[]) => void;
  variables: VarInfo[];
  quickVariable?: QuickVariableTarget;
}) {
  const update = (rowId: string, patch: Partial<MultipartRow>) =>
    onChange(rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));

  const pickFile = async (rowId: string) => {
    const file = await window.orbit.app.pickFile("Choose a file to upload");
    if (file) update(rowId, { filePath: file, fileName: file.split(/[\\/]/).pop() || file });
  };

  return (
    <div className="multipart-editor">
      {rows.map((row) => (
        <div className={`multipart-row ${row.enabled === false ? "disabled" : ""}`} key={row.id}>
          <input
            type="checkbox"
            checked={row.enabled !== false}
            onChange={(event) => update(row.id, { enabled: event.target.checked })}
            title="Enabled"
          />
          <VariableField
            variant="cell"
            value={row.key}
            onChange={(key) => update(row.id, { key })}
            variables={variables}
            placeholder="Key"
            quickVariable={quickVariable}
          />
          <select
            value={row.kind}
            onChange={(event) => update(row.id, { kind: event.target.value as "text" | "file" })}
          >
            <option value="text">Text</option>
            <option value="file">File</option>
          </select>
          {row.kind === "file" ? (
            <button
              className="multipart-file"
              onClick={() => void pickFile(row.id)}
              title={row.filePath || "Choose a file"}
            >
              {row.fileName ? (
                <span className="mp-fname">{row.fileName}</span>
              ) : (
                <span className="mp-pick">Choose file…</span>
              )}
            </button>
          ) : (
            <VariableField
              variant="cell"
              value={row.value || ""}
              onChange={(value) => update(row.id, { value })}
              variables={variables}
              placeholder="Value"
              quickVariable={quickVariable}
            />
          )}
          <button
            className="icon-btn danger"
            title="Remove field"
            onClick={() => onChange(rows.filter((item) => item.id !== row.id))}
          >
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      <button className="kv-add" onClick={() => onChange([...rows, newMultipartRow()])}>
        <Plus size={13} /> Add field
      </button>
    </div>
  );
}

function AuthEditor({
  draft,
  onChange,
  variables,
  environment,
  quickVariable
}: {
  draft: ApiRequest;
  onChange: (draft: ApiRequest) => void;
  variables: VarInfo[];
  environment: Environment | null;
  quickVariable?: QuickVariableTarget;
}) {
  const auth = draft.auth || { type: "none" as AuthType, addTo: "header" as const };
  const patch = (next: Partial<ApiRequest["auth"]>) => onChange({ ...draft, auth: { ...auth, ...next } });
  const selectType = (type: AuthType) =>
    patch(type === "oauth2" && !auth.oauth2 ? { type, oauth2: OAUTH2_DEFAULTS } : { type });
  return (
    <div className="auth-editor">
      <label className="field-label">
        Type
        <select value={auth.type} onChange={(event) => selectType(event.target.value as AuthType)}>
          <option value="none">No Auth</option>
          <option value="bearer">Bearer Token</option>
          <option value="basic">Basic Auth</option>
          <option value="apikey">API Key</option>
          <option value="oauth2">OAuth 2.0</option>
        </select>
      </label>
      {auth.type === "none" && <p className="muted">No authorization is attached to this request.</p>}
      {auth.type === "bearer" && (
        <label className="field-label">
          Token
          <VariableField
            value={auth.token || ""}
            onChange={(token) => patch({ token })}
            variables={variables}
            placeholder="Token or {{variable}}"
            quickVariable={quickVariable}
          />
        </label>
      )}
      {auth.type === "basic" && (
        <div className="auth-grid">
          <label className="field-label">
            Username
            <VariableField
              value={auth.username || ""}
              onChange={(username) => patch({ username })}
              variables={variables}
              quickVariable={quickVariable}
            />
          </label>
          <label className="field-label">
            Password
            <input
              type="password"
              value={auth.password || ""}
              onChange={(event) => patch({ password: event.target.value })}
            />
          </label>
        </div>
      )}
      {auth.type === "apikey" && (
        <div className="auth-grid three">
          <label className="field-label">
            Key
            <VariableField
              value={auth.key || ""}
              onChange={(key) => patch({ key })}
              variables={variables}
              placeholder="X-Api-Key"
              quickVariable={quickVariable}
            />
          </label>
          <label className="field-label">
            Value
            <VariableField
              value={auth.value || ""}
              onChange={(value) => patch({ value })}
              variables={variables}
              quickVariable={quickVariable}
            />
          </label>
          <label className="field-label">
            Add to
            <select
              value={auth.addTo || "header"}
              onChange={(event) => patch({ addTo: event.target.value as "header" | "query" })}
            >
              <option value="header">Header</option>
              <option value="query">Query</option>
            </select>
          </label>
        </div>
      )}
      {auth.type === "oauth2" && (
        <OAuth2Editor
          key={draft.id}
          requestId={draft.id}
          config={auth.oauth2 || OAUTH2_DEFAULTS}
          environment={environment}
          variables={variables}
          onChange={(oauth2) => patch({ oauth2 })}
          quickVariable={quickVariable}
        />
      )}
    </div>
  );
}

type ScriptKind = "prerequest" | "tests";

const SCRIPT_HINTS: Record<ScriptKind, string> = {
  prerequest: `// Pre-Run script — runs before the request is sent.\n//   ot.setVar("key", "value")  — stage a variable for this send ({{key}})\n//   ot.env.get("key")          — read an environment variable\n//   ot.uuid(), ot.timestamp()\n//\n// Pick a snippet on the left, or write your own JavaScript here.`,
  tests: `// Post-Run script — runs after the response arrives.\n//   ot.test(name, fn)          — register an assertion (pass/fail shows in the Tests tab)\n//   ot.expect(value).toBe / .toEqual / .toContain / .toBeLessThan /\n//     .toBeGreaterThan / .toBeDefined / .toBeTruthy / .toMatch\n//   ot.response = { status, ok, headers, json, text, durationMs, sizeBytes }\n//   ot.setVar("key", value)    — save a value to the active environment\n//\n// Pick a validation snippet on the left, or write your own JavaScript here.`
};

function ScriptEditor({
  kind,
  value,
  onChange
}: {
  kind: ScriptKind;
  value: string;
  onChange: (next: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [railOpen, setRailOpen] = useState(true);
  const [snippetFilter, setSnippetFilter] = useState("");
  const snippets = SNIPPETS[kind];

  // Filter by label/description/category, then group by category preserving source order.
  const groups = useMemo(() => {
    const q = snippetFilter.trim().toLowerCase();
    const matched = q
      ? snippets.filter(
          (s) =>
            s.label.toLowerCase().includes(q) ||
            s.description.toLowerCase().includes(q) ||
            s.category.toLowerCase().includes(q)
        )
      : snippets;
    const out: { category: string; items: typeof snippets }[] = [];
    for (const snippet of matched) {
      let group = out.find((g) => g.category === snippet.category);
      if (!group) {
        group = { category: snippet.category, items: [] };
        out.push(group);
      }
      group.items.push(snippet);
    }
    return out;
  }, [snippets, snippetFilter]);

  function insertSnippet(code: string) {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    // Drop the snippet on its own line when appending to existing content.
    const atBlankSpot =
      start === 0 || /\n\s*$/.test(value.slice(0, start)) || value.slice(0, start).trim() === "";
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
          <label className="snippet-search">
            <Search size={12} />
            <input
              value={snippetFilter}
              onChange={(event) => setSnippetFilter(event.target.value)}
              placeholder="Search snippets…"
              spellCheck={false}
            />
          </label>
          <div className="snippet-list">
            {groups.map((group) => (
              <div key={group.category} className="snippet-group">
                <div className="snippet-cat">{group.category}</div>
                {group.items.map((snippet) => (
                  <button
                    key={snippet.label}
                    className="snippet-item"
                    title={`${snippet.description}\n\n${snippet.code}`}
                    onClick={() => insertSnippet(snippet.code)}
                  >
                    <Plus size={12} />
                    <span>{snippet.label}</span>
                  </button>
                ))}
              </div>
            ))}
            {!groups.length && <div className="snippet-empty">No snippets match “{snippetFilter}”.</div>}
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
            {kind === "prerequest"
              ? "Runs before the request is sent"
              : "Runs after the response — assertions & validation"}
          </span>
          {value.trim() && (
            <button className="script-clear" onClick={() => onChange("")} title="Clear script">
              Clear
            </button>
          )}
        </div>
        <CodeEditor textareaRef={ref} value={value} onChange={onChange} placeholder={SCRIPT_HINTS[kind]} />
      </div>
    </div>
  );
}

type Props = {
  draft: ApiRequest;
  onChange: (draft: ApiRequest) => void;
  variables: VarInfo[];
  environment: Environment | null;
  quickVariable?: QuickVariableTarget;
};

export function RequestEditor({ draft, onChange, variables, environment, quickVariable }: Props) {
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

  // Variables referenced anywhere in this request that resolve to no scope — they'd silently
  // expand to "" on send. Surfaced as a banner so it's caught before sending, not after.
  const unresolved = useMemo(() => {
    const known = new Map(variables.map((v) => [v.name, v]));
    return unresolvedNames(requestText(draft), known);
  }, [draft, variables]);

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
          <button
            key={item.id}
            className={`section-tab ${section === item.id ? "active" : ""}`}
            onClick={() => setSection(item.id)}
          >
            {item.label}
            {item.badge ? <span className="tab-count">{item.badge}</span> : null}
            {item.dot ? <span className="tab-dot" /> : null}
          </button>
        ))}
      </div>

      {unresolved.length > 0 && (
        <div className="req-unresolved" role="status">
          <AlertTriangle size={13} />
          <span>
            {unresolved.length} unresolved variable{unresolved.length > 1 ? "s" : ""} — sent as empty:{" "}
            {unresolved.map((name) => (
              <code key={name}>{`{{${name}}}`}</code>
            ))}
          </span>
        </div>
      )}

      <div className="section-body">
        {section === "params" && (
          <>
            <div className="section-caption">Query Params</div>
            <KVTable
              label="param"
              rows={draft.query}
              onChange={(query) => onChange({ ...draft, query })}
              variables={variables}
              quickVariable={quickVariable}
            />
          </>
        )}
        {section === "headers" && (
          <>
            <div className="section-caption">Headers</div>
            <KVTable
              label="header"
              rows={draft.headers}
              onChange={(headers) => onChange({ ...draft, headers })}
              variables={variables}
              quickVariable={quickVariable}
            />
          </>
        )}
        {section === "auth" && (
          <AuthEditor
            draft={draft}
            onChange={onChange}
            variables={variables}
            environment={environment}
            quickVariable={quickVariable}
          />
        )}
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
                <option value="multipart">Form Data (multipart)</option>
                <option value="graphql">GraphQL</option>
              </select>
              {bodyType === "json" && (
                <button className="icon-btn" title="Format JSON" onClick={prettifyBody}>
                  <WandSparkles size={14} />
                </button>
              )}
              {bodyIsInvalidJson && <span className="field-error">Body is not valid JSON.</span>}
            </div>
            {bodyType === "form" && (
              <KVTable
                label="field"
                rows={draft.formRows || []}
                onChange={(formRows) => onChange({ ...draft, formRows })}
                variables={variables}
                quickVariable={quickVariable}
              />
            )}
            {bodyType === "multipart" && (
              <MultipartEditor
                rows={draft.formData || []}
                onChange={(formData) => onChange({ ...draft, formData })}
                variables={variables}
                quickVariable={quickVariable}
              />
            )}
            {bodyType === "graphql" && (
              <div className="graphql-editor">
                <label className="graphql-field">
                  <span>Query</span>
                  <VariableField
                    variant="code"
                    multiline
                    value={draft.graphql?.query || ""}
                    onChange={(query) =>
                      onChange({ ...draft, graphql: { variables: draft.graphql?.variables || "", query } })
                    }
                    variables={variables}
                    placeholder={"query {\n  users {\n    id\n    name\n  }\n}"}
                    quickVariable={quickVariable}
                  />
                </label>
                <label className="graphql-field">
                  <span>Variables (JSON)</span>
                  <VariableField
                    variant="code"
                    multiline
                    className="vf-gqlvars"
                    value={draft.graphql?.variables || ""}
                    onChange={(vars) =>
                      onChange({ ...draft, graphql: { query: draft.graphql?.query || "", variables: vars } })
                    }
                    variables={variables}
                    placeholder={'{ "id": 1 }'}
                    quickVariable={quickVariable}
                  />
                </label>
              </div>
            )}
            {(bodyType === "json" || bodyType === "text") && (
              <VariableField
                variant="code"
                multiline
                className={bodyIsInvalidJson ? "invalid" : ""}
                value={draft.body}
                onChange={(body) => onChange({ ...draft, body })}
                variables={variables}
                placeholder={bodyType === "json" ? '{ "hello": "orbit" }' : "Raw body text"}
                quickVariable={quickVariable}
              />
            )}
            {bodyType === "none" && <p className="muted">This request has no body.</p>}
          </div>
        )}
        {section === "prerequest" && (
          <ScriptEditor
            kind="prerequest"
            value={draft.preRequestScript || ""}
            onChange={(next) => onChange({ ...draft, preRequestScript: next })}
          />
        )}
        {section === "tests" && (
          <ScriptEditor
            kind="tests"
            value={draft.testScript || ""}
            onChange={(next) => onChange({ ...draft, testScript: next })}
          />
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
                    settings: {
                      followRedirects: true,
                      ...draft.settings,
                      timeoutMs: Number(event.target.value) || 60000
                    }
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
                    settings: {
                      timeoutMs: 60000,
                      followRedirects: true,
                      ...draft.settings,
                      insecureTLS: event.target.checked
                    }
                  })
                }
              />
              Skip TLS verification (insecure)
            </label>
            {draft.settings?.insecureTLS && (
              <p className="field-warning">
                ⚠ Certificate errors are ignored for this request only. Use just for testing — it removes
                protection against impersonation. Never enable for sensitive endpoints.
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
