import React, { useEffect, useState } from "react";
import {
  Blocks,
  Check,
  Copy,
  Database,
  FileLock2,
  Globe,
  Info,
  KeyRound,
  Keyboard,
  Network,
  Palette,
  RefreshCw,
  Settings as SettingsIcon,
  ShieldCheck,
  X
} from "lucide-react";
import type { AppInfo, AppSettings, LicenseActivateResult, LicenseState, UpdateStatus } from "../vite-env";
import { ACCENTS, AUTO_THEME_ID, THEMES } from "../lib/theme";

type Section = "general" | "themes" | "shortcuts" | "data" | "license" | "addons" | "certificates" | "proxy" | "about";

type Props = {
  settings: AppSettings;
  appInfo: AppInfo | null;
  license: LicenseState;
  onActivateLicense: (key: string) => Promise<LicenseActivateResult>;
  onDeactivateLicense: () => void;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
  onExportWorkspace: () => void;
  onExportGit: () => void;
  onImportCollection: () => void;
  onClearHistory: () => void;
  onOpenWorkspaceFolder: () => void;
  onOpenVariables: () => void;
};

const NAV: Array<{ id: Section; label: string; icon: React.ReactNode }> = [
  { id: "general", label: "General", icon: <SettingsIcon size={15} /> },
  { id: "themes", label: "Themes", icon: <Palette size={15} /> },
  { id: "shortcuts", label: "Shortcuts", icon: <Keyboard size={15} /> },
  { id: "data", label: "Data", icon: <Database size={15} /> },
  { id: "license", label: "License", icon: <KeyRound size={15} /> },
  { id: "addons", label: "Add-ons", icon: <Blocks size={15} /> },
  { id: "certificates", label: "Certificates", icon: <FileLock2 size={15} /> },
  { id: "proxy", label: "Proxy", icon: <Network size={15} /> },
  { id: "about", label: "About", icon: <Info size={15} /> }
];

const SHORTCUTS: Array<[string, string]> = [
  ["Ctrl + Enter", "Send the current request"],
  ["Ctrl + S", "Save the current request"],
  ["Ctrl + K", "Open the search / command palette"],
  ["Ctrl + W", "Close the current tab"],
  ["Esc", "Close an open menu or dialog"]
];

function Toggle({ checked, disabled, onChange }: { checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      className={`set-toggle ${checked ? "on" : ""}`}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      aria-pressed={checked}
    >
      <span className="set-toggle-knob" />
    </button>
  );
}

function Row({
  title,
  desc,
  badge,
  disabled,
  control
}: {
  title: string;
  desc?: string;
  badge?: string;
  disabled?: boolean;
  control: React.ReactNode;
}) {
  return (
    <div className={`set-row ${disabled ? "disabled" : ""}`}>
      <div className="set-row-text">
        <div className="set-row-title">
          {title}
          {badge && <span className="set-badge">{badge}</span>}
        </div>
        {desc && <div className="set-row-desc">{desc}</div>}
      </div>
      <div className="set-row-control">{control}</div>
    </div>
  );
}

function NumberField({ value, unit, onChange, disabled }: { value: number; unit: string; onChange: (value: number) => void; disabled?: boolean }) {
  const [text, setText] = useState(String(value));
  return (
    <div className="set-number">
      <input
        type="number"
        min={0}
        disabled={disabled}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => onChange(Math.max(0, Number(text) || 0))}
        onKeyDown={(event) => event.key === "Enter" && (event.target as HTMLInputElement).blur()}
      />
      <span className="set-unit">{unit}</span>
    </div>
  );
}

const EMPTY_CERT = { host: "", certPath: "", keyPath: "", passphrase: "" };

