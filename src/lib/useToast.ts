import { useCallback, useEffect, useRef, useState } from "react";

export type Toast = { message: string; kind: "info" | "error" | "success" };

const TOAST_DURATION_MS = 3200;

/**
 * Transient toast notifications. `notify(message, kind)` shows a toast that auto-dismisses
 * after a few seconds; a fresh call resets the timer. The pending timer is cleared on unmount.
 */
export function useToast() {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<number>(0);

  const notify = useCallback((message: string, kind: Toast["kind"] = "info") => {
    setToast({ message, kind });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), TOAST_DURATION_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return { toast, notify };
}
