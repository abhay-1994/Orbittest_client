import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, KeyRound, Loader2, LogIn, RefreshCw, Trash2 } from "lucide-react";
import type { Environment, OAuth2Config, OAuth2Meta, OAuth2Result } from "../vite-env";
import type { VarInfo } from "../lib/variable-scan";
import { VariableField, type QuickVariableTarget } from "./VariableField";

const DEFAULTS: OAuth2Config = {
  grant: "authorization_code",
  usePkce: true,
  clientAuth: "body",
  addTo: "header",
  headerPrefix: "Bearer",
  redirectUri: "http://localhost/callback"
};

function expiryLabel(meta: OAuth2Meta | null): { text: string; tone: "ok" | "warn" } | null {
  if (!meta?.hasToken) return null;
  if (!meta.expiresAt) return { text: "Active token (no expiry)", tone: "ok" };
  const ms = meta.expiresAt - Date.now();
  if (ms <= 0)
    return { text: meta.hasRefresh ? "Expired — will auto-refresh on send" : "Token expired", tone: "warn" };
  const mins = Math.round(ms / 60000);
  return { text: mins >= 1 ? `Active — expires in ${mins} min` : "Active — expires in <1 min", tone: "ok" };
}

export function OAuth2Editor({
  requestId,
  config,
  environment,
  variables,
  onChange,
  quickVariable
}: {
  requestId: string;
  config: OAuth2Config;
  environment: Environment | null;
  variables: VarInfo[];
  onChange: (config: OAuth2Config) => void;
  quickVariable?: QuickVariableTarget;
}) {
  const cfg = { ...DEFAULTS, ...config };
  const [meta, setMeta] = useState<OAuth2Meta | null>(null);
  const [secret, setSecret] = useState("");
  const [secretDirty, setSecretDirty] = useState(false);
  const [busy, setBusy] = useState<null | "authorize" | "fetch" | "clear">(null);
  const [error, setError] = useState("");

  // Load token metadata on mount. The parent keys this component by request id, so switching
  // requests remounts it — local state resets cleanly without a synchronous effect reset.
  useEffect(() => {
    let alive = true;
    window.orbit.oauth.meta(requestId).then((next) => {
      if (alive) setMeta(next);
    });
    return () => {
      alive = false;
    };
  }, [requestId]);

  const patch = (next: Partial<OAuth2Config>) => onChange({ ...cfg, ...next });

  // Persist a freshly-typed client secret to the encrypted store before any token op needs it.
  const flushSecret = useCallback(async () => {
    if (!secretDirty) return;
    const next = await window.orbit.oauth.setSecret(requestId, secret);
    setMeta(next);
    setSecretDirty(false);
  }, [secretDirty, secret, requestId]);

  const handleResult = (result: OAuth2Result) => {
    if (result.ok) {
      setMeta(result);
      setError("");
    } else {
      setError(result.error);
    }
  };

  const getToken = async () => {
    setBusy(cfg.grant === "authorization_code" ? "authorize" : "fetch");
    setError("");
    try {
      await flushSecret();
      const op =
        cfg.grant === "authorization_code" ? window.orbit.oauth.authorize : window.orbit.oauth.fetchToken;
      handleResult(await op(requestId, cfg, environment));
    } finally {
      setBusy(null);
    }
  };

  const clear = async () => {
    setBusy("clear");
    try {
      setMeta(await window.orbit.oauth.clearToken(requestId));
      setError("");
    } finally {
      setBusy(null);
    }
  };

  const isCode = cfg.grant === "authorization_code";
  const status = expiryLabel(meta);

  return (
    <div className="oauth2-editor">
      <div className="auth-grid">
        <label className="field-label">
          Grant type
          <select
            value={cfg.grant}
            onChange={(event) => patch({ grant: event.target.value as OAuth2Config["grant"] })}
          >
            <option value="authorization_code">Authorization Code (PKCE)</option>
            <option value="client_credentials">Client Credentials</option>
          </select>
        </label>
        <label className="field-label">
          Client authentication
          <select
            value={cfg.clientAuth}
            onChange={(event) => patch({ clientAuth: event.target.value as "body" | "basic" })}
          >
            <option value="body">Send client credentials in body</option>
            <option value="basic">Send as Basic Auth header</option>
          </select>
        </label>
      </div>

      {isCode && (
        <label className="field-label">
          Authorization URL
          <VariableField
            value={cfg.authUrl || ""}
            onChange={(authUrl) => patch({ authUrl })}
            variables={variables}
            placeholder="https://provider.com/authorize"
            quickVariable={quickVariable}
          />
        </label>
      )}

      <label className="field-label">
        Access Token URL
        <VariableField
          value={cfg.tokenUrl || ""}
          onChange={(tokenUrl) => patch({ tokenUrl })}
          variables={variables}
          placeholder="https://provider.com/oauth/token"
          quickVariable={quickVariable}
        />
      </label>

      <div className="auth-grid">
        <label className="field-label">
          Client ID
          <VariableField
            value={cfg.clientId || ""}
            onChange={(clientId) => patch({ clientId })}
            variables={variables}
            placeholder="client id"
            quickVariable={quickVariable}
          />
        </label>
        <label className="field-label">
          Client Secret
          <input
            type="password"
            value={secret}
            placeholder={meta?.hasSecret && !secretDirty ? "•••••••• (saved)" : "client secret"}
            onChange={(event) => {
              setSecret(event.target.value);
              setSecretDirty(true);
            }}
            onBlur={() => void flushSecret()}
          />
        </label>
      </div>

      <div className="auth-grid">
        <label className="field-label">
          Scope
          <VariableField
            value={cfg.scope || ""}
            onChange={(scope) => patch({ scope })}
            variables={variables}
            placeholder="openid profile email"
            quickVariable={quickVariable}
          />
        </label>
        {isCode ? (
          <label className="field-label">
            Redirect URI
            <VariableField
              value={cfg.redirectUri || ""}
              onChange={(redirectUri) => patch({ redirectUri })}
              variables={variables}
              placeholder="http://localhost/callback"
              quickVariable={quickVariable}
            />
          </label>
        ) : (
          <label className="field-label">
            Audience (optional)
            <VariableField
              value={cfg.audience || ""}
              onChange={(audience) => patch({ audience })}
              variables={variables}
              placeholder="https://api.example.com"
              quickVariable={quickVariable}
            />
          </label>
        )}
      </div>

      {isCode && (
        <label className="field-check">
          <input
            type="checkbox"
            checked={cfg.usePkce !== false}
            onChange={(event) => patch({ usePkce: event.target.checked })}
          />
          Use PKCE (recommended)
        </label>
      )}

      <div className="oauth2-token">
        <div className="oauth2-token-status">
          {status ? (
            <span className={`oauth2-status ${status.tone}`}>
              <CheckCircle2 size={14} />
              {status.text}
            </span>
          ) : (
            <span className="oauth2-status none">
              <KeyRound size={14} />
              No access token yet
            </span>
          )}
          {meta?.scope && <span className="oauth2-scope">scope: {meta.scope}</span>}
        </div>
        <div className="oauth2-token-actions">
          <button className="set-btn primary" onClick={() => void getToken()} disabled={busy !== null}>
            {busy === "authorize" || busy === "fetch" ? (
              <Loader2 size={14} className="spin" />
            ) : isCode ? (
              <LogIn size={14} />
            ) : (
              <RefreshCw size={14} />
            )}
            {isCode ? "Get New Access Token" : "Fetch Token"}
          </button>
          {meta?.hasToken && (
            <button
              className="set-btn"
              onClick={() => void clear()}
              disabled={busy !== null}
              title="Clear stored token"
            >
              <Trash2 size={14} />
              Clear
            </button>
          )}
        </div>
      </div>

      {error && <p className="oauth2-error">⚠ {error}</p>}
      <p className="set-note muted">
        The client secret and tokens are stored encrypted on this machine (never in the workspace file).
        Tokens auto-refresh on send when expired.
      </p>
    </div>
  );
}
