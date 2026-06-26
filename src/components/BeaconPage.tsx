import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRightToLine,
  Ban,
  Download,
  Eraser,
  Globe,
  List,
  Lock,
  LockOpen,
  Play,
  RadioTower,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Timer,
  Trash2,
  X
} from "lucide-react";
import type { BeaconCaStatus, BeaconDetail, BeaconRow, BeaconState, LicenseState } from "../vite-env";
import { BeaconDashboard } from "./BeaconDashboard";

type Props = {
  license: LicenseState;
  onReplay: (detail: BeaconDetail) => void;
  onRunningChange?: (running: boolean) => void;
  onUpgrade?: () => void;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
};

const METHOD_FILTERS = ["ALL", "GET", "POST", "PUT", "PATCH", "DELETE", "CONNECT"];
const DISPLAY_CAP = 1000; // rows kept in the live view
const BODY_SIZES: Array<{ label: string; bytes: number }> = [
  { label: "256 KB", bytes: 256 * 1024 },
  { label: "1 MB", bytes: 1024 * 1024 },
  { label: "5 MB", bytes: 5 * 1024 * 1024 },
  { label: "10 MB", bytes: 10 * 1024 * 1024 }
];

const parseHosts = (text: string): string[] =>
  text
    .split(/[\n,]/)
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean);

function methodClass(method: string): string {
  return (
    { GET: "get", POST: "post", PUT: "put", PATCH: "patch", DELETE: "delete" }[method.toUpperCase()] || "other"
  );
}

