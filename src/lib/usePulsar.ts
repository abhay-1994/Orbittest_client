import { useCallback, useEffect, useRef, useState } from "react";
import type { Pulsar, Workspace } from "../vite-env";
import { id } from "./model";
import { evaluateAlert, runPulsarOnce, type PulsarSend } from "./pulsar";
import { parseDataset, type DatasetRow } from "./dataset";

// Per-monitor runtime state surfaced to the UI (the persisted run history lives in the main store).
export type PulsarStatus = {
  running: boolean;
  lastRunAt: number | null;
  lastOk: boolean | null;
  nextRunAt: number | null;
};

export type PulsarRuntime = {
  status: Record<string, PulsarStatus>;
  /** Increments after each completed run so views can refetch history. */
  runSeq: number;
  runNow: (pulsarId: string) => void;
};

/**
 * Tier-1 scheduler: drives monitor runs while the app window is open. Mounted once at the app
 * root so monitors keep ticking regardless of the active view. Runs go through the same engine
 * and IPC bridge as a manual send; results persist to the main-process NDJSON store.
 */
export function usePulsar(workspace: Workspace | null): PulsarRuntime {
  const [status, setStatus] = useState<Record<string, PulsarStatus>>({});
  const [runSeq, setRunSeq] = useState(0);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const runningRef = useRef<Set<string>>(new Set());

  const runOne = useCallback(async (pulsar: Pulsar) => {
    const ws = workspaceRef.current;
    if (!ws || runningRef.current.has(pulsar.id)) return; // never overlap a still-running monitor
    runningRef.current.add(pulsar.id);
    setStatus((prev) => ({ ...prev, [pulsar.id]: { ...statusOf(prev, pulsar.id), running: true } }));

    const send: PulsarSend = (request, environment) =>
      window.orbit.api.send(id("pulsar"), request, environment);
    try {
      // Data-driven monitor: load the file and run once per row.
      let rows: DatasetRow[] | undefined;
      if (pulsar.dataFile) {
        const read = await window.orbit.io.readDataFile(pulsar.dataFile);
        if (read.ok && read.content) {
          const ds = parseDataset(read.content, pulsar.dataFile);
          if (!ds.error && ds.rows.length) rows = ds.rows;
        }
      }
      const run = await runPulsarOnce(ws, pulsar, send, "app", rows);
      await window.orbit.pulsar.append(pulsar.id, run);

      const history = await window.orbit.pulsar.history(pulsar.id, 20);
      const alert = evaluateAlert(history, pulsar);
      if (alert.breached) {
        const detail = alert.reasons.join(" · ");
        for (const channel of pulsar.alerts.channels) {
          if (channel.kind === "desktop") {
            void window.orbit.pulsar.notify({
              title: `Pulsar — ${pulsar.name}`,
              body: detail,
              pulsarId: pulsar.id
            });
          } else if (channel.kind === "webhook" && channel.url) {
            void window.orbit.pulsar.webhook(channel.url, `🛰️ *Pulsar alert — ${pulsar.name}*\n${detail}`);
          }
        }
      }
      setStatus((prev) => ({
        ...prev,
        [pulsar.id]: {
          running: false,
          lastRunAt: run.ts,
          lastOk: run.ok,
          nextRunAt: Date.now() + pulsar.schedule.everyMs
        }
      }));
    } catch {
      setStatus((prev) => ({ ...prev, [pulsar.id]: { ...statusOf(prev, pulsar.id), running: false } }));
    } finally {
      runningRef.current.delete(pulsar.id);
      setRunSeq((s) => s + 1);
    }
  }, []);

  const runNow = useCallback(
    (pulsarId: string) => {
      const pulsar = workspaceRef.current?.pulsars?.find((p) => p.id === pulsarId);
      if (pulsar) void runOne(pulsar);
    },
    [runOne]
  );

  // Re-arm timers whenever the set of enabled monitors (or their intervals) changes.
  const enabled = (workspace?.pulsars || []).filter((p) => p.schedule.enabled);
  const scheduleKey = enabled.map((p) => `${p.id}:${p.schedule.everyMs}`).join("|");
  useEffect(() => {
    const live = (workspaceRef.current?.pulsars || []).filter((p) => p.schedule.enabled);
    const timers = live.map((p) => {
      setStatus((prev) => ({
        ...prev,
        [p.id]: { ...statusOf(prev, p.id), nextRunAt: Date.now() + p.schedule.everyMs }
      }));
      return window.setInterval(() => void runOne(p), Math.max(60_000, p.schedule.everyMs));
    });
    return () => timers.forEach((t) => window.clearInterval(t));
  }, [scheduleKey, runOne]);

  return { status, runSeq, runNow };
}

function statusOf(map: Record<string, PulsarStatus>, pid: string): PulsarStatus {
  return map[pid] || { running: false, lastRunAt: null, lastOk: null, nextRunAt: null };
}
