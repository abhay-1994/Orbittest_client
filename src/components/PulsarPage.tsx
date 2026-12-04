import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileDown,
  GitCompare,
  MoreVertical,
  Orbit,
  Pause,
  Pencil,
  Play,
  Plus,
  ShieldAlert,
  Target,
  Trash2,
  Upload,
  XCircle
} from "lucide-react";
import type { Pulsar, PulsarChannel, PulsarRun, Workspace } from "../vite-env";
import { id, relativeTime } from "../lib/model";
import { percentile } from "../lib/beacon-metrics";
import { computeSlo, evaluateAlert, schemaDrift, summarizePulsar } from "../lib/pulsar";
import { buildStatusPage } from "../lib/status-page";
import type { PulsarRuntime } from "../lib/usePulsar";
import { useResizable } from "../lib/useResizable";
import { TimeChart } from "./TimeChart";
import { confirmDialog } from "../lib/confirm";

type Props = {
  workspace: Workspace;
  runtime: PulsarRuntime;
  /** Set when a desktop notification was clicked — selects that monitor. */
  focus?: { id: string; n: number } | null;
  onSave: (pulsars: Pulsar[]) => void;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
};

const INTERVALS: Array<{ label: string; ms: number }> = [
  { label: "Every 1 min", ms: 60_000 },
  { label: "Every 5 min", ms: 300_000 },
  { label: "Every 15 min", ms: 900_000 },
  { label: "Every 30 min", ms: 1_800_000 },
  { label: "Every hour", ms: 3_600_000 },
  { label: "Every day", ms: 86_400_000 }
];

function intervalLabel(ms: number): string {
  return INTERVALS.find((i) => i.ms === ms)?.label || `Every ${Math.round(ms / 60000)} min`;
}

function newPulsar(workspace: Workspace): Pulsar {
  return {
    id: id("pulsar"),
    name: "New Pulsar",
    collectionId: workspace.collections[0]?.id || "",
    environmentId: workspace.activeEnvironmentId || undefined,
    schedule: { everyMs: 300_000, enabled: false },
    alerts: { onAssertionFail: true, channels: [{ kind: "desktop" }] },
    createdAt: new Date().toISOString()
  };
}