export function SettingsModal(props: Props) {
  const { settings } = props;
  const [section, setSection] = useState<Section>("general");
  const [certDraft, setCertDraft] = useState(EMPTY_CERT);

  async function pickInto(field: "certPath" | "keyPath", title: string) {
    const picked = await window.orbit.app.pickFile(title);
    if (picked) setCertDraft((prev) => ({ ...prev, [field]: picked }));
  }

  function addClientCert() {
    if (!certDraft.host.trim() || !certDraft.certPath || !certDraft.keyPath) return;
    const next = [...(settings.clientCerts || []), { id: `cert-${crypto.randomUUID()}`, ...certDraft, host: certDraft.host.trim() }];
    props.onUpdate({ clientCerts: next });
    setCertDraft(EMPTY_CERT);
  }

  function removeClientCert(id: string) {
    props.onUpdate({ clientCerts: (settings.clientCerts || []).filter((cert) => cert.id !== id) });
  }

  const baseName = (p: string) => p.split(/[\\/]/).pop() || p;

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && props.onClose()}>
      <div className="settings-window">
        <nav className="settings-nav">
          {NAV.map((item) => (
            <button key={item.id} className={`settings-nav-item ${section === item.id ? "active" : ""}`} onClick={() => setSection(item.id)}>
              {item.icon}
              {item.label}
            </button>
          ))}
        </nav>

        <div className="settings-content">
          <header className="settings-header">
            <h2>{NAV.find((item) => item.id === section)?.label}</h2>
            <button className="icon-btn" onClick={props.onClose} title="Close">
              <X size={18} />
            </button>
          </header>

          <div className="settings-scroll">
            {section === "general" && (
              <>
                <div className="set-group-title">Request</div>
                <Row
                  title="HTTP version"
                  badge="NEW"
                  desc="Select the HTTP version to use for sending the request."
                  disabled
                  control={
                    <select className="set-select" disabled value="auto">
                      <option value="auto">Auto</option>
                    </select>
                  }
                />
                <Row
                  title="Request timeout"
                  desc="How long a request waits for a response before timing out. Set to 0 to never time out."
                  control={<NumberField value={settings.requestTimeoutMs} unit="ms" onChange={(v) => props.onUpdate({ requestTimeoutMs: v })} />}
                />
                <Row
                  title="Max response size"
                  desc="Maximum size of a response to download. Set to 0 to download a response of any size."
                  control={<NumberField value={settings.maxResponseSizeMb} unit="MB" onChange={(v) => props.onUpdate({ maxResponseSizeMb: v })} />}
                />
                <Row
                  title="SSL certificate verification"
                  desc="Verify the server's TLS certificate. Turn off to allow self-signed or misconfigured certificates."
                  control={<Toggle checked={settings.sslVerify} onChange={(v) => props.onUpdate({ sslVerify: v })} />}
                />
                <Row
                  title="SSL/TLS key log"
                  desc="Enable SSL/TLS session key logging for debugging encrypted connections (requires restart)."
                  disabled
                  control={<Toggle checked={settings.sslKeyLog} disabled onChange={(v) => props.onUpdate({ sslKeyLog: v })} />}
                />
                <Row
                  title="Disable cookies"
                  desc="Don't capture Set-Cookie headers from responses."
                  control={<Toggle checked={settings.disableCookies} onChange={(v) => props.onUpdate({ disableCookies: v })} />}
                />
                <Row
                  title="Response format detection"
                  desc="Auto parses JSON-looking bodies; JSON always attempts to parse the response as JSON."
                  control={
                    <div className="set-radio-group">
                      <label className={`set-radio ${settings.responseFormat === "auto" ? "active" : ""}`}>
                        <input type="radio" checked={settings.responseFormat === "auto"} onChange={() => props.onUpdate({ responseFormat: "auto" })} />
                        Auto
                      </label>
                      <label className={`set-radio ${settings.responseFormat === "json" ? "active" : ""}`}>
                        <input type="radio" checked={settings.responseFormat === "json"} onChange={() => props.onUpdate({ responseFormat: "json" })} />
                        JSON
                      </label>
                    </div>
                  }
                />
              </>
            )}

            {section === "themes" && (
              <>
                <div className="set-group-title">Theme</div>
                <div className="theme-grid">
                  {THEMES.map((theme) => (
                    <button
                      key={theme.id}
                      className={`theme-card ${settings.theme === theme.id ? "active" : ""}`}
                      onClick={() => props.onUpdate({ theme: theme.id })}
                    >
                      <span className="theme-swatch" data-theme-preview={theme.id}>
                        <span />
                        <span />
                        <span />
                      </span>
                      {theme.name}
                    </button>
                  ))}
                  <button
                    className={`theme-card ${settings.theme === AUTO_THEME_ID ? "active" : ""}`}
                    onClick={() => props.onUpdate({ theme: AUTO_THEME_ID })}
                  >
                    <span className="theme-swatch" data-theme-preview="auto">
                      <span />
                      <span />
                      <span />
                    </span>
                    Auto (match system)
                  </button>
                </div>
                <div className="set-group-title">Accent color</div>
                <div className="accent-row">
                  {ACCENTS.map((accent) => (
                    <button
                      key={accent.id}
                      className={`accent-dot ${settings.accent === accent.id ? "active" : ""}`}
                      style={{ background: accent.color }}
                      title={accent.name}
                      onClick={() => props.onUpdate({ accent: accent.id })}
                    />
                  ))}
                </div>

                <div className="set-group-title">UI scale</div>
                <Row
                  title="Interface zoom"
                  desc="Scale the whole UI. Also adjustable with Ctrl/Cmd +, −, and 0 to reset."
                  control={
                    <select
                      className="set-select"
                      value={String(settings.uiScale ?? 1)}
                      onChange={(event) => props.onUpdate({ uiScale: Number(event.target.value) })}
                    >
                      <option value="0.8">80%</option>
                      <option value="0.85">85%</option>
                      <option value="0.9">90%</option>
                      <option value="0.95">95%</option>
                      <option value="1">100%</option>
                      <option value="1.1">110%</option>
                      <option value="1.25">125%</option>
                    </select>
                  }
                />
              </>
            )}

            {section === "shortcuts" && (
              <>
                <div className="set-group-title">Keyboard shortcuts</div>
                <div className="shortcut-list">
                  {SHORTCUTS.map(([keys, desc]) => (
                    <div key={keys} className="shortcut-row">
                      <span className="shortcut-desc">{desc}</span>
                      <kbd className="shortcut-keys">{keys}</kbd>
                    </div>
                  ))}
                </div>
              </>
            )}

            {section === "data" && (
              <>
                <div className="set-group-title">Workspace</div>
                <Row
                  title="Workspace file"
                  desc={props.appInfo?.workspaceFile || "—"}
                  control={
                    <button className="set-btn" onClick={props.onOpenWorkspaceFolder}>
                      Show in folder
                    </button>
                  }
                />
                <Row title="Variables & environments" desc="Manage global, collection, and environment variables." control={<button className="set-btn" onClick={props.onOpenVariables}>Open</button>} />
                <div className="set-group-title">Import / Export</div>
                <Row title="Export workspace" desc="Save collections and environments to a single JSON file." control={<button className="set-btn" onClick={props.onExportWorkspace}>Export</button>} />
                <Row title="Git-friendly export" desc="Write a folder with one stably-ordered file per collection (history excluded) — ideal for version control." control={<button className="set-btn" onClick={props.onExportGit}>Export folder</button>} />
                <Row title="Import Postman / Orbittest" desc="Import a Postman v2.1 collection or an Orbittest_Client export." control={<button className="set-btn" onClick={props.onImportCollection}>Import</button>} />
                <Row title="Clear flight recorder" desc="Delete all recorded request history. Cannot be undone." control={<button className="set-btn danger" onClick={props.onClearHistory}>Clear history</button>} />
              </>
            )}

            {section === "license" && (
              <LicensePane license={props.license} onActivate={props.onActivateLicense} onDeactivate={props.onDeactivateLicense} />
            )}

            {section === "addons" && (
              <div className="set-empty">
                <Blocks size={28} />
                <strong>No add-ons installed</strong>
                <span>Add-ons let you extend Orbittest_Client with extra protocols and tools. None are installed yet.</span>
              </div>
            )}

            {section === "certificates" && (
              <>
                <div className="set-group-title">TLS certificates</div>
                <p className="set-note">
                  Orbittest_Client verifies server certificates by default. To accept self-signed or misconfigured certificates you
                  can turn off <strong>SSL certificate verification</strong> globally (General), or enable
                  <strong> Skip TLS verification</strong> on a single request's Settings tab.
                </p>
                <Row
                  title="SSL certificate verification"
                  desc="Global default for verifying server TLS certificates."
                  control={<Toggle checked={settings.sslVerify} onChange={(v) => props.onUpdate({ sslVerify: v })} />}
                />

                <div className="set-group-title">Client certificates (mTLS)</div>
                <p className="set-note">
                  Attach a client certificate per host. When a request's host matches, Orbittest_Client presents the certificate
                  during the TLS handshake. Use <code>*.example.com</code> to match subdomains.
                </p>

                {(settings.clientCerts || []).map((cert) => (
                  <div key={cert.id} className="cert-row">
                    <div className="cert-info">
                      <span className="cert-host">{cert.host}</span>
                      <span className="cert-files">
                        {baseName(cert.certPath)} · {baseName(cert.keyPath)}
                        {cert.passphrase ? " · passphrase" : ""}
                      </span>
                    </div>
                    <button className="icon-btn danger" title="Remove" onClick={() => removeClientCert(cert.id)}>
                      <X size={14} />
                    </button>
                  </div>
                ))}
                {!(settings.clientCerts || []).length && <p className="set-note muted">No client certificates configured.</p>}

                <div className="cert-form">
                  <input
                    className="set-text"
                    placeholder="Host (e.g. api.example.com or *.example.com)"
                    value={certDraft.host}
                    onChange={(event) => setCertDraft({ ...certDraft, host: event.target.value })}
                    spellCheck={false}
                  />
                  <div className="cert-form-row">
                    <button className="set-btn" onClick={() => pickInto("certPath", "Select client certificate (.pem/.crt)")}>
                      {certDraft.certPath ? baseName(certDraft.certPath) : "Choose cert…"}
                    </button>
                    <button className="set-btn" onClick={() => pickInto("keyPath", "Select private key (.pem/.key)")}>
                      {certDraft.keyPath ? baseName(certDraft.keyPath) : "Choose key…"}
                    </button>
                    <input
                      className="set-text cert-pass"
                      type="password"
                      placeholder="Passphrase (optional)"
                      value={certDraft.passphrase}
                      onChange={(event) => setCertDraft({ ...certDraft, passphrase: event.target.value })}
                    />
                    <button className="set-btn" onClick={addClientCert} disabled={!certDraft.host.trim() || !certDraft.certPath || !certDraft.keyPath}>
                      Add
                    </button>
                  </div>
                </div>
              </>
            )}

            {section === "proxy" && (
              <>
                <div className="set-group-title">Proxy</div>
                <p className="set-note">Route all requests through an HTTP/HTTPS proxy. Leave blank to connect directly.</p>
                <Row
                  title="Proxy URL"
                  desc="e.g. http://127.0.0.1:8080 or http://user:pass@host:port"
                  control={
                    <input
                      className="set-text"
                      value={settings.proxyUrl}
                      placeholder="No proxy"
                      spellCheck={false}
                      onChange={(event) => props.onUpdate({ proxyUrl: event.target.value })}
                    />
                  }
                />
              </>
            )}

            {section === "about" && (
              <div className="about-pane">
                <img src="./orbLogo.png" alt="" width={64} height={64} />
                <h3>{props.appInfo?.name || "Orbittest_Client"}</h3>
                <span className="about-version">Version {props.appInfo?.version || "1.0.1"}</span>
                <div className="about-grid">
                  <span>Platform</span>
                  <code>{props.appInfo?.platform || "—"}</code>
                </div>
                <a className="about-link" href="https://orbittest.dev" target="_blank" rel="noreferrer">
                  <Globe size={14} />
                  orbittest.dev
                </a>
                <UpdatesRow />
                <p className="set-note muted">Local-first API testing — no account, no cloud.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const TIER_LABEL: Record<string, string> = { pro: "Full (Pro)", limited: "Limited", free: "Free" };

const STATUS_NOTE: Record<string, string> = {
  active: "Your license is active.",
  expired: "This key has expired — running on the free tier. Renew to restore full access.",
  machine_mismatch: "The stored key is not valid.",
  invalid: "The stored key is not valid.",
  clock_tamper: "Your system clock looks wrong. Fix the date to restore your license.",
  unlicensed: "No license key activated. Core API testing is fully available on the free tier."
};

/** License pane: shows the machine ID for issuing keys, current status, and key activation. */
function LicensePane({
  license,
  onActivate,
  onDeactivate
}: {
  license: LicenseState;
  onActivate: (key: string) => Promise<LicenseActivateResult>;
  onDeactivate: () => void;
}) {
  const [keyInput, setKeyInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const isPro = license.capabilities.tier === "pro";

  const copyMachineId = async () => {
    try {
      await navigator.clipboard.writeText(license.machineId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard may be unavailable */
    }
  };

  const activate = async () => {
    if (!keyInput.trim()) return;
    setBusy(true);
    setError("");
    const result = await onActivate(keyInput.trim());
    setBusy(false);
    if (result.ok) setKeyInput("");
    else setError(result.reason);
  };

  return (
    <>
      <div className="set-group-title">Status</div>
      <div className={`lic-status ${isPro ? "pro" : "free"}`}>
        <ShieldCheck size={20} />
        <div className="lic-status-text">
          <div className="lic-status-title">
            {TIER_LABEL[license.capabilities.tier] || "Free"} plan
            {license.name && license.status === "active" ? ` · ${license.name}` : ""}
          </div>
          <div className="lic-status-desc">{STATUS_NOTE[license.status] || ""}</div>
          {license.status === "active" && (
            <div className="lic-status-desc">Expires: {license.exp || "never"}</div>
          )}
        </div>
      </div>

      <div className="set-group-title">Unlocked features</div>
      <div className="lic-feats">
        <FeatureRow ok={isPro} label="HTML / JSON run report" />
        <FeatureRow ok={isPro} label="Ghost mock server" />
        <FeatureRow
          ok
          label="Network capture (Beacon)"
          note={isPro ? "unlimited" : `${Math.round(license.capabilities.beaconSessionMs / 60000)}-min sessions`}
        />
        <FeatureRow ok label="Unlimited request sending & history" />
        <FeatureRow ok label="Data-driven runs (CSV / JSON)" />
        <FeatureRow ok={isPro} label={`Collections (${isPro ? "unlimited" : `up to ${license.capabilities.maxCollections}`})`} />
      </div>

      {isPro ? (
        <>
          <div className="set-group-title">Manage</div>
          <Row
            title="Deactivate license"
            desc="Remove the key from this computer. You can re-activate it later."
            control={<button className="set-btn danger" onClick={onDeactivate}>Deactivate</button>}
          />
        </>
      ) : (
        <>
          <div className="set-group-title">Activate a key</div>
          <p className="set-note">
            Keys are locked to this computer. Send the <strong>Machine ID</strong> below to get a key, then paste it here.
            Everything is verified offline — no account, no internet required.
          </p>

          <div className="lic-machine">
            <span className="lic-machine-label">Machine ID</span>
            <code className="lic-machine-id">{license.machineId || "—"}</code>
            <button className="set-btn" onClick={() => void copyMachineId()} title="Copy Machine ID">
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>

          <textarea
            className="lic-key-input"
            placeholder="Paste your license key (OTL1.…)"
            value={keyInput}
            spellCheck={false}
            rows={3}
            onChange={(event) => setKeyInput(event.target.value)}
          />
          {error && <p className="set-note danger">{error}</p>}
          <div className="lic-actions">
            <button className="set-btn primary" onClick={() => void activate()} disabled={busy || !keyInput.trim()}>
              {busy ? "Activating…" : "Activate"}
            </button>
          </div>
        </>
      )}
    </>
  );
}

function FeatureRow({ ok, label, note }: { ok: boolean; label: string; note?: string }) {
  return (
    <div className={`lic-feat ${ok ? "on" : "off"}`}>
      {ok ? <Check size={15} /> : <KeyRound size={14} />}
      <span>{label}</span>
      {note && <span className="lic-feat-note">{note}</span>}
      {!ok && <span className="lic-feat-tag">Full license</span>}
    </div>
  );
}

/** About-pane control: manual update check + live status, driven by the main-process updater. */
function UpdatesRow() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => window.orbit.updates.onStatus(setStatus), []);

  const check = async () => {
    setChecking(true);
    const result = await window.orbit.updates.check();
    setChecking(false);
    if (!result.ok) setStatus({ state: "error", message: result.message || "Update check failed" });
    else if (!result.version) setStatus({ state: "none" });
  };

  const label = (() => {
    if (checking) return "Checking…";
    if (!status) return "";
    switch (status.state) {
      case "checking":
        return "Checking for updates…";
      case "available":
        return `Update ${status.version ?? ""} found — downloading…`;
      case "downloading":
        return `Downloading… ${status.percent}%`;
      case "downloaded":
        return `Update ${status.version ?? ""} ready`;
      case "none":
        return "You're on the latest version";
      case "error":
        return status.message || "Update check failed";
    }
  })();

  return (
    <div className="about-updates">
      {status?.state === "downloaded" ? (
        <button className="about-link" onClick={() => void window.orbit.updates.install()}>
          <RefreshCw size={14} />
          Restart &amp; install update
        </button>
      ) : (
        <button className="about-link" onClick={() => void check()} disabled={checking}>
          <RefreshCw size={14} />
          Check for updates
        </button>
      )}
      {label && <span className="about-update-status">{label}</span>}
    </div>
  );
}
