import { useCallback, useEffect, useState } from "react";
import type { LicenseActivateResult, LicenseState } from "../vite-env";

// Safe default used before the main process responds (and if the bridge is unavailable):
// the free tier, which still allows all core API testing.
export const FREE_LICENSE: LicenseState = {
  status: "unlicensed",
  tier: "free",
  keyTier: null,
  name: "",
  issued: "",
  exp: null,
  licensed: false,
  machineId: "",
  capabilities: { tier: "free", report: false, ghost: false, beacon: true, beaconSessionMs: 30 * 60 * 1000, maxCollections: 3 }
};

/** Loads and manages the offline license state from the main process. */
export function useLicense() {
  const [license, setLicense] = useState<LicenseState>(FREE_LICENSE);

  const refreshLicense = useCallback(async () => {
    try {
      const state = await window.orbit?.license?.state();
      if (state) setLicense(state);
    } catch {
      /* keep the free-tier default */
    }
  }, []);

  useEffect(() => {
    window.orbit?.license?.state().then((state) => state && setLicense(state)).catch(() => {});
  }, []);

  const activateLicense = useCallback(async (key: string): Promise<LicenseActivateResult> => {
    const result = await window.orbit.license.activate(key);
    if (result.ok) setLicense(result.state);
    return result;
  }, []);

  const deactivateLicense = useCallback(async () => {
    setLicense(await window.orbit.license.deactivate());
  }, []);

  return { license, refreshLicense, activateLicense, deactivateLicense };
}