export function PulsarPage({ workspace, runtime, focus, onSave, notify }: Props) {
  const pulsars = useMemo(() => workspace.pulsars || [], [workspace.pulsars]);
  const [selectedId, setSelectedId] = useState<string>(pulsars[0]?.id || "");
  const [draft, setDraft] = useState<Pulsar | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [listW, dragList] = useResizable({ key: "pulsar-list", initial: 290, min: 200, max: 560, axis: "x" });

  // Close the open row menu on any outside click / Escape.
  useEffect(() => {
    if (!menuId) return;
    const close = () => setMenuId(null);
    window.addEventListener("click", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", close);
    };
  }, [menuId]);

  // A clicked desktop notification selects its monitor and closes any open editor.
  useEffect(() => {
    if (focus && pulsars.some((p) => p.id === focus.id)) {
      setSelectedId(focus.id);
      setDraft(null);
    }
  }, [focus, pulsars]);

  const selected = pulsars.find((p) => p.id === selectedId) || null;

  function upsert(next: Pulsar) {
    const exists = pulsars.some((p) => p.id === next.id);
    onSave(exists ? pulsars.map((p) => (p.id === next.id ? next : p)) : [...pulsars, next]);
    setSelectedId(next.id);
  }

  function startCreate() {
    if (!workspace.collections.length) {
      notify("Create a collection first — a monitor runs one collection.", "error");
      return;
    }
    setDraft(newPulsar(workspace));
  }

  function saveDraft() {
    if (!draft) return;
    if (!draft.collectionId) {
      notify("Pick a collection to monitor.", "error");
      return;
    }
    upsert(draft);
    setDraft(null);
    notify("Pulsar saved.", "success");
  }

  function remove(pulsar: Pulsar) {
    onSave(pulsars.filter((p) => p.id !== pulsar.id));
    void window.orbit.pulsar.clear(pulsar.id);
    if (selectedId === pulsar.id) setSelectedId("");
    if (draft?.id === pulsar.id) setDraft(null);
  }

  // Always confirm before deleting — run history for this monitor is cleared too.
  function confirmRemove(pulsar: Pulsar) {
    if (
      confirmDialog(
        `Delete the Pulsar "${pulsar.name}"? Its run history will be cleared. This cannot be undone.`
      )
    ) {
      remove(pulsar);
      notify("Pulsar deleted.");
    }
  }

  function toggleEnabled(pulsar: Pulsar) {
    upsert({ ...pulsar, schedule: { ...pulsar.schedule, enabled: !pulsar.schedule.enabled } });
  }

  async function exportStatusPage() {
    if (!pulsars.length) {
      notify("Create a monitor first.", "error");
      return;
    }
    const monitors = await Promise.all(
      pulsars.map(async (p) => ({ pulsar: p, runs: await window.orbit.pulsar.history(p.id, 200) }))
    );
    const html = buildStatusPage(monitors);
    const res = await window.orbit.io.saveReport("html", html);
    if (res.ok) notify(`Status page saved — commit it to your repo for GitHub Pages.`, "success");
    else if (!res.canceled) notify(res.error || "Could not save status page.", "error");
  }

  return (
    <div className="pls-page">
      <header className="pls-header">
        <div className="pls-title">
          <Orbit size={18} />
          <div>
            <strong>Pulsar</strong>
            <span className="pls-sub">Scheduled monitors — run while Orbittest is open</span>
          </div>
        </div>
        <div className="pls-header-actions">
          <button
            className="secondary"
            onClick={exportStatusPage}
            title="Generate a self-contained status page from run history"
          >
            <FileDown size={14} /> Status page
          </button>
          <button className="primary" onClick={startCreate}>
            <Plus size={14} /> New Pulsar
          </button>
        </div>
      </header>

      <div className="pls-body">
        <aside className="pls-list" style={{ width: listW }}>
          {pulsars.length === 0 && (
            <p className="muted pad">No monitors yet. Create one to watch a collection on a schedule.</p>
          )}
          {pulsars.map((pulsar) => {
            const st = runtime.status[pulsar.id];
            const tone = st?.running ? "run" : st?.lastOk === false ? "bad" : st?.lastOk ? "good" : "idle";
            return (
              <div className="pls-list-row" key={pulsar.id}>
                <button
                  className={`pls-list-item ${pulsar.id === selectedId && !draft ? "active" : ""}`}
                  onClick={() => {
                    setSelectedId(pulsar.id);
                    setDraft(null);
                  }}
                >
                  <span className={`pls-dot ${tone}`} />
                  <span className="pls-list-main">
                    <span className="pls-list-name">{pulsar.name}</span>
                    <span className="pls-list-meta">
                      {intervalLabel(pulsar.schedule.everyMs)}
                      {pulsar.schedule.enabled ? "" : " · paused"}
                      {st?.lastRunAt ? ` · ran ${relativeTime(new Date(st.lastRunAt).toISOString())}` : ""}
                    </span>
                  </span>
                </button>
                <button
                  className="pls-list-kebab"
                  title="More actions"
                  aria-label="More actions"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuId((cur) => (cur === pulsar.id ? null : pulsar.id));
                  }}
                >
                  <MoreVertical size={15} />
                </button>
                {menuId === pulsar.id && (
                  <div className="pls-list-menu" onClick={(e) => e.stopPropagation()} role="menu">
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenuId(null);
                        setSelectedId(pulsar.id);
                        setDraft(pulsar);
                      }}
                    >
                      <Pencil size={13} /> Edit
                    </button>
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenuId(null);
                        toggleEnabled(pulsar);
                      }}
                    >
                      {pulsar.schedule.enabled ? (
                        <>
                          <Pause size={13} /> Pause
                        </>
                      ) : (
                        <>
                          <Play size={13} /> Enable
                        </>
                      )}
                    </button>
                    <button
                      role="menuitem"
                      className="danger"
                      onClick={() => {
                        setMenuId(null);
                        confirmRemove(pulsar);
                      }}
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </aside>

        <div className="splitter splitter-x" onPointerDown={dragList} title="Drag to resize" />

        <section className="pls-detail">
          {draft ? (
            <PulsarEditor
              draft={draft}
              workspace={workspace}
              onChange={setDraft}
              onSave={saveDraft}
              onCancel={() => setDraft(null)}
            />
          ) : selected ? (
            <PulsarDashboard
              pulsar={selected}
              runtime={runtime}
              onEdit={() => setDraft(selected)}
              onDelete={() => confirmRemove(selected)}
              onToggle={() => toggleEnabled(selected)}
              onRunNow={() => runtime.runNow(selected.id)}
            />
          ) : (
            <div className="pls-empty">
              <Orbit size={40} />
              <p>Select a monitor, or create one to begin.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

// ---------- editor ----------

function PulsarEditor({
  draft,
  workspace,
  onChange,
  onSave,
  onCancel
}: {
  draft: Pulsar;
  workspace: Workspace;
  onChange: (next: Pulsar) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const collection = workspace.collections.find((c) => c.id === draft.collectionId);
  const folders = useMemo(
    () => [...new Set((collection?.requests || []).map((r) => r.folder || "").filter(Boolean))],
    [collection]
  );
  const patch = (p: Partial<Pulsar>) => onChange({ ...draft, ...p });
  const patchAlerts = (p: Partial<Pulsar["alerts"]>) =>
    onChange({ ...draft, alerts: { ...draft.alerts, ...p } });
  const desktopOn = draft.alerts.channels.some((c) => c.kind === "desktop");
  const webhookUrl =
    (
      draft.alerts.channels.find((c) => c.kind === "webhook") as
        | Extract<PulsarChannel, { kind: "webhook" }>
        | undefined
    )?.url || "";
  const setChannels = (desktop: boolean, url: string) => {
    const channels: PulsarChannel[] = [];
    if (desktop) channels.push({ kind: "desktop" });
    if (url.trim()) channels.push({ kind: "webhook", url: url.trim() });
    patchAlerts({ channels });
  };

  return (
    <div className="pls-editor">
      <h3>{workspace.pulsars?.some((p) => p.id === draft.id) ? "Edit Pulsar" : "New Pulsar"}</h3>

      <label className="pls-field">
        Name
        <input
          value={draft.name}
          onChange={(e) => patch({ name: e.target.value })}
          placeholder="Production health"
        />
      </label>

      <label className="pls-field">
        Description (optional)
        <input
          value={draft.description || ""}
          onChange={(e) => patch({ description: e.target.value || undefined })}
          placeholder="What this monitor watches"
        />
      </label>

      <div className="pls-grid2">
        <label className="pls-field">
          Collection
          <select
            value={draft.collectionId}
            onChange={(e) => patch({ collectionId: e.target.value, folder: undefined })}
          >
            {workspace.collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="pls-field">
          Folder (optional)
          <select value={draft.folder || ""} onChange={(e) => patch({ folder: e.target.value || undefined })}>
            <option value="">Whole collection</option>
            {folders.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="pls-grid2">
        <label className="pls-field">
          Environment
          <select
            value={draft.environmentId || ""}
            onChange={(e) => patch({ environmentId: e.target.value || undefined })}
          >
            <option value="">Active environment</option>
            {workspace.environments.map((env) => (
              <option key={env.id} value={env.id}>
                {env.name}
              </option>
            ))}
          </select>
        </label>
        <label className="pls-field">
          Schedule
          <select
            value={draft.schedule.everyMs}
            onChange={(e) => patch({ schedule: { ...draft.schedule, everyMs: Number(e.target.value) } })}
          >
            {INTERVALS.map((i) => (
              <option key={i.ms} value={i.ms}>
                {i.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="pls-grid2">
        <label className="pls-field">
          Request timeout (ms, optional)
          <input
            type="number"
            min={0}
            value={draft.timeoutMs ?? ""}
            placeholder="engine default"
            onChange={(e) => patch({ timeoutMs: e.target.value === "" ? undefined : Number(e.target.value) })}
          />
        </label>
        <div className="pls-field">
          Run options
          <div className="pls-opt-checks">
            <label className="pls-check">
              <input
                type="checkbox"
                checked={Boolean(draft.insecureTLS)}
                onChange={(e) => patch({ insecureTLS: e.target.checked || undefined })}
              />
              Skip TLS verification
            </label>
            <label className="pls-check">
              <input
                type="checkbox"
                checked={Boolean(draft.stopOnFailure)}
                onChange={(e) => patch({ stopOnFailure: e.target.checked || undefined })}
              />
              Stop on first failure
            </label>
          </div>
        </div>
      </div>

      <div className="pls-field">
        Data file (optional — runs once per row)
        <div className="pls-datafile">
          <button
            type="button"
            className="secondary"
            onClick={async () => {
              const picked = await window.orbit.io.pickDataFile();
              if (picked.ok && picked.path) patch({ dataFile: picked.path });
            }}
          >
            <Upload size={13} /> {draft.dataFile ? "Change file" : "Select CSV/JSON"}
          </button>
          {draft.dataFile && (
            <span className="pls-datafile-name">
              {draft.dataFile.split(/[\\/]/).pop()}
              <button
                type="button"
                className="icon-btn"
                title="Remove"
                onClick={() => patch({ dataFile: undefined })}
              >
                <XCircle size={13} />
              </button>
            </span>
          )}
        </div>
      </div>

      <div className="pls-slo">
        <div className="pls-alerts-title">
          <Target size={13} /> SLO (optional)
        </div>
        <div className="pls-grid3">
          <label className="pls-field">
            Target uptime (%)
            <input
              type="number"
              min={0}
              max={100}
              value={draft.slo?.targetPct ?? ""}
              placeholder="off"
              onChange={(e) =>
                patch({
                  slo:
                    e.target.value === ""
                      ? undefined
                      : {
                          ...draft.slo,
                          targetPct: Number(e.target.value),
                          windowHours: draft.slo?.windowHours || 24
                        }
                })
              }
            />
          </label>
          <label className="pls-field">
            Latency objective (ms)
            <input
              type="number"
              min={0}
              value={draft.slo?.latencyMs ?? ""}
              placeholder="none"
              disabled={!draft.slo}
              onChange={(e) =>
                draft.slo &&
                patch({
                  slo: { ...draft.slo, latencyMs: e.target.value === "" ? undefined : Number(e.target.value) }
                })
              }
            />
          </label>
          <label className="pls-field">
            Window (hours)
            <input
              type="number"
              min={1}
              value={draft.slo?.windowHours ?? ""}
              placeholder="24"
              disabled={!draft.slo}
              onChange={(e) =>
                draft.slo &&
                patch({
                  slo: {
                    ...draft.slo,
                    windowHours: e.target.value === "" ? undefined : Number(e.target.value)
                  }
                })
              }
            />
          </label>
        </div>
      </div>

      <div className="pls-alerts">
        <div className="pls-alerts-title">
          <Bell size={13} /> Alerts
        </div>
        <label className="pls-check">
          <input
            type="checkbox"
            checked={draft.alerts.onAssertionFail}
            onChange={(e) => patchAlerts({ onAssertionFail: e.target.checked })}
          />
          Alert when a request or assertion fails
        </label>
        <label className="pls-check">
          <input
            type="checkbox"
            checked={Boolean(draft.alerts.onSchemaDrift)}
            onChange={(e) => patchAlerts({ onSchemaDrift: e.target.checked || undefined })}
          />
          Alert on response schema drift (shape changed vs previous run)
        </label>
        <label className="pls-check">
          <input
            type="checkbox"
            checked={Boolean(draft.alerts.onSecretLeak)}
            onChange={(e) => patchAlerts({ onSecretLeak: e.target.checked || undefined })}
          />
          Alert if a response leaks a secret/credential (Secret Guard)
        </label>
        <label className="pls-field">
          Only alert after N consecutive failing runs
          <input
            type="number"
            min={1}
            value={draft.alerts.failuresBeforeAlert ?? 1}
            onChange={(e) => patchAlerts({ failuresBeforeAlert: Math.max(1, Number(e.target.value) || 1) })}
          />
        </label>
        <div className="pls-grid2">
          <label className="pls-field">
            Error-rate threshold (%)
            <input
              type="number"
              min={0}
              max={100}
              value={draft.alerts.errorRatePct ?? ""}
              placeholder="off"
              onChange={(e) =>
                patchAlerts({ errorRatePct: e.target.value === "" ? undefined : Number(e.target.value) })
              }
            />
          </label>
          <label className="pls-field">
            p95 latency threshold (ms)
            <input
              type="number"
              min={0}
              value={draft.alerts.p95Ms ?? ""}
              placeholder="off"
              onChange={(e) =>
                patchAlerts({ p95Ms: e.target.value === "" ? undefined : Number(e.target.value) })
              }
            />
          </label>
        </div>
        <label className="pls-check">
          <input
            type="checkbox"
            checked={desktopOn}
            onChange={(e) => setChannels(e.target.checked, webhookUrl)}
          />
          Show a desktop notification on breach
        </label>
        <label className="pls-field">
          Webhook URL (Slack-compatible, optional)
          <input
            value={webhookUrl}
            placeholder="https://hooks.slack.com/services/…"
            onChange={(e) => setChannels(desktopOn, e.target.value)}
            spellCheck={false}
          />
        </label>
      </div>

      <label className="pls-check">
        <input
          type="checkbox"
          checked={draft.schedule.enabled}
          onChange={(e) => patch({ schedule: { ...draft.schedule, enabled: e.target.checked } })}
        />
        Enabled (runs on schedule while the app is open)
      </label>

      <div className="pls-hint">
        <Orbit size={13} />
        <span>
          Runs while Orbittest is open. For 24/7 monitoring even when the app is closed, schedule the CLI:{" "}
          <code>orbittest pulsar schedule {draft.id} --workspace &lt;file&gt;</code> prints the OS command to
          register it.
        </span>
      </div>

      <div className="pls-editor-actions">
        <button className="secondary" onClick={onCancel}>
          Cancel
        </button>
        <button className="primary" onClick={onSave}>
          Save Pulsar
        </button>
      </div>
    </div>
  );
}

// ---------- dashboard ----------

function PulsarDashboard({
  pulsar,
  runtime,
  onEdit,
  onDelete,
  onToggle,
  onRunNow
}: {
  pulsar: Pulsar;
  runtime: PulsarRuntime;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: () => void;
  onRunNow: () => void;
}) {
  const [runs, setRuns] = useState<PulsarRun[]>([]);
  const [openTs, setOpenTs] = useState<number | null>(null);
  const st = runtime.status[pulsar.id];

  useEffect(() => {
    let alive = true;
    void window.orbit.pulsar.history(pulsar.id, 200).then((h) => {
      if (alive) setRuns(h);
    });
    return () => {
      alive = false;
    };
  }, [pulsar.id, runtime.runSeq]);

  const summary = useMemo(() => summarizePulsar(runs), [runs]);
  const alert = useMemo(() => evaluateAlert(runs, pulsar), [runs, pulsar]);
  const slo = useMemo(() => (pulsar.slo ? computeSlo(runs, pulsar.slo) : null), [runs, pulsar.slo]);
  const latestSecrets = summary.lastRun?.secrets || [];
  // Response-shape changes for each run vs the previous one (keyed by run timestamp).
  const driftByTs = useMemo(() => {
    const m = new Map<
      number,
      Array<{ request: string; changes: { path: string; kind: string; before?: string; after?: string }[] }>
    >();
    for (let i = 1; i < runs.length; i++) {
      const d = schemaDrift(runs[i - 1], runs[i]);
      if (d.length) m.set(runs[i].ts, d);
    }
    return m;
  }, [runs]);
  const times = runs.map((r) => r.ts);
  const latencyValues = runs.map((r) =>
    percentile(
      [...r.durations].sort((a, b) => a - b),
      95
    )
  );
  const recent = [...runs].reverse().slice(0, 12);
  const openRun = runs.find((r) => r.ts === openTs) || null;

  return (
    <div className="pls-dash">
      <div className="pls-dash-head">
        <div>
          <h3>{pulsar.name}</h3>
          {pulsar.description && <span className="pls-sub block">{pulsar.description}</span>}
          <span className="pls-sub">
            {intervalLabel(pulsar.schedule.everyMs)} · {pulsar.schedule.enabled ? "enabled" : "paused"}
            {pulsar.insecureTLS ? " · TLS skipped" : ""}
            {pulsar.stopOnFailure ? " · stop on fail" : ""}
            {st?.running ? " · running…" : ""}
          </span>
        </div>
        <div className="pls-dash-actions">
          <button className="secondary" onClick={onRunNow} disabled={st?.running}>
            <Play size={13} /> Run now
          </button>
          <button className="secondary" onClick={onToggle}>
            {pulsar.schedule.enabled ? "Pause" : "Enable"}
          </button>
          <button className="icon-btn" title="Edit" onClick={onEdit}>
            <Pencil size={14} />
          </button>
          <button className="icon-btn danger" title="Delete" onClick={onDelete}>
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {runs.length > 0 &&
        (alert.breached ? (
          <div className="pls-strip breach">
            <AlertTriangle size={15} />
            <span>Alert: {alert.reasons.join(" · ")}</span>
          </div>
        ) : (
          <div className="pls-strip ok">
            <CheckCircle2 size={15} />
            <span>All thresholds healthy on the latest run.</span>
          </div>
        ))}

      {latestSecrets.length > 0 && (
        <div className="pls-strip breach">
          <ShieldAlert size={15} />
          <span>Secret exposed in latest response: {latestSecrets.join(", ")}</span>
        </div>
      )}

      <div className="pls-stats">
        <Stat
          label="Uptime"
          value={`${summary.uptimePct.toFixed(0)}%`}
          tone={summary.uptimePct >= 99 ? "good" : summary.uptimePct >= 90 ? "warn" : "bad"}
        />
        <Stat
          label="Tests passing"
          value={`${summary.passRatePct.toFixed(0)}%`}
          tone={summary.passRatePct >= 99 ? "good" : summary.passRatePct >= 90 ? "warn" : "bad"}
        />
        <Stat
          label="Error rate"
          value={`${summary.errorRatePct.toFixed(1)}%`}
          tone={summary.errorRatePct === 0 ? "good" : summary.errorRatePct < 5 ? "warn" : "bad"}
        />
        <Stat label="p95 latency" value={`${Math.round(summary.p95Ms)} ms`} />
        {slo ? (
          <Stat
            label={`SLO ${slo.targetPct}% / ${slo.windowHours}h`}
            value={`${slo.attainmentPct.toFixed(1)}%`}
            sub={`budget ${slo.budgetRemainingPct.toFixed(0)}% left`}
            tone={slo.met ? "good" : "bad"}
          />
        ) : (
          <Stat label="Runs" value={String(summary.total)} />
        )}
      </div>

      {runs.length === 0 ? (
        <div className="pls-empty small">
          <p>
            No runs yet.{" "}
            {pulsar.schedule.enabled
              ? "The first run will appear on the next tick."
              : "Enable the monitor or hit Run now."}
          </p>
        </div>
      ) : (
        <>
          <div className="bd-panel">
            <div className="bd-panel-head">
              <span className="bd-panel-title">Response time (p95) per run</span>
            </div>
            <TimeChart
              lines={[{ key: "p95", label: "p95 ms", color: "#4d9eff", values: latencyValues, fill: true }]}
              times={times}
              format={(v) => `${Math.round(v)} ms`}
              gradId="pls-grad-lat"
            />
          </div>

          {openRun ? (
            <RunDetail run={openRun} drift={driftByTs.get(openRun.ts)} onBack={() => setOpenTs(null)} />
          ) : (
            <div className="bd-panel">
              <div className="bd-panel-head">
                <span className="bd-panel-title">Recent runs</span>
                <span className="pls-hint-inline">click a run for the request breakdown</span>
              </div>
              <div className="pls-runs">
                {recent.map((r) => (
                  <button
                    className={`pls-run clickable ${r.ok ? "ok" : "fail"}`}
                    key={r.ts}
                    onClick={() => setOpenTs(r.ts)}
                  >
                    <div className="pls-run-top">
                      {r.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                      <span className="pls-run-time">{relativeTime(new Date(r.ts).toISOString())}</span>
                      <span className="pls-run-meta">
                        {r.requests} req · {r.durationMs} ms
                        {r.failedRequests ? ` · ${r.failedRequests} failed` : ""}
                        {r.failedAssertions ? ` · ${r.failedAssertions} assertion fail` : ""}
                        {driftByTs.has(r.ts) ? " · schema drift" : ""}
                      </span>
                      <ChevronRight size={14} className="pls-run-chev" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

const fmtBytes = (n: number): string =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / (1024 * 1024)).toFixed(2)} MB`;

type RunTab = "all" | "passed" | "failed" | "errors" | "logs";

function RunDetail({
  run,
  drift,
  onBack
}: {
  run: PulsarRun;
  drift?: Array<{
    request: string;
    changes: { path: string; kind: string; before?: string; after?: string }[];
  }>;
  onBack: () => void;
}) {
  const [tab, setTab] = useState<RunTab>("all");
  const results = run.requestResults || [];
  const isErr = (r: (typeof results)[number]) => Boolean(r.error) || !r.ok || r.status >= 400;
  const isFailed = (r: (typeof results)[number]) => r.tests.some((t) => !t.passed) || isErr(r);
  const isPassed = (r: (typeof results)[number]) => !isFailed(r);
  const failedTests = results.reduce((s, r) => s + r.tests.filter((t) => !t.passed).length, 0);
  const errorCount = results.filter(isErr).length;
  const logLines = results.flatMap((r) => (r.logs || []).map((l) => ({ request: r.name, line: l })));

  const counts: Record<RunTab, number> = {
    all: results.length,
    passed: results.filter(isPassed).length,
    failed: results.filter(isFailed).length,
    errors: errorCount,
    logs: logLines.length
  };
  const shown =
    tab === "passed"
      ? results.filter(isPassed)
      : tab === "failed"
        ? results.filter(isFailed)
        : tab === "errors"
          ? results.filter(isErr)
          : results;

  const tabs: Array<{ id: RunTab; label: string }> = [
    { id: "all", label: "All" },
    { id: "passed", label: "Passed" },
    { id: "failed", label: "Failed" },
    { id: "errors", label: "Errors" },
    { id: "logs", label: "Console Log" }
  ];

  return (
    <div className="bd-panel">
      <div className="pls-rd-head">
        <button className="pls-rd-back" onClick={onBack}>
          <ChevronLeft size={15} /> Runs
        </button>
        <span className="pls-rd-summary">
          <b className={failedTests ? "bad" : ""}>{failedTests}</b> failed tests,{" "}
          <b className={errorCount ? "bad" : ""}>{errorCount}</b> errors, {results.length} request
          {results.length === 1 ? "" : "s"}
          {run.iterations && run.iterations > 1 ? ` · ${run.iterations} iterations` : ""} ·{" "}
          {new Date(run.ts).toLocaleString()}
        </span>
      </div>

      {drift && drift.length > 0 && (
        <div className="pls-strip breach" style={{ margin: "0 0 12px" }}>
          <GitCompare size={14} />
          <span>Schema drift: {drift.map((d) => `${d.request} (${d.changes.length})`).join(", ")}</span>
        </div>
      )}

      <div className="pls-rd-tabs">
        {tabs.map((t) => (
          <button
            key={t.id}
            className={`pls-rd-tab ${tab === t.id ? "active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            {t.label} <span className="pls-rd-count">{counts[t.id]}</span>
          </button>
        ))}
      </div>

      {tab === "logs" ? (
        logLines.length ? (
          <pre className="pls-rd-logs">{logLines.map((l) => `[${l.request}] ${l.line}`).join("\n")}</pre>
        ) : (
          <p className="muted pad">No console output for this run.</p>
        )
      ) : shown.length === 0 ? (
        <p className="muted pad">No requests in this view.</p>
      ) : (
        <div className="pls-rd-list">
          {shown.map((r, i) => (
            <div className="pls-rd-req" key={i}>
              <div className="pls-rd-req-top">
                <span className={`pls-method ${r.method.toLowerCase()}`}>{r.method}</span>
                <span className="pls-rd-name">{r.name}</span>
                <span className={`pls-rd-status ${isErr(r) ? "bad" : "ok"}`}>
                  {r.status || "ERR"}
                  {r.status >= 200 && r.status < 300 ? " OK" : ""}
                </span>
                <span className="pls-rd-metric">{r.durationMs} ms</span>
                <span className="pls-rd-metric">{fmtBytes(r.sizeBytes)}</span>
              </div>
              <div className="pls-rd-url">{r.url}</div>
              {r.error && <div className="pls-rd-err">{r.error}</div>}
              {r.tests.length === 0 ? (
                <div className="pls-rd-notests">No tests</div>
              ) : (
                <ul className="pls-rd-tests">
                  {r.tests.map((t, j) => (
                    <li key={j} className={t.passed ? "ok" : "bad"}>
                      {t.passed ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                      <span>{t.name}</span>
                      {!t.passed && t.error && <span className="pls-rd-test-err">{t.error}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className={`pls-stat ${tone || ""}`}>
      <span className="pls-stat-val">{value}</span>
      <span className="pls-stat-label">{label}</span>
      {sub && <span className="pls-stat-sub">{sub}</span>}
    </div>
  );
}
