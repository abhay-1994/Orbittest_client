import { useCallback, useEffect, useState } from "react";
import type { AppSettings } from "../vite-env";
import { applyTheme } from "./theme";

/**
 * Owns app-wide settings: loads them once on mount (applying the saved theme/accent) and
 * persists patches back through the bridge, re-applying the theme when it changes.
 */
export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings | null>(null);

  useEffect(() => {
    window.orbit.settings.get().then((loaded) => {
      setSettings(loaded);
      applyTheme(loaded.theme, loaded.accent);
    });
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...(prev as AppSettings), ...patch };
      if ("theme" in patch || "accent" in patch) applyTheme(next.theme, next.accent);
      void window.orbit.settings.set(patch);
      return next;
    });
  }, []);

  return { settings, updateSettings };
}
