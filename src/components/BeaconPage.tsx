import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRightToLine,
  Ban,
  Bug,
  Copy,
  Dices,
  Download,
  Eraser,
  Eye,
  FolderOpen,
  Ghost,
  GitCompare,
  Globe,
  List,
  Lock,
  LockOpen,
  Play,
  Plus,
  RadioTower,
  RotateCw,
  Save,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  X
} from "lucide-react";
import type {
  BeaconBreakpointDecision,
  BeaconBreakpointEvent,
  BeaconBreakpointRule,
  BeaconCaStatus,
  BeaconDetail,
  BeaconRow,
  BeaconState,
  ChaosAction,
  ChaosRule
} from "../vite-env";
import { BeaconDashboard } from "./BeaconDashboard";
import { detectGraphQL, isSse, parseSse } from "../lib/protocols";
import { qrSvg } from "../lib/qr";
import { diffSessions, type SessionDiff } from "../lib/session-diff";
import { confirmDialog } from "../lib/confirm";

type Props = {
  onReplay: (detail: BeaconDetail) => void;
  /** Save the capture as a request; templatize = auto-extract {{baseUrl}}/{{id}}/{{token}}. */
  onSaveRequest?: (detail: BeaconDetail, templatize: boolean) => void;
  /** Promote the capture into a live Ghost mock route. */
  onMockWithGhost?: (detail: BeaconDetail) => void;
  onRunningChange?: (running: boolean) => void;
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

function defaultChaosAction(type: ChaosAction["type"]): ChaosAction {
  if (type === "error") return { type, status: 500, body: "" };
  if (type === "drop") return { type };
  if (type === "corrupt") return { type, mode: "truncate", bytes: 32, percent: 10 };
  return { type: "latency", delayMs: 1000, jitterMs: 0 };
}

/** Patch fields on a rule's action without changing its type (all fields belong to the same variant). */
function withAction(rule: ChaosRule, patch: Record<string, unknown>): ChaosRule {
  return { ...rule, action: { ...rule.action, ...patch } as ChaosAction };
}

function methodClass(method: string): string {
  return (
    { GET: "get", POST: "post", PUT: "put", PATCH: "patch", DELETE: "delete", WS: "ws" }[
      method.toUpperCase()
    ] || "other"
  );
}

function fmtBytes(n: number): string {
  if (!n) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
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

type BodyKind = "json" | "html" | "xml" | "text";

function detectKind(body: string, mime: string): BodyKind {
  const m = (mime || "").toLowerCase();
  if (m.includes("json") || /^\s*[[{]/.test(body)) return "json";
  if (m.includes("html") || /^\s*(<!doctype html|<html)/i.test(body)) return "html";
  if (m.includes("xml") || /^\s*<\?xml/i.test(body)) return "xml";
  return "text";
}

// Tokenize pretty-printed JSON into safe React spans for syntax colouring. We deliberately build
// React nodes (auto-escaped) rather than setting innerHTML, so a hostile response body can never
// inject markup into the inspector.
const JSON_TOKEN = /("(?:\\.|[^"\\])*"\s*:?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

function highlightJson(src: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  let key = 0;
  let match: RegExpExecArray | null;
  JSON_TOKEN.lastIndex = 0;
  while ((match = JSON_TOKEN.exec(src))) {
    if (match.index > last) out.push(src.slice(last, match.index));
    const tok = match[0];
    let cls = "j-num";
    if (tok.startsWith('"')) cls = tok.trimEnd().endsWith(":") ? "j-key" : "j-str";
    else if (tok === "true" || tok === "false") cls = "j-bool";
    else if (tok === "null") cls = "j-null";
    out.push(
      <span key={key++} className={cls}>
        {tok}
      </span>
    );
    last = match.index + tok.length;
  }
  if (last < src.length) out.push(src.slice(last));
  return out;
}

function headersToText(headers: Record<string, string>): string {
  return Object.entries(headers || {})
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");
}

// Parse a "Key: Value" textarea back into a header bag. Blank lines and lines without a colon are
// skipped; the first colon splits name from value (values may legitimately contain colons).
function parseHeaderText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of (text || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(":");
    if (idx <= 0) continue;
    const name = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + 1).trim();
    if (name) out[name] = value;
  }
  return out;
}

function bodyMeta(body: string): string {
  if (!body) return "empty";
  const bytes = new TextEncoder().encode(body).length;
  const lines = body.split("\n").length;
  return `${fmtBytes(bytes)} · ${lines} line${lines === 1 ? "" : "s"}`;
}

export function BeaconPage({ onReplay, onSaveRequest, onMockWithGhost, onRunningChange, notify }: Props) {
  const [state, setState] = useState<BeaconState | null>(null);
  const [rows, setRows] = useState<BeaconRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [useSystemProxy, setUseSystemProxy] = useState(true);
  const [decrypt, setDecrypt] = useState(false);
  const [verifyUpstream, setVerifyUpstream] = useState(true);
  const [lan, setLan] = useState(false);
  const [qr, setQr] = useState("");
  const [diff, setDiff] = useState<{ name: string; result: SessionDiff } | null>(null);
  const [bodyCap, setBodyCap] = useState(1024 * 1024);
  const [decryptHostsText, setDecryptHostsText] = useState("");
  const [ca, setCa] = useState<BeaconCaStatus | null>(null);
  const [caBusy, setCaBusy] = useState(false);
  const [method, setMethod] = useState("ALL");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BeaconDetail | null>(null);
  const [detailTab, setDetailTab] = useState<"response" | "request">("response");
  const [composing, setComposing] = useState(false);
  const [composer, setComposer] = useState<{ method: string; url: string; headers: string; body: string }>({
    method: "GET",
    url: "",
    headers: "",
    body: ""
  });
  const [resending, setResending] = useState(false);
  const [bpEnabled, setBpEnabled] = useState(false);
  const [bpRules, setBpRules] = useState<BeaconBreakpointRule[]>([]);
  const [bpQueue, setBpQueue] = useState<BeaconBreakpointEvent[]>([]);
  const bpSeeded = useRef(false);
  const [chaosEnabled, setChaosEnabled] = useState(false);
  const [chaosRules, setChaosRules] = useState<ChaosRule[]>([]);
  const chaosSeeded = useRef(false);
  const [showSettings, setShowSettings] = useState(false);
  const [view, setView] = useState<"traffic" | "dashboard">("traffic");
  const lastSeq = useRef(0);

  const running = Boolean(state?.running);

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

  // Pull rows newer than the last seq we've seen and prepend them (newest first). Shared by the
  // live poll and by Edit & Resend, so a resent exchange shows up immediately even when capture is
  // stopped (replay still records into the buffer).
  const pullNew = useCallback(async () => {
    const result = await window.orbit.beacon.list(lastSeq.current);
    setState(result);
    if (result.rows.length) {
      lastSeq.current = result.rows[result.rows.length - 1].seq;
      setRows((prev) => {
        const next = [...result.rows.slice().reverse(), ...prev];
        return next.length > DISPLAY_CAP ? next.slice(0, DISPLAY_CAP) : next;
      });
    }
    return result;
  }, []);

  // Seed the breakpoint UI from the backend once status is known (backend stays source of truth).
  useEffect(() => {
    if (!bpSeeded.current && state?.breakpoints) {
      bpSeeded.current = true;
      setBpEnabled(state.breakpoints.enabled);
      setBpRules(state.breakpoints.rules);
    }
  }, [state?.breakpoints]);

  // Seed Chaos rules from the backend once (rule definitions persist across restarts; the enabled
  // flag never does, so this always seeds `false` on a fresh launch — see beacon.cjs).
  useEffect(() => {
    if (!chaosSeeded.current && state?.chaos) {
      chaosSeeded.current = true;
      setChaosEnabled(state.chaos.enabled);
      setChaosRules(state.chaos.rules);
    }
  }, [state?.chaos]);

  // A request paused at a breakpoint — queue it for the intercept editor.
  useEffect(() => {
    const off = window.orbit.beacon.onBreakpoint((evt) => setBpQueue((q) => [...q, evt]));
    return off;
  }, []);

  // Generate the device-capture QR (proxy URL) when LAN mode is live.
  const proxyUrl =
    running && state?.lan && state?.lanAddress && state?.port
      ? `http://${state.lanAddress}:${state.port}`
      : "";
  useEffect(() => {
    if (proxyUrl) void qrSvg(proxyUrl).then(setQr);
    else setQr("");
  }, [proxyUrl]);

  async function toggleBreakpoints(on: boolean) {
    setBpEnabled(on);
    setState(await window.orbit.beacon.setBreakpoints(on));
  }

  async function saveRules(next: BeaconBreakpointRule[]) {
    setBpRules(next);
    setState(await window.orbit.beacon.setBreakpointRules(next));
  }

  function addRule() {
    void saveRules([
      ...bpRules,
      { id: `r_${Date.now()}`, enabled: true, host: "", method: "", urlContains: "", stage: "request" }
    ]);
  }

  async function toggleChaos(on: boolean) {
    const result = await window.orbit.beacon.setChaos(on);
    setState(result);
    setChaosEnabled(result.chaos.enabled);
  }

  async function saveChaosRules(next: ChaosRule[]) {
    setChaosRules(next);
    setState(await window.orbit.beacon.setChaosRules(next));
  }

  function addChaosRule() {
    void saveChaosRules([
      ...chaosRules,
      {
        id: `c_${Date.now()}`,
        enabled: true,
        host: "",
        method: "",
        urlContains: "",
        probabilityPct: 100,
        action: { type: "latency", delayMs: 1000, jitterMs: 0 }
      }
    ]);
  }

  // Apply the renderer's verdict to the front-of-queue paused exchange.
  async function resolveBp(decision: BeaconBreakpointDecision) {
    const evt = bpQueue[0];
    if (!evt) return;
    await window.orbit.beacon.resolveBreakpoint(evt.id, decision);
    setBpQueue((q) => q.slice(1));
    if (running) void pullNew();
  }

  // Live poll while capturing.
  useEffect(() => {
    if (!running) return;
    let active = true;
    const tick = async () => {
      if (active) await pullNew();
    };
    const timer = window.setInterval(tick, 1000);
    void tick();
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [running, pullNew]);

  async function start() {
    setBusy(true);
    try {
      const result = await window.orbit.beacon.start({
        useSystemProxy,
        decrypt,
        verifyUpstream,
        bodyCap,
        decryptHosts: parseHosts(decryptHostsText),
        lan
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
        notify(
          useSystemProxy
            ? "Beacon is capturing your system traffic."
            : `Beacon listening on 127.0.0.1:${result.port}.`,
          "success"
        );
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
    if (result.ok)
      notify(
        `Exported ${result.count} exchange${result.count === 1 ? "" : "s"} to ${result.path}`,
        "success"
      );
    else if (!result.canceled) notify(result.error || "Could not export the capture.", "error");
  }

  // Save the current capture to a file. Secrets are redacted by default; hold to keep them is offered
  // via a confirm so including credentials is always a deliberate choice.
  async function saveSession() {
    const includeSecrets = confirmDialog(
      "Save this session?\n\nOK = redact secrets (safe to share).\nCancel = include secrets in plain text (private archive only)."
    );
    const redact = includeSecrets; // OK → redact; Cancel → raw
    const result = await window.orbit.beacon.saveSession(redact);
    if (result.ok)
      notify(
        `Saved ${result.count} exchange${result.count === 1 ? "" : "s"}${result.redacted ? " (secrets redacted)" : " (with secrets)"} to ${result.path}`,
        "success"
      );
    else if (!result.canceled) notify(result.error || "Could not save the session.", "error");
  }

  // Open a saved session for viewing (only when not capturing — never clobbers live traffic).
  async function openSession() {
    if (running) {
      notify("Stop capture before opening a saved session.", "error");
      return;
    }
    const result = await window.orbit.beacon.openSession();
    if (!result.ok) {
      if (!result.canceled) notify(result.error || "Could not open the session.", "error");
      return;
    }
    const loaded = await window.orbit.beacon.loadSession(result.session!);
    if (!loaded.ok) {
      notify(loaded.error || "Could not load the session.", "error");
      return;
    }
    setRows([]);
    lastSeq.current = 0;
    setSelectedId(null);
    setDetail(null);
    await pullNew();
    notify(`Opened a saved session — ${loaded.count} exchange${loaded.count === 1 ? "" : "s"}.`, "success");
  }

  // Compare a saved session against what's currently shown (deploy-diff / regression).
  async function compareSession() {
    const result = await window.orbit.beacon.openSession();
    if (!result.ok) {
      if (!result.canceled) notify(result.error || "Could not open the session.", "error");
      return;
    }
    const baseline = (result.session!.entries || [])
      .filter((e) => !e.tunnel)
      .map((e) => ({
        method: e.method,
        path: e.path,
        url: e.url,
        status: e.status,
        durationMs: e.durationMs
      }));
    const current = rows
      .filter((r) => !r.tunnel)
      .map((r) => ({
        method: r.method,
        path: r.path,
        url: r.url,
        status: r.status,
        durationMs: r.durationMs
      }));
    setDiff({
      name: new Date(result.session!.savedAt).toLocaleString(),
      result: diffSessions(baseline, current)
    });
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
    if (
      !confirmDialog(
        "Remove and untrust the Beacon certificate? HTTPS decryption will stop working until you install it again."
      )
    )
      return;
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
    setComposing(false);
    const result = await window.orbit.beacon.detail(id);
    setDetail(result);
    setDetailTab("response");
  }

  function closeDetail() {
    setSelectedId(null);
    setDetail(null);
    setComposing(false);
  }

  // Open the Edit & Resend composer, prefilled from the selected exchange.
  function openComposer(d: BeaconDetail) {
    setComposer({ method: d.method, url: d.url, headers: headersToText(d.reqHeaders), body: d.reqBody });
    setComposing(true);
  }

  // Send the composed request through Beacon and jump to the new exchange it captures.
  async function resend() {
    setResending(true);
    try {
      const result = await window.orbit.beacon.replay({
        method: composer.method.trim() || "GET",
        url: composer.url.trim(),
        headers: parseHeaderText(composer.headers),
        body: composer.body
      });
      await pullNew();
      if (result.id) {
        setComposing(false);
        if (result.ok) notify(`Resent — ${result.status} response captured.`, "success");
        else notify(result.error || "The resent request failed (captured below).", "error");
        void openDetail(result.id);
      } else {
        notify(result.error || "Could not resend the request.", "error");
      }
    } finally {
      setResending(false);
    }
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
          {state?.decrypt && (
            <span className="beacon-tag ok" title="HTTPS traffic is being decrypted">
              <LockOpen size={11} /> decrypting
            </span>
          )}
          {running && state?.lan && (
            <span
              className="beacon-tag warn-tag"
              title={`Reachable from other devices at ${state.lanAddress || "this machine"}:${state.port}`}
            >
              <Smartphone size={11} /> device capture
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
            className={`icon-btn frame ${bpEnabled ? "active bp-on" : ""}`}
            title={
              bpEnabled
                ? "Breakpoints on — intercept & edit matching traffic"
                : "Enable breakpoints (intercept & edit)"
            }
            onClick={() => void toggleBreakpoints(!bpEnabled)}
          >
            <Bug size={15} />
            {state?.breakpoints?.pending ? (
              <span className="beacon-bp-badge">{state.breakpoints.pending}</span>
            ) : null}
          </button>
          <button
            className={`icon-btn frame ${chaosEnabled ? "active chaos-on" : ""}`}
            title={
              chaosEnabled
                ? "Chaos Mode on — matching traffic may be delayed, errored, dropped, or corrupted"
                : "Enable Chaos Mode (fault injection)"
            }
            onClick={() => void toggleChaos(!chaosEnabled)}
          >
            <Dices size={15} />
          </button>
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
            <button className="set-btn primary" disabled={busy} onClick={() => void start()}>
              <Play size={14} /> Start capturing
            </button>
          )}
          <button
            className="icon-btn frame"
            title="Export captured traffic (HAR)"
            disabled={!rows.length}
            onClick={() => void exportHar()}
          >
            <Download size={14} />
          </button>
          <button
            className="icon-btn frame"
            title="Save session (secrets redacted by default)"
            disabled={!rows.length}
            onClick={() => void saveSession()}
          >
            <Save size={14} />
          </button>
          <button
            className="icon-btn frame"
            title="Open a saved session (stop capture first)"
            disabled={running}
            onClick={() => void openSession()}
          >
            <FolderOpen size={14} />
          </button>
          <button
            className="icon-btn frame"
            title="Compare a saved session with what's shown (deploy-diff)"
            disabled={!rows.length}
            onClick={() => void compareSession()}
          >
            <GitCompare size={14} />
          </button>
          <button
            className="icon-btn frame"
            title="Clear captured traffic"
            disabled={!rows.length}
            onClick={() => void clear()}
          >
            <Eraser size={14} />
          </button>
        </div>
      </header>

      {chaosEnabled && (
        <div className="beacon-banner chaos-banner">
          <Dices size={14} /> <strong>Chaos Mode is ON</strong> — traffic matching{" "}
          {chaosRules.filter((r) => r.enabled).length || 0} enabled rule
          {chaosRules.filter((r) => r.enabled).length === 1 ? "" : "s"} may be delayed, errored, dropped, or
          corrupted.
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
              <input
                placeholder="Filter by URL or host…"
                value={query}
                spellCheck={false}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="beacon-chips">
              {METHOD_FILTERS.map((m) => (
                <button
                  key={m}
                  className={`beacon-chip ${method === m ? "on" : ""}`}
                  onClick={() => setMethod(m)}
                >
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
                    {row.replayed && <span className="beacon-replay-dot" title="Edit & Resend" />}
                    {row.chaos && <span className="beacon-chaos-dot" title={`Chaos: ${row.chaos.action}`} />}
                    <span className="beacon-scheme" title={row.decrypted ? "https (decrypted)" : row.scheme}>
                      {row.scheme === "https" ? (
                        row.decrypted ? (
                          <LockOpen size={12} />
                        ) : (
                          <Lock size={12} />
                        )
                      ) : (
                        <Globe size={12} />
                      )}
                    </span>
                    <span className="beacon-host">{row.host}</span>
                    <span className="beacon-path">{row.path || (row.tunnel ? "(encrypted)" : "/")}</span>
                    <span className={`beacon-status ${statusClass(row)}`}>
                      {row.error ? "ERR" : row.tunnel ? "TLS" : row.status}
                    </span>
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
                        {detail.replayed && (
                          <span className="beacon-tag replay" title="Produced by Edit & Resend">
                            <RotateCw size={10} /> resent
                          </span>
                        )}
                        {detail.chaos && (
                          <span
                            className="beacon-tag chaos"
                            title={`Mutated by Chaos Mode (rule ${detail.chaos.ruleId})`}
                          >
                            <Dices size={10} /> chaos: {detail.chaos.action}
                          </span>
                        )}
                        {(() => {
                          if (detail.tunnel || detail.ws) return null;
                          const g = detectGraphQL(
                            detail.method,
                            detail.url,
                            detail.reqHeaders,
                            detail.reqBody
                          );
                          return g.isGraphQL ? (
                            <span className="beacon-tag gql" title="GraphQL operation">
                              {g.operationType || "graphql"}
                              {g.operationName ? ` ${g.operationName}` : ""}
                            </span>
                          ) : null;
                        })()}
                        <code title={detail.url}>{detail.url}</code>
                      </>
                    ) : (
                      <span>Loading…</span>
                    )}
                  </div>
                  <div className="beacon-detail-tools">
                    {detail && !detail.tunnel && !composing && (
                      <>
                        <button
                          className="set-btn"
                          title="Edit this request and send it again through Beacon"
                          onClick={() => openComposer(detail)}
                        >
                          <RotateCw size={13} /> Edit & Resend
                        </button>
                        {onSaveRequest && (
                          <button
                            className="set-btn"
                            title="Save as a reusable request — auto-extracts base URL, ids and tokens into {{variables}}"
                            onClick={() => onSaveRequest(detail, true)}
                          >
                            <Sparkles size={13} /> Save as request
                          </button>
                        )}
                        {onMockWithGhost && (
                          <button
                            className="set-btn"
                            title="Serve this response from the Ghost mock server"
                            onClick={() => onMockWithGhost(detail)}
                          >
                            <Ghost size={13} /> Mock with Ghost
                          </button>
                        )}
                        <button
                          className="set-btn"
                          title="Open this request in the editor (no templatizing)"
                          onClick={() => onReplay(detail)}
                        >
                          <ArrowRightToLine size={13} /> Send to editor
                        </button>
                      </>
                    )}
                    <button className="icon-btn" onClick={closeDetail}>
                      <X size={15} />
                    </button>
                  </div>
                </div>

                {detail && composing && (
                  <div className="beacon-detail-body">
                    <div className="beacon-compose">
                      <div className="beacon-compose-line">
                        <select
                          className="beacon-select method"
                          value={composer.method}
                          onChange={(e) => setComposer((c) => ({ ...c, method: e.target.value }))}
                        >
                          {["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                        <input
                          className="beacon-compose-url"
                          spellCheck={false}
                          value={composer.url}
                          placeholder="https://api.example.com/path"
                          onChange={(e) => setComposer((c) => ({ ...c, url: e.target.value }))}
                        />
                      </div>
                      <label className="beacon-compose-field">
                        <span>Headers</span>
                        <textarea
                          className="beacon-compose-area"
                          spellCheck={false}
                          rows={5}
                          value={composer.headers}
                          placeholder={"Content-Type: application/json\nAuthorization: Bearer …"}
                          onChange={(e) => setComposer((c) => ({ ...c, headers: e.target.value }))}
                        />
                      </label>
                      <label className="beacon-compose-field">
                        <span>Body</span>
                        <textarea
                          className="beacon-compose-area body"
                          spellCheck={false}
                          rows={8}
                          value={composer.body}
                          placeholder="Request body (ignored for GET/HEAD)"
                          onChange={(e) => setComposer((c) => ({ ...c, body: e.target.value }))}
                        />
                      </label>
                      <div className="beacon-compose-actions">
                        <button
                          className="set-btn primary"
                          disabled={resending || !composer.url.trim()}
                          onClick={() => void resend()}
                        >
                          <Send size={13} /> {resending ? "Sending…" : "Send"}
                        </button>
                        <button className="set-btn" disabled={resending} onClick={() => setComposing(false)}>
                          Cancel
                        </button>
                        <span className="beacon-compose-hint">
                          Sent through Beacon · CR/LF in headers is rejected
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {detail && !composing && (
                  <div className="beacon-detail-body">
                    {detail.ws ? (
                      <WsMessages detail={detail} />
                    ) : detail.tunnel ? (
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
                          <button
                            className={detailTab === "response" ? "on" : ""}
                            onClick={() => setDetailTab("response")}
                          >
                            Response
                          </button>
                          <button
                            className={detailTab === "request" ? "on" : ""}
                            onClick={() => setDetailTab("request")}
                          >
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
                              notify={notify}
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
                              notify={notify}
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

      {bpQueue[0] && (
        <BreakpointModal
          key={bpQueue[0].id}
          event={bpQueue[0]}
          count={bpQueue.length}
          onResolve={resolveBp}
        />
      )}

      {diff && <SessionDiffModal name={diff.name} result={diff.result} onClose={() => setDiff(null)} />}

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
                    <small>
                      Point this computer's proxy at Beacon automatically (Windows).{" "}
                      {running ? "Applies on the next start." : ""}
                    </small>
                  </span>
                </label>
                <label className="beacon-set-field">
                  <span className="beacon-set-label">
                    Max captured body size
                    <small>
                      Larger responses still pass through in full; only the captured copy is trimmed.
                    </small>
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
                <div className="beacon-set-title">Device capture (mobile)</div>
                <label className="beacon-set-row">
                  <input
                    type="checkbox"
                    checked={lan}
                    disabled={running}
                    onChange={(e) => setLan(e.target.checked)}
                  />
                  <span className="beacon-set-label">
                    Allow capture from other devices (LAN)
                    <small>
                      Binds the proxy to your network so a phone can route through it. Off by default; reverts
                      to localhost-only on stop. {running ? "Applies on the next start." : ""}
                    </small>
                  </span>
                </label>
                {lan && !running && (
                  <div className="beacon-banner warn">
                    <AlertTriangle size={14} /> While on, anyone on your network can use this machine as a
                    proxy. Only enable on trusted networks.
                  </div>
                )}
                {proxyUrl && (
                  <div className="beacon-device">
                    {qr ? (
                      <div
                        className="beacon-qr"
                        aria-label="Proxy QR code"
                        dangerouslySetInnerHTML={{ __html: qr }}
                      />
                    ) : null}
                    <div className="beacon-device-steps">
                      <p>On your phone (same Wi-Fi):</p>
                      <ol>
                        <li>
                          Set the Wi-Fi HTTP proxy to <code>{state?.lanAddress}</code> port{" "}
                          <code>{state?.port}</code>.
                        </li>
                        <li>
                          To see HTTPS, open <code>{proxyUrl}/cert</code> in the phone's browser and trust the
                          downloaded certificate (also enable <strong>Decrypt HTTPS</strong> below).
                        </li>
                      </ol>
                      <button
                        className="set-btn"
                        onClick={() => void navigator.clipboard.writeText(proxyUrl)}
                      >
                        <Copy size={13} /> Copy proxy URL
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className="beacon-set-group">
                <div className="beacon-set-title">Breakpoints (intercept &amp; edit)</div>
                <label className="beacon-set-row">
                  <input
                    type="checkbox"
                    checked={bpEnabled}
                    onChange={(e) => void toggleBreakpoints(e.target.checked)}
                  />
                  <span className="beacon-set-label">
                    Enable breakpoints
                    <small>
                      Pause matching traffic so you can edit it before it continues. Other requests flow
                      normally.
                    </small>
                  </span>
                </label>
                <div className="beacon-bp-rules">
                  {bpRules.length === 0 && (
                    <p className="beacon-muted">No rules yet — add one to choose what pauses.</p>
                  )}
                  {bpRules.map((rule) => (
                    <div className="beacon-bp-rule" key={rule.id}>
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        title="Enable this rule"
                        onChange={(e) =>
                          void saveRules(
                            bpRules.map((r) => (r.id === rule.id ? { ...r, enabled: e.target.checked } : r))
                          )
                        }
                      />
                      <select
                        className="beacon-select"
                        value={rule.method}
                        title="Method"
                        onChange={(e) =>
                          void saveRules(
                            bpRules.map((r) => (r.id === rule.id ? { ...r, method: e.target.value } : r))
                          )
                        }
                      >
                        <option value="">Any</option>
                        {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                      <input
                        className="beacon-bp-input"
                        placeholder="host contains"
                        spellCheck={false}
                        value={rule.host}
                        onChange={(e) =>
                          void saveRules(
                            bpRules.map((r) => (r.id === rule.id ? { ...r, host: e.target.value } : r))
                          )
                        }
                      />
                      <input
                        className="beacon-bp-input"
                        placeholder="url contains"
                        spellCheck={false}
                        value={rule.urlContains}
                        onChange={(e) =>
                          void saveRules(
                            bpRules.map((r) => (r.id === rule.id ? { ...r, urlContains: e.target.value } : r))
                          )
                        }
                      />
                      <select
                        className="beacon-select"
                        value={rule.stage}
                        title="When to pause"
                        onChange={(e) =>
                          void saveRules(
                            bpRules.map((r) =>
                              r.id === rule.id
                                ? { ...r, stage: e.target.value as BeaconBreakpointRule["stage"] }
                                : r
                            )
                          )
                        }
                      >
                        <option value="request">Req</option>
                        <option value="response">Res</option>
                        <option value="both">Both</option>
                      </select>
                      <button
                        className="icon-btn sm"
                        title="Remove rule"
                        onClick={() => void saveRules(bpRules.filter((r) => r.id !== rule.id))}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                  <button className="set-btn" onClick={addRule}>
                    <Plus size={13} /> Add rule
                  </button>
                </div>
              </section>

              <section className="beacon-set-group">
                <div className="beacon-set-title">Chaos Mode (fault injection)</div>
                <label className="beacon-set-row">
                  <input
                    type="checkbox"
                    checked={chaosEnabled}
                    onChange={(e) => void toggleChaos(e.target.checked)}
                  />
                  <span className="beacon-set-label">
                    Enable Chaos Mode
                    <small>
                      Inject latency, forced errors, dropped connections, or corrupted bodies into matching
                      traffic — see how your client handles real-world failures.
                    </small>
                  </span>
                </label>
                <div className="beacon-chaos-rules">
                  {chaosRules.length === 0 && (
                    <p className="beacon-muted">No rules yet — add one to choose what breaks.</p>
                  )}
                  {chaosRules.map((rule) => (
                    <div className="beacon-chaos-rule" key={rule.id}>
                      <div className="beacon-chaos-rule-row">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          title="Enable this rule"
                          onChange={(e) =>
                            void saveChaosRules(
                              chaosRules.map((r) =>
                                r.id === rule.id ? { ...r, enabled: e.target.checked } : r
                              )
                            )
                          }
                        />
                        <select
                          className="beacon-select"
                          value={rule.method}
                          title="Method"
                          onChange={(e) =>
                            void saveChaosRules(
                              chaosRules.map((r) => (r.id === rule.id ? { ...r, method: e.target.value } : r))
                            )
                          }
                        >
                          <option value="">Any</option>
                          {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                        <input
                          className="beacon-bp-input"
                          placeholder="host contains"
                          spellCheck={false}
                          value={rule.host}
                          onChange={(e) =>
                            void saveChaosRules(
                              chaosRules.map((r) => (r.id === rule.id ? { ...r, host: e.target.value } : r))
                            )
                          }
                        />
                        <input
                          className="beacon-bp-input"
                          placeholder="url contains"
                          spellCheck={false}
                          value={rule.urlContains}
                          onChange={(e) =>
                            void saveChaosRules(
                              chaosRules.map((r) =>
                                r.id === rule.id ? { ...r, urlContains: e.target.value } : r
                              )
                            )
                          }
                        />
                        <input
                          className="beacon-chaos-pct"
                          type="number"
                          min={0}
                          max={100}
                          title="Probability this rule fires when matched"
                          value={rule.probabilityPct}
                          onChange={(e) =>
                            void saveChaosRules(
                              chaosRules.map((r) =>
                                r.id === rule.id ? { ...r, probabilityPct: Number(e.target.value) } : r
                              )
                            )
                          }
                        />
                        <span className="beacon-chaos-pct-suffix">%</span>
                        <select
                          className="beacon-select"
                          value={rule.action.type}
                          title="What happens when this rule fires"
                          onChange={(e) =>
                            void saveChaosRules(
                              chaosRules.map((r) =>
                                r.id === rule.id
                                  ? {
                                      ...r,
                                      action: defaultChaosAction(e.target.value as ChaosAction["type"])
                                    }
                                  : r
                              )
                            )
                          }
                        >
                          <option value="latency">Latency</option>
                          <option value="error">Error</option>
                          <option value="drop">Drop</option>
                          <option value="corrupt">Corrupt</option>
                        </select>
                        <button
                          className="icon-btn sm"
                          title="Remove rule"
                          onClick={() => void saveChaosRules(chaosRules.filter((r) => r.id !== rule.id))}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                      <div className="beacon-chaos-action-fields">
                        {rule.action.type === "latency" && (
                          <>
                            <label>
                              Delay{" "}
                              <input
                                type="number"
                                min={0}
                                max={60000}
                                value={rule.action.delayMs}
                                onChange={(e) =>
                                  void saveChaosRules(
                                    chaosRules.map((r) =>
                                      r.id === rule.id
                                        ? withAction(r, { delayMs: Number(e.target.value) })
                                        : r
                                    )
                                  )
                                }
                              />{" "}
                              ms
                            </label>
                            <label>
                              Jitter{" "}
                              <input
                                type="number"
                                min={0}
                                max={60000}
                                value={rule.action.jitterMs}
                                onChange={(e) =>
                                  void saveChaosRules(
                                    chaosRules.map((r) =>
                                      r.id === rule.id
                                        ? withAction(r, { jitterMs: Number(e.target.value) })
                                        : r
                                    )
                                  )
                                }
                              />{" "}
                              ms
                            </label>
                          </>
                        )}
                        {rule.action.type === "error" && (
                          <>
                            <label>
                              Status{" "}
                              <input
                                type="number"
                                min={100}
                                max={599}
                                value={rule.action.status}
                                onChange={(e) =>
                                  void saveChaosRules(
                                    chaosRules.map((r) =>
                                      r.id === rule.id ? withAction(r, { status: Number(e.target.value) }) : r
                                    )
                                  )
                                }
                              />
                            </label>
                            <label className="grow">
                              Body{" "}
                              <input
                                placeholder='{"error":"..."} (blank = default)'
                                spellCheck={false}
                                value={rule.action.body}
                                onChange={(e) =>
                                  void saveChaosRules(
                                    chaosRules.map((r) =>
                                      r.id === rule.id ? withAction(r, { body: e.target.value }) : r
                                    )
                                  )
                                }
                              />
                            </label>
                          </>
                        )}
                        {rule.action.type === "corrupt" && (
                          <>
                            <select
                              className="beacon-select"
                              value={rule.action.mode}
                              onChange={(e) =>
                                void saveChaosRules(
                                  chaosRules.map((r) =>
                                    r.id === rule.id ? withAction(r, { mode: e.target.value }) : r
                                  )
                                )
                              }
                            >
                              <option value="truncate">Truncate at</option>
                              <option value="flip">Flip</option>
                            </select>
                            {rule.action.mode === "truncate" ? (
                              <label>
                                <input
                                  type="number"
                                  min={0}
                                  value={rule.action.bytes}
                                  onChange={(e) =>
                                    void saveChaosRules(
                                      chaosRules.map((r) =>
                                        r.id === rule.id
                                          ? withAction(r, { bytes: Number(e.target.value) })
                                          : r
                                      )
                                    )
                                  }
                                />{" "}
                                bytes
                              </label>
                            ) : (
                              <label>
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  value={rule.action.percent}
                                  onChange={(e) =>
                                    void saveChaosRules(
                                      chaosRules.map((r) =>
                                        r.id === rule.id
                                          ? withAction(r, { percent: Number(e.target.value) })
                                          : r
                                      )
                                    )
                                  }
                                />{" "}
                                % of bytes
                              </label>
                            )}
                          </>
                        )}
                        {rule.action.type === "drop" && (
                          <span className="beacon-muted">
                            Resets the connection — no response is ever sent.
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                  <button className="set-btn" onClick={addChaosRule}>
                    <Plus size={13} /> Add rule
                  </button>
                </div>
                <p className="beacon-set-note">
                  <AlertTriangle size={12} /> Chaos rules for <code>https://</code> targets only fire when
                  HTTPS decryption is enabled for that host — otherwise the traffic blind-tunnels and rules
                  never match.
                </p>
              </section>

              <section className="beacon-set-group">
                <div className="beacon-set-title">HTTPS decryption</div>
                <label className="beacon-set-row">
                  <input
                    type="checkbox"
                    checked={decryptValue}
                    onChange={(e) => void changeDecrypt(e.target.checked)}
                  />
                  <span className="beacon-set-label">
                    Decrypt HTTPS
                    <small>
                      See request/response contents for HTTPS. Requires the trusted certificate below.
                    </small>
                  </span>
                </label>
                <label className="beacon-set-row">
                  <input
                    type="checkbox"
                    checked={verifyValue}
                    onChange={(e) => void changeVerify(e.target.checked)}
                  />
                  <span className="beacon-set-label">
                    Verify upstream certificates <span className="beacon-verify-rec">(recommended)</span>
                    {!verifyValue && <span className="beacon-verify-warn">off</span>}
                    <small>
                      Validate the real server's certificate. Turn off only for a trusted host whose chain
                      can't be built.
                    </small>
                  </span>
                </label>
                <div className="beacon-set-field column">
                  <span className="beacon-set-label">
                    Decrypt only these hosts
                    <small>
                      One host per line (e.g. <code>api.example.com</code> or <code>*.example.com</code>).
                      Leave blank to decrypt all. Others stay encrypted tunnels.
                    </small>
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

              <p className="beacon-set-note">
                <ShieldCheck size={12} /> The decryption certificate is unique to this machine and its private
                key is encrypted by your OS. Captured traffic stays in memory only and is never written to
                disk.
              </p>
            </div>
          </aside>
        </>
      )}
    </main>
  );
}

function SessionDiffModal({
  name,
  result,
  onClose
}: {
  name: string;
  result: SessionDiff;
  onClose: () => void;
}) {
  const empty = !result.added.length && !result.removed.length && !result.changed.length;
  return (
    <div className="beacon-bp-scrim" onClick={onClose}>
      <div className="beacon-diff-modal" onClick={(e) => e.stopPropagation()}>
        <div className="beacon-bp-head">
          <span className="beacon-bp-stage response">
            <GitCompare size={13} /> Session diff
          </span>
          <code title={name}>saved {name} → current</code>
          <button className="icon-btn" style={{ marginLeft: "auto" }} onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="beacon-bp-body">
          <div className="beacon-diff-summary">
            <span className="beacon-diff-pill added">+{result.added.length} new</span>
            <span className="beacon-diff-pill removed">−{result.removed.length} gone</span>
            <span className="beacon-diff-pill changed">{result.changed.length} changed</span>
            <span className="beacon-diff-pill">{result.unchanged} unchanged</span>
          </div>
          {empty && <p className="beacon-muted">No endpoint-level differences.</p>}
          {result.changed.map((c) => (
            <div className="beacon-diff-row changed" key={`c-${c.key}`}>
              <span className="beacon-diff-key">{c.key}</span>
              <span className="beacon-diff-detail">
                {c.statusChanged && (
                  <span className="beacon-diff-status">
                    {c.fromStatus ?? "—"} → {c.toStatus ?? "—"}
                  </span>
                )}
                {c.latencyDeltaMs !== 0 && (
                  <span className={c.latencyDeltaMs > 0 ? "beacon-diff-slower" : "beacon-diff-faster"}>
                    {c.latencyDeltaMs > 0 ? "+" : ""}
                    {c.latencyDeltaMs} ms
                  </span>
                )}
              </span>
            </div>
          ))}
          {result.added.map((a) => (
            <div className="beacon-diff-row added" key={`a-${a.key}`}>
              <span className="beacon-diff-key">{a.key}</span>
              <span className="beacon-diff-detail">new endpoint</span>
            </div>
          ))}
          {result.removed.map((r) => (
            <div className="beacon-diff-row removed" key={`r-${r.key}`}>
              <span className="beacon-diff-key">{r.key}</span>
              <span className="beacon-diff-detail">no longer seen</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function WsMessages({ detail }: { detail: BeaconDetail }) {
  const messages = detail.messages || [];
  return (
    <section className="beacon-section">
      <div className="beacon-section-title">
        <span>WebSocket messages</span>
        <span className="beacon-body-meta">
          {messages.length} frame{messages.length === 1 ? "" : "s"} · ↑ {fmtBytes(detail.reqBytes)} ↓{" "}
          {fmtBytes(detail.resBytes)}
        </span>
      </div>
      {messages.length === 0 ? (
        <p className="beacon-muted">No messages decoded yet — frames appear here as they flow.</p>
      ) : (
        <div className="beacon-ws-log">
          {messages.map((m, i) => (
            <div className={`beacon-ws-msg ${m.dir}`} key={i}>
              <span className={`beacon-ws-dir ${m.dir}`}>{m.dir === "up" ? "▲ sent" : "▼ recv"}</span>
              {m.kind !== "text" && <span className="beacon-ws-kind">{m.kind}</span>}
              <code className="beacon-ws-text">{m.text}</code>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function BreakpointModal({
  event,
  count,
  onResolve
}: {
  event: BeaconBreakpointEvent;
  count: number;
  onResolve: (decision: BeaconBreakpointDecision) => void;
}) {
  const isReq = event.stage === "request";
  const [method, setMethod] = useState(event.method);
  const [url, setUrl] = useState(event.url);
  const [status, setStatus] = useState(String(event.status ?? 200));
  const [headers, setHeaders] = useState(headersToText((isReq ? event.reqHeaders : event.resHeaders) || {}));
  const [body, setBody] = useState((isReq ? event.reqBody : event.resBody) || "");

  const cont = () =>
    onResolve(
      isReq
        ? {
            action: "continue",
            method: method.trim() || event.method,
            url: url.trim() || event.url,
            reqHeaders: parseHeaderText(headers),
            reqBody: body
          }
        : {
            action: "continue",
            status: Number(status) || event.status,
            resHeaders: parseHeaderText(headers),
            resBody: body
          }
    );

  return (
    <div className="beacon-bp-scrim">
      <div className="beacon-bp-modal">
        <div className="beacon-bp-head">
          <span className={`beacon-bp-stage ${event.stage}`}>
            <Bug size={13} /> {isReq ? "Request paused" : "Response paused"}
          </span>
          <code title={event.url}>{event.host}</code>
          {count > 1 && <span className="beacon-bp-more">+{count - 1} more waiting</span>}
        </div>
        <div className="beacon-bp-body">
          {isReq ? (
            <div className="beacon-compose-line">
              <select
                className="beacon-select method"
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                {["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                className="beacon-compose-url"
                spellCheck={false}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
          ) : (
            <label className="beacon-compose-field">
              <span>Status code</span>
              <input
                className="beacon-bp-input"
                spellCheck={false}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              />
            </label>
          )}
          <label className="beacon-compose-field">
            <span>{isReq ? "Request headers" : "Response headers"}</span>
            <textarea
              className="beacon-compose-area"
              spellCheck={false}
              rows={4}
              value={headers}
              onChange={(e) => setHeaders(e.target.value)}
            />
          </label>
          <label className="beacon-compose-field">
            <span>{isReq ? "Request body" : "Response body"}</span>
            <textarea
              className="beacon-compose-area body"
              spellCheck={false}
              rows={7}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>
        </div>
        <div className="beacon-bp-actions">
          <button className="set-btn primary" onClick={cont}>
            <Send size={13} /> Continue
          </button>
          <button className="set-btn danger" onClick={() => onResolve({ action: "abort" })}>
            <Ban size={13} /> Abort
          </button>
          <span className="beacon-compose-hint">Editing is optional — Continue forwards as shown.</span>
        </div>
      </div>
    </div>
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

type BodyViewMode = "pretty" | "raw" | "preview";

function BodyBlock({
  title,
  body,
  mime,
  truncated,
  notify
}: {
  title: string;
  body: string;
  mime: string;
  truncated: boolean;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
}) {
  const kind = useMemo(() => detectKind(body, mime), [body, mime]);
  const pretty = useMemo(() => prettyBody(body, mime), [body, mime]);
  const sse = useMemo(() => (isSse(mime) ? parseSse(body) : null), [body, mime]);
  const [mode, setMode] = useState<BodyViewMode>("pretty");

  // Keep the chosen mode valid for this body (Preview only exists for HTML).
  const canPreview = kind === "html" && Boolean(body);
  const activeMode: BodyViewMode = mode === "preview" && !canPreview ? "pretty" : mode;

  const copy = () => {
    void navigator.clipboard.writeText(activeMode === "raw" ? body : pretty);
    notify("Body copied to clipboard.", "success");
  };

  return (
    <section className="beacon-section">
      <div className="beacon-section-title">
        <span>{title}</span>
        <span className="beacon-body-meta">{bodyMeta(body)}</span>
        {truncated && <span className="beacon-trunc">truncated</span>}
        {body && (
          <div className="beacon-body-tools">
            <div className="beacon-body-modes">
              <button className={activeMode === "pretty" ? "on" : ""} onClick={() => setMode("pretty")}>
                Pretty
              </button>
              <button className={activeMode === "raw" ? "on" : ""} onClick={() => setMode("raw")}>
                Raw
              </button>
              {canPreview && (
                <button className={activeMode === "preview" ? "on" : ""} onClick={() => setMode("preview")}>
                  <Eye size={11} /> Preview
                </button>
              )}
            </div>
            <button className="icon-btn sm" title="Copy body" onClick={copy}>
              <Copy size={13} />
            </button>
          </div>
        )}
      </div>
      {!body ? (
        <p className="beacon-muted">Empty.</p>
      ) : sse && activeMode === "pretty" ? (
        <div className="beacon-sse-log">
          {sse.length === 0 ? (
            <p className="beacon-muted">No events parsed.</p>
          ) : (
            sse.map((ev, i) => (
              <div className="beacon-sse-ev" key={i}>
                <span className="beacon-sse-tag">{ev.event || "message"}</span>
                {ev.id && <span className="beacon-sse-id">id {ev.id}</span>}
                <code className="beacon-sse-data">{ev.data}</code>
              </div>
            ))
          )}
        </div>
      ) : activeMode === "preview" ? (
        // Fully sandboxed: no scripts, no same-origin, no forms — safe rendering of captured HTML.
        <iframe className="beacon-preview-frame" sandbox="" srcDoc={body} title="HTML preview" />
      ) : activeMode === "raw" ? (
        <pre className="beacon-pre">{body}</pre>
      ) : kind === "json" ? (
        <pre className="beacon-pre beacon-json">{highlightJson(pretty)}</pre>
      ) : (
        <pre className="beacon-pre">{pretty}</pre>
      )}
    </section>
  );
}
