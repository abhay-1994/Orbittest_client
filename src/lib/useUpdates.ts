import { useCallback, useEffect, useState } from "react";
import type { UpdateCheckResult, UpdateStatus } from "../vite-env";

/**
 * App-level auto-update state. The main process (electron/updater.cjs) checks on launch and
 * streams lifecycle events on the "update:status" channel; we mirror the latest one here and
 * expose manual check/install triggers for the chip + modal. In dev / unpackaged builds no
 * events arrive, so `status` stays null and the UI shows nothing.
 */
export function useUpdates() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    const off = window.orbit?.updates?.onStatus?.((next) => setStatus(next));
    return () => off?.();
  }, []);

  const check = useCallback(async (): Promise<UpdateCheckResult> => {
    setStatus({ state: "checking" });
    return window.orbit.updates.check();
  }, []);

  const install = useCallback(() => window.orbit.updates.install(), []);

  return { status, check, install };
}