function fmtBytes(n: number): string {
  if (!n) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function statusClass(row: BeaconRow): string {
  if (row.error) return "err";
  if (row.tunnel) return "tunnel";
  if (row.status >= 500) return "err";
  if (row.status >= 400) return "warn";
  return "ok";
}

function prettyBody(body: string, mime: string): string {
  if (mime.includes("json") || /^\s*[[{]/.test(body)) {
    try {
      return JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      /* leave as-is */
    }
  }
  return body;
}

export function BeaconPage({ license, onReplay, onRunningChange, onUpgrade, notify }: Props) {
  const allowed = license.capabilities.beacon;
  const [state, setState] = useState<BeaconState | null>(null);
  const [rows, setRows] = useState<BeaconRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [useSystemProxy, setUseSystemProxy] = useState(true);
  const [decrypt, setDecrypt] = useState(false);
  const [verifyUpstream, setVerifyUpstream] = useState(true);
  const [bodyCap, setBodyCap] = useState(1024 * 1024);
  const [decryptHostsText, setDecryptHostsText] = useState("");
  const [ca, setCa] = useState<BeaconCaStatus | null>(null);
  const [caBusy, setCaBusy] = useState(false);
  const [method, setMethod] = useState("ALL");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BeaconDetail | null>(null);
  const [detailTab, setDetailTab] = useState<"response" | "request">("response");
  const [expired, setExpired] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [showSettings, setShowSettings] = useState(false);
  const [view, setView] = useState<"traffic" | "dashboard">("traffic");
  const lastSeq = useRef(0);

  const running = Boolean(state?.running);
  const limited = license.capabilities.beaconSessionMs > 0; // free/limited tier = time-boxed sessions
  const sessionMinutes = Math.round(license.capabilities.beaconSessionMs / 60000);
  const remainingMs = running && state?.sessionEndsAt ? Math.max(0, state.sessionEndsAt - now) : 0;

  const refreshStatus = useCallback(async () => {
    setState(await window.orbit.beacon.status());
  }, []);

  const refreshCa = useCallback(async () => {
    setCa(await window.orbit.beacon.caStatus());
  }, []);

  useEffect(() => {
    void refreshStatus();
    void refreshCa();
  }, [refreshStatus, refreshCa]);

  // Mirror the running flag up so the activity-bar dot stays in sync.
  useEffect(() => {
    onRunningChange?.(running);
  }, [running, onRunningChange]);

  // Tick the session countdown once a second while a time-boxed session is running.
  useEffect(() => {
    if (!running || !state?.sessionEndsAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, state?.sessionEndsAt]);

  // Main wipes the records and stops capture when a free session's clock runs out.
  useEffect(() => {
    const off = window.orbit.beacon.onExpired(() => {
      setExpired(true);
      setRows([]);
      lastSeq.current = 0;
      setSelectedId(null);
      setDetail(null);
      void refreshStatus();
      notify(`Your free ${sessionMinutes}-minute Beacon session ended and the capture was cleared. Start again, or upgrade to Pro for unlimited capture.`, "info");
    });
    return off;
  }, [refreshStatus, notify, sessionMinutes]);

  // Live poll while capturing: pull only the rows newer than the last seq we've seen.
  useEffect(() => {
    if (!running) return;
    let active = true;
    const tick = async () => {
      const result = await window.orbit.beacon.list(lastSeq.current);
      if (!active) return;
      setState(result);
      if (result.rows.length) {
        lastSeq.current = result.rows[result.rows.length - 1].seq;
        setRows((prev) => {
          const next = [...result.rows.reverse(), ...prev];
          return next.length > DISPLAY_CAP ? next.slice(0, DISPLAY_CAP) : next;
        });
      }
    };
    const timer = window.setInterval(tick, 1000);
    void tick();
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [running]);

  async function start() {
    if (!allowed) {
      notify("Beacon traffic capture requires a full license. Activate one in Settings → License.", "error");
      return;
    }
    setBusy(true);
    setExpired(false);
    try {
      const result = await window.orbit.beacon.start({
        useSystemProxy,
        decrypt,
        verifyUpstream,
        bodyCap,
        decryptHosts: parseHosts(decryptHostsText)
      });
      setState(result);
      if (!result.running) {
        notify(result.error || "Could not start Beacon.", "error");
        return;
      }
      if (decrypt && ca && !ca.installed) {
        notify(
          ca.supported
            ? "HTTPS decryption is on, but the certificate isn't trusted yet — install it below or HTTPS sites will show errors."
            : "HTTPS decryption is on. Export the certificate and trust it manually (auto-install is Windows-only).",
          "info"
        );
      }
      if (useSystemProxy && result.systemProxy && !result.systemProxy.ok) {
        notify(
          result.systemProxy.unsupported
            ? `Capturing on 127.0.0.1:${result.port}. Point your client there manually — auto system-proxy is Windows-only.`
            : `Capturing on 127.0.0.1:${result.port}, but the system proxy could not be set automatically: ${result.systemProxy.error}`,
          "info"
        );
      } else {
        notify(useSystemProxy ? "Beacon is capturing your system traffic." : `Beacon listening on 127.0.0.1:${result.port}.`, "success");
      }
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    setBusy(true);
    try {
      setState(await window.orbit.beacon.stop());
      notify("Beacon stopped. Your proxy settings were restored.");
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    await window.orbit.beacon.clear();
    setRows([]);
    lastSeq.current = 0;
    setSelectedId(null);
    setDetail(null);
    void refreshStatus();
  }

  async function exportHar() {
    const result = await window.orbit.beacon.exportHar();
    if (result.ok) notify(`Exported ${result.count} exchange${result.count === 1 ? "" : "s"} to ${result.path}`, "success");
    else if (!result.canceled) notify(result.error || "Could not export the capture.", "error");
  }

  // Change decryption — applies live while running, otherwise stored for the next start.
  async function changeDecrypt(next: boolean) {
    setDecrypt(next);
    if (next && ca && !ca.installed) {
      notify(
        ca.supported
          ? "Install the certificate first, or HTTPS sites will show certificate errors."
          : "Export and trust the certificate manually before decrypting (Windows-only auto-install).",
        "info"
      );
    }
    if (running) setState(await window.orbit.beacon.setDecrypt(next));
  }

  async function installCert() {
    setCaBusy(true);
    try {
      const result = await window.orbit.beacon.caInstall();
      if (result.ok) notify("Beacon certificate installed and trusted on this machine.", "success");
      else notify(result.error || "Could not install the certificate.", "error");
      await refreshCa();
    } finally {
      setCaBusy(false);
    }
  }

  async function removeCert() {
    if (!window.confirm("Remove and untrust the Beacon certificate? HTTPS decryption will stop working until you install it again.")) return;
    setCaBusy(true);
    try {
      const result = await window.orbit.beacon.caRemove();
      if (result.ok) notify("Beacon certificate removed and untrusted.");
      else notify(result.error || "Could not remove the certificate.", "error");
      await refreshCa();
    } finally {
      setCaBusy(false);
    }
  }

  async function exportCert() {
    const result = await window.orbit.beacon.caExport();
    if (result.ok) notify(`Certificate saved to ${result.path}`, "success");
    else if (!result.canceled) notify(result.error || "Could not export the certificate.", "error");
  }

  async function changeBodyCap(bytes: number) {
    setBodyCap(bytes);
    if (running) setState(await window.orbit.beacon.setBodyCap(bytes));
  }

  // Apply the decrypt allowlist live on blur (not per keystroke).
  async function commitDecryptHosts() {
    if (running) setState(await window.orbit.beacon.setDecryptHosts(parseHosts(decryptHostsText)));
  }

  // Verify-upstream applies live while running; otherwise it's applied at the next start.
  async function changeVerify(next: boolean) {
    setVerifyUpstream(next);
    if (running) setState(await window.orbit.beacon.setVerifyUpstream(next));
    if (!next) notify("Upstream certificate verification is OFF — only do this for hosts you trust.", "info");
  }

  const decryptValue = running ? Boolean(state?.decrypt) : decrypt;
  const verifyValue = running ? state?.verifyUpstream !== false : verifyUpstream;
  const bodyCapValue = running && state?.bodyCap ? state.bodyCap : bodyCap;

  async function openDetail(id: string) {
    setSelectedId(id);
    setDetail(null);
    const result = await window.orbit.beacon.detail(id);
    setDetail(result);
    setDetailTab("response");
  }

  const filtered = rows.filter((row) => {
    if (method !== "ALL" && row.method.toUpperCase() !== method) return false;
    if (query) {
      const q = query.toLowerCase();
      if (!row.url.toLowerCase().includes(q) && !row.host.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  return (
    <main className="beacon-page">
      <header className="beacon-head">
        <div className="beacon-title">
          <RadioTower size={16} />
          <strong>Beacon</strong>
          <span className={`beacon-live ${running ? "on" : ""}`}>
            <span className="beacon-live-dot" />
            {running ? "Capturing" : "Idle"}
          </span>
          {running && state?.port && <span className="beacon-port">127.0.0.1:{state.port}</span>}
          {running && state?.systemProxyOn && (
            <span className="beacon-tag ok" title="Your system proxy points at Beacon">
              system proxy on
            </span>
          )}
          {running && limited && state?.sessionEndsAt ? (
            <span
              className={`beacon-tag countdown ${remainingMs < 5 * 60 * 1000 ? "warn" : ""}`}
              title={`Free session — ${sessionMinutes} min limit. Upgrade to Pro for unlimited capture.`}
            >
              <Timer size={12} /> {fmtRemaining(remainingMs)} left
            </span>
          ) : null}
          {running && limited && (
            <button className="beacon-upgrade-link" onClick={() => onUpgrade?.()} title="Upgrade to Pro for unlimited capture">
              <Sparkles size={11} /> Upgrade
            </button>
          )}
          {running && !limited && (
            <span className="beacon-tag" title="Pro — unlimited capture">
              unlimited
            </span>
          )}
          {state?.decrypt && (
            <span className="beacon-tag ok" title="HTTPS traffic is being decrypted">
              <LockOpen size={11} /> decrypting
            </span>
          )}
        </div>
        <div className="beacon-views" role="tablist" aria-label="Beacon view">
          <button
            role="tab"
            aria-selected={view === "traffic"}
            className={view === "traffic" ? "on" : ""}
            onClick={() => setView("traffic")}
          >
            <List size={13} /> Traffic
          </button>
          <button
            role="tab"
            aria-selected={view === "dashboard"}
            className={view === "dashboard" ? "on" : ""}
            onClick={() => setView("dashboard")}
          >
            <Activity size={13} /> Dashboard
          </button>
        </div>
        <div className="beacon-actions">
          <button
            className={`icon-btn frame ${showSettings ? "active" : ""}`}
            title="Beacon settings"
            onClick={() => setShowSettings((v) => !v)}
          >
            <Settings2 size={15} />
          </button>
          {running ? (
            <button className="set-btn danger" disabled={busy} onClick={() => void stop()}>
              <Square size={14} /> Stop
            </button>
          ) : (
            <button className="set-btn primary" disabled={busy || !allowed} onClick={() => void start()}>
              <Play size={14} /> Start capturing
            </button>
          )}
          <button className="icon-btn frame" title="Export captured traffic (HAR)" disabled={!rows.length} onClick={() => void exportHar()}>
            <Download size={14} />
          </button>
          <button className="icon-btn frame" title="Clear captured traffic" disabled={!rows.length} onClick={() => void clear()}>
            <Eraser size={14} />
          </button>
        </div>
      </header>

      {!allowed && (
        <div className="beacon-banner warn">
          <Ban size={14} /> Beacon requires a full license. Activate one in <strong>Settings → License</strong> to capture traffic.
        </div>
      )}

      {expired && !running && (
        <div className="beacon-banner warn">
          <Timer size={14} /> Your free {sessionMinutes}-minute session ended and the capture was cleared. Start another session, or
          {onUpgrade && (
            <button className="beacon-banner-btn" onClick={() => onUpgrade()}>
              <Sparkles size={12} /> Upgrade to Pro
            </button>
          )}
          for unlimited capture.
        </div>
      )}

      {allowed && limited && !running && !expired && (
        <div className="beacon-banner">
          <Timer size={14} /> Free tier: capture runs for {sessionMinutes} minutes per session, then clears.
          {onUpgrade && (
            <button className="beacon-banner-btn" onClick={() => onUpgrade()}>
              <Sparkles size={12} /> Upgrade to Pro
            </button>
          )}
          for unlimited capture.
        </div>
      )}

      {view === "dashboard" ? (
        <BeaconDashboard
          rows={rows}
          running={running}
          lifetime={state?.lifetime}
          onInspect={(id) => {
            setView("traffic");
            void openDetail(id);
          }}
          onFilterHost={(host) => {
            setView("traffic");
            setMethod("ALL");
            setQuery(host);
          }}
        />
      ) : (
      <>
      <div className="beacon-toolbar">
        <div className="beacon-search">
          <Search size={14} />
          <input placeholder="Filter by URL or host…" value={query} spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="beacon-chips">
          {METHOD_FILTERS.map((m) => (
            <button key={m} className={`beacon-chip ${method === m ? "on" : ""}`} onClick={() => setMethod(m)}>
              {m}
            </button>
          ))}
        </div>
        <span className="beacon-count">
          {filtered.length} / {rows.length}
        </span>
      </div>

      <div className="beacon-body">
        <div className="beacon-list">
          {filtered.length ? (
            filtered.map((row) => (
              <button
                key={row.id}
                className={`beacon-row ${selectedId === row.id ? "active" : ""}`}
                onClick={() => void openDetail(row.id)}
              >
                <span className={`beacon-m ${methodClass(row.method)}`}>{row.method}</span>
                <span className="beacon-scheme" title={row.decrypted ? "https (decrypted)" : row.scheme}>
                  {row.scheme === "https" ? row.decrypted ? <LockOpen size={12} /> : <Lock size={12} /> : <Globe size={12} />}
                </span>
                <span className="beacon-host">{row.host}</span>
                <span className="beacon-path">{row.path || (row.tunnel ? "(encrypted)" : "/")}</span>
                <span className={`beacon-status ${statusClass(row)}`}>{row.error ? "ERR" : row.tunnel ? "TLS" : row.status}</span>
                <span className="beacon-dur">{row.durationMs} ms</span>
                <span className="beacon-size">{fmtBytes(row.resBytes)}</span>
              </button>
            ))
          ) : (
            <div className="beacon-empty">
              {running
                ? "Capturing… make a request from your browser or app and it will appear here."
                : rows.length
                  ? "No rows match the current filter."
                  : "Press Start capturing, then use your browser or apps. Their traffic shows up live here."}
            </div>
          )}
        </div>

        {selectedId && (
          <div className="beacon-detail">
            <div className="beacon-detail-head">
              <div className="beacon-detail-title">
                {detail ? (
                  <>
                    <span className={`beacon-m ${methodClass(detail.method)}`}>{detail.method}</span>
                    <code title={detail.url}>{detail.url}</code>
                  </>
                ) : (
                  <span>Loading…</span>
                )}
              </div>
              <div className="beacon-detail-tools">
                {detail && !detail.tunnel && (
                  <button className="set-btn" title="Open this request in the editor" onClick={() => onReplay(detail)}>
                    <ArrowRightToLine size={13} /> Send to editor
                  </button>
                )}
                <button
                  className="icon-btn"
                  onClick={() => {
                    setSelectedId(null);
                    setDetail(null);
                  }}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {detail && (
              <div className="beacon-detail-body">
                {detail.tunnel ? (
                  <div className="beacon-tunnel-note">
                    <Lock size={28} />
                    <strong>Encrypted HTTPS tunnel</strong>
                    <p>{detail.note}</p>
                    <div className="beacon-kv">
                      <span>Host</span>
                      <code>{detail.host}</code>
                      <span>Bytes sent</span>
                      <code>{fmtBytes(detail.reqBytes)}</code>
                      <span>Bytes received</span>
                      <code>{fmtBytes(detail.resBytes)}</code>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="beacon-detail-tabs">
                      <button className={detailTab === "response" ? "on" : ""} onClick={() => setDetailTab("response")}>
                        Response
                      </button>
                      <button className={detailTab === "request" ? "on" : ""} onClick={() => setDetailTab("request")}>
                        Request
                      </button>
                    </div>
                    {detailTab === "request" ? (
                      <>
                        <HeaderBlock title="Request headers" headers={detail.reqHeaders} />
                        <BodyBlock
                          title="Request body"
                          body={detail.reqBody}
                          mime={detail.mime}
                          truncated={detail.reqTruncated}
                        />
                      </>
                    ) : (
                      <>
                        {detail.error && (
                          <div className="beacon-banner warn">
                            <AlertTriangle size={14} /> {detail.error}
                          </div>
                        )}
                        <HeaderBlock title="Response headers" headers={detail.resHeaders} />
                        <BodyBlock
                          title="Response body"
                          body={detail.resBody}
                          mime={detail.mime}
                          truncated={detail.resTruncated}
                        />
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      </>
      )}

      {showSettings && (
        <>
          <div className="beacon-drawer-scrim" onClick={() => setShowSettings(false)} />
          <aside className="beacon-drawer">
            <div className="beacon-drawer-head">
              <strong>Beacon settings</strong>
              <button className="icon-btn" onClick={() => setShowSettings(false)} title="Close">
                <X size={15} />
              </button>
            </div>
            <div className="beacon-drawer-body">
              <section className="beacon-set-group">
                <div className="beacon-set-title">Capture</div>
                <label className="beacon-set-row">
                  <input
                    type="checkbox"
                    checked={useSystemProxy}
                    disabled={running}
                    onChange={(e) => setUseSystemProxy(e.target.checked)}
                  />
                  <span className="beacon-set-label">
                    Auto-route system traffic
                    <small>Point this computer's proxy at Beacon automatically (Windows). {running ? "Applies on the next start." : ""}</small>
                  </span>
                </label>
                <label className="beacon-set-field">
                  <span className="beacon-set-label">
                    Max captured body size
                    <small>Larger responses still pass through in full; only the captured copy is trimmed.</small>
                  </span>
                  <select
                    className="beacon-select"
                    value={bodyCapValue}
                    onChange={(e) => void changeBodyCap(Number(e.target.value))}
                  >
                    {BODY_SIZES.map((size) => (
                      <option key={size.bytes} value={size.bytes}>
                        {size.label}
                      </option>
                    ))}
                  </select>
                </label>
              </section>

              <section className="beacon-set-group">
                <div className="beacon-set-title">HTTPS decryption</div>
                <label className="beacon-set-row">
                  <input type="checkbox" checked={decryptValue} onChange={(e) => void changeDecrypt(e.target.checked)} />
                  <span className="beacon-set-label">
                    Decrypt HTTPS
                    <small>See request/response contents for HTTPS. Requires the trusted certificate below.</small>
                  </span>
                </label>
                <label className="beacon-set-row">
                  <input type="checkbox" checked={verifyValue} onChange={(e) => void changeVerify(e.target.checked)} />
                  <span className="beacon-set-label">
                    Verify upstream certificates <span className="beacon-verify-rec">(recommended)</span>
                    {!verifyValue && <span className="beacon-verify-warn">off</span>}
                    <small>Validate the real server's certificate. Turn off only for a trusted host whose chain can't be built.</small>
                  </span>
                </label>
                <div className="beacon-set-field column">
                  <span className="beacon-set-label">
                    Decrypt only these hosts
                    <small>One host per line (e.g. <code>api.example.com</code> or <code>*.example.com</code>). Leave blank to decrypt all. Others stay encrypted tunnels.</small>
                  </span>
                  <textarea
                    className="beacon-hosts"
                    rows={3}
                    spellCheck={false}
                    placeholder="blank = decrypt everything"
                    value={decryptHostsText}
                    onChange={(e) => setDecryptHostsText(e.target.value)}
                    onBlur={() => void commitDecryptHosts()}
                  />
                </div>

                {ca && (
                  <div className={`beacon-cert ${ca.installed ? "ok" : "warn"}`}>
                    {ca.installed ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}
                    <div className="beacon-cert-text">
                      <strong>{ca.installed ? "Certificate trusted" : "Certificate not trusted yet"}</strong>
                      <span>
                        {ca.installed
                          ? "HTTPS decryption is ready on this machine. Remove it anytime to stop trusting it."
                          : ca.supported
                            ? "Install the Beacon certificate to decrypt HTTPS without browser warnings. It's local to this machine and removable anytime."
                            : "Auto-install is Windows-only. Export the certificate and trust it in your OS/browser manually."}
                      </span>
                    </div>
                  </div>
                )}
                <div className="beacon-cert-actions">
                  {ca && !ca.installed && ca.supported && (
                    <button className="set-btn primary" disabled={caBusy} onClick={() => void installCert()}>
                      <ShieldCheck size={13} /> Install certificate
                    </button>
                  )}
                  <button className="set-btn" disabled={caBusy} onClick={() => void exportCert()}>
                    <Download size={13} /> Export
                  </button>
                  {ca && ca.installed && (
                    <button className="set-btn danger" disabled={caBusy} onClick={() => void removeCert()}>
                      <Trash2 size={13} /> Remove
                    </button>
                  )}
                </div>
              </section>

              <section className="beacon-set-group">
                <div className="beacon-set-title">Plan</div>
                {limited ? (
                  <div className="beacon-set-plan">
                    <p>
                      <strong>Free</strong> — capture runs for {sessionMinutes} minutes per session, then clears.
                    </p>
                    {onUpgrade && (
                      <button className="set-btn primary" onClick={() => onUpgrade()}>
                        <Sparkles size={13} /> Upgrade to Pro for unlimited
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="beacon-set-plan">
                    <strong>Pro</strong> — unlimited capture. Thanks for supporting Orbittest!
                  </p>
                )}
              </section>

              <p className="beacon-set-note">
                <ShieldCheck size={12} /> The decryption certificate is unique to this machine and its private key is encrypted by your OS.
                Captured traffic stays in memory only and is never written to disk.
              </p>
            </div>
          </aside>
        </>
      )}
    </main>
  );
}

function HeaderBlock({ title, headers }: { title: string; headers: Record<string, string> }) {
  const entries = Object.entries(headers || {});
  return (
    <section className="beacon-section">
      <div className="beacon-section-title">{title}</div>
      {entries.length ? (
        <div className="beacon-kv">
          {entries.map(([key, value]) => (
            <React.Fragment key={key}>
              <span>{key}</span>
              <code>{value}</code>
            </React.Fragment>
          ))}
        </div>
      ) : (
        <p className="beacon-muted">None.</p>
      )}
    </section>
  );
}

function BodyBlock({ title, body, mime, truncated }: { title: string; body: string; mime: string; truncated: boolean }) {
  return (
    <section className="beacon-section">
      <div className="beacon-section-title">
        {title}
        {truncated && <span className="beacon-trunc">truncated</span>}
      </div>
      {body ? <pre className="beacon-pre">{prettyBody(body, mime)}</pre> : <p className="beacon-muted">Empty.</p>}
    </section>
  );
}
