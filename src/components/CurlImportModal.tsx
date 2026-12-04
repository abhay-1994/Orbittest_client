import React, { useMemo, useState } from "react";
import { Terminal, X } from "lucide-react";
import type { ApiRequest } from "../vite-env";
import { parseCurl } from "../lib/curl";

type Props = {
  onClose: () => void;
  onImport: (request: ApiRequest) => void;
};

export function CurlImportModal({ onClose, onImport }: Props) {
  const [text, setText] = useState("");

  const parsed = useMemo(() => (text.trim() ? parseCurl(text) : null), [text]);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="modal narrow">
        <header>
          <strong>
            <Terminal size={15} /> Import from cURL
          </strong>
          <button className="icon-btn" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </header>
        <div className="curl-body">
          <textarea
            autoFocus
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={`curl -X POST 'https://api.example.com/users' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"name": "Orbit"}'`}
            spellCheck={false}
          />
          {text.trim() && !parsed && <p className="field-error">Could not parse that as a cURL command.</p>}
          {parsed && (
            <p className="curl-preview">
              <span className={`method ${parsed.method.toLowerCase()}`}>{parsed.method}</span>
              <code>{parsed.url}</code>
              <small>
                {parsed.headers.length} header(s)
                {parsed.bodyType !== "none" ? ` · ${parsed.bodyType} body` : ""}
                {parsed.auth.type !== "none" ? ` · ${parsed.auth.type} auth` : ""}
              </small>
            </p>
          )}
        </div>
        <footer>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={!parsed} onClick={() => parsed && onImport(parsed)}>
            Import request
          </button>
        </footer>
      </div>
    </div>
  );
}
